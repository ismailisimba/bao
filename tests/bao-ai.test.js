const test = require('node:test');
const assert = require('node:assert/strict');
const { createGame, makeMove, validateMove } = require('../server/bao-engine');
const { chooseBestMove, getHintMove, DIFFICULTIES } = require('../server/ai');

test('AI: all 4 difficulty levels produce valid moves on Classic and Kiswahili within budget', () => {
    for (const variant of ['classic', 'kiswahili']) {
        const state = createGame(variant);
        for (const difficulty of Object.values(DIFFICULTIES)) {
            const t0 = Date.now();
            const move = chooseBestMove(state, { difficulty, maxTimeMs: 250 });
            const elapsed = Date.now() - t0;
            assert.ok(move, `Expected move for ${variant}/${difficulty}`);
            assert.equal(validateMove(state, move), true, `Move must be legal for ${variant}/${difficulty}`);
            assert.ok(elapsed < 1200, `AI took too long (${elapsed}ms) for ${variant}/${difficulty}`);
        }
    }
});

test('AI: Hard and Master immediately take a winning capture in Kiswahili', () => {
    const state = createGame('kiswahili');
    state.board.fill(0);
    state.currentPlayer = 2;
    state.player1.seedsInHand = 0;
    state.player2.seedsInHand = 0;
    state.phase = 'mtaji';
    // P1's only inner seed is in pit 15 (opposite P2 pit 16).
    // P2 has 2 seeds in pit 18 -> sowing cw (18 -> 17 -> 16) lands in occupied pit 16 and captures pit 15 -> instant win!
    state.board[15] = 2;
    state.board[16] = 2;
    state.board[18] = 2;
    state.board[22] = 4; // distracting move
    state.board[0] = 5;  // P1 outer seeds

    for (const difficulty of [DIFFICULTIES.MEDIUM, DIFFICULTIES.HARD, DIFFICULTIES.MASTER]) {
        const move = chooseBestMove(state, { difficulty, maxTimeMs: 300 });
        const res = makeMove(state, move);
        assert.equal(res.ok, true);
        assert.equal(res.finalState.gameOver, true, `${difficulty} should find immediate win`);
        assert.equal(res.finalState.winner, 2);
    }
});

test('AI: getHintMove returns a legal move', () => {
    const state = createGame('kiswahili');
    const hint = getHintMove(state);
    assert.ok(hint);
    assert.equal(validateMove(state, hint), true);
});
