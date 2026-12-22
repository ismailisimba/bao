const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateElo, calculateDrawElo, DEFAULT_ELO, MIN_ELO } = require('../shared/elo.js');

test('ELO: equal players exchange +16 / -16 with provisional K=32', () => {
    const res = calculateElo(DEFAULT_ELO, DEFAULT_ELO, 5, 5);
    assert.equal(res.winnerDelta, 16);
    assert.equal(res.loserDelta, -16);
    assert.equal(res.newWinnerElo, 1216);
    assert.equal(res.newLoserElo, 1184);
});

test('ELO: established players (>=30 games) use K=20', () => {
    const res = calculateElo(1400, 1400, 35, 40);
    assert.equal(res.winnerDelta, 10);
    assert.equal(res.loserDelta, -10);
});

test('ELO: upset yields larger gain than expected win', () => {
    const upset = calculateElo(1000, 1400, 10, 10);
    const expected = calculateElo(1400, 1000, 10, 10);
    assert.ok(upset.winnerDelta > expected.winnerDelta);
    assert.ok(expected.winnerDelta >= 1);
});

test('ELO: floor never drops below MIN_ELO (800)', () => {
    const res = calculateElo(1200, MIN_ELO, 10, 10);
    assert.equal(res.newLoserElo, MIN_ELO);
});

test('ELO: draw adjusts underdog up and favorite down', () => {
    const res = calculateDrawElo(1000, 1400, 10, 10);
    assert.ok(res.p1Delta > 0);
    assert.ok(res.p2Delta < 0);
});
