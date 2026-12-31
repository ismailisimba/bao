const express = require('express');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const router = express.Router();
const { createGame: createInitialState, normalizeVariant } = require('../bao-engine');
const authenticateToken = require('../middleware/auth');
const User = require('../models/User');
const Game = require('../models/Game');
const Profile = require('../models/Profile');
const GameResult = require('../models/GameResult');
const {
    computeNextTurnDeadline,
    waitingExpiryDate,
    buildStateWithNames,
    recordVerifiedAiMatch,
} = require('../game-service');

const VALID_TIME_CONTROLS = new Set(['untimed', 'blitz30', 'rapid60']);
const VALID_DIFFICULTIES = new Set(['easy', 'medium', 'hard', 'master']);

const aiResultLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 45,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test',
    message: { message: 'Too many match submissions. Please wait a moment.' },
});

function randomInviteCode() {
    // 6-char unambiguous uppercase room code (omits 0/O/1/I)
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(6);
    let out = '';
    for (let i = 0; i < 6; i++) out += chars[bytes[i] % chars.length];
    return out;
}

function tryReadOptionalUser(req) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return null;
    try {
        return jwt.verify(token, process.env.JWT_SECRET);
    } catch {
        return null;
    }
}

// --- PUBLIC ROUTES ---

// GET /api/games/leaderboard — global rankings (Overall PvP + AI default; supports mode=all|pvp|ai)
router.get('/leaderboard', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const rawMode = String(req.query.mode || 'all').toLowerCase();
        const mode = (rawMode === 'pvp' || rawMode === 'ai') ? rawMode : 'all';
        const limit = 20;
        const skip = (page - 1) * limit;

        const baseFilter = { isBot: { $ne: true }, isDeleted: { $ne: true } };

        const activityExpr = mode === 'pvp'
            ? { $gt: [{ $ifNull: ['$pvpGamesPlayed', 0] }, 0] }
            : mode === 'ai'
                ? { $gt: [{ $add: [{ $ifNull: ['$aiWins', 0] }, { $ifNull: ['$aiLosses', 0] }] }, 0] }
                : { $gt: [{ $ifNull: ['$gamesPlayed', 0] }, 0] };

        const sortStage = mode === 'pvp'
            ? { hasActivity: -1, elo: -1, pvpWins: -1, pvpLosses: 1, createdAt: 1 }
            : mode === 'ai'
                ? { hasActivity: -1, aiWins: -1, elo: -1, aiLosses: 1, createdAt: 1 }
                : { hasActivity: -1, elo: -1, wins: -1, losses: 1, createdAt: 1 };

        const [profiles, total] = await Promise.all([
            Profile.aggregate([
                { $match: baseFilter },
                {
                    $addFields: {
                        hasActivity: { $cond: [activityExpr, 1, 0] },
                    },
                },
                { $sort: sortStage },
                { $skip: skip },
                { $limit: limit },
                {
                    $lookup: {
                        from: 'users',
                        localField: 'userId',
                        foreignField: '_id',
                        as: 'userDoc',
                    },
                },
                {
                    $addFields: {
                        username: { $ifNull: [{ $arrayElemAt: ['$userDoc.username', 0] }, '$displayName'] },
                    },
                },
                { $project: { userDoc: 0 } },
            ]),
            Profile.countDocuments(baseFilter),
        ]);

        // Optionally compute caller's own rank using the exact same ordering semantics
        let myRank = null;
        const caller = tryReadOptionalUser(req);
        if (caller?.baoProfileId) {
            const mine = await Profile.findById(caller.baoProfileId).lean();
            if (mine && !mine.isDeleted && !mine.isBot) {
                const myElo = mine.elo ?? 1200;
                const myWins = mode === 'pvp' ? (mine.pvpWins || 0) : mode === 'ai' ? (mine.aiWins || 0) : (mine.wins || 0);
                const myLosses = mode === 'pvp' ? (mine.pvpLosses || 0) : mode === 'ai' ? (mine.aiLosses || 0) : (mine.losses || 0);
                const myPlayed = mode === 'pvp'
                    ? (mine.pvpGamesPlayed || 0)
                    : mode === 'ai'
                        ? ((mine.aiWins || 0) + (mine.aiLosses || 0))
                        : (mine.gamesPlayed || 0);

                const aheadFilter = myPlayed > 0
                    ? {
                        ...baseFilter,
                        ...(mode === 'pvp'
                            ? { pvpGamesPlayed: { $gt: 0 } }
                            : mode === 'ai'
                                ? { $expr: { $gt: [{ $add: [{ $ifNull: ['$aiWins', 0] }, { $ifNull: ['$aiLosses', 0] }] }, 0] } }
                                : { gamesPlayed: { $gt: 0 } }),
                        ...(mode === 'ai'
                            ? {
                                $or: [
                                    { aiWins: { $gt: myWins } },
                                    { aiWins: myWins, elo: { $gt: myElo } },
                                ],
                            }
                            : {
                                $or: [
                                    { elo: { $gt: myElo } },
                                    { elo: myElo, ...(mode === 'pvp' ? { pvpWins: { $gt: myWins } } : { wins: { $gt: myWins } }) },
                                ],
                            }),
                    }
                    : {
                        ...baseFilter,
                        ...(mode === 'pvp'
                            ? { pvpGamesPlayed: { $gt: 0 } }
                            : mode === 'ai'
                                ? { $expr: { $gt: [{ $add: [{ $ifNull: ['$aiWins', 0] }, { $ifNull: ['$aiLosses', 0] }] }, 0] } }
                                : { gamesPlayed: { $gt: 0 } }),
                    };

                const ahead = await Profile.countDocuments(aheadFilter);
                myRank = {
                    rank: ahead + 1,
                    displayName: mine.displayName,
                    elo: myElo,
                    wins: myWins,
                    losses: myLosses,
                    gamesPlayed: myPlayed,
                    pvpWins: mine.pvpWins || 0,
                    pvpLosses: mine.pvpLosses || 0,
                    aiWins: mine.aiWins || 0,
                    aiLosses: mine.aiLosses || 0,
                };
            }
        }

        res.json({
            mode,
            myRank,
            profiles: profiles.map((p, i) => {
                const pvpWins = p.pvpWins || 0;
                const pvpLosses = p.pvpLosses || 0;
                const pvpPlayed = p.pvpGamesPlayed || (pvpWins + pvpLosses + (p.pvpDraws || 0));
                const aiWins = p.aiWins || 0;
                const aiLosses = p.aiLosses || 0;
                const aiPlayed = aiWins + aiLosses;
                const allWins = p.wins || 0;
                const allLosses = p.losses || 0;
                const allPlayed = p.gamesPlayed || (allWins + allLosses + (p.pvpDraws || 0));

                const displayWins = mode === 'pvp' ? pvpWins : mode === 'ai' ? aiWins : allWins;
                const displayLosses = mode === 'pvp' ? pvpLosses : mode === 'ai' ? aiLosses : allLosses;
                const displayPlayed = mode === 'pvp' ? pvpPlayed : mode === 'ai' ? aiPlayed : allPlayed;
                return {
                    rank: skip + i + 1,
                    username: p.username || p.displayName,
                    displayName: p.displayName,
                    elo: p.elo ?? 1200,
                    wins: displayWins,
                    losses: displayLosses,
                    gamesPlayed: displayPlayed,
                    pvpWins,
                    pvpLosses,
                    aiWins,
                    aiLosses,
                    bestStreak: p.bestStreak || 0,
                    winRate: displayPlayed > 0 ? Math.round((displayWins / displayPlayed) * 100) : 0,
                };
            }),
            total,
            page,
            totalPages: Math.max(1, Math.ceil(total / limit)),
        });
    } catch (err) {
        console.error('Leaderboard error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// GET /api/games/invite/:code/preview — unauthenticated invite banner metadata
router.get('/invite/:code/preview', async (req, res) => {
    try {
        const code = String(req.params.code || '').toUpperCase().trim();
        const game = await Game.findOne({ inviteCode: code, status: 'waiting' })
            .populate('player1Id', 'displayName elo')
            .lean();
        if (!game) {
            return res.status(404).json({ message: 'Invite not found or game already started.' });
        }
        res.json({
            id: game._id,
            inviteCode: game.inviteCode,
            hostName: game.player1Id?.displayName || 'A friend',
            hostElo: game.player1Id?.elo ?? 1200,
            variant: game.variant || 'classic',
            timeControl: game.timeControl || 'untimed',
        });
    } catch (err) {
        console.error('Invite preview error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// --- AUTHENTICATED ROUTES ---
router.use(authenticateToken);

// GET /api/games — open public waiting games (excluding caller's own)
router.get('/', async (req, res) => {
    const { baoProfileId } = req.user;
    try {
        const games = await Game.find({
            status: 'waiting',
            vsAi: false,
            $or: [
                { isPrivate: false },
                { isPrivate: true, inviteeId: baoProfileId },
            ],
            player1Id: { $ne: baoProfileId },
        })
            .populate('player1Id', 'displayName elo')
            .sort({ createdAt: -1 })
            .limit(40)
            .lean();

        res.json(games.map((g) => ({
            id: g._id,
            player1_name: g.player1Id?.displayName || 'Unknown',
            player1_elo: g.player1Id?.elo ?? 1200,
            is_private: Boolean(g.isPrivate),
            variant: g.variant || 'classic',
            timeControl: g.timeControl || 'untimed',
            created_at: g.createdAt,
        })));
    } catch (err) {
        console.error('Fetch games error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// GET /api/games/active — caller's active & waiting games
router.get('/active', async (req, res) => {
    const { baoProfileId } = req.user;
    try {
        const games = await Game.find({
            status: { $in: ['active', 'waiting'] },
            $or: [{ player1Id: baoProfileId }, { player2Id: baoProfileId }],
        })
            .populate('player1Id', 'displayName elo')
            .populate('player2Id', 'displayName elo')
            .sort({ updatedAt: -1 })
            .limit(20)
            .lean();

        res.json(games.map((g) => {
            const isPlayer1 = g.player1Id && g.player1Id._id.toString() === baoProfileId;
            const opp = isPlayer1 ? g.player2Id : g.player1Id;
            const myNum = isPlayer1 ? 1 : 2;
            const isMyTurn = g.status === 'active' && g.gameState?.currentPlayer === myNum;
            return {
                id: g._id,
                status: g.status,
                vsAi: Boolean(g.vsAi),
                isPrivate: Boolean(g.isPrivate),
                inviteCode: g.status === 'waiting' ? g.inviteCode : null,
                variant: g.variant || 'classic',
                timeControl: g.timeControl || 'untimed',
                opponentName: g.vsAi ? 'Computer' : (opp?.displayName || 'Waiting for opponent…'),
                opponentElo: opp?.elo ?? 1200,
                isMyTurn,
            };
        }));
    } catch (err) {
        console.error('Active games error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// GET /api/games/results — recent completed matches
router.get('/results', async (_req, res) => {
    try {
        const results = await GameResult.find()
            .sort({ createdAt: -1 })
            .limit(12)
            .populate('winnerProfileId', 'displayName')
            .populate('loserProfileId', 'displayName')
            .lean();

        res.json(results.map((r) => ({
            id: r._id,
            winner_name: r.winnerProfileId?.displayName || 'Player',
            loser_name: r.loserProfileId?.displayName || 'Player',
            created_at: r.createdAt,
            is_vs_ai: Boolean(r.isVsAi),
            is_draw: Boolean(r.isDraw),
            variant: r.variant || 'classic',
            finish_reason: r.finishReason || 'normal',
            winner_elo_delta: (r.winnerEloAfter != null && r.winnerEloBefore != null)
                ? (r.winnerEloAfter - r.winnerEloBefore)
                : null,
        })));
    } catch (err) {
        console.error('Results error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// GET /api/games/invite/:code — authenticated invite lookup
router.get('/invite/:code', async (req, res) => {
    try {
        const code = String(req.params.code || '').toUpperCase().trim();
        const game = await Game.findOne({ inviteCode: code, status: 'waiting' })
            .populate('player1Id', 'displayName elo')
            .lean();
        if (!game) {
            return res.status(404).json({ message: 'Invite not found or game already started.' });
        }
        res.json({
            id: game._id,
            player1_name: game.player1Id?.displayName || 'Unknown',
            player1_elo: game.player1Id?.elo ?? 1200,
            inviteCode: game.inviteCode,
            variant: game.variant || 'classic',
            timeControl: game.timeControl || 'untimed',
        });
    } catch (err) {
        console.error('Invite lookup error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// POST /api/games/ai-result — deterministically verifies and records a clean client-played vs-AI match on the leaderboard
router.post('/ai-result', aiResultLimiter, async (req, res) => {
    const { baoProfileId } = req.user;
    try {
        const result = await recordVerifiedAiMatch({
            profileId: baoProfileId,
            clientMatchId: req.body?.clientMatchId,
            variant: req.body?.variant,
            difficulty: req.body?.difficulty,
            moveLog: req.body?.moveLog,
            usedUndo: Boolean(req.body?.usedUndo),
            durationSec: Number(req.body?.durationSec) || 0,
            platform: req.body?.platform || 'web',
        });

        if (!result.ok) {
            console.warn('[ai-result rejected]', {
                profileId: baoProfileId,
                status: result.status || 400,
                message: result.message,
                variant: req.body?.variant,
                difficulty: req.body?.difficulty,
                moveCount: Array.isArray(req.body?.moveLog) ? req.body.moveLog.length : null,
                usedUndo: Boolean(req.body?.usedUndo),
            });
            return res.status(result.status || 400).json({ message: result.message || 'Could not verify AI match.' });
        }

        const io = req.app.get('io');
        if (io && !result.alreadyRecorded) {
            io.to('lobby').emit('lobby_update');
        }

        res.status(result.alreadyRecorded ? 200 : 201).json({
            recorded: true,
            alreadyRecorded: Boolean(result.alreadyRecorded),
            playerWon: result.playerWon,
            eloSummary: result.eloSummary,
            profile: result.profile,
        });
    } catch (err) {
        console.error('AI result submission error:', err);
        res.status(500).json({ message: 'Could not record AI match.' });
    }
});

// POST /api/games — create a new public, private, or vs-AI game
router.post('/', async (req, res) => {
    const { baoProfileId } = req.user;
    const isPrivate = Boolean(req.body?.isPrivate);
    const vsAi = Boolean(req.body?.vsAi);
    const inviteeUsername = req.body?.inviteeUsername;
    const variant = normalizeVariant(req.body?.variant);
    const timeControl = (!vsAi && VALID_TIME_CONTROLS.has(req.body?.timeControl))
        ? req.body.timeControl
        : 'untimed';
    const aiDifficulty = VALID_DIFFICULTIES.has(req.body?.aiDifficulty)
        ? req.body.aiDifficulty
        : 'medium';
    const platform = ['web', 'android', 'pwa'].includes(req.body?.platform)
        ? req.body.platform
        : 'web';

    try {
        // Clean up any stale waiting room created by this player
        await Game.deleteMany({ player1Id: baoProfileId, status: 'waiting' });

        const initialState = createInitialState(variant);
        let inviteeId = null;
        let inviteCode = null;

        if (isPrivate && !vsAi) {
            for (let i = 0; i < 6; i++) {
                const candidate = randomInviteCode();
                const exists = await Game.exists({ inviteCode: candidate, status: 'waiting' });
                if (!exists) {
                    inviteCode = candidate;
                    break;
                }
            }
            if (inviteeUsername) {
                const inviteeUser = await User.findOne({ username: String(inviteeUsername).toLowerCase().trim() });
                if (inviteeUser) {
                    const inviteeProfile = await Profile.findOne({ userId: inviteeUser._id });
                    if (inviteeProfile) inviteeId = inviteeProfile._id;
                }
            }
        }

        let botProfileId = null;
        if (vsAi) {
            let botProfile = await Profile.findOne({ isBot: true });
            if (!botProfile) {
                botProfile = await Profile.create({ userId: baoProfileId, displayName: 'Computer', isBot: true });
            }
            botProfileId = botProfile._id;
        }

        const game = await Game.create({
            player1Id: baoProfileId,
            player2Id: vsAi ? botProfileId : null,
            gameState: initialState,
            status: vsAi ? 'active' : 'waiting',
            variant,
            timeControl,
            turnDeadline: vsAi ? null : null,
            moveNumber: 0,
            vsAi,
            aiDifficulty,
            isPrivate: isPrivate || vsAi,
            inviteeId,
            inviteCode,
            platform,
            expiresAt: vsAi ? null : waitingExpiryDate(),
        });

        const io = req.app.get('io');
        if (io && !vsAi && !isPrivate) {
            io.to('lobby').emit('lobby_update');
        }

        res.status(201).json({
            id: game._id,
            status: game.status,
            variant: game.variant,
            timeControl: game.timeControl,
            vsAi: game.vsAi,
            isPrivate: game.isPrivate,
            inviteCode: game.inviteCode,
        });
    } catch (err) {
        console.error('Create game error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// DELETE /api/games/:gameId — cancel host's own waiting room
router.delete('/:gameId', async (req, res) => {
    const { baoProfileId } = req.user;
    try {
        const deleted = await Game.findOneAndDelete({
            _id: req.params.gameId,
            player1Id: baoProfileId,
            status: 'waiting',
        });
        if (!deleted) {
            return res.status(404).json({ message: 'Waiting game not found.' });
        }
        const io = req.app.get('io');
        if (io) io.to('lobby').emit('lobby_update');
        res.json({ cancelled: true });
    } catch (err) {
        console.error('Cancel game error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// POST /api/games/:gameId/join — atomic join preventing race conditions & notifying waiting host
router.post('/:gameId/join', async (req, res) => {
    const { baoProfileId } = req.user;
    const { gameId } = req.params;
    try {
        const existing = await Game.findById(gameId).lean();
        if (!existing) return res.status(404).json({ message: 'Game not found.' });
        if (existing.player1Id.toString() === baoProfileId) {
            return res.status(400).json({ message: 'You cannot join your own game.' });
        }
        if (existing.isPrivate && existing.inviteeId && existing.inviteeId.toString() !== baoProfileId) {
            return res.status(403).json({ message: 'You are not invited to this game.' });
        }

        const turnDeadline = computeNextTurnDeadline(existing.timeControl);
        const updated = await Game.findOneAndUpdate(
            { _id: gameId, status: 'waiting', player2Id: null },
            {
                $set: {
                    player2Id: baoProfileId,
                    status: 'active',
                    turnDeadline,
                    expiresAt: null,
                },
            },
            { new: true }
        );

        if (!updated) {
            return res.status(409).json({ message: 'Game already started or is no longer open.' });
        }

        const io = req.app.get('io');
        const runtime = req.app.get('gameRuntime');
        if (io) {
            const hydrated = await buildStateWithNames(updated);
            io.to(gameId).emit('opponent_joined', {
                gameId,
                player2_name: hydrated.player2_name,
                player2_elo: hydrated.player2_elo,
            });
            io.to(gameId).emit('game_state_update', hydrated);
            io.to('lobby').emit('lobby_update');
        }
        if (runtime?.scheduleTurnTimeout) {
            runtime.scheduleTurnTimeout(updated);
        }

        res.json({
            id: updated._id,
            status: updated.status,
            variant: updated.variant,
            timeControl: updated.timeControl,
        });
    } catch (err) {
        console.error('Join game error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

module.exports = router;
