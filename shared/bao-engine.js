// Shared deterministic Bao game engine (plain JavaScript ES module).
// Supports two complete rulesets:
//   1. 'classic'   — Bao Classic / Quick (all pits start with 2 seeds, single direction,
//                    inner-row >=10 lock, capture opposite inner (<10) + full outer pit behind it regardless of count).
//   2. 'kiswahili' — Authentic Bao la Kiswahili (Namua + Mtaji phases, Nyumba, Kichwa, Kimbi,
//                    clockwise/counter-clockwise sowing, mandatory capture, inner-row win condition).
//
// Board indexing (32 pits, 0-31; matches 3D GameScene & 2D Board2D):
//   P2 Outer (left -> right from P1 view): 31  30  29  28  27  26  25  24
//   P2 Inner (left -> right from P1 view): 16  17  18  19  20  21  22  23
//   ---------------------------------------------------------------------
//   P1 Inner (left -> right from P1 view): 15  14  13  12  11  10   9   8
//   P1 Outer (left -> right from P1 view):  0   1   2   3   4   5   6   7

export const VARIANTS = Object.freeze({
    CLASSIC: 'classic',
    KISWAHILI: 'kiswahili',
});

export const P1_START = 0;
export const P1_END = 15;
export const P1_INNER_START = 8;
export const P1_INNER_END = 15;
export const P1_OUTER_START = 0;
export const P1_OUTER_END = 7;

export const P2_START = 16;
export const P2_END = 31;
export const P2_INNER_START = 16;
export const P2_INNER_END = 23;
export const P2_OUTER_START = 24;
export const P2_OUTER_END = 31;

// Authentic Bao la Kiswahili landmarks (seated left -> right along each player's inner row)
export const NYUMBA_PIT = Object.freeze({ 1: 11, 2: 19 });
export const LEFT_KICHWA = Object.freeze({ 1: 15, 2: 23 });
export const LEFT_KIMBI = Object.freeze({ 1: 14, 2: 22 });
export const RIGHT_KIMBI = Object.freeze({ 1: 9, 2: 17 });
export const RIGHT_KICHWA = Object.freeze({ 1: 8, 2: 16 });

const MAX_RELAY_STEPS = 512;

// --- Geometry Helpers ---

export function isPlayersPit(pitIndex, player) {
    if (!Number.isInteger(pitIndex)) return false;
    return player === 1
        ? pitIndex >= P1_START && pitIndex <= P1_END
        : pitIndex >= P2_START && pitIndex <= P2_END;
}

export function isInnerRow(pitIndex, player) {
    return player === 1
        ? pitIndex >= P1_INNER_START && pitIndex <= P1_INNER_END
        : pitIndex >= P2_INNER_START && pitIndex <= P2_INNER_END;
}

export function isOuterRow(pitIndex, player) {
    return player === 1
        ? pitIndex >= P1_OUTER_START && pitIndex <= P1_OUTER_END
        : pitIndex >= P2_OUTER_START && pitIndex <= P2_OUTER_END;
}

/**
 * Returns the opposing inner-row pit directly across the center divider, or -1 if outer row.
 */
export function getOpponentPit(pitIndex) {
    if (pitIndex >= P1_INNER_START && pitIndex <= P1_INNER_END) {
        return P2_INNER_START + (P1_INNER_END - pitIndex);
    }
    if (pitIndex >= P2_INNER_START && pitIndex <= P2_INNER_END) {
        return P1_INNER_START + (P2_INNER_END - pitIndex);
    }
    return -1;
}

/**
 * Returns the outer-row pit directly behind an inner-row pit (used in Classic double-row capture).
 */
export function getOuterPitBehind(innerPit) {
    if (innerPit >= P1_INNER_START && innerPit <= P1_INNER_END) {
        return P1_INNER_END - innerPit; // 15->0, 14->1, ..., 8->7
    }
    if (innerPit >= P2_INNER_START && innerPit <= P2_INNER_END) {
        return P2_OUTER_END - (innerPit - P2_INNER_START); // 16->31, 17->30, ..., 23->24
    }
    return -1;
}

/**
 * Advances one pit along a player's 16-pit ring.
 * 'ccw' (+1 mod 16): P1 0->7->8->15->0, P2 16->23->24->31->16 (matches original Classic direction).
 * 'cw'  (-1 mod 16): P1 15->8->7->0->15, P2 23->16->31->24->23 (left->right on own inner row).
 */
export function getNextPit(currentPit, player, direction = 'ccw') {
    const base = player === 1 ? 0 : 16;
    const local = currentPit - base;
    const delta = direction === 'cw' ? 15 : 1;
    return base + ((local + delta) % 16);
}

/**
 * Normalizes legacy gameType strings ('kujifunza' -> 'classic', 'kiswahili' -> 'kiswahili').
 */
export function normalizeVariant(variant) {
    if (variant === 'kiswahili') return VARIANTS.KISWAHILI;
    return VARIANTS.CLASSIC;
}

export function getPlayerInnerRange(player) {
    return player === 1 ? [P1_INNER_START, P1_INNER_END] : [P2_INNER_START, P2_INNER_END];
}

export function getPlayerRange(player) {
    return player === 1 ? [P1_START, P1_END] : [P2_START, P2_END];
}

/**
 * Counts seeds owned by a player across inner row, outer row, and hand.
 */
export function countPlayerSeeds(state, player) {
    const [innerStart, innerEnd] = getPlayerInnerRange(player);
    const outerStart = player === 1 ? P1_OUTER_START : P2_OUTER_START;
    const outerEnd = player === 1 ? P1_OUTER_END : P2_OUTER_END;
    let inner = 0;
    let outer = 0;
    for (let i = innerStart; i <= innerEnd; i++) inner += state.board[i] || 0;
    for (let i = outerStart; i <= outerEnd; i++) outer += state.board[i] || 0;
    const hand = player === 1 ? (state.player1?.seedsInHand || 0) : (state.player2?.seedsInHand || 0);
    return { inner, outer, hand, total: inner + outer + hand };
}

function innerRowSum(board, player) {
    const [start, end] = getPlayerInnerRange(player);
    let sum = 0;
    for (let i = start; i <= end; i++) sum += board[i];
    return sum;
}

// --- Initial State ---

/**
 * Creates a fresh Bao game state.
 * @param {'classic'|'kiswahili'|'kujifunza'} gameType
 * @returns {object}
 */
export function createGame(gameType = VARIANTS.CLASSIC) {
    const variant = normalizeVariant(gameType);
    const board = Array(32).fill(0);

    const state = {
        variant,
        board,
        player1: { seedsInHand: 0, captured: 0 },
        player2: { seedsInHand: 0, captured: 0 },
        nyumbaIntact: { 1: false, 2: false },
        currentPlayer: 1,
        phase: 'mtaji',
        moveNumber: 0,
        lastMove: null,
        gameOver: false,
        winner: null,
        message: 'Game starts. Player 1 to move.',
    };

    if (variant === VARIANTS.CLASSIC) {
        for (let i = 0; i < 32; i++) board[i] = 2;
        state.phase = 'mtaji';
    } else {
        // Authentic Bao la Kiswahili starting layout:
        // Nyumba = 6 seeds, two pits to each player's right = 2 seeds each (10 on board + 22 in hand = 32 each).
        board[11] = 6;
        board[10] = 2;
        board[9] = 2;

        board[19] = 6;
        board[18] = 2;
        board[17] = 2;

        state.player1.seedsInHand = 22;
        state.player2.seedsInHand = 22;
        state.nyumbaIntact = { 1: true, 2: true };
        state.phase = 'namua';
    }

    return state;
}

// --- Clone Helper ---

function cloneState(state) {
    const variant = normalizeVariant(state.variant || (state.phase === 'namua' ? 'kiswahili' : 'classic'));
    return {
        ...state,
        variant,
        board: [...state.board],
        player1: { seedsInHand: 0, captured: 0, ...(state.player1 || {}) },
        player2: { seedsInHand: 0, captured: 0, ...(state.player2 || {}) },
        nyumbaIntact: state.nyumbaIntact
            ? { 1: Boolean(state.nyumbaIntact[1]), 2: Boolean(state.nyumbaIntact[2]) }
            : { 1: false, 2: false },
    };
}

// =========================================================================
// CLASSIC / QUICK RULESET (Bug-fixed version of original bao-engine.js)
// =========================================================================

function getLegalMovesClassic(state, player) {
    if (state.gameOver) return [];
    const [start, end] = getPlayerRange(player);
    const moves = [];
    for (let i = start; i <= end; i++) {
        const seeds = state.board[i];
        if (seeds < 2) continue;
        // Inner-row pits with >= 10 seeds are locked in Classic mode; outer-row pits >= 10 remain playable.
        if (isInnerRow(i, player) && seeds >= 10) continue;
        moves.push({
            pitIndex: i,
            direction: 'ccw',
            kichwa: null,
            isCapture: false,
            label: `Pit ${i}`,
        });
    }
    return moves;
}

function isClassicCapture(board, pitIndex, player) {
    if (!isInnerRow(pitIndex, player)) return false;
    // Classic house rule: capture happens when last seed drops into an empty inner pit (now 1)
    // OR into a locked >=10 inner pit, facing an opponent inner pit with 1..9 seeds.
    if ((board[pitIndex] > 1 && board[pitIndex] < 10) || board[pitIndex] === 0) {
        return false;
    }
    const opponentPit = getOpponentPit(pitIndex);
    return opponentPit >= 0 && board[opponentPit] > 0 && board[opponentPit] < 10;
}

function makeMoveClassic(state, move) {
    const moveSequence = [];
    const temp = cloneState(state);
    const pitIndex = move?.pitIndex;
    const player = temp.currentPlayer;

    if (temp.gameOver) {
        return { ok: false, error: 'Game is already over.', finalState: temp, moveSequence, summary: { captured: 0, relays: 0 } };
    }
    if (!isPlayersPit(pitIndex, player)) {
        return { ok: false, error: 'Not your pit.', finalState: { ...temp, message: 'Invalid move: Not your pit.' }, moveSequence, summary: { captured: 0, relays: 0 } };
    }
    if (temp.board[pitIndex] < 2) {
        return { ok: false, error: 'Pit must have at least 2 seeds.', finalState: { ...temp, message: 'Invalid move: Pit must have at least 2 seeds.' }, moveSequence, summary: { captured: 0, relays: 0 } };
    }
    if (isInnerRow(pitIndex, player) && temp.board[pitIndex] >= 10) {
        return { ok: false, error: 'Inner pit with 10 or more seeds is locked.', finalState: { ...temp, message: 'Invalid move: Inner pit with 10+ seeds is locked.' }, moveSequence, summary: { captured: 0, relays: 0 } };
    }

    const board = temp.board;
    let seedsToSow = board[pitIndex];
    board[pitIndex] = 0;
    let currentPit = pitIndex;
    let steps = 0;
    let totalCaptured = 0;
    let relays = 0;

    moveSequence.push({ action: 'lift', fromPit: pitIndex, count: seedsToSow });

    while (seedsToSow > 0 && steps < MAX_RELAY_STEPS) {
        currentPit = getNextPit(currentPit, player, 'ccw');
        board[currentPit]++;
        seedsToSow--;
        steps++;

        moveSequence.push({ action: 'sow', toPit: currentPit, seedsLeft: seedsToSow });

        if (seedsToSow === 0) {
            if (board[currentPit] > 1 && board[currentPit] < 10) {
                seedsToSow = board[currentPit];
                board[currentPit] = 0;
                relays++;
                moveSequence.push({ action: 'relay', fromPit: currentPit, count: seedsToSow });
            } else if (board[currentPit] >= 10 && !isClassicCapture(board, currentPit, player)) {
                if (!isInnerRow(currentPit, player)) {
                    seedsToSow = board[currentPit];
                    board[currentPit] = 0;
                    relays++;
                    moveSequence.push({ action: 'relay', fromPit: currentPit, count: seedsToSow });
                }
                // Inner-row >= 10 without capture stops the turn cleanly.
            } else if (isClassicCapture(board, currentPit, player)) {
                const opponentPit = getOpponentPit(currentPit);
                const backOpponentPit = getOuterPitBehind(opponentPit);
                const frontCount = board[opponentPit] > 0 && board[opponentPit] < 10 ? board[opponentPit] : 0;
                // Outer-row pits are never locked: when the front inner pit (<10) is captured,
                // capture ALL seeds in the outer-row pit directly behind it regardless of seed count.
                const backCount = backOpponentPit >= 0 && board[backOpponentPit] > 0
                    ? board[backOpponentPit]
                    : 0;
                const capturedSeeds = frontCount + backCount;

                if (capturedSeeds > 0) {
                    if (frontCount > 0) {
                        board[opponentPit] = 0;
                        moveSequence.push({ action: 'capture', fromPit: opponentPit, toPit: currentPit, count: frontCount });
                    }
                    if (backCount > 0) {
                        board[backOpponentPit] = 0;
                        moveSequence.push({ action: 'capture', fromPit: backOpponentPit, toPit: currentPit, count: backCount });
                    }
                    totalCaptured += capturedSeeds;
                    seedsToSow = capturedSeeds;
                }
            }
        }
    }

    // Safety refund if MAX_RELAY_STEPS halted mid-sow (preserves seed conservation!)
    if (seedsToSow > 0) {
        board[currentPit] += seedsToSow;
        seedsToSow = 0;
    }

    if (player === 1) temp.player1.captured += totalCaptured;
    else temp.player2.captured += totalCaptured;

    const nextPlayer = player === 1 ? 2 : 1;
    const nextLegal = getLegalMovesClassic({ ...temp, board, currentPlayer: nextPlayer, gameOver: false }, nextPlayer);
    const gameOver = nextLegal.length === 0;
    const winner = gameOver ? player : null;

    const finalState = {
        ...temp,
        board,
        currentPlayer: gameOver ? player : nextPlayer,
        moveNumber: (temp.moveNumber || 0) + 1,
        lastMove: { player, pitIndex, direction: 'ccw', captured: totalCaptured },
        gameOver,
        winner,
        message: gameOver
            ? `Player ${winner} wins!`
            : totalCaptured > 0
                ? `Player ${player} captured ${totalCaptured} seeds! Player ${nextPlayer}'s turn.`
                : `Player ${nextPlayer}'s turn.`,
    };

    return { ok: true, finalState, moveSequence, summary: { captured: totalCaptured, relays } };
}

// =========================================================================
// AUTHENTIC BAO LA KISWAHILI RULESET (Namua + Mtaji, Nyumba, Kichwa, Kimbi)
// =========================================================================

/**
 * Determines which Kichwa entry option(s) apply when capturing at `captureInnerPit`.
 * - Left Kichwa / Left Kimbi -> forced 'left' (enters Left Kichwa going 'cw')
 * - Right Kichwa / Right Kimbi -> forced 'right' (enters Right Kichwa going 'ccw')
 * - Middle 4 pits -> 'choice' on opening capture, or retains active direction on chained capture.
 */
function getCaptureKichwaRule(captureInnerPit, player) {
    if (captureInnerPit === LEFT_KICHWA[player] || captureInnerPit === LEFT_KIMBI[player]) {
        return 'left';
    }
    if (captureInnerPit === RIGHT_KICHWA[player] || captureInnerPit === RIGHT_KIMBI[player]) {
        return 'right';
    }
    return 'choice';
}

function kichwaEntry(kichwa, player) {
    if (kichwa === 'left') {
        return { enterPit: LEFT_KICHWA[player], direction: 'cw' };
    }
    return { enterPit: RIGHT_KICHWA[player], direction: 'ccw' };
}

function canCaptureAtInnerPit(board, pitIndex, player) {
    if (!isInnerRow(pitIndex, player)) return false;
    if (board[pitIndex] <= 0) return false;
    const opp = getOpponentPit(pitIndex);
    return opp >= 0 && board[opp] > 0;
}

/**
 * Checks whether starting from `pitIndex` in `direction` during Mtaji phase reaches a direct capture
 * on its very first lap (authentic rule: pits with >= 16 seeds cannot make a capturing move).
 */
function mtajiMoveCaptures(board, pitIndex, player, direction) {
    const seeds = board[pitIndex];
    if (seeds < 2 || seeds >= 16) return false;
    let cur = pitIndex;
    for (let s = 0; s < seeds; s++) {
        cur = getNextPit(cur, player, direction);
    }
    if (!isInnerRow(cur, player)) return false;
    // Last seed must land in an ALREADY occupied pit (count >= 1 before landing) opposite a non-empty opponent pit.
    if (board[cur] === 0) return false;
    const opp = getOpponentPit(cur);
    return opp >= 0 && board[opp] > 0;
}

/**
 * Returns every legal move for `player` in Authentic Bao la Kiswahili.
 */
function getLegalMovesKiswahili(state, player) {
    if (state.gameOver) return [];
    const board = state.board;
    const [innerStart, innerEnd] = getPlayerInnerRange(player);
    const [start, end] = getPlayerRange(player);
    const hand = player === 1 ? (state.player1?.seedsInHand || 0) : (state.player2?.seedsInHand || 0);
    const nyumba = NYUMBA_PIT[player];
    const nyumbaIntact = Boolean(state.nyumbaIntact?.[player]) && board[nyumba] >= 6;

    // --- PHASE 1: NAMUA (player still has seeds in hand) ---
    if (hand > 0) {
        const captures = [];
        for (let i = innerStart; i <= innerEnd; i++) {
            if (canCaptureAtInnerPit(board, i, player)) {
                const rule = getCaptureKichwaRule(i, player);
                if (rule === 'left') {
                    captures.push({ pitIndex: i, direction: 'cw', kichwa: 'left', isCapture: true, label: 'Capture (Left Kichwa)' });
                } else if (rule === 'right') {
                    captures.push({ pitIndex: i, direction: 'ccw', kichwa: 'right', isCapture: true, label: 'Capture (Right Kichwa)' });
                } else {
                    captures.push({ pitIndex: i, direction: 'cw', kichwa: 'left', isCapture: true, label: 'Capture → Left Kichwa (↻)' });
                    captures.push({ pitIndex: i, direction: 'ccw', kichwa: 'right', isCapture: true, label: 'Capture → Right Kichwa (↺)' });
                }
            }
        }
        // Mandatory capture in Namua
        if (captures.length > 0) return captures;

        // No capture -> Takata in Namua:
        // Priority 1: Non-Nyumba inner pits with >= 2 seeds.
        // Priority 2: Non-Nyumba inner pits with 1 seed (or Nyumba tax if Nyumba is the only occupied pit).
        const nonNyumbaMulti = [];
        const nonNyumbaSingle = [];
        for (let i = innerStart; i <= innerEnd; i++) {
            if (board[i] === 0) continue;
            if (nyumbaIntact && i === nyumba) continue;
            if (board[i] >= 2) nonNyumbaMulti.push(i);
            else nonNyumbaSingle.push(i);
        }

        let eligiblePits;
        let isTaxingNyumba = false;
        if (nonNyumbaMulti.length > 0) {
            eligiblePits = nonNyumbaMulti;
        } else if (nonNyumbaSingle.length > 0) {
            eligiblePits = nonNyumbaSingle;
        } else if (board[nyumba] > 0) {
            eligiblePits = [nyumba];
            isTaxingNyumba = nyumbaIntact;
        } else {
            return [];
        }

        const takataMoves = [];
        for (const pit of eligiblePits) {
            takataMoves.push({
                pitIndex: pit,
                direction: 'cw',
                kichwa: null,
                isCapture: false,
                taxNyumba: isTaxingNyumba,
                label: isTaxingNyumba ? 'Tax Nyumba (↻)' : 'Sow Right (↻)',
            });
            takataMoves.push({
                pitIndex: pit,
                direction: 'ccw',
                kichwa: null,
                isCapture: false,
                taxNyumba: isTaxingNyumba,
                label: isTaxingNyumba ? 'Tax Nyumba (↺)' : 'Sow Left (↺)',
            });
        }
        return takataMoves;
    }

    // --- PHASE 2: MTAJI (0 seeds in hand) ---
    const captureMoves = [];
    const innerTakata = [];
    const outerTakata = [];

    for (let i = start; i <= end; i++) {
        if (board[i] < 2) continue;
        for (const dir of ['cw', 'ccw']) {
            if (mtajiMoveCaptures(board, i, player, dir)) {
                captureMoves.push({
                    pitIndex: i,
                    direction: dir,
                    kichwa: null,
                    isCapture: true,
                    label: dir === 'cw' ? 'Capture (↻)' : 'Capture (↺)',
                });
            } else {
                const entry = {
                    pitIndex: i,
                    direction: dir,
                    kichwa: null,
                    isCapture: false,
                    label: dir === 'cw' ? 'Sow (↻)' : 'Sow (↺)',
                };
                if (isInnerRow(i, player)) innerTakata.push(entry);
                else outerTakata.push(entry);
            }
        }
    }

    // Mandatory capture if any capturing move exists
    if (captureMoves.length > 0) return captureMoves;

    // Otherwise takata from inner row if possible (avoiding emptying intact Nyumba if another inner pit exists)
    if (innerTakata.length > 0) {
        const nonNyumba = nyumbaIntact ? innerTakata.filter(m => m.pitIndex !== nyumba) : innerTakata;
        return nonNyumba.length > 0 ? nonNyumba : innerTakata;
    }
    return outerTakata;
}

/**
 * Executes a validated Bao la Kiswahili move (Namua or Mtaji).
 */
function makeMoveKiswahili(state, move) {
    const moveSequence = [];
    const temp = cloneState(state);
    const player = temp.currentPlayer;
    const opponent = player === 1 ? 2 : 1;

    if (temp.gameOver) {
        return { ok: false, error: 'Game is already over.', finalState: temp, moveSequence, summary: { captured: 0, relays: 0 } };
    }

    const legalMoves = getLegalMovesKiswahili(temp, player);
    if (legalMoves.length === 0) {
        temp.gameOver = true;
        temp.winner = opponent;
        temp.message = `Player ${opponent} wins!`;
        return { ok: false, error: 'No legal moves remaining.', finalState: temp, moveSequence, summary: { captured: 0, relays: 0 } };
    }

    // Match requested move against legal moves
    const reqPit = move?.pitIndex;
    const reqDir = move?.direction;
    const reqKichwa = move?.kichwa || null;

    let chosen = legalMoves.find(m =>
        m.pitIndex === reqPit &&
        (!reqDir || m.direction === reqDir) &&
        (!reqKichwa || m.kichwa === reqKichwa)
    );
    // If only one legal move exists for that pit (e.g., forced left/right Kichwa), allow omitting direction/kichwa
    if (!chosen) {
        const forPit = legalMoves.filter(m => m.pitIndex === reqPit);
        if (forPit.length === 1) {
            chosen = forPit[0];
        }
    }
    if (!chosen) {
        const mustCapture = legalMoves[0]?.isCapture;
        const msg = mustCapture
            ? 'Invalid move: Capture (mtaji) is mandatory.'
            : 'Invalid move: Choose a highlighted legal pit and direction.';
        return { ok: false, error: msg, finalState: { ...temp, message: msg }, moveSequence, summary: { captured: 0, relays: 0 } };
    }

    const board = temp.board;
    const nyumba = NYUMBA_PIT[player];
    const oppNyumba = NYUMBA_PIT[opponent];
    const playerObj = player === 1 ? temp.player1 : temp.player2;
    const isCaptureTurn = chosen.isCapture;
    let direction = chosen.direction;
    let seedsInHand = 0;
    let currentPit = chosen.pitIndex;
    let enterPitFirst = null; // When sowing captured seeds, 1st seed drops INTO kichwa
    let totalCaptured = 0;
    let relays = 0;
    let steps = 0;
    let endedInNyumba = false;

    // --- OPENING ACTION ---
    if (playerObj.seedsInHand > 0) {
        // Namua: plant 1 seed from hand into chosen inner pit
        playerObj.seedsInHand--;
        board[chosen.pitIndex]++;
        moveSequence.push({ action: 'plant', player, toPit: chosen.pitIndex });

        if (isCaptureTurn) {
            // Capture opposing inner pit immediately
            const oppPit = getOpponentPit(chosen.pitIndex);
            const captured = board[oppPit];
            board[oppPit] = 0;
            if (oppPit === oppNyumba) temp.nyumbaIntact[opponent] = false;
            totalCaptured += captured;
            seedsInHand = captured;

            const chosenKichwa = chosen.kichwa || (direction === 'cw' ? 'left' : 'right');
            const entry = kichwaEntry(chosenKichwa, player);
            direction = entry.direction;
            enterPitFirst = entry.enterPit;

            moveSequence.push({
                action: 'capture',
                fromPit: oppPit,
                toPit: chosen.pitIndex,
                enterPit: entry.enterPit,
                count: captured,
            });
        } else if (chosen.taxNyumba) {
            // Authentic Nyumba taxation: sow only 2 seeds out of Nyumba, keeping Nyumba intact!
            board[chosen.pitIndex] -= 2;
            seedsInHand = 2;
            moveSequence.push({ action: 'lift', fromPit: chosen.pitIndex, count: 2 });
        } else {
            // Takata in Namua: lift all seeds from the pit we just planted into
            seedsInHand = board[chosen.pitIndex];
            board[chosen.pitIndex] = 0;
            if (chosen.pitIndex === nyumba) temp.nyumbaIntact[player] = false;
            moveSequence.push({ action: 'lift', fromPit: chosen.pitIndex, count: seedsInHand });
        }
    } else {
        // Mtaji phase: lift all seeds from chosen pit
        seedsInHand = board[chosen.pitIndex];
        board[chosen.pitIndex] = 0;
        if (chosen.pitIndex === nyumba) temp.nyumbaIntact[player] = false;
        moveSequence.push({ action: 'lift', fromPit: chosen.pitIndex, count: seedsInHand });
    }

    // Immediate inner-row elimination check after opening capture
    let instantWin = innerRowSum(board, opponent) === 0;

    // --- SOWING, RELAY & CHAINED CAPTURE LOOP ---
    while (!instantWin && seedsInHand > 0 && steps < MAX_RELAY_STEPS) {
        if (enterPitFirst !== null) {
            currentPit = enterPitFirst;
            enterPitFirst = null;
        } else {
            currentPit = getNextPit(currentPit, player, direction);
        }

        board[currentPit]++;
        seedsInHand--;
        steps++;
        moveSequence.push({ action: 'sow', toPit: currentPit, seedsLeft: seedsInHand });

        if (seedsInHand === 0) {
            const landedCount = board[currentPit];

            // Landed in previously empty pit (now 1 seed) -> turn ends!
            if (landedCount === 1) {
                break;
            }

            // Check chained capture (ONLY allowed during a mtaji / capturing turn!)
            const oppPit = getOpponentPit(currentPit);
            if (isCaptureTurn && isInnerRow(currentPit, player) && oppPit >= 0 && board[oppPit] > 0) {
                const captured = board[oppPit];
                board[oppPit] = 0;
                if (oppPit === oppNyumba) temp.nyumbaIntact[opponent] = false;
                totalCaptured += captured;
                seedsInHand = captured;

                const rule = getCaptureKichwaRule(currentPit, player);
                const kichwa = rule === 'choice' ? (direction === 'cw' ? 'left' : 'right') : rule;
                const entry = kichwaEntry(kichwa, player);
                direction = entry.direction;
                enterPitFirst = entry.enterPit;

                moveSequence.push({
                    action: 'capture',
                    fromPit: oppPit,
                    toPit: currentPit,
                    enterPit: entry.enterPit,
                    count: captured,
                });

                if (innerRowSum(board, opponent) === 0) {
                    instantWin = true;
                    break;
                }
                continue;
            }

            // Intact Nyumba stop rule (preserves Nyumba when landing there without capturing)
            if (currentPit === nyumba && temp.nyumbaIntact[player] && landedCount >= 6) {
                if (!isCaptureTurn || move?.stopInNyumba !== false) {
                    endedInNyumba = true;
                    break;
                }
            }

            // Standard relay sowing
            seedsInHand = board[currentPit];
            board[currentPit] = 0;
            if (currentPit === nyumba) temp.nyumbaIntact[player] = false;
            relays++;
            moveSequence.push({ action: 'relay', fromPit: currentPit, count: seedsInHand });
        }
    }

    // Safety refund if MAX_RELAY_STEPS halted mid-sow
    if (seedsInHand > 0) {
        board[currentPit] += seedsInHand;
        seedsInHand = 0;
    }

    playerObj.captured += totalCaptured;

    // Update phase if both players have finished planting from hand
    const nextPhase = (temp.player1.seedsInHand === 0 && temp.player2.seedsInHand === 0) ? 'mtaji' : 'namua';

    // Check win condition: opponent inner row empty OR opponent has no legal moves
    let gameOver = instantWin || innerRowSum(board, opponent) === 0;
    if (!gameOver) {
        const nextCheckState = {
            ...temp,
            board,
            phase: nextPhase,
            currentPlayer: opponent,
            gameOver: false,
        };
        if (getLegalMovesKiswahili(nextCheckState, opponent).length === 0) {
            gameOver = true;
        }
    }

    const winner = gameOver ? player : null;
    const message = gameOver
        ? `Player ${winner} wins!`
        : totalCaptured > 0
            ? `Player ${player} captured ${totalCaptured} seeds! Player ${opponent}'s turn.`
            : endedInNyumba
                ? `Player ${player} rested in Nyumba. Player ${opponent}'s turn.`
                : `Player ${opponent}'s turn.`;

    const finalState = {
        ...temp,
        board,
        phase: nextPhase,
        currentPlayer: gameOver ? player : opponent,
        moveNumber: (temp.moveNumber || 0) + 1,
        lastMove: {
            player,
            pitIndex: chosen.pitIndex,
            direction: chosen.direction,
            kichwa: chosen.kichwa,
            captured: totalCaptured,
        },
        gameOver,
        winner,
        message,
    };

    return {
        ok: true,
        finalState,
        moveSequence,
        summary: { captured: totalCaptured, relays, endedInNyumba },
    };
}

// --- Unified Public API ---

/**
 * Returns all legal moves for `player` in the current game state.
 */
export function getLegalMoves(state, player = state?.currentPlayer) {
    if (!state || state.gameOver) return [];
    const variant = normalizeVariant(state.variant || (state.phase === 'namua' ? 'kiswahili' : 'classic'));
    return variant === VARIANTS.KISWAHILI
        ? getLegalMovesKiswahili(state, player)
        : getLegalMovesClassic(state, player);
}

/**
 * Validates whether a move is legal without mutating state.
 */
export function validateMove(state, move) {
    const legal = getLegalMoves(state, state.currentPlayer);
    const pitIndex = move?.pitIndex;
    const dir = move?.direction;
    const kichwa = move?.kichwa;
    return legal.some(m =>
        m.pitIndex === pitIndex &&
        (!dir || m.direction === dir) &&
        (!kichwa || m.kichwa === kichwa)
    );
}

/**
 * Processes a move in either Classic or Bao la Kiswahili ruleset.
 */
export function makeMove(gameState, move) {
    const variant = normalizeVariant(gameState.variant || (gameState.phase === 'namua' ? 'kiswahili' : 'classic'));
    return variant === VARIANTS.KISWAHILI
        ? makeMoveKiswahili(gameState, move)
        : makeMoveClassic(gameState, move);
}
