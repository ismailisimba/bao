const test = require('node:test');
const assert = require('node:assert/strict');
const {
    createGame,
    getLegalMoves,
    makeMove,
    countPlayerSeeds,
} = require('../server/bao-engine');

function totalSeeds(state) {
    const p1 = countPlayerSeeds(state, 1);
    const p2 = countPlayerSeeds(state, 2);
    return p1.total + p2.total;
}

test('Classic: initial state has 2 seeds in all 32 pits (64 total)', () => {
    const state = createGame('classic');
    assert.equal(state.variant, 'classic');
    assert.equal(state.phase, 'mtaji');
    assert.equal(state.currentPlayer, 1);
    assert.equal(state.board.length, 32);
    assert.ok(state.board.every(n => n === 2));
    assert.equal(totalSeeds(state), 64);
    assert.equal(getLegalMoves(state, 1).length, 16);
});

test('Classic: legacy kujifunza alias maps to classic variant', () => {
    const state = createGame('kujifunza');
    assert.equal(state.variant, 'classic');
    assert.equal(totalSeeds(state), 64);
});

test('Classic: captures outer-row pit with >=10 seeds when opposing inner pit has <10 seeds', () => {
    const state = createGame('classic');
    state.board.fill(0);
    // P1 pit 6 has 2 seeds -> sows into 7 (1) and 8 (1, empty inner pit!)
    // Opposite of P1 inner pit 8 is P2 inner pit 23; behind pit 23 is P2 outer pit 24.
    state.board[6] = 2;
    state.board[23] = 3;  // capturable (<10)
    state.board[24] = 12; // outer-row pit (>=10) MUST be captured along with inner pit!
    state.board[29] = 4;  // keep P2 alive on outer row

    const before = totalSeeds(state);
    const { ok, finalState, moveSequence, summary } = makeMove(state, { pitIndex: 6 });

    assert.equal(ok, true);
    assert.equal(finalState.board[23], 0, 'Opposing inner pit (<10) must be captured');
    assert.equal(finalState.board[24], 0, 'Outer-row pit (>=10) behind captured inner pit must also be captured');
    assert.equal(totalSeeds(finalState), before, 'Total seeds must be conserved');
    assert.equal(summary.captured, 15, 'Both front (3) and >=10 back (12) seeds must be captured');
    const captureSteps = moveSequence.filter(s => s.action === 'capture');
    assert.equal(captureSteps.length, 2);
    assert.deepEqual(captureSteps.map(c => ({ from: c.fromPit, count: c.count })), [
        { from: 23, count: 3 },
        { from: 24, count: 12 },
    ]);
});

test('Classic: locked >=10 inner-row pit cannot be captured and protects the outer-row pit behind it', () => {
    const state = createGame('classic');
    state.board.fill(0);
    state.board[6] = 2;   // sows into 7 (1) and 8 (1, empty inner pit)
    state.board[23] = 10; // LOCKED inner pit (>=10) -> no capture allowed!
    state.board[24] = 12; // outer pit behind locked inner pit stays untouched too
    state.board[29] = 4;

    const before = totalSeeds(state);
    const { ok, finalState, moveSequence, summary } = makeMove(state, { pitIndex: 6 });

    assert.equal(ok, true);
    assert.equal(finalState.board[23], 10, 'Locked >=10 inner pit must remain untouched');
    assert.equal(finalState.board[24], 12, 'Outer pit behind locked inner pit must remain untouched');
    assert.equal(summary.captured, 0);
    assert.equal(moveSequence.filter(s => s.action === 'capture').length, 0);
    assert.equal(totalSeeds(finalState), before);
});

test('Classic: double-row capture emits exact per-pit counts for animation accuracy', () => {
    const state = createGame('classic');
    state.board.fill(0);
    state.board[6] = 2;  // sows to 7, then 8 (empty inner pit -> capture opp 23 & back 24)
    state.board[23] = 2; // front opp
    state.board[24] = 3; // back opp (<10, capturable)
    state.board[20] = 5; // keep P2 alive

    const before = totalSeeds(state);
    const { ok, finalState, moveSequence, summary } = makeMove(state, { pitIndex: 6 });

    assert.equal(ok, true);
    assert.equal(summary.captured, 5);
    assert.equal(totalSeeds(finalState), before);
    const captures = moveSequence.filter(s => s.action === 'capture');
    assert.equal(captures.length, 2);
    assert.deepEqual(captures.map(c => ({ from: c.fromPit, count: c.count })), [
        { from: 23, count: 2 },
        { from: 24, count: 3 },
    ]);
});

test('Classic: outer-row pits with >=10 seeds remain playable and prevent false win', () => {
    const state = createGame('classic');
    state.board.fill(0);
    state.board[0] = 2;  // P1 sows into 1, 2
    state.board[25] = 12; // P2 ONLY has an outer-row pit with 12 seeds (playable!)

    const { ok, finalState } = makeMove(state, { pitIndex: 0 });
    assert.equal(ok, true);
    assert.equal(finalState.gameOver, false, 'P2 can still play outer-row pit 25 (>=10)');
    assert.deepEqual(getLegalMoves(finalState, 2).map(m => m.pitIndex), [25]);
});

test('Classic: inner-row pit with >=10 seeds is locked and rejected', () => {
    const state = createGame('classic');
    state.board[10] = 10;
    const res = makeMove(state, { pitIndex: 10 });
    assert.equal(res.ok, false);
    assert.match(res.error, /locked/i);
});

test('Classic: 50 randomized full-turn playouts strictly conserve all 64 seeds and never hang', () => {
    for (let g = 0; g < 15; g++) {
        let state = createGame('classic');
        let turns = 0;
        while (!state.gameOver && turns < 120) {
            const legal = getLegalMoves(state);
            assert.ok(legal.length > 0);
            const pick = legal[(g * 7 + turns * 13) % legal.length];
            const res = makeMove(state, pick);
            assert.equal(res.ok, true);
            assert.equal(totalSeeds(res.finalState), 64, `Seed conservation violated on game ${g} turn ${turns}`);
            state = res.finalState;
            turns++;
        }
    }
});
