require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const compression = require('compression');
const helmet = require('helmet');
const cors = require('cors');
const { Server } = require('socket.io');

const { connectDB, mongoose } = require('./db');
const { createGame: createInitialState, makeMove, normalizeVariant } = require('./bao-engine');
const { getAiMove } = require('./ai');
const authenticateSocket = require('./middleware/socket-auth');
const Game = require('./models/Game');
const Profile = require('./models/Profile');
const {
    computeNextTurnDeadline,
    getTurnDurationMs,
    buildStateWithNames,
    recordResult,
} = require('./game-service');

const authRoutes = require('./routes/auth');
const gameRoutes = require('./routes/games');

const ALLOWED_EMOTES = Object.freeze({
    karibu: 'Karibu! 👋',
    mzuri: 'Mchezo mzuri! 🔥',
    pole: 'Pole! 😅',
    hongera: 'Hongera! 🏆',
    asante: 'Asante! 🙏',
    think: '🤔',
    clap: '👏',
    wow: '😮',
});

const RECONNECT_GRACE_MS = 60 * 1000;
const EMOTE_COOLDOWN_MS = 2500;
const VALID_TIME_CONTROLS = new Set(['untimed', 'blitz30', 'rapid60']);

function parseAllowedOrigins() {
    const raw = process.env.CLIENT_ORIGIN || '';
    const configured = raw.split(',').map((s) => s.trim()).filter(Boolean);
    return new Set([
        ...configured,
        'https://bao.mnembo.com',
        'https://ismizo-bao.hf.space',
        'capacitor://localhost',
        'ionic://localhost',
        'https://localhost',
        'http://localhost',
        'http://localhost:8080',
        'http://localhost:7860',
        'http://127.0.0.1:8080',
        'http://127.0.0.1:7860',
    ]);
}

function createServerApp() {
    const app = express();
    const server = http.createServer(app);
    const allowedOrigins = parseAllowedOrigins();
    const publicDir = path.join(__dirname, '../public');
    const canonicalHost = (process.env.CANONICAL_HOST || 'bao.mnembo.com').toLowerCase();
    const canonicalOrigin = (process.env.CANONICAL_ORIGIN || `https://${canonicalHost}`).replace(/\/+$/, '');

    const HTML_CANONICAL_REDIRECTS = Object.freeze({
        '/index.html': '/',
        '/how-to-play.html': '/how-to-play',
        '/bao-la-kiswahili.html': '/bao-la-kiswahili',
        '/sw-landing.html': '/sw',
        '/leaderboard.html': '/leaderboard',
        '/about.html': '/about',
        '/privacy.html': '/privacy',
        '/account-deletion.html': '/account-deletion',
    });

    const CLEAN_PAGE_ROUTES = Object.freeze({
        '/': 'index.html',
        '/how-to-play': 'how-to-play.html',
        '/bao-la-kiswahili': 'bao-la-kiswahili.html',
        '/sw': 'sw-landing.html',
        '/leaderboard': 'leaderboard.html',
        '/about': 'about.html',
        '/privacy': 'privacy.html',
        '/account-deletion': 'account-deletion.html',
    });

    function getRequestHost(req) {
        return String(req.hostname || '').toLowerCase();
    }

    function isNonCanonicalPreviewHost(req) {
        const host = getRequestHost(req);
        if (!host) return false;
        if (host === canonicalHost || host === 'localhost' || host === '127.0.0.1') return false;
        return true;
    }

    function fileLastMod(filename) {
        try {
            return fs.statSync(path.join(publicDir, filename)).mtime.toISOString().slice(0, 10);
        } catch {
            return new Date().toISOString().slice(0, 10);
        }
    }

    function sendHtmlPage(res, filename, { injectVerification = false } = {}) {
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        const fullPath = path.join(publicDir, filename);
        const verificationToken = injectVerification
            ? String(process.env.GOOGLE_SITE_VERIFICATION || '').trim()
            : '';
        if (verificationToken && /^[A-Za-z0-9_-]{8,128}$/.test(verificationToken)) {
            const html = fs.readFileSync(fullPath, 'utf8').replace(
                '</head>',
                `    <meta name="google-site-verification" content="${verificationToken}">\n</head>`
            );
            return res.type('text/html; charset=utf-8').send(html);
        }
        return res.sendFile(fullPath);
    }

    app.set('trust proxy', 1);
    app.use(compression());

    const corsOriginCheck = (origin, callback) => {
        if (!origin || allowedOrigins.has(origin) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
            return callback(null, true);
        }
        // Allow same-host deployments (e.g. Cloud Run *.run.app preview URLs)
        if (/^https:\/\/[a-z0-9-]+\.a\.run\.app$/i.test(origin)) {
            return callback(null, true);
        }
        return callback(null, false);
    };

    const io = new Server(server, {
        cors: {
            origin: corsOriginCheck,
            methods: ['GET', 'POST'],
            credentials: true,
        },
        pingTimeout: 25000,
        pingInterval: 10000,
    });

    // --- Security & Middleware ---
    app.use(helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'", "'wasm-unsafe-eval'", 'https://accounts.google.com/gsi/client'],
                scriptSrcAttr: ["'none'"],
                styleSrc: ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/style'],
                imgSrc: ["'self'", 'data:', 'blob:', 'https://*.googleusercontent.com'],
                connectSrc: ["'self'", 'blob:', 'data:', 'wss:', 'ws:', 'https://bao.mnembo.com', 'https://accounts.google.com'],
                frameSrc: ["'self'", 'https://accounts.google.com'],
                workerSrc: ["'self'", 'blob:'],
                fontSrc: ["'self'", 'data:'],
                objectSrc: ["'none'"],
                baseUri: ["'self'"],
            },
        },
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
        crossOriginEmbedderPolicy: false,
        crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    }));

    // Prevent indexing of preview hosts (*.a.run.app, *.hf.space), APIs, and temporary invite links
    app.use((req, res, next) => {
        if (isNonCanonicalPreviewHost(req) || req.path.startsWith('/api/') || req.path.startsWith('/invite/')) {
            res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        }
        next();
    });

    // Canonicalize duplicate .html URLs and trailing slashes via 301 before static middleware
    app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        const qsIndex = req.url.indexOf('?');
        const qs = qsIndex >= 0 ? req.url.slice(qsIndex) : '';

        if (Object.prototype.hasOwnProperty.call(HTML_CANONICAL_REDIRECTS, req.path)) {
            return res.redirect(301, `${HTML_CANONICAL_REDIRECTS[req.path]}${qs}`);
        }
        if (req.path.length > 1 && req.path.endsWith('/')) {
            const trimmed = req.path.slice(0, -1);
            if (Object.prototype.hasOwnProperty.call(CLEAN_PAGE_ROUTES, trimmed)) {
                return res.redirect(301, `${trimmed}${qs}`);
            }
        }
        return next();
    });

    app.use(cors({
        origin: corsOriginCheck,
        methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
        credentials: true,
    }));

    app.use(express.json({ limit: '64kb' }));

    // Static assets (long-lived caching for versioned media/vendor assets; index:false so HTML routes control headers)
    app.use('/shared', express.static(path.join(__dirname, '../shared'), { maxAge: '1h' }));
    app.use('/vendor', express.static(path.join(publicDir, 'vendor'), { maxAge: '7d' }));
    app.use('/assets', express.static(path.join(publicDir, 'assets'), { maxAge: '7d' }));
    app.use('/icons', express.static(path.join(publicDir, 'icons'), { maxAge: '7d' }));
    app.use('/images', express.static(path.join(publicDir, 'images'), { maxAge: '7d' }));
    app.use(express.static(publicDir, { index: false, maxAge: '1h' }));

    // --- Runtime Multiplayer State ---
    const moveLocks = new Map();           // gameId -> Promise chain
    const turnTimers = new Map();          // gameId -> Timeout
    const disconnectTimers = new Map();    // `${gameId}:${profileId}` -> { timeout, deadline }
    const roomSockets = new Map();         // gameId -> Map<profileId, Set<socketId>>
    const pendingDraws = new Map();        // gameId -> offeringProfileId
    const pendingRematches = new Map();    // gameId -> Set<profileId>
    const matchQueue = [];                 // Array<{ socketId, profileId, displayName, elo, variant, timeControl, joinedAt }>
    const lastEmoteAt = new Map();         // profileId -> timestamp

    function runWithGameLock(gameId, fn) {
        const prev = moveLocks.get(gameId) || Promise.resolve();
        const next = prev.then(fn, fn);
        moveLocks.set(gameId, next);
        next.finally(() => {
            if (moveLocks.get(gameId) === next) moveLocks.delete(gameId);
        });
        return next;
    }

    function clearTurnTimeout(gameId) {
        const t = turnTimers.get(gameId);
        if (t) {
            clearTimeout(t);
            turnTimers.delete(gameId);
        }
    }

    function clearDisconnectTimer(gameId, profileId) {
        const key = `${gameId}:${profileId}`;
        const entry = disconnectTimers.get(key);
        if (entry) {
            clearTimeout(entry.timeout);
            disconnectTimers.delete(key);
        }
    }

    function clearAllGameTimers(gameId) {
        clearTurnTimeout(gameId);
        for (const [key, entry] of disconnectTimers.entries()) {
            if (key.startsWith(`${gameId}:`)) {
                clearTimeout(entry.timeout);
                disconnectTimers.delete(key);
            }
        }
        pendingDraws.delete(gameId);
    }

    function scheduleTurnTimeout(gameDoc) {
        const gameId = gameDoc._id.toString();
        clearTurnTimeout(gameId);
        if (gameDoc.status !== 'active' || gameDoc.vsAi || !gameDoc.turnDeadline) return;

        const delay = Math.max(500, new Date(gameDoc.turnDeadline).getTime() - Date.now());
        const expectedMoveNum = gameDoc.moveNumber || 0;

        const timeout = setTimeout(() => {
            turnTimers.delete(gameId);
            runWithGameLock(gameId, async () => {
                try {
                    const fresh = await Game.findById(gameId);
                    if (!fresh || fresh.status !== 'active') return;
                    if ((fresh.moveNumber || 0) !== expectedMoveNum) return;

                    const timedOutPlayer = fresh.gameState?.currentPlayer || 1;
                    const winner = timedOutPlayer === 1 ? 2 : 1;
                    const finalState = {
                        ...fresh.gameState,
                        gameOver: true,
                        winner,
                        message: `Player ${timedOutPlayer} ran out of time. Player ${winner} wins!`,
                    };
                    fresh.gameState = finalState;
                    fresh.status = 'finished';
                    fresh.finishReason = 'timeout';
                    fresh.turnDeadline = null;
                    await fresh.save();

                    clearAllGameTimers(gameId);
                    const { eloSummary } = await recordResult(fresh, finalState, 'timeout');
                    const hydrated = await buildStateWithNames(fresh, finalState);
                    io.to(gameId).emit('game_over', {
                        finalState: hydrated,
                        reason: 'timeout',
                        eloSummary,
                    });
                    io.to(gameId).emit('game_state_update', hydrated);
                    io.to('lobby').emit('lobby_update');
                } catch (err) {
                    console.error('Turn timeout error:', err);
                }
            });
        }, delay);

        turnTimers.set(gameId, timeout);
    }

    function getRoomPresence(gameId, gameDoc) {
        const map = roomSockets.get(gameId);
        const p1Id = gameDoc.player1Id?.toString();
        const p2Id = gameDoc.player2Id?.toString();
        return {
            player1Online: Boolean(p1Id && map?.get(p1Id)?.size > 0),
            player2Online: gameDoc.vsAi ? true : Boolean(p2Id && map?.get(p2Id)?.size > 0),
        };
    }

    // --- Quick Matchmaking Pairer ---
    async function tryPairQueue() {
        const now = Date.now();
        for (let i = 0; i < matchQueue.length; i++) {
            const a = matchQueue[i];
            const waitSec = (now - a.joinedAt) / 1000;
            const maxDiff = waitSec > 25 ? Infinity : 150 + Math.floor(waitSec / 10) * 150;

            for (let j = i + 1; j < matchQueue.length; j++) {
                const b = matchQueue[j];
                if (a.profileId === b.profileId) continue;
                if (a.variant !== b.variant || a.timeControl !== b.timeControl) continue;
                if (Math.abs(a.elo - b.elo) > maxDiff) continue;

                // Remove both from queue
                matchQueue.splice(j, 1);
                matchQueue.splice(i, 1);

                try {
                    const initialState = createInitialState(a.variant);
                    const turnDeadline = computeNextTurnDeadline(a.timeControl);
                    const game = await Game.create({
                        player1Id: a.profileId,
                        player2Id: b.profileId,
                        gameState: initialState,
                        status: 'active',
                        variant: a.variant,
                        timeControl: a.timeControl,
                        turnDeadline,
                        moveNumber: 0,
                        vsAi: false,
                        isPrivate: false,
                    });

                    scheduleTurnTimeout(game);
                    const gameId = game._id.toString();
                    io.to(a.socketId).emit('match_found', { gameId, variant: a.variant, timeControl: a.timeControl, opponentName: b.displayName, opponentElo: b.elo });
                    io.to(b.socketId).emit('match_found', { gameId, variant: a.variant, timeControl: a.timeControl, opponentName: a.displayName, opponentElo: a.elo });
                    io.to('lobby').emit('lobby_update');
                } catch (err) {
                    console.error('Matchmaking create error:', err);
                }
                return tryPairQueue();
            }
        }
    }

    const queueInterval = setInterval(() => {
        if (matchQueue.length >= 2) tryPairQueue();
    }, 3000);
    queueInterval.unref();

    app.set('io', io);
    app.set('gameRuntime', { scheduleTurnTimeout, clearAllGameTimers });

    // --- API Routes ---
    app.use('/api/auth', authRoutes);
    app.use('/api/games', gameRoutes);

    // Health check (Cloud Run & Dash)
    app.get('/api/health', (_req, res) => {
        const state = mongoose.connection.readyState;
        if (state === 1) {
            res.json({ status: 'ok', version: '2.2.0', message: 'Server and DB are running.' });
        } else {
            res.status(503).json({ status: 'error', message: 'Database not connected.', state });
        }
    });

    // Android App Links Digital Asset Links (Play Store deep linking for /invite/:code)
    app.get('/.well-known/assetlinks.json', (_req, res) => {
        const pkg = process.env.ANDROID_APP_PACKAGE || 'com.mnembo.bao';
        const rawCerts = process.env.ANDROID_CERT_SHA256 || '';
        const fingerprints = rawCerts.split(',').map((s) => s.trim()).filter(Boolean);
        res.type('application/json').json([
            {
                relation: ['delegate_permission/common.handle_all_urls'],
                target: {
                    namespace: 'android_app',
                    package_name: pkg,
                    sha256_cert_fingerprints: fingerprints,
                },
            },
        ]);
    });

    // Optional Google Search Console HTML file verification hook
    const verificationFile = String(process.env.GOOGLE_SITE_VERIFICATION_FILE || '').trim();
    if (verificationFile && /^google[a-f0-9]{8,64}\.html$/i.test(verificationFile)) {
        app.get(`/${verificationFile}`, (_req, res) => {
            res.type('text/html; charset=utf-8').send(`google-site-verification: ${verificationFile}`);
        });
    }

    // Dynamic robots.txt — disallows crawling on preview hosts (*.a.run.app, *.hf.space)
    app.get('/robots.txt', (req, res) => {
        res.type('text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        if (isNonCanonicalPreviewHost(req)) {
            return res.send('User-agent: *\nDisallow: /\n');
        }
        return res.send([
            'User-agent: *',
            'Allow: /',
            'Disallow: /api/',
            'Disallow: /invite/',
            'Disallow: /socket.io/',
            '',
            `Sitemap: ${canonicalOrigin}/sitemap.xml`,
            '',
        ].join('\n'));
    });

    // Dynamic XML sitemap with hreflang alternates between English (/) and Swahili (/sw)
    app.get('/sitemap.xml', (_req, res) => {
        const homeLinks = [
            `    <xhtml:link rel="alternate" hreflang="en" href="${canonicalOrigin}/"/>`,
            `    <xhtml:link rel="alternate" hreflang="sw" href="${canonicalOrigin}/sw"/>`,
            `    <xhtml:link rel="alternate" hreflang="x-default" href="${canonicalOrigin}/"/>`,
        ].join('\n');

        const urls = [
            { loc: `${canonicalOrigin}/`, lastmod: fileLastMod('index.html'), changefreq: 'weekly', priority: '1.0', extra: homeLinks },
            { loc: `${canonicalOrigin}/bao-la-kiswahili`, lastmod: fileLastMod('bao-la-kiswahili.html'), changefreq: 'monthly', priority: '0.9' },
            { loc: `${canonicalOrigin}/how-to-play`, lastmod: fileLastMod('how-to-play.html'), changefreq: 'monthly', priority: '0.9' },
            { loc: `${canonicalOrigin}/sw`, lastmod: fileLastMod('sw-landing.html'), changefreq: 'monthly', priority: '0.9', extra: homeLinks },
            { loc: `${canonicalOrigin}/leaderboard`, lastmod: fileLastMod('leaderboard.html'), changefreq: 'daily', priority: '0.7' },
            { loc: `${canonicalOrigin}/about`, lastmod: fileLastMod('about.html'), changefreq: 'monthly', priority: '0.6' },
            { loc: `${canonicalOrigin}/privacy`, lastmod: fileLastMod('privacy.html'), changefreq: 'yearly', priority: '0.3' },
        ];

        const xml = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
            ...urls.map((u) => [
                '  <url>',
                `    <loc>${u.loc}</loc>`,
                `    <lastmod>${u.lastmod}</lastmod>`,
                `    <changefreq>${u.changefreq}</changefreq>`,
                `    <priority>${u.priority}</priority>`,
                ...(u.extra ? [u.extra] : []),
                '  </url>',
            ].join('\n')),
            '</urlset>',
            '',
        ].join('\n');

        res.type('application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.send(xml);
    });

    // Dedicated web pages & invite redirect
    app.get('/how-to-play', (_req, res) => sendHtmlPage(res, 'how-to-play.html'));
    app.get('/bao-la-kiswahili', (_req, res) => sendHtmlPage(res, 'bao-la-kiswahili.html'));
    app.get('/sw', (_req, res) => sendHtmlPage(res, 'sw-landing.html'));
    app.get('/leaderboard', (_req, res) => sendHtmlPage(res, 'leaderboard.html'));
    app.get('/about', (_req, res) => sendHtmlPage(res, 'about.html'));
    app.get('/privacy', (_req, res) => sendHtmlPage(res, 'privacy.html'));
    app.get('/account-deletion', (_req, res) => sendHtmlPage(res, 'account-deletion.html'));
    app.get('/invite/:code', (req, res) => {
        const cleanCode = encodeURIComponent(String(req.params.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12));
        res.redirect(`/?invite=${cleanCode}`);
    });
    app.get('/', (_req, res) => sendHtmlPage(res, 'index.html', { injectVerification: true }));

    // Catch-all 404 (real HTTP 404 — prevents soft-404s)
    app.use((req, res) => {
        if (req.path.startsWith('/api/')) {
            return res.status(404).json({ message: 'Not found.' });
        }
        if (req.method === 'GET' || req.method === 'HEAD') {
            res.status(404);
            res.setHeader('Cache-Control', 'no-cache');
            return res.sendFile(path.join(publicDir, '404.html'));
        }
        return res.status(404).end();
    });

    // --- Socket.IO Real-Time Layer ---
    io.use(authenticateSocket);

    io.on('connection', (socket) => {
        const profileId = socket.user.baoProfileId;
        const displayName = socket.user.displayName || 'Player';
        const joinedGames = new Set();

        // ---- LOBBY PRESENCE ----
        socket.on('lobby_join', () => socket.join('lobby'));
        socket.on('lobby_leave', () => socket.leave('lobby'));

        // ---- QUICK MATCH QUEUE ----
        socket.on('queue_join', async ({ variant, timeControl } = {}) => {
            try {
                // Remove any prior queue entry for this profile
                for (let i = matchQueue.length - 1; i >= 0; i--) {
                    if (matchQueue[i].profileId === profileId) matchQueue.splice(i, 1);
                }
                const prof = await Profile.findById(profileId).select('displayName elo').lean();
                const entry = {
                    socketId: socket.id,
                    profileId,
                    displayName: prof?.displayName || displayName,
                    elo: prof?.elo ?? 1200,
                    variant: normalizeVariant(variant),
                    timeControl: VALID_TIME_CONTROLS.has(timeControl) ? timeControl : 'rapid60',
                    joinedAt: Date.now(),
                };
                matchQueue.push(entry);
                socket.emit('queue_status', { queued: true, variant: entry.variant, timeControl: entry.timeControl });
                await tryPairQueue();
            } catch (err) {
                console.error('queue_join error:', err);
                socket.emit('error', { message: 'Could not join matchmaking queue.' });
            }
        });

        socket.on('queue_leave', () => {
            for (let i = matchQueue.length - 1; i >= 0; i--) {
                if (matchQueue[i].profileId === profileId) matchQueue.splice(i, 1);
            }
            socket.emit('queue_status', { queued: false });
        });

        // ---- JOIN GAME ROOM ----
        socket.on('join_game', async ({ gameId } = {}) => {
            if (!gameId) return;
            try {
                const game = await Game.findById(gameId);
                if (!game) {
                    socket.emit('error', { message: 'Game not found.' });
                    return;
                }

                socket.join(gameId);
                joinedGames.add(gameId);

                if (!roomSockets.has(gameId)) roomSockets.set(gameId, new Map());
                const members = roomSockets.get(gameId);
                if (!members.has(profileId)) members.set(profileId, new Set());
                members.get(profileId).add(socket.id);

                // Cancel any pending disconnect grace timer for this player
                clearDisconnectTimer(gameId, profileId);

                const state = await buildStateWithNames(game);
                socket.emit('game_state_update', state);
                io.to(gameId).emit('room_presence', {
                    gameId,
                    ...getRoomPresence(gameId, game),
                });

                if (game.status === 'active' && game.turnDeadline && !turnTimers.has(gameId)) {
                    scheduleTurnTimeout(game);
                }
            } catch (err) {
                console.error('join_game error:', err);
                socket.emit('error', { message: 'Failed to join game.' });
            }
        });

        // ---- LEAVE GAME ROOM ----
        socket.on('leave_game', ({ gameId } = {}) => {
            if (!gameId) return;
            socket.leave(gameId);
            joinedGames.delete(gameId);
            const members = roomSockets.get(gameId);
            if (members?.has(profileId)) {
                members.get(profileId).delete(socket.id);
                if (members.get(profileId).size === 0) members.delete(profileId);
                if (members.size === 0) roomSockets.delete(gameId);
            }
        });

        // ---- MAKE MOVE (Strict Auth + Per-Game Lock + MoveNumber Idempotency) ----
        socket.on('make_move', ({ gameId, move, expectedMoveNumber } = {}) => {
            if (!gameId || !move) return;
            runWithGameLock(gameId, async () => {
                try {
                    const game = await Game.findById(gameId);
                    if (!game) {
                        socket.emit('error', { message: 'Game not found.' });
                        return;
                    }
                    if (game.status !== 'active') {
                        socket.emit('error', { message: 'Game is not active.' });
                        return;
                    }

                    // Strict participant authorization (fixes unauthorized Player 2 vulnerability!)
                    const p1Id = game.player1Id.toString();
                    const p2Id = game.player2Id ? game.player2Id.toString() : null;
                    let playerNumber = null;
                    if (profileId === p1Id) playerNumber = 1;
                    else if (!game.vsAi && p2Id && profileId === p2Id) playerNumber = 2;

                    if (playerNumber === null) {
                        socket.emit('error', { message: 'You are not a player in this game.' });
                        return;
                    }

                    if (expectedMoveNumber !== undefined && expectedMoveNumber !== (game.moveNumber || 0)) {
                        // Duplicate / stale tap — silently re-sync current state
                        const synced = await buildStateWithNames(game);
                        socket.emit('game_state_update', synced);
                        return;
                    }

                    const gameState = game.gameState;
                    if (gameState.currentPlayer !== playerNumber) {
                        socket.emit('error', { message: "It's not your turn." });
                        return;
                    }

                    // Any pending draw offer is cleared when a move is made
                    pendingDraws.delete(gameId);

                    const result = makeMove(gameState, move);
                    if (!result.ok) {
                        socket.emit('error', { message: result.error || 'Invalid move.' });
                        return;
                    }

                    const { finalState, moveSequence } = result;
                    game.gameState = finalState;
                    game.moveNumber = (game.moveNumber || 0) + 1;
                    if (finalState.gameOver) {
                        game.status = 'finished';
                        game.finishReason = 'normal';
                        game.turnDeadline = null;
                    } else {
                        game.turnDeadline = game.vsAi ? null : computeNextTurnDeadline(game.timeControl);
                    }
                    await game.save();

                    const stateWithNames = await buildStateWithNames(game, finalState);
                    let eloSummary = null;
                    if (finalState.gameOver && finalState.winner) {
                        clearAllGameTimers(gameId);
                        const rec = await recordResult(game, finalState, 'normal');
                        eloSummary = rec.eloSummary;
                    } else {
                        scheduleTurnTimeout(game);
                    }

                    io.to(gameId).emit('game_state_update', {
                        finalState: stateWithNames,
                        moveSequence,
                        eloSummary,
                    });

                    if (finalState.gameOver && finalState.winner) {
                        io.to(gameId).emit('game_over', { finalState: stateWithNames, reason: 'normal', eloSummary });
                        io.to('lobby').emit('lobby_update');
                        return;
                    }

                    // Server-side AI turn (for legacy online vs-AI games)
                    if (game.vsAi && !finalState.gameOver && finalState.currentPlayer === 2) {
                        setTimeout(() => {
                            runWithGameLock(gameId, async () => {
                                try {
                                    const freshGame = await Game.findById(gameId);
                                    if (!freshGame || freshGame.status !== 'active') return;
                                    if (freshGame.gameState.currentPlayer !== 2) return;

                                    const aiMove = getAiMove(freshGame.gameState, 2, freshGame.aiDifficulty || 'medium');
                                    const aiRes = makeMove(freshGame.gameState, aiMove);
                                    if (!aiRes.ok) return;

                                    freshGame.gameState = aiRes.finalState;
                                    freshGame.moveNumber = (freshGame.moveNumber || 0) + 1;
                                    if (aiRes.finalState.gameOver) {
                                        freshGame.status = 'finished';
                                        freshGame.finishReason = 'normal';
                                    }
                                    await freshGame.save();

                                    const aiHydrated = await buildStateWithNames(freshGame, aiRes.finalState);
                                    let aiElo = null;
                                    if (aiRes.finalState.gameOver && aiRes.finalState.winner) {
                                        const rec = await recordResult(freshGame, aiRes.finalState, 'normal');
                                        aiElo = rec.eloSummary;
                                    }
                                    io.to(gameId).emit('game_state_update', {
                                        finalState: aiHydrated,
                                        moveSequence: aiRes.moveSequence,
                                        eloSummary: aiElo,
                                    });
                                    if (aiRes.finalState.gameOver) {
                                        io.to(gameId).emit('game_over', { finalState: aiHydrated, reason: 'normal', eloSummary: aiElo });
                                    }
                                } catch (aiErr) {
                                    console.error('AI move error:', aiErr);
                                }
                            });
                        }, 700);
                    }
                } catch (err) {
                    console.error('make_move error:', err);
                    socket.emit('error', { message: 'Could not process move.' });
                }
            });
        });

        // ---- RESIGN GAME ----
        socket.on('resign_game', ({ gameId } = {}) => {
            if (!gameId) return;
            runWithGameLock(gameId, async () => {
                try {
                    const game = await Game.findById(gameId);
                    if (!game || game.status !== 'active') return;
                    const p1Id = game.player1Id.toString();
                    const p2Id = game.player2Id ? game.player2Id.toString() : null;
                    if (profileId !== p1Id && profileId !== p2Id) return;

                    const winner = profileId === p1Id ? 2 : 1;
                    const finalState = {
                        ...game.gameState,
                        gameOver: true,
                        winner,
                        message: `${displayName} resigned. Player ${winner} wins!`,
                    };
                    game.gameState = finalState;
                    game.status = 'finished';
                    game.finishReason = 'resign';
                    game.turnDeadline = null;
                    await game.save();

                    clearAllGameTimers(gameId);
                    const { eloSummary } = await recordResult(game, finalState, 'resign');
                    const hydrated = await buildStateWithNames(game, finalState);
                    io.to(gameId).emit('game_over', { finalState: hydrated, reason: 'resign', eloSummary });
                    io.to(gameId).emit('game_state_update', hydrated);
                    io.to('lobby').emit('lobby_update');
                } catch (err) {
                    console.error('resign_game error:', err);
                }
            });
        });

        // ---- DRAW OFFER & RESPONSE ----
        socket.on('offer_draw', async ({ gameId } = {}) => {
            if (!gameId) return;
            const game = await Game.findById(gameId).lean();
            if (!game || game.status !== 'active' || game.vsAi) return;
            const p1Id = game.player1Id.toString();
            const p2Id = game.player2Id?.toString();
            if (profileId !== p1Id && profileId !== p2Id) return;

            pendingDraws.set(gameId, profileId);
            socket.to(gameId).emit('draw_offered', { gameId, fromProfileId: profileId, fromName: displayName });
        });

        socket.on('respond_draw', ({ gameId, accept } = {}) => {
            if (!gameId) return;
            runWithGameLock(gameId, async () => {
                const offerer = pendingDraws.get(gameId);
                if (!offerer || offerer === profileId) return;
                pendingDraws.delete(gameId);

                if (!accept) {
                    io.to(gameId).emit('draw_declined', { gameId, byName: displayName });
                    return;
                }

                const game = await Game.findById(gameId);
                if (!game || game.status !== 'active') return;
                const finalState = {
                    ...game.gameState,
                    gameOver: true,
                    winner: null,
                    message: 'Match ended in a draw by mutual agreement.',
                };
                game.gameState = finalState;
                game.status = 'finished';
                game.finishReason = 'draw';
                game.turnDeadline = null;
                await game.save();

                clearAllGameTimers(gameId);
                const { eloSummary } = await recordResult(game, finalState, 'draw');
                const hydrated = await buildStateWithNames(game, finalState);
                io.to(gameId).emit('game_over', { finalState: hydrated, reason: 'draw', eloSummary });
                io.to(gameId).emit('game_state_update', hydrated);
                io.to('lobby').emit('lobby_update');
            });
        });

        // ---- 1-TAP REMATCH ----
        socket.on('request_rematch', ({ gameId } = {}) => {
            if (!gameId) return;
            runWithGameLock(gameId, async () => {
                try {
                    const game = await Game.findById(gameId);
                    if (!game || game.status !== 'finished' || game.vsAi) return;
                    const p1Id = game.player1Id.toString();
                    const p2Id = game.player2Id?.toString();
                    if (profileId !== p1Id && profileId !== p2Id) return;

                    if (game.rematchGameId) {
                        io.to(gameId).emit('rematch_started', { newGameId: game.rematchGameId.toString() });
                        return;
                    }

                    if (!pendingRematches.has(gameId)) pendingRematches.set(gameId, new Set());
                    const set = pendingRematches.get(gameId);
                    set.add(profileId);

                    if (set.size < 2) {
                        socket.to(gameId).emit('rematch_requested', { gameId, fromName: displayName });
                        return;
                    }

                    pendingRematches.delete(gameId);
                    // Swap P1/P2 for fair first move on rematch!
                    const initialState = createInitialState(game.variant || 'classic');
                    const turnDeadline = computeNextTurnDeadline(game.timeControl || 'untimed');
                    const rematch = await Game.create({
                        player1Id: game.player2Id,
                        player2Id: game.player1Id,
                        gameState: initialState,
                        status: 'active',
                        variant: game.variant || 'classic',
                        timeControl: game.timeControl || 'untimed',
                        turnDeadline,
                        moveNumber: 0,
                        vsAi: false,
                        isPrivate: game.isPrivate,
                    });
                    game.rematchGameId = rematch._id;
                    await game.save();
                    scheduleTurnTimeout(rematch);
                    io.to(gameId).emit('rematch_started', { newGameId: rematch._id.toString() });
                } catch (err) {
                    console.error('request_rematch error:', err);
                }
            });
        });

        // ---- SAFE QUICK EMOTES (Allowlisted, Rate-Limited) ----
        socket.on('send_emote', ({ gameId, emoteId } = {}) => {
            if (!gameId || !ALLOWED_EMOTES[emoteId]) return;
            const now = Date.now();
            if (now - (lastEmoteAt.get(profileId) || 0) < EMOTE_COOLDOWN_MS) return;
            lastEmoteAt.set(profileId, now);
            io.to(gameId).emit('emote_received', {
                gameId,
                fromProfileId: profileId,
                fromName: displayName,
                emoteId,
                text: ALLOWED_EMOTES[emoteId],
            });
        });

        // ---- DISCONNECT + 60s RECONNECT GRACE ----
        socket.on('disconnect', async () => {
            // Remove from matchmaking queue
            for (let i = matchQueue.length - 1; i >= 0; i--) {
                if (matchQueue[i].socketId === socket.id) matchQueue.splice(i, 1);
            }

            for (const gameId of joinedGames) {
                const members = roomSockets.get(gameId);
                if (members?.has(profileId)) {
                    members.get(profileId).delete(socket.id);
                    if (members.get(profileId).size === 0) members.delete(profileId);
                }
                const stillConnected = Boolean(members?.get(profileId)?.size > 0);
                if (stillConnected) continue;

                try {
                    const game = await Game.findById(gameId);
                    if (!game || game.status !== 'active' || game.vsAi) continue;
                    const p1Id = game.player1Id.toString();
                    const p2Id = game.player2Id?.toString();
                    if (profileId !== p1Id && profileId !== p2Id) continue;

                    const graceDeadline = Date.now() + RECONNECT_GRACE_MS;
                    io.to(gameId).emit('room_presence', {
                        gameId,
                        ...getRoomPresence(gameId, game),
                        reconnectingProfileId: profileId,
                        graceDeadline,
                    });

                    clearDisconnectTimer(gameId, profileId);
                    const timeout = setTimeout(() => {
                        disconnectTimers.delete(`${gameId}:${profileId}`);
                        runWithGameLock(gameId, async () => {
                            try {
                                const stillOffline = !(roomSockets.get(gameId)?.get(profileId)?.size > 0);
                                if (!stillOffline) return;
                                const fresh = await Game.findById(gameId);
                                if (!fresh || fresh.status !== 'active') return;
                                const winner = profileId === fresh.player1Id.toString() ? 2 : 1;
                                const finalState = {
                                    ...fresh.gameState,
                                    gameOver: true,
                                    winner,
                                    message: `Opponent disconnected. Player ${winner} wins!`,
                                };
                                fresh.gameState = finalState;
                                fresh.status = 'finished';
                                fresh.finishReason = 'abandon';
                                fresh.turnDeadline = null;
                                await fresh.save();

                                clearAllGameTimers(gameId);
                                const { eloSummary } = await recordResult(fresh, finalState, 'abandon');
                                const hydrated = await buildStateWithNames(fresh, finalState);
                                io.to(gameId).emit('game_over', { finalState: hydrated, reason: 'abandon', eloSummary });
                                io.to(gameId).emit('game_state_update', hydrated);
                                io.to('lobby').emit('lobby_update');
                            } catch (err) {
                                console.error('Disconnect abandonment error:', err);
                            }
                        });
                    }, RECONNECT_GRACE_MS);

                    disconnectTimers.set(`${gameId}:${profileId}`, { timeout, deadline: graceDeadline });
                } catch {
                    // Non-fatal
                }
            }
        });
    });

    return {
        app,
        server,
        io,
        cleanup: () => {
            clearInterval(queueInterval);
            for (const t of turnTimers.values()) clearTimeout(t);
            for (const d of disconnectTimers.values()) clearTimeout(d.timeout);
            turnTimers.clear();
            disconnectTimers.clear();
        },
    };
}

if (require.main === module) {
    const PORT = parseInt(process.env.PORT || '8080', 10);
    const { server } = createServerApp();
    connectDB()
        .then(() => {
            server.listen(PORT, '0.0.0.0', () => {
                console.log(`Bao server listening on http://localhost:${PORT}`);
            });
        })
        .catch(() => {
            process.exit(1);
        });
}

module.exports = { createServerApp, ALLOWED_EMOTES, getTurnDurationMs };
