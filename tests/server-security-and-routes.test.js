const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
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
let serverPort;

function rawHttpGet(reqPath, headers = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port: serverPort,
                path: reqPath,
                method: 'GET',
                headers,
            },
            (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        body: Buffer.concat(chunks),
                    });
                });
            }
        );
        req.on('error', reject);
        req.end();
    });
}

test.before(async () => {
    instance = createServerApp();
    await new Promise((resolve) => {
        instance.server.listen(0, '127.0.0.1', resolve);
    });
    const addr = instance.server.address();
    serverPort = addr.port;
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

test('SEO: robots.txt, sitemap.xml, canonical host protection, 301 redirects, gzip compression, 404 & JSON-LD', async () => {
    // 1. Canonical robots.txt & sitemap.xml
    const [robotsCanonical, robotsPreview, sitemapRes] = await Promise.all([
        rawHttpGet('/robots.txt', { Host: 'bao.mnembo.com' }),
        rawHttpGet('/robots.txt', { Host: 'bao-game-jzam6yvx3q-ez.a.run.app' }),
        rawHttpGet('/sitemap.xml', { Host: 'bao.mnembo.com' }),
    ]);

    assert.equal(robotsCanonical.status, 200);
    const robotsText = robotsCanonical.body.toString('utf8');
    assert.match(robotsText, /Allow: \//);
    assert.match(robotsText, /Disallow: \/api\//);
    assert.match(robotsText, /Sitemap: https:\/\/bao\.mnembo\.com\/sitemap\.xml/);
    assert.equal(robotsCanonical.headers['x-robots-tag'], undefined);

    assert.equal(robotsPreview.status, 200);
    assert.equal(robotsPreview.headers['x-robots-tag'], 'noindex, nofollow');
    assert.match(robotsPreview.body.toString('utf8'), /Disallow: \/\n?$/);

    assert.equal(sitemapRes.status, 200);
    assert.match(String(sitemapRes.headers['content-type']), /xml/i);
    const xml = sitemapRes.body.toString('utf8');
    for (const loc of [
        'https://bao.mnembo.com/',
        'https://bao.mnembo.com/bao-la-kiswahili',
        'https://bao.mnembo.com/how-to-play',
        'https://bao.mnembo.com/sw',
        'https://bao.mnembo.com/leaderboard',
        'https://bao.mnembo.com/about',
        'https://bao.mnembo.com/privacy',
    ]) {
        assert.ok(xml.includes(`<loc>${loc}</loc>`), `sitemap.xml missing ${loc}`);
    }
    assert.ok(!xml.includes('/account-deletion'), 'sitemap.xml must omit noindex account-deletion page');
    assert.ok(xml.includes('hreflang="sw"'), 'sitemap.xml must include Swahili hreflang link');
    assert.ok(xml.includes('hreflang="en"'), 'sitemap.xml must include English hreflang link');
    assert.ok(xml.includes('hreflang="x-default"'), 'sitemap.xml must include x-default hreflang link');

    // 2. Preview host gets X-Robots-Tag: noindex, nofollow on HTML pages; canonical host does not
    const [homeCanonical, homePreview] = await Promise.all([
        rawHttpGet('/', { Host: 'bao.mnembo.com', 'Accept-Encoding': 'gzip' }),
        rawHttpGet('/', { Host: 'bao-game-jzam6yvx3q-ez.a.run.app' }),
    ]);
    assert.equal(homeCanonical.status, 200);
    assert.equal(homeCanonical.headers['x-robots-tag'], undefined);
    assert.equal(homeCanonical.headers['content-encoding'], 'gzip', 'HTML must be gzip-compressed');
    assert.equal(homePreview.status, 200);
    assert.equal(homePreview.headers['x-robots-tag'], 'noindex, nofollow');

    // 3. All public SEO pages return 200, valid canonical link, and valid JSON-LD
    const pages = [
        { route: '/', canonical: 'https://bao.mnembo.com/', expectLd: true },
        { route: '/how-to-play', canonical: 'https://bao.mnembo.com/how-to-play', expectLd: true },
        { route: '/bao-la-kiswahili', canonical: 'https://bao.mnembo.com/bao-la-kiswahili', expectLd: true },
        { route: '/sw', canonical: 'https://bao.mnembo.com/sw', expectLd: true },
        { route: '/leaderboard', canonical: 'https://bao.mnembo.com/leaderboard', expectLd: true },
        { route: '/about', canonical: 'https://bao.mnembo.com/about', expectLd: true },
        { route: '/privacy', canonical: 'https://bao.mnembo.com/privacy', expectLd: true },
        { route: '/account-deletion', canonical: 'https://bao.mnembo.com/account-deletion', expectLd: false },
    ];
    for (const p of pages) {
        const res = await fetch(`${baseUrl}${p.route}`);
        assert.equal(res.status, 200, `${p.route} should return 200`);
        const html = await res.text();
        assert.ok(
            html.includes(`<link rel="canonical" href="${p.canonical}">`),
            `${p.route} must declare canonical ${p.canonical}`
        );
        const ldMatches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
        if (p.expectLd) {
            assert.ok(ldMatches.length >= 1, `${p.route} must include JSON-LD structured data`);
            for (const m of ldMatches) {
                const parsed = JSON.parse(m[1]);
                assert.equal(parsed['@context'], 'https://schema.org');
            }
        }
    }

    // 4. Duplicate .html & trailing-slash routes return 301 canonical redirects
    const redirects = [
        ['/index.html?invite=ABC123', '/?invite=ABC123'],
        ['/how-to-play.html', '/how-to-play'],
        ['/how-to-play/', '/how-to-play'],
        ['/bao-la-kiswahili.html', '/bao-la-kiswahili'],
        ['/sw-landing.html', '/sw'],
        ['/leaderboard.html', '/leaderboard'],
        ['/about.html', '/about'],
        ['/about/', '/about'],
        ['/privacy.html', '/privacy'],
        ['/account-deletion.html', '/account-deletion'],
    ];
    for (const [from, to] of redirects) {
        const res = await fetch(`${baseUrl}${from}`, { redirect: 'manual' });
        assert.equal(res.status, 301, `${from} should 301 redirect`);
        assert.equal(res.headers.get('location'), to, `${from} should redirect to ${to}`);
    }

    // 5. Real HTTP 404 (not soft-404) & OG/WebP images exist
    const [notFoundPage, notFoundApi, ogImg, webpImg] = await Promise.all([
        fetch(`${baseUrl}/nonexistent-bao-page`),
        fetch(`${baseUrl}/api/nonexistent-endpoint`),
        fetch(`${baseUrl}/images/og-bao-game.jpg`),
        fetch(`${baseUrl}/images/bao-zanzibar-board.webp`),
    ]);
    assert.equal(notFoundPage.status, 404);
    assert.match(await notFoundPage.text(), /page not found/i);
    assert.equal(notFoundApi.status, 404);
    assert.equal(ogImg.status, 200);
    assert.equal(webpImg.status, 200);
});

test('Frontend security hygiene: zero unescaped innerHTML assignments and zero external CDN script URLs', () => {
    const publicDir = path.resolve(__dirname, '../public');
    for (const file of fs.readdirSync(publicDir)) {
        if (!file.endsWith('.html')) continue;
        const html = fs.readFileSync(path.join(publicDir, file), 'utf8');
        assert.ok(!html.includes('unpkg.com'), `${file} must not load unpkg CDN`);
        assert.ok(!html.includes('cdnjs.cloudflare.com'), `${file} must not load cdnjs CDN`);
        assert.ok(!html.includes('cdn.socket.io'), `${file} must not load cdn.socket.io`);
        assert.ok(!html.includes('fonts.googleapis.com'), `${file} must not load external Google Fonts`);
        assert.ok(!/\bonclick\s*=/.test(html), `${file} must not use inline onclick handlers`);
    }

    const jsDir = path.join(publicDir, 'js');
    for (const file of fs.readdirSync(jsDir)) {
        if (!file.endsWith('.js')) continue;
        const src = fs.readFileSync(path.join(jsDir, file), 'utf8');
        assert.ok(!/\.innerHTML\s*=/.test(src), `${file} must not assign .innerHTML directly`);
    }
});
