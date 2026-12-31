const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createRequire } = require('node:module');
const serverRequire = createRequire(path.resolve(__dirname, '../server/package.json'));
const jwt = serverRequire('jsonwebtoken');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-for-automated-bao-tests';

const { createServerApp } = require('../server/index');
const { createGame, getLegalMoves, makeMove } = require('../server/bao-engine');
const Game = require('../server/models/Game');
const Profile = require('../server/models/Profile');
const GameResult = require('../server/models/GameResult');

const ROOT = path.resolve(__dirname, '..');

function playCompleteDeterministicGame(variant = 'kiswahili') {
    let state = createGame(variant);
    const moveLog = [];
    for (let turn = 0; turn < 260 && !state.gameOver; turn++) {
        const legal = getLegalMoves(state, state.currentPlayer);
        if (legal.length === 0) break;
        // Prefer captures & varied indices so game terminates fast and deterministically
        const cap = legal.find((m) => m.isCapture);
        const chosen = cap || legal[turn % legal.length];
        const moveInput = { pitIndex: chosen.pitIndex };
        if (chosen.direction) moveInput.direction = chosen.direction;
        if (chosen.kichwa) moveInput.kichwa = chosen.kichwa;
        const res = makeMove(state, moveInput);
        assert.equal(res.ok, true);
        moveLog.push(moveInput);
        state = res.finalState;
    }
    return { state, moveLog };
}

test('History Quotes: covers Tanzania, East Africa, Sub-Saharan Africa across victory/defeat/draw with non-repeating bag', async () => {
    const mod = await import(pathToFileURL(path.join(ROOT, 'public/js/historyQuotes.js')).href);
    const { HISTORY_QUOTES, pickHistoryQuote } = mod;

    assert.ok(HISTORY_QUOTES.victory.length >= 20, 'Should have at least 20 victory quotes');
    assert.ok(HISTORY_QUOTES.defeat.length >= 20, 'Should have at least 20 defeat quotes');
    assert.ok(HISTORY_QUOTES.draw.length >= 8, 'Should have at least 8 draw quotes');

    for (const bucket of ['victory', 'defeat', 'draw']) {
        for (const q of HISTORY_QUOTES[bucket]) {
            assert.ok(typeof q.text === 'string' && q.text.trim().length > 25);
            assert.ok(typeof q.region === 'string' && q.region.trim().length > 2);
            assert.ok(typeof q.figure === 'string' && q.figure.trim().length > 2);
            assert.ok(typeof q.era === 'string' && q.era.trim().length > 2);
        }
    }

    // Verify Tanzanian heritage including Mkwawa is featured
    assert.ok(
        HISTORY_QUOTES.defeat.some((q) => /Mkwawa/i.test(q.text) && /Tanzania/i.test(q.region)),
        'Defeat quotes must include Chief Mkwawa from Tanzania'
    );

    // Non-repeating shuffle check across one full defeat cycle
    const seen = new Set();
    for (let i = 0; i < HISTORY_QUOTES.defeat.length; i++) {
        const picked = pickHistoryQuote('defeat');
        assert.ok(!seen.has(picked.text), 'pickHistoryQuote should not repeat before exhausting the bucket');
        seen.add(picked.text);
    }
});

test('Designs & Assets: all 8 board themes, 8 seed styles, 7 PBR packs, sw.js precache & index.html options align', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    const swJs = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public/style.css'), 'utf8');
    const boardThemesJs = fs.readFileSync(path.join(ROOT, 'public/js/boardThemes.js'), 'utf8');
    const seedStylesJs = fs.readFileSync(path.join(ROOT, 'public/js/seedStyles.js'), 'utf8');

    const expectedBoards = [
        'mahogany', 'canoe', 'ebony', 'teak', 'kilwa_stone',
        'zanzibar_door', 'rift_obsidian', 'malachite_copper',
    ];
    const expectedSeeds = [
        'classic', 'cowrie', 'komwe', 'gemstones', 'brass',
        'kilwa_coins', 'maasai_beads', 'kisii_soapstone',
    ];
    const expectedPacks = ['mahogany', 'ebony', 'teak', 'coral', 'walnut', 'obsidian', 'marble'];

    for (const id of expectedBoards) {
        assert.ok(boardThemesJs.includes(`id: '${id}'`), `boardThemes.js missing board '${id}'`);
        assert.ok(indexHtml.includes(`<option value="${id}">`), `index.html missing board option '${id}'`);
        if (id !== 'mahogany') {
            assert.ok(css.includes(`[data-board-theme="${id}"]`), `style.css missing 2D theme for '${id}'`);
        }
    }
    for (const id of expectedSeeds) {
        assert.ok(seedStylesJs.includes(`id: '${id}'`), `seedStyles.js missing seed '${id}'`);
        assert.ok(indexHtml.includes(`<option value="${id}">`), `index.html missing seed option '${id}'`);
        if (id !== 'classic') {
            assert.ok(css.includes(`[data-seed-style="${id}"]`), `style.css missing 2D seed style for '${id}'`);
        }
    }
    for (const pack of expectedPacks) {
        for (const map of ['albedo.webp', 'normal.webp', 'roughness.webp']) {
            const p = path.join(ROOT, 'public/assets/pbr', pack, map);
            assert.ok(fs.existsSync(p), `Missing PBR map ${pack}/${map}`);
            assert.ok(swJs.includes(`/assets/pbr/${pack}/${map}`), `sw.js must precache /assets/pbr/${pack}/${map}`);
        }
    }
    assert.ok(swJs.includes("'/js/historyQuotes.js'"), 'sw.js must precache /js/historyQuotes.js');
});

test('Animation Pacing & Skip: GameScene and Board2D keep constant per-move timing and expose skipAnimation', () => {
    const sceneSrc = fs.readFileSync(path.join(ROOT, 'public/js/GameScene.js'), 'utf8');
    const board2dSrc = fs.readFileSync(path.join(ROOT, 'public/js/Board2D.js'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');

    assert.ok(!sceneSrc.includes('maxTurnSec'), 'GameScene must not auto-compress long turns');
    assert.ok(!board2dSrc.includes('maxTurnMs'), 'Board2D must not auto-compress long turns');
    assert.ok(sceneSrc.includes('skipAnimation()'), 'GameScene must expose skipAnimation()');
    assert.ok(board2dSrc.includes('skipAnimation()'), 'Board2D must expose skipAnimation()');
    assert.ok(sceneSrc.includes('onAnimationProgress'), 'GameScene must emit animation progress');
    assert.ok(board2dSrc.includes('onAnimationProgress'), 'Board2D must emit animation progress');
    assert.ok(indexHtml.includes('<progress id="turn-progress"'), 'index.html must include semantic <progress> bar');
    assert.ok(indexHtml.includes('id="skip-animation-btn"'), 'index.html must include Skip button');
});

test('Server API: POST /api/games/ai-result verifies move log, rejects Undo/tampered logs, and updates ELO + leaderboard', async () => {
    const instance = createServerApp();
    await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
    const { port } = instance.server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // Save originals for clean restore
    const origProfFindById = Profile.findById;
    const origProfFindOne = Profile.findOne;
    const origProfUpdateOne = Profile.updateOne;
    const origProfAggregate = Profile.aggregate;
    const origProfCount = Profile.countDocuments;
    const origGameCreate = Game.create;
    const origGameUpdateOne = Game.updateOne;
    const origGrFindOne = GameResult.findOne;
    const origGrCreate = GameResult.create;

    const humanProfile = {
        _id: '507f1f77bcf86cd799439011',
        userId: '507f1f77bcf86cd799439001',
        displayName: 'NyerereFan',
        elo: 1200,
        wins: 0,
        losses: 0,
        aiWins: 0,
        aiLosses: 0,
        pvpWins: 0,
        pvpLosses: 0,
        pvpGamesPlayed: 0,
        gamesPlayed: 0,
        currentStreak: 0,
        bestStreak: 0,
        isBot: false,
        isDeleted: false,
    };
    const botProfile = {
        _id: '507f1f77bcf86cd7994390bb',
        displayName: 'Computer',
        isBot: true,
        isDeleted: false,
    };
    const storedResults = [];

    const makeQuery = (val) => {
        const obj = {
            select: () => obj,
            lean: async () => (val ? { ...val } : null),
            then: (resolve, reject) => Promise.resolve(val ? { ...val } : null).then(resolve, reject),
        };
        return obj;
    };

    Profile.findById = (id) => {
        const s = String(id);
        if (s === humanProfile._id) return makeQuery(humanProfile);
        if (s === botProfile._id) return makeQuery(botProfile);
        return makeQuery(null);
    };
    Profile.findOne = async (q) => (q?.isBot ? { ...botProfile } : null);
    Profile.updateOne = async (filter, update) => {
        if (String(filter._id) !== humanProfile._id) return;
        if (update.$set) Object.assign(humanProfile, update.$set);
        if (update.$inc) {
            for (const [k, v] of Object.entries(update.$inc)) {
                humanProfile[k] = (humanProfile[k] || 0) + v;
            }
        }
    };
    Profile.aggregate = async () => [{ ...humanProfile, username: 'nyererefan', hasActivity: 1 }];
    Profile.countDocuments = async () => 1;
    Game.create = async (doc) => ({ ...doc, _id: '507f1f77bcf86cd7994390cc', createdAt: new Date() });
    Game.updateOne = async () => {};
    GameResult.findOne = (q) => {
        const match = storedResults.find((r) =>
            (q.clientMatchId && r.clientMatchId === q.clientMatchId) ||
            (q.gameId && String(r.gameId) === String(q.gameId))
        );
        return makeQuery(match || null);
    };
    GameResult.create = async (doc) => {
        storedResults.push({ ...doc });
        return doc;
    };

    try {
        const token = jwt.sign(
            { userId: humanProfile.userId, baoProfileId: humanProfile._id, displayName: humanProfile.displayName },
            process.env.JWT_SECRET
        );
        const headers = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        };

        const { state, moveLog } = playCompleteDeterministicGame('kiswahili');
        assert.equal(state.gameOver, true, 'Deterministic fixture game must finish');

        // 1. Undo games are rejected from leaderboard submission
        const undoRes = await fetch(`${baseUrl}/api/games/ai-result`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                clientMatchId: 'match-undo-123456',
                variant: 'kiswahili',
                difficulty: 'hard',
                moveLog,
                usedUndo: true,
            }),
        });
        assert.equal(undoRes.status, 400);

        // 2. Unfinished / tampered move log is rejected
        const tamperedRes = await fetch(`${baseUrl}/api/games/ai-result`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                clientMatchId: 'match-short-123456',
                variant: 'kiswahili',
                difficulty: 'master',
                moveLog: moveLog.slice(0, 2),
                usedUndo: false,
            }),
        });
        assert.equal(tamperedRes.status, 400);

        // 3. Valid finished AI game records once and updates ELO + gamesPlayed + aiWins/aiLosses
        const validRes = await fetch(`${baseUrl}/api/games/ai-result`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                clientMatchId: 'match-valid-123456',
                variant: 'kiswahili',
                difficulty: 'hard',
                moveLog,
                usedUndo: false,
                durationSec: 95,
            }),
        });
        assert.equal(validRes.status, 201);
        const data = await validRes.json();
        assert.equal(data.recorded, true);
        assert.equal(data.alreadyRecorded, false);
        assert.equal(data.playerWon, state.winner === 1);
        assert.equal(humanProfile.gamesPlayed, 1);
        assert.equal(humanProfile.wins + humanProfile.losses, 1);
        assert.equal(humanProfile.aiWins + humanProfile.aiLosses, 1);
        assert.notEqual(humanProfile.elo, 1200, 'ELO must adjust after a verified Hard AI match');

        const eloAfterFirst = humanProfile.elo;

        // 4. Duplicate clientMatchId is strictly idempotent (no double-counting!)
        const dupRes = await fetch(`${baseUrl}/api/games/ai-result`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                clientMatchId: 'match-valid-123456',
                variant: 'kiswahili',
                difficulty: 'hard',
                moveLog,
                usedUndo: false,
            }),
        });
        assert.equal(dupRes.status, 200);
        const dupData = await dupRes.json();
        assert.equal(dupData.alreadyRecorded, true);
        assert.equal(humanProfile.gamesPlayed, 1, 'Duplicate submission must not double-count');
        assert.equal(humanProfile.elo, eloAfterFirst);

        // 5. Leaderboard defaults to mode='all' (including AI matches!) and disables stale caching
        const lbRes = await fetch(`${baseUrl}/api/games/leaderboard`);
        assert.equal(lbRes.status, 200);
        assert.equal(lbRes.headers.get('cache-control'), 'no-store');
        const lbData = await lbRes.json();
        assert.equal(lbData.mode, 'all');
        assert.equal(lbData.profiles.length, 1);
        assert.equal(lbData.profiles[0].gamesPlayed, 1);
        assert.equal(lbData.profiles[0].elo, eloAfterFirst);
    } finally {
        Profile.findById = origProfFindById;
        Profile.findOne = origProfFindOne;
        Profile.updateOne = origProfUpdateOne;
        Profile.aggregate = origProfAggregate;
        Profile.countDocuments = origProfCount;
        Game.create = origGameCreate;
        Game.updateOne = origGameUpdateOne;
        GameResult.findOne = origGrFindOne;
        GameResult.create = origGrCreate;
        instance.cleanup();
        await new Promise((resolve) => instance.io.close(resolve));
    }
});
