const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const Profile = require('../models/Profile');
const Game = require('../models/Game');
const authenticateToken = require('../middleware/auth');
const { sanitizeDisplayName, recordResult } = require('../game-service');

// --- Random Swahili / East African handle generator ---
const ADJECTIVES = [
    'Swift', 'Brave', 'Mighty', 'Ancient', 'Silent', 'Bold', 'Clever',
    'Noble', 'Fierce', 'Calm', 'Wise', 'Quick', 'Golden', 'Bright', 'Keen',
];
const ANIMALS = [
    'Simba', 'Chui', 'Tai', 'Fisi', 'Kifaru', 'Kobra', 'Korongo',
    'Punda', 'Nyati', 'Kozi', 'Mbweha', 'Ngiri', 'Nyani', 'Swala', 'Mjusi',
];

function generateUsername(prefix = '') {
    const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
    const ani = ANIMALS[Math.floor(Math.random() * ANIMALS.length)];
    const num = Math.floor(Math.random() * 900) + 100;
    return `${prefix}${adj}${ani}${num}`.toLowerCase();
}

function generatePin() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

function getGoogleClientIds() {
    const raw = process.env.GOOGLE_CLIENT_ID || '';
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

const googleClient = new OAuth2Client();

function makeToken(user, profile) {
    return jwt.sign(
        {
            userId: user._id.toString(),
            baoProfileId: profile._id.toString(),
            displayName: profile.displayName,
            isGuest: Boolean(user.isGuest),
            authProvider: user.authProvider || 'pin',
        },
        process.env.JWT_SECRET,
        { expiresIn: '30d' }
    );
}

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 35,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test',
    message: { message: 'Too many authentication attempts. Try again in a few minutes.' },
});

// GET /api/auth/config — expose public client capabilities (no secrets)
router.get('/config', (_req, res) => {
    const clientIds = getGoogleClientIds();
    res.json({
        googleSignInEnabled: clientIds.length > 0,
        googleClientId: clientIds[0] || null,
    });
});

// GET /api/auth/generate — suggest a random username + PIN
router.get('/generate', async (_req, res) => {
    try {
        let username;
        for (let i = 0; i < 10; i++) {
            username = generateUsername();
            const exists = await User.exists({ username });
            if (!exists) break;
        }
        res.json({ username, pin: generatePin() });
    } catch (err) {
        console.error('Generate error:', err);
        res.status(500).json({ message: 'Could not generate account suggestion.' });
    }
});

// POST /api/auth/register — username + PIN registration
router.post('/register', authLimiter, async (req, res) => {
    const rawUsername = String(req.body?.username || '').toLowerCase().trim();
    const pin = String(req.body?.pin || '').trim();
    const rawDisplayName = req.body?.displayName;

    if (!rawUsername || !pin) {
        return res.status(400).json({ message: 'Username and PIN are required.' });
    }
    if (!/^[a-z0-9_.-]{3,24}$/.test(rawUsername)) {
        return res.status(400).json({ message: 'Username must be 3–24 letters, numbers, dots, hyphens, or underscores.' });
    }
    if (!/^\d{4,8}$/.test(pin)) {
        return res.status(400).json({ message: 'PIN must be 4–8 digits.' });
    }

    try {
        const existing = await User.exists({ username: rawUsername });
        if (existing) {
            return res.status(409).json({ message: 'Username is already taken.' });
        }
        const pinHash = await bcrypt.hash(pin, 10);
        const user = await User.create({
            username: rawUsername,
            pinHash,
            authProvider: 'pin',
            isGuest: false,
        });
        const displayName = sanitizeDisplayName(rawDisplayName, rawUsername);
        const profile = await Profile.create({
            userId: user._id,
            displayName,
        });
        const token = makeToken(user, profile);
        res.status(201).json({
            token,
            profile: {
                id: profile._id,
                username: user.username,
                displayName: profile.displayName,
                elo: profile.elo,
                isGuest: false,
                authProvider: 'pin',
            },
        });
    } catch (err) {
        console.error('Register error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// POST /api/auth/login — username + PIN login
router.post('/login', authLimiter, async (req, res) => {
    const rawUsername = String(req.body?.username || '').toLowerCase().trim();
    const pin = String(req.body?.pin || '').trim();

    if (!rawUsername || !pin) {
        return res.status(400).json({ message: 'Username and PIN are required.' });
    }
    try {
        const user = await User.findOne({ username: rawUsername });
        if (!user || !user.pinHash) {
            return res.status(401).json({ message: 'Invalid username or PIN.' });
        }
        const valid = await bcrypt.compare(pin, user.pinHash);
        if (!valid) {
            return res.status(401).json({ message: 'Invalid username or PIN.' });
        }
        let profile = await Profile.findOne({ userId: user._id, isDeleted: { $ne: true } });
        if (!profile) {
            profile = await Profile.create({ userId: user._id, displayName: user.username });
        }
        const token = makeToken(user, profile);
        res.json({
            token,
            profile: {
                id: profile._id,
                username: user.username,
                displayName: profile.displayName,
                elo: profile.elo ?? 1200,
                isGuest: Boolean(user.isGuest),
                authProvider: user.authProvider || 'pin',
            },
        });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// POST /api/auth/guest — instant 1-tap online guest session
router.post('/guest', authLimiter, async (req, res) => {
    try {
        let username;
        for (let i = 0; i < 10; i++) {
            username = generateUsername('guest_');
            const exists = await User.exists({ username });
            if (!exists) break;
        }
        const displayName = sanitizeDisplayName(
            req.body?.displayName,
            username.replace(/^guest_/, '').replace(/^\w/, (c) => c.toUpperCase())
        );

        const user = await User.create({
            username,
            pinHash: null,
            authProvider: 'guest',
            isGuest: true,
        });
        const profile = await Profile.create({
            userId: user._id,
            displayName,
        });
        const token = makeToken(user, profile);
        res.status(201).json({
            token,
            profile: {
                id: profile._id,
                username: user.username,
                displayName: profile.displayName,
                elo: profile.elo,
                isGuest: true,
                authProvider: 'guest',
            },
        });
    } catch (err) {
        console.error('Guest auth error:', err);
        res.status(500).json({ message: 'Could not start guest session.' });
    }
});

// POST /api/auth/google — verify Google ID token (Web GIS or Android Credential Manager)
router.post('/google', authLimiter, async (req, res) => {
    const idToken = String(req.body?.idToken || '').trim();
    const clientIds = getGoogleClientIds();
    if (clientIds.length === 0) {
        return res.status(503).json({ message: 'Google Sign-In is not configured on this server yet.' });
    }
    if (!idToken) {
        return res.status(400).json({ message: 'Missing Google ID token.' });
    }

    try {
        const ticket = await googleClient.verifyIdToken({
            idToken,
            audience: clientIds,
        });
        const payload = ticket.getPayload();
        if (!payload?.sub) {
            return res.status(401).json({ message: 'Invalid Google credentials.' });
        }

        const googleSub = payload.sub;
        const email = payload.email ? payload.email.toLowerCase().trim() : undefined;
        let user = await User.findOne({ googleSub });
        let profile = user ? await Profile.findOne({ userId: user._id, isDeleted: { $ne: true } }) : null;

        if (!user) {
            const baseName = (payload.given_name || payload.name || 'player')
                .toLowerCase()
                .replace(/[^a-z0-9]/g, '')
                .slice(0, 14) || 'player';
            let username = `${baseName}${Math.floor(100 + Math.random() * 900)}`;
            for (let i = 0; i < 10; i++) {
                const exists = await User.exists({ username });
                if (!exists) break;
                username = `${baseName}${Math.floor(1000 + Math.random() * 9000)}`;
            }
            user = await User.create({
                username,
                pinHash: null,
                authProvider: 'google',
                isGuest: false,
                googleSub,
                email,
            });
            const displayName = sanitizeDisplayName(payload.name || payload.given_name, username);
            profile = await Profile.create({ userId: user._id, displayName });
        } else if (!profile) {
            profile = await Profile.create({
                userId: user._id,
                displayName: sanitizeDisplayName(payload.name, user.username),
            });
        }

        const token = makeToken(user, profile);
        res.json({
            token,
            profile: {
                id: profile._id,
                username: user.username,
                displayName: profile.displayName,
                elo: profile.elo ?? 1200,
                isGuest: false,
                authProvider: 'google',
            },
        });
    } catch (err) {
        console.error('Google auth error:', err.message);
        res.status(401).json({ message: 'Google Sign-In verification failed.' });
    }
});

// GET /api/auth/me — current authenticated user profile & live PvP rank
router.get('/me', authenticateToken, async (req, res) => {
    try {
        const [user, profile] = await Promise.all([
            User.findById(req.user.userId).select('username authProvider isGuest createdAt').lean(),
            Profile.findById(req.user.baoProfileId).lean(),
        ]);
        if (!user || !profile || profile.isDeleted) {
            return res.status(404).json({ message: 'Account not found.' });
        }
        const higherRanked = await Profile.countDocuments({
            isBot: { $ne: true },
            isDeleted: { $ne: true },
            gamesPlayed: { $gt: 0 },
            elo: { $gt: profile.elo ?? 1200 },
        });
        res.json({
            id: profile._id,
            username: user.username,
            displayName: profile.displayName,
            authProvider: user.authProvider || 'pin',
            isGuest: Boolean(user.isGuest),
            elo: profile.elo ?? 1200,
            rank: (profile.gamesPlayed || 0) > 0 ? higherRanked + 1 : null,
            pvpRank: (profile.gamesPlayed || 0) > 0 ? higherRanked + 1 : null,
            pvpWins: profile.pvpWins || 0,
            pvpLosses: profile.pvpLosses || 0,
            pvpDraws: profile.pvpDraws || 0,
            pvpGamesPlayed: profile.pvpGamesPlayed || 0,
            aiWins: profile.aiWins || 0,
            aiLosses: profile.aiLosses || 0,
            wins: profile.wins || 0,
            losses: profile.losses || 0,
            gamesPlayed: profile.gamesPlayed || 0,
            currentStreak: profile.currentStreak || 0,
            bestStreak: profile.bestStreak || 0,
            preferredVariant: profile.preferredVariant || 'classic',
        });
    } catch (err) {
        console.error('Auth me error:', err);
        res.status(500).json({ message: 'Internal server error.' });
    }
});

// PATCH /api/auth/profile — update displayName or upgrade Guest -> Username+PIN
router.patch('/profile', authenticateToken, async (req, res) => {
    try {
        const [user, profile] = await Promise.all([
            User.findById(req.user.userId),
            Profile.findById(req.user.baoProfileId),
        ]);
        if (!user || !profile || profile.isDeleted) {
            return res.status(404).json({ message: 'Account not found.' });
        }

        if (req.body?.displayName !== undefined) {
            const clean = sanitizeDisplayName(req.body.displayName, '');
            if (!clean) {
                return res.status(400).json({ message: 'Display name must be 2–24 characters.' });
            }
            profile.displayName = clean;
        }
        if (req.body?.preferredVariant === 'classic' || req.body?.preferredVariant === 'kiswahili') {
            profile.preferredVariant = req.body.preferredVariant;
        }

        // Optional guest-to-registered upgrade
        if (user.isGuest && req.body?.username && req.body?.pin) {
            const nextUser = String(req.body.username).toLowerCase().trim();
            const pin = String(req.body.pin).trim();
            if (!/^[a-z0-9_.-]{3,24}$/.test(nextUser)) {
                return res.status(400).json({ message: 'Username must be 3–24 valid characters.' });
            }
            if (!/^\d{4,8}$/.test(pin)) {
                return res.status(400).json({ message: 'PIN must be 4–8 digits.' });
            }
            const taken = await User.exists({ username: nextUser, _id: { $ne: user._id } });
            if (taken) {
                return res.status(409).json({ message: 'Username is already taken.' });
            }
            user.username = nextUser;
            user.pinHash = await bcrypt.hash(pin, 10);
            user.authProvider = 'pin';
            user.isGuest = false;
            await user.save();
        }

        await profile.save();
        const token = makeToken(user, profile);
        res.json({
            token,
            profile: {
                id: profile._id,
                username: user.username,
                displayName: profile.displayName,
                elo: profile.elo ?? 1200,
                isGuest: Boolean(user.isGuest),
                authProvider: user.authProvider,
            },
        });
    } catch (err) {
        console.error('Update profile error:', err);
        res.status(500).json({ message: 'Could not update profile.' });
    }
});

// DELETE /api/auth/account — self-service permanent account deletion (Google Play policy compliance)
router.delete('/account', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.userId;
        const profileId = req.user.baoProfileId;

        // Cancel waiting rooms created by this player
        await Game.deleteMany({ player1Id: profileId, status: 'waiting' });

        // Forfeit any active PvP games cleanly
        const activeGames = await Game.find({
            status: 'active',
            $or: [{ player1Id: profileId }, { player2Id: profileId }],
        });
        for (const g of activeGames) {
            const winnerNum = g.player1Id.toString() === profileId ? 2 : 1;
            const finalState = {
                ...(g.gameState || {}),
                gameOver: true,
                winner: winnerNum,
                message: 'Opponent deleted their account.',
            };
            g.gameState = finalState;
            g.status = 'finished';
            g.finishReason = 'abandon';
            await g.save();
            await recordResult(g, finalState, 'abandon');
        }

        // Anonymize profile so historical match logs stay intact with zero PII
        await Profile.updateOne(
            { _id: profileId },
            { $set: { displayName: 'Deleted Player', userId: null, isDeleted: true } }
        );
        // Permanently remove credentials & email
        await User.deleteOne({ _id: userId });

        res.json({ deleted: true, message: 'Your account and credentials have been permanently deleted.' });
    } catch (err) {
        console.error('Delete account error:', err);
        res.status(500).json({ message: 'Could not delete account.' });
    }
});

module.exports = router;
