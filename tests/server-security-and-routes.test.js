const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const serverRequire = createRequire(path.resolve(__dirname, '../server/package.json'));
const jwt = serverRequire('jsonwebtoken');
const { io: ioClient } = require('socket.io-client');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-automated-bao-tests';
process.env.ANDROID_APP_PACKAGE = 'com.mnembo.bao';
process.env.ANDROID_CERT_SHA256 = 'AA:BB:CC:DD';

const { createServerApp } = require('../server/index');
const Game = require('../server/models/Game');
const Profile = require('../server/models/Profile');

let instance;
let baseUrl;

test.before(async () => {
    instance = createServerApp();
    await new Promise((resolve) => {
        instance.server.listen(0, '127.0.0.1', resolve);
    });
    const addr = instance.server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
    instance.cleanup();
    await new Promise((resolve) => instance.io.close(resolve));
});

test('Server: serves static assets, shared engine, privacy policy, account deletion, and assetlinks.json', async () => {
    const [home, shared, privacy, deletion, assetlinks, authCfg] = await Promise.all([
        fetch(`${baseUrl}/`),
        fetch(`${baseUrl}/shared/bao-engine.js`),
        fetch(`${baseUrl}/privacy`),
        fetch(`${baseUrl}/account-deletion`),
        fetch(`${baseUrl}/.well-known/assetlinks.json`),
        fetch(`${baseUrl}/api/auth/config`),
    ]);

    assert.equal(home.status, 200);
    assert.ok(home.headers.get('content-security-policy'), 'Helmet CSP header must be present');
    assert.equal(shared.status, 200);
    assert.equal(privacy.status, 200);
    assert.equal(deletion.status, 200);

    assert.equal(assetlinks.status, 200);
    const links = await assetlinks.json();
    assert.equal(links[0].target.package_name, 'com.mnembo.bao');
    assert.deepEqual(links[0].target.sha256_cert_fingerprints, ['AA:BB:CC:DD']);

    assert.equal(authCfg.status, 200);
    const cfg = await authCfg.json();
    assert.equal(typeof cfg.googleSignInEnabled, 'boolean');
});

test('Server: /invite/:code redirects safely without XSS injection', async () => {
    const res = await fetch(`${baseUrl}/invite/ab12<script>`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    const loc = res.headers.get('location');
    assert.equal(loc, '/?invite=AB12SCRIPT');
});

test('Server Socket.IO: rejects unauthorized 3rd-party make_move (regression fix for old line 130 bug)', async () => {
    // Stub Game.findById in memory so test never touches production MongoDB
    const origFindById = Game.findById;
    const origProfFindById = Profile.findById;

    const fakeGame = {
        _id: '507f1f77bcf86cd799439011',
        player1Id: '507f1f77bcf86cd799439001',
        player2Id: '507f1f77bcf86cd799439002',
        status: 'active',
        vsAi: false,
        variant: 'classic',
        moveNumber: 0,
        gameState: {
            variant: 'classic',
            board: Array(32).fill(2),
            currentPlayer: 2,
            phase: 'mtaji',
            gameOver: false,
        },
        save: async () => {},
    };
    Game.findById = async () => fakeGame;
    Profile.findById = () => ({ select: () => ({ lean: async () => ({ displayName: 'Tester', elo: 1200 }) }) });

    try {
        const intruderToken = jwt.sign(
            { userId: 'u999', baoProfileId: '507f1f77bcf86cd799439099', displayName: 'Intruder' },
            process.env.JWT_SECRET
        );

        const socket = ioClient(baseUrl, {
            auth: { token: intruderToken },
            transports: ['websocket'],
            reconnection: false,
        });

        const errMsg = await new Promise((resolve, reject) => {
            const t = setTimeout(() => reject(new Error('Timed out waiting for socket error')), 4000);
            socket.on('connect', () => {
                socket.emit('make_move', { gameId: fakeGame._id, move: { pitIndex: 16 } });
            });
            socket.on('error', (payload) => {
                clearTimeout(t);
                resolve(payload.message);
            });
            socket.on('connect_error', (e) => {
                clearTimeout(t);
                reject(e);
            });
        });

        socket.disconnect();
        assert.match(errMsg, /not a player/i);
    } finally {
        Game.findById = origFindById;
        Profile.findById = origProfFindById;
    }
});

test('Frontend security hygiene: zero unescaped innerHTML assignments and zero external CDN script URLs', () => {
    const publicDir = path.resolve(__dirname, '../public');
    const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    assert.ok(!indexHtml.includes('unpkg.com'), 'index.html must not load unpkg CDN');
    assert.ok(!indexHtml.includes('cdnjs.cloudflare.com'), 'index.html must not load cdnjs CDN');
    assert.ok(!indexHtml.includes('cdn.socket.io'), 'index.html must not load cdn.socket.io');
    assert.ok(!indexHtml.includes('fonts.googleapis.com'), 'index.html must not load external Google Fonts');
    assert.ok(!/\bonclick\s*=/.test(indexHtml), 'index.html must not use inline onclick handlers');

    const jsDir = path.join(publicDir, 'js');
    for (const file of fs.readdirSync(jsDir)) {
        if (!file.endsWith('.js')) continue;
        const src = fs.readFileSync(path.join(jsDir, file), 'utf8');
        assert.ok(!/\.innerHTML\s*=/.test(src), `${file} must not assign .innerHTML directly`);
    }
});
