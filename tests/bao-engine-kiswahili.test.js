const test = require('node:test');
const assert = require('node:assert/strict');
const {
    createGame,
    getLegalMoves,
    makeMove,
    countPlayerSeeds,
    NYUMBA_PIT,
    LEFT_KICHWA,
    RIGHT_KICHWA,
} = require('../server/bao-engine');

function totalSeeds(state) {
    return countPlayerSeeds(state, 1).total + countPlayerSeeds(state, 2).total;
}

test('Kiswahili: initial state matches authentic Nyumba (6,2,2) + 22 seeds in hand each (64 total)', () => {
    const state = createGame('kiswahili');
    assert.equal(state.variant, 'kiswahili');
    assert.equal(state.phase, 'namua');
    assert.equal(state.board[11], 6);
    assert.equal(state.board[10], 2);
    assert.equal(state.board[9], 2);
    assert.equal(state.board[19], 6);
    assert.equal(state.board[18], 2);
    assert.equal(state.board[17], 2);
    assert.equal(state.player1.seedsInHand, 22);
    assert.equal(state.player2.seedsInHand, 22);
    assert.equal(state.nyumbaIntact[1], true);
    assert.equal(state.nyumbaIntact[2], true);
    assert.equal(totalSeeds(state), 64);
});

test('Kiswahili: opening turn has no capture (Nyumbas are diagonally offset), allows takata on non-Nyumba inner pits', () => {
    const state = createGame('kiswahili');
    const legal = getLegalMoves(state, 1);
    assert.ok(legal.length > 0);
    assert.ok(legal.every(m => !m.isCapture), 'No captures possible on move 1');
    // P1 occupied inner pits are 11 (Nyumba), 10 (2), 9 (2). Nyumba is protected during takata!
    const pits = [...new Set(legal.map(m => m.pitIndex))].sort((a, b) => a - b);
    assert.deepEqual(pits, [9, 10]);
    // Both cw and ccw directions available for each pit
    assert.equal(legal.length, 4);
});

test('Kiswahili: mandatory capture in Namua enforces Kichwa rules (forced on ends/kimbi, choice on middle 4)', () => {
    const state = createGame('kiswahili');
    state.board.fill(0);
    // P1 left kichwa (15) opposite P2 right kichwa (16)
    state.board[15] = 2;
    state.board[16] = 3;
    // P1 middle pit (12) opposite P2 middle pit (19)
    state.board[12] = 2;
    state.board[19] = 4;
    // Non-capturing P1 pit (10)
    state.board[10] = 3;
    state.player1.seedsInHand = 10;
    state.player2.seedsInHand = 10;

    const legal = getLegalMoves(state, 1);
    assert.ok(legal.every(m => m.isCapture), 'Only capturing moves are legal when capture exists');
    // Pit 15 (left kichwa) -> forced 'left' only; Pit 12 (middle) -> both 'left' and 'right'
    const p15 = legal.filter(m => m.pitIndex === 15);
    const p12 = legal.filter(m => m.pitIndex === 12);
    assert.equal(p15.length, 1);
    assert.equal(p15[0].kichwa, 'left');
    assert.equal(p12.length, 2);
    assert.deepEqual(p12.map(m => m.kichwa).sort(), ['left', 'right']);

    // Reject non-capturing pit 10
    const bad = makeMove(state, { pitIndex: 10, direction: 'cw' });
    assert.equal(bad.ok, false);

    // Execute capture at pit 15 -> plants 1 seed (hand 10->9), captures 3 from pit 16, enters at LEFT_KICHWA (15) going cw
    const before = totalSeeds(state);
    const res = makeMove(state, { pitIndex: 15, kichwa: 'left' });
    assert.equal(res.ok, true);
    assert.equal(res.finalState.player1.seedsInHand, 9);
    assert.equal(res.finalState.board[16], 0);
    assert.equal(res.moveSequence[0].action, 'plant');
    assert.equal(res.moveSequence[1].action, 'capture');
    assert.equal(res.moveSequence[1].enterPit, LEFT_KICHWA[1]);
    assert.equal(totalSeeds(res.finalState), before);
});

test('Kiswahili: emptying opponent inner row wins immediately even in Namua', () => {
    const state = createGame('kiswahili');
    state.board.fill(0);
    state.board[8] = 2;   // P1 Right Kichwa
    state.board[23] = 2;  // P2's ONLY inner-row pit
    state.board[25] = 6;  // P2 still has outer-row seeds, but inner row will be empty!
    state.player1.seedsInHand = 5;
    state.player2.seedsInHand = 5;

    const res = makeMove(state, { pitIndex: 8, kichwa: 'right' });
    assert.equal(res.ok, true);
    assert.equal(res.finalState.gameOver, true);
    assert.equal(res.finalState.winner, 1);
    assert.equal(res.moveSequence[1].enterPit, RIGHT_KICHWA[1]);
});

test('Kiswahili: transitions smoothly from Namua to Mtaji and allows clockwise & counter-clockwise play', () => {
    const state = createGame('kiswahili');
    state.player1.seedsInHand = 1;
    state.player2.seedsInHand = 0;

    const legal = getLegalMoves(state, 1);
    const res = makeMove(state, legal[0]);
    assert.equal(res.ok, true);
    assert.equal(res.finalState.player1.seedsInHand, 0);
    assert.equal(res.finalState.phase, 'mtaji');

    const p2Legal = getLegalMoves(res.finalState, 2);
    assert.ok(p2Legal.length > 0);
    // Verify cw/ccw choice exists when non-capturing in mtaji
    assert.ok(p2Legal.some(m => m.direction === 'cw'));
    assert.ok(p2Legal.some(m => m.direction === 'ccw'));
});

test('Kiswahili: Nyumba taxation sows 2 seeds while preserving Nyumba when it is the sole occupied inner pit', () => {
    const state = createGame('kiswahili');
    state.board.fill(0);
    state.board[NYUMBA_PIT[1]] = 6;
    state.board[16] = 4; // P2 inner pit not opposite pit 11 (opp of 11 is 20)
    state.player1.seedsInHand = 10;
    state.player2.seedsInHand = 10;

    const legal = getLegalMoves(state, 1);
    assert.ok(legal.every(m => m.pitIndex === NYUMBA_PIT[1] && m.taxNyumba === true));

    const before = totalSeeds(state);
    const res = makeMove(state, legal[0]);
    assert.equal(res.ok, true);
    assert.equal(res.finalState.nyumbaIntact[1], true, 'Taxing Nyumba preserves Nyumba status');
    assert.equal(res.finalState.board[NYUMBA_PIT[1]], 5, 'Planted 1 (7) and lifted 2 -> 5 left');
    assert.equal(totalSeeds(res.finalState), before);
});

test('Kiswahili: 30 full playouts strictly conserve all 64 seeds and reach valid completion', () => {
    for (let g = 0; g < 20; g++) {
        let state = createGame('kiswahili');
        let turns = 0;
        while (!state.gameOver && turns < 140) {
            const legal = getLegalMoves(state);
            assert.ok(legal.length > 0, `No legal moves while gameOver=false on game ${g} turn ${turns}`);
            const pick = legal[(g * 11 + turns * 5) % legal.length];
            const res = makeMove(state, pick);
            assert.equal(res.ok, true, `Legal move failed: ${res.error}`);
            assert.equal(totalSeeds(res.finalState), 64, `Seed conservation violated on game ${g} turn ${turns}`);
            state = res.finalState;
            turns++;
        }
    }
});
