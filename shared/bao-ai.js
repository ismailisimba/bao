// Multi-difficulty pure-JavaScript Bao AI (supports Classic & Bao la Kiswahili).
// Runs in a browser Web Worker (offline) or on Node.js server.

import {
    VARIANTS,
    NYUMBA_PIT,
    getLegalMoves,
    makeMove,
    countPlayerSeeds,
    normalizeVariant,
    getPlayerInnerRange,
    getOpponentPit,
} from './bao-engine.js';

export const DIFFICULTIES = Object.freeze({
    EASY: 'easy',       // Mwanafunzi — beginner
    MEDIUM: 'medium',   // Mchezaji   — club
    HARD: 'hard',       // Bingwa     — champion (depth 4 alpha-beta)
    MASTER: 'master',   // Mwalimu    — grandmaster (iterative deepening alpha-beta + TT)
});

const DEFAULT_BUDGET_MS = Object.freeze({
    easy: 60,
    medium: 180,
    hard: 450,
    master: 900,
});

/**
 * Evaluates a board position from `perspectivePlayer`'s point of view.
 * Higher is better for `perspectivePlayer`.
 */
export function evaluateState(state, perspectivePlayer) {
    const opponent = perspectivePlayer === 1 ? 2 : 1;

    if (state.gameOver) {
        if (state.winner === perspectivePlayer) return 100000;
        if (state.winner === opponent) return -100000;
        return 0;
    }

    const mySeeds = countPlayerSeeds(state, perspectivePlayer);
    const oppSeeds = countPlayerSeeds(state, opponent);
    const variant = normalizeVariant(state.variant);

    let score = 0;

    // 1. Inner-row control is decisive in Bao (especially Kiswahili where empty inner row = instant loss)
    const innerWeight = variant === VARIANTS.KISWAHILI ? 3.4 : 2.2;
    const outerWeight = 1.0;
    const handWeight = 1.2;

    score += (mySeeds.inner - oppSeeds.inner) * innerWeight;
    score += (mySeeds.outer - oppSeeds.outer) * outerWeight;
    score += (mySeeds.hand - oppSeeds.hand) * handWeight;

    // 2. Danger / starvation bonus when opponent's inner row is critically low
    if (oppSeeds.inner <= 4) score += (5 - oppSeeds.inner) * 6;
    if (mySeeds.inner <= 4) score -= (5 - mySeeds.inner) * 6;

    // 3. Pit distribution & tactical threat heuristics
    const [myInStart, myInEnd] = getPlayerInnerRange(perspectivePlayer);
    let myOccupiedInner = 0;
    let oppOccupiedInner = 0;
    let myThreats = 0;

    for (let p = myInStart; p <= myInEnd; p++) {
        const c = state.board[p];
        const opp = getOpponentPit(p);
        const oc = state.board[opp];
        if (c > 0) myOccupiedInner++;
        if (oc > 0) oppOccupiedInner++;

        if (variant === VARIANTS.KISWAHILI) {
            // Occupied inner pit opposite an opponent's rich inner pit is a live capture threat
            if (c > 0 && oc > 0) {
                myThreats += Math.min(oc, 8) * (state.currentPlayer === perspectivePlayer ? 0.55 : -0.35);
            }
        } else {
            // In Classic, locked >=10 inner pits act as safe banks, while empty inner pits threaten capture
            if (c >= 10) score += 2.5;
            if (oc >= 10) score -= 2.5;
        }
    }

    score += (myOccupiedInner - oppOccupiedInner) * 1.4;
    score += myThreats;

    // 4. Intact Nyumba bonus in Bao la Kiswahili
    if (variant === VARIANTS.KISWAHILI) {
        if (state.nyumbaIntact?.[perspectivePlayer] && state.board[NYUMBA_PIT[perspectivePlayer]] >= 6) {
            score += 4.5;
        }
        if (state.nyumbaIntact?.[opponent] && state.board[NYUMBA_PIT[opponent]] >= 6) {
            score -= 4.5;
        }
    }

    // 5. Mobility bonus (avoids getting locked out)
    const myMoves = getLegalMoves(state, perspectivePlayer).length;
    const oppMoves = getLegalMoves(state, opponent).length;
    score += (myMoves - oppMoves) * 0.45;

    return score;
}

/**
 * Generates a compact cache key for the transposition table.
 */
function stateKey(state) {
    return `${state.currentPlayer}|${state.phase}|${state.player1?.seedsInHand || 0}|${state.player2?.seedsInHand || 0}|${state.board.join(',')}`;
}

/**
 * Orders legal moves to maximize Alpha-Beta cutoffs (captures & high-seed pits first).
 */
function orderMoves(state, moves) {
    return [...moves].sort((a, b) => {
        if (a.isCapture !== b.isCapture) return a.isCapture ? -1 : 1;
        return (state.board[b.pitIndex] || 0) - (state.board[a.pitIndex] || 0);
    });
}

function alphaBeta(state, depth, alpha, beta, perspectivePlayer, deadline, tt) {
    if (Date.now() >= deadline) {
        return { score: evaluateState(state, perspectivePlayer), aborted: true };
    }
    if (depth === 0 || state.gameOver) {
        return { score: evaluateState(state, perspectivePlayer), aborted: false };
    }

    const key = tt ? `${depth}:${stateKey(state)}` : null;
    if (key && tt.has(key)) {
        return { score: tt.get(key), aborted: false };
    }

    const legal = getLegalMoves(state, state.currentPlayer);
    if (legal.length === 0) {
        return { score: evaluateState(state, perspectivePlayer), aborted: false };
    }

    const maximizing = state.currentPlayer === perspectivePlayer;
    const ordered = orderMoves(state, legal);
    let bestScore = maximizing ? -Infinity : Infinity;

    for (const move of ordered) {
        const { ok, finalState } = makeMove(state, move);
        if (!ok) continue;

        const child = alphaBeta(finalState, depth - 1, alpha, beta, perspectivePlayer, deadline, tt);
        if (child.aborted) return { score: bestScore === -Infinity || bestScore === Infinity ? child.score : bestScore, aborted: true };

        if (maximizing) {
            if (child.score > bestScore) bestScore = child.score;
            if (bestScore > alpha) alpha = bestScore;
        } else {
            if (child.score < bestScore) bestScore = child.score;
            if (bestScore < beta) beta = bestScore;
        }
        if (beta <= alpha) break;
    }

    if (key && tt && tt.size < 20000) {
        tt.set(key, bestScore);
    }
    return { score: bestScore, aborted: false };
}

/**
 * Picks the best move for the current player in `gameState`.
 * @param {object} gameState
 * @param {{ difficulty?: 'easy'|'medium'|'hard'|'master', maxTimeMs?: number }} [options]
 * @returns {object|null} Legal move object `{ pitIndex, direction, kichwa, isCapture }` or null if no legal moves.
 */
export function chooseBestMove(gameState, options = {}) {
    const difficulty = options.difficulty || DIFFICULTIES.MEDIUM;
    const player = gameState.currentPlayer;
    const legal = getLegalMoves(gameState, player);

    if (legal.length === 0) return null;
    if (legal.length === 1) return legal[0];

    // --- EASY: friendly beginner (50% chance of picking a capturing move, else random) ---
    if (difficulty === DIFFICULTIES.EASY) {
        const capturing = legal.filter(m => {
            if (m.isCapture) return true;
            const res = makeMove(gameState, m);
            return res.ok && res.summary.captured > 0;
        });
        if (capturing.length > 0 && Math.random() < 0.5) {
            return capturing[Math.floor(Math.random() * capturing.length)];
        }
        return legal[Math.floor(Math.random() * legal.length)];
    }

    const budgetMs = options.maxTimeMs ?? DEFAULT_BUDGET_MS[difficulty] ?? 300;
    const deadline = Date.now() + budgetMs;
    const ordered = orderMoves(gameState, legal);

    // Quick immediate-win check across all difficulties >= medium
    for (const move of ordered) {
        const res = makeMove(gameState, move);
        if (res.ok && res.finalState.gameOver && res.finalState.winner === player) {
            return move;
        }
    }

    // Target depth per difficulty
    const maxDepth = difficulty === DIFFICULTIES.MEDIUM
        ? 2
        : difficulty === DIFFICULTIES.HARD
            ? 4
            : 6;

    const tt = difficulty === DIFFICULTIES.MASTER ? new Map() : null;
    let bestMove = ordered[0];

    // Iterative deepening: guarantees a strong result even if time budget expires mid-search
    for (let depth = 1; depth <= maxDepth; depth++) {
        if (Date.now() >= deadline && depth > 1) break;

        let depthBestMove = bestMove;
        let depthBestScore = -Infinity;
        let alpha = -Infinity;
        let aborted = false;

        // Search previous iteration's best move first
        const searchList = [bestMove, ...ordered.filter(m => m !== bestMove)];

        for (const move of searchList) {
            const res = makeMove(gameState, move);
            if (!res.ok) continue;

            const result = alphaBeta(res.finalState, depth - 1, alpha, Infinity, player, deadline, tt);
            if (result.aborted) {
                aborted = true;
                break;
            }

            // Tiny deterministic-free tie-breaker on medium so games stay varied
            const jitter = difficulty === DIFFICULTIES.MEDIUM ? (Math.random() * 0.35) : 0;
            const adjusted = result.score + jitter;
            if (adjusted > depthBestScore) {
                depthBestScore = adjusted;
                depthBestMove = move;
            }
            if (depthBestScore > alpha) alpha = depthBestScore;
        }

        if (!aborted) {
            bestMove = depthBestMove;
            if (depthBestScore >= 90000) break; // Forced win found
        } else {
            break;
        }
    }

    return bestMove;
}

/**
 * Convenience helper for the in-game Coach / Hint button.
 */
export function getHintMove(gameState) {
    return chooseBestMove(gameState, { difficulty: DIFFICULTIES.HARD, maxTimeMs: 350 });
}
