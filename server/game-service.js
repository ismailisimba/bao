// Shared server-side helpers for game state hydration, time controls, ELO scoring, and M0 storage hygiene.
const Profile = require('./models/Profile');
const Game = require('./models/Game');
const GameResult = require('./models/GameResult');
const { calculateElo, calculateDrawElo, DEFAULT_ELO } = require('../shared/elo.js');

const TIME_CONTROL_MS = Object.freeze({
    untimed: null,
    blitz30: 30 * 1000,
    rapid60: 60 * 1000,
});

const WAITING_TTL_MS = 24 * 60 * 60 * 1000;      // 24 hours for unjoined lobbies
const FINISHED_GAME_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days for raw finished games (GameResult persists forever)

function getTurnDurationMs(timeControl) {
    return TIME_CONTROL_MS[timeControl] ?? null;
}

function computeNextTurnDeadline(timeControl) {
    const ms = getTurnDurationMs(timeControl);
    return ms ? new Date(Date.now() + ms) : null;
}

function waitingExpiryDate() {
    return new Date(Date.now() + WAITING_TTL_MS);
}

function finishedExpiryDate() {
    return new Date(Date.now() + FINISHED_GAME_TTL_MS);
}

function sanitizeDisplayName(raw, fallback = 'Player') {
    const cleaned = String(raw || '')
        .replace(/[<>&"'`\r\n\t]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 24);
    return cleaned.length >= 2 ? cleaned : fallback;
}

async function buildStateWithNames(gameDoc, overrideState = null) {
    const [p1, p2] = await Promise.all([
        Profile.findById(gameDoc.player1Id).select('displayName elo isBot').lean(),
        gameDoc.player2Id ? Profile.findById(gameDoc.player2Id).select('displayName elo isBot').lean() : Promise.resolve(null),
    ]);

    const baseState = overrideState ? { ...overrideState } : { ...(gameDoc.gameState || {}) };
    baseState.gameId = gameDoc._id.toString();
    baseState.status = gameDoc.status;
    baseState.variant = gameDoc.variant || baseState.variant || 'classic';
    baseState.timeControl = gameDoc.timeControl || 'untimed';
    baseState.turnDeadline = gameDoc.turnDeadline ? new Date(gameDoc.turnDeadline).getTime() : null;
    baseState.moveNumber = gameDoc.moveNumber ?? baseState.moveNumber ?? 0;
    baseState.inviteCode = gameDoc.status === 'waiting' ? gameDoc.inviteCode : null;
    baseState.isPrivate = Boolean(gameDoc.isPrivate);
    baseState.finishReason = gameDoc.finishReason || null;
    baseState.player1_id = gameDoc.player1Id.toString();
    baseState.player2_id = gameDoc.player2Id ? gameDoc.player2Id.toString() : null;
    baseState.player1_name = p1?.displayName || 'Player 1';
    baseState.player2_name = p2?.displayName || (gameDoc.vsAi ? 'Computer' : 'Waiting for opponent…');
    baseState.player1_elo = p1?.elo ?? DEFAULT_ELO;
    baseState.player2_elo = p2?.elo ?? DEFAULT_ELO;
    baseState.vsAi = Boolean(gameDoc.vsAi);
    baseState.aiDifficulty = gameDoc.aiDifficulty || 'medium';
    return baseState;
}

/**
 * Records a finished game outcome once (idempotent via unique GameResult.gameId).
 * Computes Ranked PvP ELO separately from vs-AI games while preserving legacy counters for Dash compatibility.
 */
async function recordResult(game, finalState, finishReason = 'normal') {
    const existing = await GameResult.findOne({ gameId: game._id }).lean();
    if (existing) {
        return {
            alreadyRecorded: true,
            eloSummary: {
                winnerBefore: existing.winnerEloBefore,
                winnerAfter: existing.winnerEloAfter,
                loserBefore: existing.loserEloBefore,
                loserAfter: existing.loserEloAfter,
            },
        };
    }

    const isDraw = finishReason === 'draw';
    const winnerId = isDraw
        ? game.player1Id
        : (finalState.winner === 1 ? game.player1Id : game.player2Id);
    const loserId = isDraw
        ? game.player2Id
        : (finalState.winner === 1 ? game.player2Id : game.player1Id);

    if (!winnerId || !loserId) {
        await Game.updateOne(
            { _id: game._id },
            { $set: { status: 'finished', finishReason, turnDeadline: null, expiresAt: finishedExpiryDate() } }
        );
        return { alreadyRecorded: false, eloSummary: null };
    }

    const [winnerProfile, loserProfile] = await Promise.all([
        Profile.findById(winnerId),
        Profile.findById(loserId),
    ]);

    const isVsAi = Boolean(game.vsAi) || Boolean(winnerProfile?.isBot) || Boolean(loserProfile?.isBot);
    const durationSec = game.createdAt ? Math.max(0, Math.round((Date.now() - new Date(game.createdAt).getTime()) / 1000)) : 0;

    let winnerEloBefore = winnerProfile?.elo ?? DEFAULT_ELO;
    let winnerEloAfter = winnerEloBefore;
    let loserEloBefore = loserProfile?.elo ?? DEFAULT_ELO;
    let loserEloAfter = loserEloBefore;
    let eloSummary = null;

    if (!isVsAi && winnerProfile && loserProfile) {
        if (isDraw) {
            const drawCalc = calculateDrawElo(
                winnerEloBefore,
                loserEloBefore,
                winnerProfile.pvpGamesPlayed || 0,
                loserProfile.pvpGamesPlayed || 0
            );
            winnerEloAfter = drawCalc.newP1Elo;
            loserEloAfter = drawCalc.newP2Elo;
            eloSummary = {
                isDraw: true,
                p1Before: winnerEloBefore,
                p1After: winnerEloAfter,
                p1Delta: drawCalc.p1Delta,
                p2Before: loserEloBefore,
                p2After: loserEloAfter,
                p2Delta: drawCalc.p2Delta,
            };
        } else {
            const eloCalc = calculateElo(
                winnerEloBefore,
                loserEloBefore,
                winnerProfile.pvpGamesPlayed || 0,
                loserProfile.pvpGamesPlayed || 0
            );
            winnerEloAfter = eloCalc.newWinnerElo;
            loserEloAfter = eloCalc.newLoserElo;
            eloSummary = {
                isDraw: false,
                winnerId: winnerId.toString(),
                loserId: loserId.toString(),
                winnerBefore: winnerEloBefore,
                winnerAfter: winnerEloAfter,
                winnerDelta: eloCalc.winnerDelta,
                loserBefore: loserEloBefore,
                loserAfter: loserEloAfter,
                loserDelta: eloCalc.loserDelta,
            };
        }
    }

    try {
        await GameResult.create({
            gameId: game._id,
            winnerProfileId: winnerId,
            loserProfileId: loserId,
            isVsAi,
            isDraw,
            variant: game.variant || finalState.variant || 'classic',
            finishReason,
            winnerEloBefore: isVsAi ? null : winnerEloBefore,
            winnerEloAfter: isVsAi ? null : winnerEloAfter,
            loserEloBefore: isVsAi ? null : loserEloBefore,
            loserEloAfter: isVsAi ? null : loserEloAfter,
            moveCount: game.moveNumber || finalState.moveNumber || 0,
            durationSec,
        });
    } catch (err) {
        // Race-safe duplicate key handling
        if (err && err.code === 11000) {
            return { alreadyRecorded: true, eloSummary };
        }
        throw err;
    }

    await Game.updateOne(
        { _id: game._id },
        {
            $set: {
                status: 'finished',
                finishReason,
                turnDeadline: null,
                expiresAt: finishedExpiryDate(),
            },
        }
    );

    // Update human profiles cleanly
    if (isVsAi) {
        if (winnerProfile && !winnerProfile.isBot) {
            await Profile.updateOne(
                { _id: winnerProfile._id },
                { $inc: { aiWins: 1, gamesPlayed: 1 } }
            );
        }
        if (loserProfile && !loserProfile.isBot) {
            await Profile.updateOne(
                { _id: loserProfile._id },
                { $inc: { aiLosses: 1, gamesPlayed: 1 } }
            );
        }
    } else if (isDraw) {
        if (winnerProfile && !winnerProfile.isBot) {
            await Profile.updateOne(
                { _id: winnerProfile._id },
                { $set: { elo: winnerEloAfter }, $inc: { pvpDraws: 1, pvpGamesPlayed: 1, gamesPlayed: 1 } }
            );
        }
        if (loserProfile && !loserProfile.isBot) {
            await Profile.updateOne(
                { _id: loserProfile._id },
                { $set: { elo: loserEloAfter }, $inc: { pvpDraws: 1, pvpGamesPlayed: 1, gamesPlayed: 1 } }
            );
        }
    } else {
        if (winnerProfile && !winnerProfile.isBot) {
            const nextStreak = (winnerProfile.currentStreak || 0) + 1;
            const bestStreak = Math.max(winnerProfile.bestStreak || 0, nextStreak);
            await Profile.updateOne(
                { _id: winnerProfile._id },
                {
                    $set: { elo: winnerEloAfter, currentStreak: nextStreak, bestStreak },
                    $inc: { wins: 1, pvpWins: 1, pvpGamesPlayed: 1, gamesPlayed: 1 },
                }
            );
        }
        if (loserProfile && !loserProfile.isBot) {
            await Profile.updateOne(
                { _id: loserProfile._id },
                {
                    $set: { elo: loserEloAfter, currentStreak: 0 },
                    $inc: { losses: 1, pvpLosses: 1, pvpGamesPlayed: 1, gamesPlayed: 1 },
                }
            );
        }
    }

    return { alreadyRecorded: false, eloSummary };
}

module.exports = {
    TIME_CONTROL_MS,
    getTurnDurationMs,
    computeNextTurnDeadline,
    waitingExpiryDate,
    finishedExpiryDate,
    sanitizeDisplayName,
    buildStateWithNames,
    recordResult,
};
