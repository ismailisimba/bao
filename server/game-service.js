// Shared server-side helpers for game state hydration, time controls, ELO scoring (PvP + AI),
// deterministic move-log verification, and M0 storage hygiene.
const Profile = require('./models/Profile');
const Game = require('./models/Game');
const GameResult = require('./models/GameResult');
const { createGame, makeMove, normalizeVariant } = require('./bao-engine');
const {
    calculateElo,
    calculateDrawElo,
    calculateAiElo,
    DEFAULT_ELO,
} = require('../shared/elo.js');

const TIME_CONTROL_MS = Object.freeze({
    untimed: null,
    blitz30: 30 * 1000,
    rapid60: 60 * 1000,
});

const VALID_DIFFICULTIES = new Set(['easy', 'medium', 'hard', 'master']);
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

async function getOrCreateBotProfile(fallbackUserId = null) {
    let botProfile = await Profile.findOne({ isBot: true });
    if (!botProfile) {
        botProfile = await Profile.create({
            userId: fallbackUserId,
            displayName: 'Computer',
            isBot: true,
        });
    }
    return botProfile;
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
 * Records a finished game outcome once (idempotent via unique GameResult.gameId / clientMatchId).
 * Both PvP and vs-AI matches update leaderboard ELO, wins, losses, streaks, and Dash-compatible counters.
 */
async function recordResult(game, finalState, finishReason = 'normal', options = {}) {
    const existing = await GameResult.findOne({ gameId: game._id }).lean();
    if (existing) {
        return {
            alreadyRecorded: true,
            eloSummary: {
                isDraw: Boolean(existing.isDraw),
                isVsAi: Boolean(existing.isVsAi),
                winnerId: existing.winnerProfileId?.toString(),
                loserId: existing.loserProfileId?.toString(),
                winnerBefore: existing.winnerEloBefore,
                winnerAfter: existing.winnerEloAfter,
                winnerDelta: (existing.winnerEloAfter != null && existing.winnerEloBefore != null)
                    ? existing.winnerEloAfter - existing.winnerEloBefore
                    : null,
                loserBefore: existing.loserEloBefore,
                loserAfter: existing.loserEloAfter,
                loserDelta: (existing.loserEloAfter != null && existing.loserEloBefore != null)
                    ? existing.loserEloAfter - existing.loserEloBefore
                    : null,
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
    const difficulty = VALID_DIFFICULTIES.has(game.aiDifficulty) ? game.aiDifficulty : 'medium';
    const durationSec = Number.isFinite(options.durationSecOverride)
        ? Math.max(0, Math.min(86400, Math.round(options.durationSecOverride)))
        : (game.createdAt ? Math.max(0, Math.round((Date.now() - new Date(game.createdAt).getTime()) / 1000)) : 0);

    let winnerEloBefore = winnerProfile?.elo ?? DEFAULT_ELO;
    let winnerEloAfter = winnerEloBefore;
    let loserEloBefore = loserProfile?.elo ?? DEFAULT_ELO;
    let loserEloAfter = loserEloBefore;
    let eloSummary = null;

    if (isVsAi) {
        const humanWon = Boolean(winnerProfile && !winnerProfile.isBot);
        const humanProfile = humanWon ? winnerProfile : (loserProfile && !loserProfile.isBot ? loserProfile : null);
        if (humanProfile) {
            const calc = calculateAiElo(
                humanProfile.elo ?? DEFAULT_ELO,
                difficulty,
                humanWon,
                humanProfile.gamesPlayed || 0
            );
            if (humanWon) {
                winnerEloBefore = calc.before;
                winnerEloAfter = calc.after;
                loserEloBefore = calc.aiElo;
                loserEloAfter = calc.aiElo;
            } else {
                winnerEloBefore = calc.aiElo;
                winnerEloAfter = calc.aiElo;
                loserEloBefore = calc.before;
                loserEloAfter = calc.after;
            }
            eloSummary = {
                isDraw: false,
                isVsAi: true,
                difficulty,
                aiElo: calc.aiElo,
                winnerId: winnerId.toString(),
                loserId: loserId.toString(),
                winnerBefore: winnerEloBefore,
                winnerAfter: winnerEloAfter,
                winnerDelta: winnerEloAfter - winnerEloBefore,
                loserBefore: loserEloBefore,
                loserAfter: loserEloAfter,
                loserDelta: loserEloAfter - loserEloBefore,
            };
        }
    } else if (winnerProfile && loserProfile) {
        if (isDraw) {
            const drawCalc = calculateDrawElo(
                winnerEloBefore,
                loserEloBefore,
                winnerProfile.gamesPlayed || winnerProfile.pvpGamesPlayed || 0,
                loserProfile.gamesPlayed || loserProfile.pvpGamesPlayed || 0
            );
            winnerEloAfter = drawCalc.newP1Elo;
            loserEloAfter = drawCalc.newP2Elo;
            eloSummary = {
                isDraw: true,
                isVsAi: false,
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
                winnerProfile.gamesPlayed || winnerProfile.pvpGamesPlayed || 0,
                loserProfile.gamesPlayed || loserProfile.pvpGamesPlayed || 0
            );
            winnerEloAfter = eloCalc.newWinnerElo;
            loserEloAfter = eloCalc.newLoserElo;
            eloSummary = {
                isDraw: false,
                isVsAi: false,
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

    const resultPayload = {
        gameId: game._id,
        winnerProfileId: winnerId,
        loserProfileId: loserId,
        isVsAi,
        aiDifficulty: isVsAi ? difficulty : null,
        isDraw,
        variant: game.variant || finalState.variant || 'classic',
        finishReason,
        winnerEloBefore,
        winnerEloAfter,
        loserEloBefore,
        loserEloAfter,
        moveCount: game.moveNumber || finalState.moveNumber || 0,
        durationSec,
    };
    if (options.clientMatchId) {
        resultPayload.clientMatchId = options.clientMatchId;
    }

    try {
        await GameResult.create(resultPayload);
    } catch (err) {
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

    // Update human profile leaderboard counters cleanly (both PvP and vs-AI count toward leaderboard!)
    if (isVsAi) {
        if (winnerProfile && !winnerProfile.isBot) {
            const nextStreak = (winnerProfile.currentStreak || 0) + 1;
            const bestStreak = Math.max(winnerProfile.bestStreak || 0, nextStreak);
            await Profile.updateOne(
                { _id: winnerProfile._id },
                {
                    $set: { elo: winnerEloAfter, currentStreak: nextStreak, bestStreak },
                    $inc: { wins: 1, aiWins: 1, gamesPlayed: 1 },
                }
            );
        }
        if (loserProfile && !loserProfile.isBot) {
            await Profile.updateOne(
                { _id: loserProfile._id },
                {
                    $set: { elo: loserEloAfter, currentStreak: 0 },
                    $inc: { losses: 1, aiLosses: 1, gamesPlayed: 1 },
                }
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

/**
 * Deterministically replays a client-played vs-AI move log using shared/bao-engine.js
 * so local/offline AI wins & losses can safely and idempotently count on the global leaderboard.
 */
async function recordVerifiedAiMatch({
    profileId,
    clientMatchId,
    variant,
    difficulty,
    moveLog,
    usedUndo = false,
    durationSec = 0,
    platform = 'web',
}) {
    if (usedUndo) {
        return { ok: false, status: 400, message: 'Matches where Undo was used are excluded from leaderboard rankings.' };
    }

    const cleanMatchId = String(clientMatchId || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(cleanMatchId)) {
        return { ok: false, status: 400, message: 'Invalid clientMatchId.' };
    }

    const cleanDiff = VALID_DIFFICULTIES.has(difficulty) ? difficulty : 'medium';
    const normVariant = normalizeVariant(variant);
    const cleanPlatform = ['web', 'android', 'pwa'].includes(platform) ? platform : 'web';

    if (!Array.isArray(moveLog) || moveLog.length < 1 || moveLog.length > 2000) {
        return { ok: false, status: 400, message: 'Invalid move log length.' };
    }

    // Fast idempotency check before replaying
    const existing = await GameResult.findOne({ clientMatchId: cleanMatchId }).lean();
    if (existing) {
        const profile = await Profile.findById(profileId).select('displayName elo wins losses aiWins aiLosses gamesPlayed').lean();
        const playerWon = existing.winnerProfileId?.toString() === profileId.toString();
        return {
            ok: true,
            alreadyRecorded: true,
            playerWon,
            eloSummary: {
                isDraw: false,
                isVsAi: true,
                difficulty: existing.aiDifficulty || cleanDiff,
                winnerId: existing.winnerProfileId?.toString(),
                loserId: existing.loserProfileId?.toString(),
                winnerBefore: existing.winnerEloBefore,
                winnerAfter: existing.winnerEloAfter,
                winnerDelta: (existing.winnerEloAfter != null && existing.winnerEloBefore != null)
                    ? existing.winnerEloAfter - existing.winnerEloBefore
                    : 0,
                loserBefore: existing.loserEloBefore,
                loserAfter: existing.loserEloAfter,
                loserDelta: (existing.loserEloAfter != null && existing.loserEloBefore != null)
                    ? existing.loserEloAfter - existing.loserEloBefore
                    : 0,
            },
            profile,
        };
    }

    // Deterministic replay from fresh initial state — server derives true winner!
    let simState = createGame(normVariant);
    for (let i = 0; i < moveLog.length; i++) {
        const step = moveLog[i];
        if (!step || !Number.isInteger(step.pitIndex)) {
            return { ok: false, status: 400, message: `Malformed move at step ${i}.` };
        }
        const moveInput = { pitIndex: step.pitIndex };
        if (step.direction === 'cw' || step.direction === 'ccw') moveInput.direction = step.direction;
        if (step.kichwa === 'left' || step.kichwa === 'right') moveInput.kichwa = step.kichwa;

        const res = makeMove(simState, moveInput);
        if (!res.ok) {
            return { ok: false, status: 400, message: `Illegal move at step ${i}: ${res.error}` };
        }
        simState = res.finalState;
        if (simState.gameOver) break;
    }

    if (!simState.gameOver || (simState.winner !== 1 && simState.winner !== 2)) {
        return { ok: false, status: 400, message: 'Replayed match did not reach a completed game state.' };
    }

    const humanProfile = await Profile.findById(profileId).lean();
    if (!humanProfile || humanProfile.isDeleted || humanProfile.isBot) {
        return { ok: false, status: 404, message: 'Player profile not found.' };
    }

    const botProfile = await getOrCreateBotProfile(humanProfile.userId || null);

    const game = await Game.create({
        player1Id: humanProfile._id,
        player2Id: botProfile._id,
        gameState: simState,
        status: 'finished',
        variant: normVariant,
        timeControl: 'untimed',
        turnDeadline: null,
        moveNumber: simState.moveNumber || moveLog.length,
        vsAi: true,
        aiDifficulty: cleanDiff,
        isPrivate: true,
        finishReason: 'normal',
        platform: cleanPlatform,
        expiresAt: finishedExpiryDate(),
    });

    const { alreadyRecorded, eloSummary } = await recordResult(game, simState, 'normal', {
        clientMatchId: cleanMatchId,
        durationSecOverride: durationSec,
    });

    const updatedProfile = await Profile.findById(profileId)
        .select('displayName elo wins losses pvpWins pvpLosses aiWins aiLosses gamesPlayed currentStreak bestStreak')
        .lean();

    return {
        ok: true,
        alreadyRecorded,
        playerWon: simState.winner === 1,
        eloSummary,
        profile: updatedProfile,
    };
}

module.exports = {
    TIME_CONTROL_MS,
    getTurnDurationMs,
    computeNextTurnDeadline,
    waitingExpiryDate,
    finishedExpiryDate,
    sanitizeDisplayName,
    getOrCreateBotProfile,
    buildStateWithNames,
    recordResult,
    recordVerifiedAiMatch,
};
