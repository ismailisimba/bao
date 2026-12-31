const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateElo, calculateDrawElo, calculateAiElo, AI_DIFFICULTY_ELO, DEFAULT_ELO, MIN_ELO } = require('../shared/elo.js');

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

test('ELO: AI difficulty tiers reward harder wins more and cap Beginner farming', () => {
    assert.ok(AI_DIFFICULTY_ELO.easy < AI_DIFFICULTY_ELO.medium);
    assert.ok(AI_DIFFICULTY_ELO.medium < AI_DIFFICULTY_ELO.hard);
    assert.ok(AI_DIFFICULTY_ELO.hard < AI_DIFFICULTY_ELO.master);

    const easyWin = calculateAiElo(DEFAULT_ELO, 'easy', true, 0);
    const masterWin = calculateAiElo(DEFAULT_ELO, 'master', true, 0);
    assert.ok(masterWin.delta > easyWin.delta, 'Master win must award more ELO than Beginner win');
    assert.ok(easyWin.delta >= 1);

    const farmingEasy = calculateAiElo(1650, 'easy', true, 25);
    assert.equal(farmingEasy.delta, 0, 'High-rated players should not farm infinite ELO off Beginner AI');

    const easyLoss = calculateAiElo(DEFAULT_ELO, 'easy', false, 0);
    const masterLoss = calculateAiElo(DEFAULT_ELO, 'master', false, 0);
    assert.ok(easyLoss.delta < masterLoss.delta, 'Losing to Beginner should cost more ELO than losing to Master');
});
