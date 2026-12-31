// Standard ELO rating calculator for Ranked PvP and vs-AI Bao matches.

export const DEFAULT_ELO = 1200;
export const MIN_ELO = 800;

// Virtual ELO ratings per AI difficulty so beating tougher tiers rewards more points
// while farming Beginner naturally caps out once a player's rating rises well above 900.
export const AI_DIFFICULTY_ELO = Object.freeze({
    easy: 900,
    medium: 1150,
    hard: 1350,
    master: 1550,
});

export function kFactor(gamesPlayed = 0) {
    return gamesPlayed < 30 ? 32 : 20;
}

/**
 * Calculates updated ELO ratings after a decisive PvP match.
 * @param {number} winnerElo
 * @param {number} loserElo
 * @param {number} [winnerGames=0]
 * @param {number} [loserGames=0]
 * @returns {{ winnerDelta: number, loserDelta: number, newWinnerElo: number, newLoserElo: number }}
 */
export function calculateElo(
    winnerElo = DEFAULT_ELO,
    loserElo = DEFAULT_ELO,
    winnerGames = 0,
    loserGames = 0
) {
    const wElo = Number.isFinite(winnerElo) ? winnerElo : DEFAULT_ELO;
    const lElo = Number.isFinite(loserElo) ? loserElo : DEFAULT_ELO;

    const expectedWin = 1 / (1 + Math.pow(10, (lElo - wElo) / 400));
    const expectedLoss = 1 - expectedWin;

    const rawWinDelta = Math.max(1, Math.round(kFactor(winnerGames) * (1 - expectedWin)));
    const rawLossDelta = Math.max(1, Math.round(kFactor(loserGames) * expectedLoss));

    const newWinnerElo = wElo + rawWinDelta;
    const newLoserElo = Math.max(MIN_ELO, lElo - rawLossDelta);

    return {
        winnerDelta: newWinnerElo - wElo,
        loserDelta: newLoserElo - lElo,
        newWinnerElo,
        newLoserElo,
    };
}

/**
 * Calculates updated ELO rating for a human player finishing a clean vs-AI match.
 * Uses the AI tier's virtual ELO without forcing +1 when farming much weaker AI.
 * @param {number} playerElo
 * @param {'easy'|'medium'|'hard'|'master'} difficulty
 * @param {boolean} playerWon
 * @param {number} [playerGames=0]
 * @returns {{ before: number, after: number, delta: number, aiElo: number }}
 */
export function calculateAiElo(
    playerElo = DEFAULT_ELO,
    difficulty = 'medium',
    playerWon = true,
    playerGames = 0
) {
    const before = Number.isFinite(playerElo) ? playerElo : DEFAULT_ELO;
    const aiElo = AI_DIFFICULTY_ELO[difficulty] ?? AI_DIFFICULTY_ELO.medium;
    const expected = 1 / (1 + Math.pow(10, (aiElo - before) / 400));
    const k = kFactor(playerGames);

    const rawDelta = playerWon
        ? Math.round(k * (1 - expected))
        : -Math.max(1, Math.round(k * expected));

    const after = Math.max(MIN_ELO, before + rawDelta);
    return {
        before,
        after,
        delta: after - before,
        aiElo,
    };
}

/**
 * Calculates updated ELO ratings after a drawn PvP match.
 */
export function calculateDrawElo(
    p1Elo = DEFAULT_ELO,
    p2Elo = DEFAULT_ELO,
    p1Games = 0,
    p2Games = 0
) {
    const e1 = Number.isFinite(p1Elo) ? p1Elo : DEFAULT_ELO;
    const e2 = Number.isFinite(p2Elo) ? p2Elo : DEFAULT_ELO;
    const expected1 = 1 / (1 + Math.pow(10, (e2 - e1) / 400));
    const expected2 = 1 - expected1;

    const d1 = Math.round(kFactor(p1Games) * (0.5 - expected1));
    const d2 = Math.round(kFactor(p2Games) * (0.5 - expected2));

    const newP1Elo = Math.max(MIN_ELO, e1 + d1);
    const newP2Elo = Math.max(MIN_ELO, e2 + d2);

    return {
        p1Delta: newP1Elo - e1,
        p2Delta: newP2Elo - e2,
        newP1Elo,
        newP2Elo,
    };
}
