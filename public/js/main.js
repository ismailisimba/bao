// Bao Game Unified Offline-First + Online Multiplayer Controller (Plain JS ESM)
import {
    createGame,
    getLegalMoves,
    makeMove,
    countPlayerSeeds,
    normalizeVariant,
} from '/shared/bao-engine.js';
import { chooseBestMove, getHintMove } from '/shared/bao-ai.js';

import GameScene from './GameScene.js';
import Board2D from './Board2D.js';
import { audio } from './audio.js';
import { pickHistoryQuote } from './historyQuotes.js';
import {
    isNativeApp,
    getPlatformName,
    apiUrl,
    getPublicWebBase,
    setHapticsEnabled,
    hapticLight,
    shareInvite,
    isOnlineNow,
    watchNetwork,
    initNativeBridge,
} from './native.js';
import {
    loadSettings,
    saveSettings,
    loadOfflineSave,
    saveOfflineMatch,
    clearOfflineSave,
    loadOfflineStats,
    recordOfflineOutcome,
    loadPendingAiResults,
    enqueuePendingAiResult,
    removePendingAiResult,
    loadToken,
    saveToken,
} from './offline-store.js';
import {
    connectToServer,
    disconnectServer,
    joinLobbyRoom,
    leaveLobbyRoom,
    joinMatchQueue,
    leaveMatchQueue,
    joinGameRoom,
    leaveGameRoom,
    sendMove,
    resignGame,
    offerDraw,
    respondDraw,
    requestRematch,
    sendEmote,
} from './socket-client.js';
import {
    el,
    openModal,
    closeModal,
    confirmAction,
    showToast,
    formatTimeClock,
} from './ui-helpers.js';

// =========================================================================
// APP STATE
// =========================================================================
let settings = null;
let token = null;
let authUser = null; // { userId, baoProfileId, displayName, isGuest, authProvider, elo }
let isOnline = true;
let activeScreen = 'home-screen';

// Active session: { kind: 'offline-ai' | 'passplay' | 'online', gameId?, variant, difficulty?, state, history: [], myPlayerNum, inviteCode?, timeControl?, turnDeadline?, presence? }
let session = null;
let selectedPitForChoice = null;
let pendingInviteCode = null;
let pendingInviteInfo = null;
let pendingPostAuthAction = null;
let googleAuthConfig = { googleSignInEnabled: false, googleClientId: null };
let isInQueue = false;
let clockInterval = null;
let reconnectInterval = null;
let reconnectGraceDeadline = null;
let lastEloSummary = null;
let leaderboardPage = 1;
let leaderboardMode = 'all';

// Board renderers (lazy-initialized)
let scene3D = null;
let board2D = null;
let activeBoard = null;

// Dedicated AI Web Worker (with graceful inline fallback)
let aiWorker = null;
let aiReqCounter = 0;
const aiPending = new Map();

function initAiWorker() {
    if (aiWorker || typeof Worker === 'undefined') return;
    try {
        aiWorker = new Worker('./js/ai-worker.js', { type: 'module' });
        aiWorker.addEventListener('message', (e) => {
            const { id, ok, move } = e.data || {};
            const resolver = aiPending.get(id);
            if (!resolver) return;
            aiPending.delete(id);
            resolver(ok ? move : null);
        });
        aiWorker.addEventListener('error', () => {
            // Worker failed (e.g. older WebView) — fall back cleanly to inline AI
            aiWorker = null;
            for (const resolver of aiPending.values()) resolver(null);
            aiPending.clear();
        });
    } catch {
        aiWorker = null;
    }
}

function requestAiMove(state, difficulty, type = 'move') {
    initAiWorker();
    if (!aiWorker) {
        return new Promise((resolve) => {
            setTimeout(() => {
                resolve(type === 'hint' ? getHintMove(state) : chooseBestMove(state, { difficulty }));
            }, 60);
        });
    }
    return new Promise((resolve) => {
        const id = ++aiReqCounter;
        const timeout = setTimeout(() => {
            if (aiPending.has(id)) {
                aiPending.delete(id);
                resolve(chooseBestMove(state, { difficulty, maxTimeMs: 120 }));
            }
        }, 2500);
        aiPending.set(id, (move) => {
            clearTimeout(timeout);
            resolve(move);
        });
        aiWorker.postMessage({ id, type, state, difficulty });
    });
}

// =========================================================================
// HELPERS
// =========================================================================
function parseJwt(t) {
    try {
        const b64 = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(b64));
    } catch {
        return null;
    }
}

async function apiFetch(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    return fetch(apiUrl(path), { ...options, headers });
}

function generateClientMatchId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return `ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

function showScreen(screenId) {
    activeScreen = screenId;
    for (const id of ['home-screen', 'lobby-screen', 'game-screen']) {
        const node = document.getElementById(id);
        if (node) node.hidden = id !== screenId;
    }
    if (screenId === 'lobby-screen') {
        joinLobbyRoom();
    } else {
        leaveLobbyRoom();
    }
    if (screenId !== 'game-screen') {
        scene3D?.setPaused(true);
        hideTurnProgressBar();
        stopTimers();
    } else if (settings?.renderMode === '3d') {
        scene3D?.setPaused(false);
    }
}

function hideTurnProgressBar() {
    const wrap = document.getElementById('turn-progress-bar');
    if (wrap) wrap.hidden = true;
}

function handleAnimationProgress(info) {
    const wrap = document.getElementById('turn-progress-bar');
    const prog = document.getElementById('turn-progress');
    const labelEl = document.getElementById('turn-progress-label');
    const countEl = document.getElementById('turn-progress-count');
    if (!wrap || !prog) return;

    if (!info) {
        wrap.hidden = true;
        prog.value = 0;
        return;
    }

    const actionLabels = {
        plant: 'Planting',
        lift: 'Lifting',
        relay: 'Relaying',
        capture: 'Capturing',
        sow: 'Sowing',
    };
    wrap.hidden = false;
    prog.max = 1;
    prog.value = Math.max(0, Math.min(1, Number(info.progress) || 0));
    if (labelEl) labelEl.textContent = actionLabels[info.action] || 'Sowing';
    if (countEl) {
        const cur = Math.min(info.totalSteps || 1, Math.max(0, info.currentStep || 0));
        countEl.textContent = `${cur} / ${info.totalSteps || 1}`;
    }
}

function updateNetworkUI(online) {
    isOnline = Boolean(online);
    const pill = document.getElementById('network-pill');
    const txt = document.getElementById('network-pill-text');
    if (pill) {
        pill.classList.toggle('online', isOnline);
        pill.classList.toggle('offline', !isOnline);
    }
    if (txt) txt.textContent = isOnline ? 'Online' : 'Offline';
}

// =========================================================================
// BOARD RENDERER LIFECYCLE (3D + 2D)
// =========================================================================
async function ensureActiveBoard() {
    const use2D = settings.renderMode === '2d';
    const canvas = document.getElementById('game-canvas');
    const overlay = document.getElementById('pit-count-overlay');
    const host2D = document.getElementById('board-2d-host');
    const toggleBtn = document.getElementById('toggle-render-btn');

    if (use2D) {
        if (canvas) canvas.hidden = true;
        if (overlay) overlay.hidden = true;
        if (host2D) host2D.hidden = false;
        scene3D?.setPaused(true);

        if (!board2D) {
            board2D = new Board2D(host2D, handlePitTap, {
                animSpeed: settings.animSpeed,
                showPitCounts: settings.showPitCounts,
                boardTheme: settings.boardTheme,
                seedStyle: settings.seedStyle,
            });
            await board2D.init();
        } else {
            board2D.setOptions({
                animSpeed: settings.animSpeed,
                showPitCounts: settings.showPitCounts,
                boardTheme: settings.boardTheme,
                seedStyle: settings.seedStyle,
            });
        }
        board2D.onAnimationComplete = handleAnimationComplete;
        board2D.onAnimationProgress = handleAnimationProgress;
        activeBoard = board2D;
        if (toggleBtn) toggleBtn.textContent = '3D';
        document.getElementById('loading-overlay')?.classList.add('hidden');
        return activeBoard;
    }

    // 3D Mode with automatic WebGL fallback to 2D
    if (host2D) host2D.hidden = true;
    if (canvas) canvas.hidden = false;
    if (overlay) overlay.hidden = false;

    if (!scene3D) {
        try {
            const loading = document.getElementById('loading-overlay');
            loading?.classList.remove('hidden');
            scene3D = new GameScene(canvas, handlePitTap, {
                environment: settings.environment,
                boardTheme: settings.boardTheme,
                seedStyle: settings.seedStyle,
                showPitCounts: settings.showPitCounts,
                animSpeed: settings.animSpeed,
                graphicsQuality: settings.graphicsQuality,
            });
            scene3D.onAnimationComplete = handleAnimationComplete;
            scene3D.onAnimationProgress = handleAnimationProgress;
            await scene3D.init();
        } catch (err) {
            console.warn('WebGL 3D unavailable, switching to 2D Tactile Board:', err);
            settings = await saveSettings({ renderMode: '2d' });
            showToast('Switched to 2D board for best compatibility.', 'info');
            return ensureActiveBoard();
        }
    } else {
        scene3D.setOptions({
            environment: settings.environment,
            boardTheme: settings.boardTheme,
            seedStyle: settings.seedStyle,
            showPitCounts: settings.showPitCounts,
            animSpeed: settings.animSpeed,
            graphicsQuality: settings.graphicsQuality,
        });
        scene3D.onAnimationComplete = handleAnimationComplete;
        scene3D.onAnimationProgress = handleAnimationProgress;
        scene3D.setPaused(false);
        document.getElementById('loading-overlay')?.classList.add('hidden');
    }

    activeBoard = scene3D;
    if (toggleBtn) toggleBtn.textContent = '2D';
    return activeBoard;
}

// =========================================================================
// HOME HUB REFRESH
// =========================================================================
async function refreshHomeHub() {
    // Variant buttons
    document.getElementById('variant-classic-btn')?.classList.toggle('active', settings.variant === 'classic');
    document.getElementById('variant-kiswahili-btn')?.classList.toggle('active', settings.variant === 'kiswahili');

    // Difficulty chips
    document.querySelectorAll('.chip-btn[data-diff]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.diff === settings.difficulty);
    });

    // Saved offline matches
    const [aiSave, ppSave, stats] = await Promise.all([
        loadOfflineSave('ai'),
        loadOfflineSave('passplay'),
        loadOfflineStats(),
    ]);

    const resumeAiBtn = document.getElementById('resume-offline-ai-btn');
    if (resumeAiBtn) {
        resumeAiBtn.hidden = !aiSave;
        if (aiSave) {
            const vLabel = aiSave.variant === 'kiswahili' ? 'Kiswahili' : 'Classic';
            resumeAiBtn.textContent = `Resume saved (${vLabel} · ${aiSave.difficulty})`;
        }
    }

    const resumePpBtn = document.getElementById('resume-passplay-btn');
    if (resumePpBtn) resumePpBtn.hidden = !ppSave;

    const totalAiW = Object.values(stats.ai).reduce((a, b) => a + (b.wins || 0), 0);
    const totalAiL = Object.values(stats.ai).reduce((a, b) => a + (b.losses || 0), 0);
    const statEl = document.getElementById('offline-ai-stat');
    if (statEl) {
        statEl.textContent = `Local record: ${totalAiW}W – ${totalAiL}L${stats.bestStreak > 1 ? ` · Best streak: ${stats.bestStreak}` : ''}`;
    }

    // Local P1/P2 names
    const p1In = document.getElementById('local-p1-name');
    const p2In = document.getElementById('local-p2-name');
    if (p1In && settings.player1LocalName) p1In.value = settings.player1LocalName;
    if (p2In && settings.player2LocalName) p2In.value = settings.player2LocalName;

    // Online account preview
    const accLabel = document.getElementById('home-account-label');
    const eloPill = document.getElementById('home-elo-pill');
    if (authUser) {
        if (accLabel) accLabel.textContent = `${authUser.displayName}${authUser.isGuest ? ' (Guest)' : ''}`;
        if (eloPill) {
            eloPill.hidden = false;
            eloPill.textContent = `${authUser.elo ?? 1200} ELO`;
        }
    } else {
        if (accLabel) accLabel.textContent = isOnline ? 'Sign in or play as guest' : 'Offline — local modes ready';
        if (eloPill) eloPill.hidden = true;
    }

    // Invite banner on Home
    const callout = document.getElementById('home-invite-callout');
    if (callout) {
        callout.hidden = !pendingInviteCode;
        if (pendingInviteCode) {
            const sum = document.getElementById('home-invite-summary');
            if (sum) {
                const host = pendingInviteInfo?.hostName || 'A friend';
                const vName = pendingInviteInfo?.variant === 'kiswahili' ? 'Bao la Kiswahili' : 'Bao Classic';
                sum.textContent = `${host} invited you to a ${vName} match (code ${pendingInviteCode}).`;
            }
        }
    }
}

// =========================================================================
// OFFLINE GAMEPLAY (VS AI & PASS AND PLAY)
// =========================================================================
async function startOfflineMatch({ kind, resumeSave = null }) {
    lastEloSummary = null;
    selectedPitForChoice = null;
    hideDirectionPicker();
    hideWaitingRoom();

    if (resumeSave) {
        const savedMoveNum = resumeSave.state?.moveNumber || 0;
        const savedLog = Array.isArray(resumeSave.moveLog) ? resumeSave.moveLog : [];
        const incompleteMoveLog = Boolean(resumeSave.incompleteMoveLog) || (savedMoveNum > 0 && savedLog.length < savedMoveNum);
        session = {
            kind,
            variant: resumeSave.state?.variant || resumeSave.variant || 'classic',
            difficulty: resumeSave.difficulty || settings.difficulty,
            state: resumeSave.state,
            history: resumeSave.history || [],
            myPlayerNum: 1,
            p1Name: resumeSave.p1Name || 'You',
            p2Name: resumeSave.p2Name || (kind === 'offline-ai' ? `Computer (${labelDifficulty(resumeSave.difficulty)})` : 'Player 2'),
            clientMatchId: resumeSave.clientMatchId || generateClientMatchId(),
            moveLog: savedLog,
            incompleteMoveLog,
            usedUndo: Boolean(resumeSave.usedUndo),
            startedAt: resumeSave.startedAt || Date.now(),
        };
    } else {
        const variant = settings.variant;
        const difficulty = settings.difficulty;
        const p1Name = kind === 'passplay'
            ? (document.getElementById('local-p1-name')?.value.trim() || 'Player 1')
            : (authUser?.displayName || 'You');
        const p2Name = kind === 'passplay'
            ? (document.getElementById('local-p2-name')?.value.trim() || 'Player 2')
            : `Computer (${labelDifficulty(difficulty)})`;

        if (kind === 'passplay') {
            settings = await saveSettings({ player1LocalName: p1Name, player2LocalName: p2Name });
        }

        const state = createGame(variant);
        state.player1_name = p1Name;
        state.player2_name = p2Name;
        state.vsAi = kind === 'offline-ai';
        session = {
            kind,
            variant,
            difficulty,
            state,
            history: [],
            myPlayerNum: 1,
            p1Name,
            p2Name,
            clientMatchId: generateClientMatchId(),
            moveLog: [],
            incompleteMoveLog: false,
            usedUndo: false,
            startedAt: Date.now(),
        };
        await saveOfflineMatch(kind === 'passplay' ? 'passplay' : 'ai', session);
    }

    showScreen('game-screen');
    setupGameControlsForSession();
    const board = await ensureActiveBoard();
    const viewP1 = session.kind === 'passplay' && settings.autoFlipPassPlay
        ? session.state.currentPlayer === 1
        : true;
    board.orientCameraForPlayer(viewP1, true);
    board.renderGameState(session.state, viewP1);
    updateGameHud();
    refreshLegalHighlights();

    if (session.kind === 'offline-ai' && !session.state.gameOver && session.state.currentPlayer === 2) {
        triggerOfflineAiTurn();
    }
}

function labelDifficulty(diff) {
    return { easy: 'Beginner', medium: 'Club', hard: 'Champion', master: 'Master' }[diff] || 'Club';
}

async function executeOfflineMove(move) {
    if (!session || session.state.gameOver) return;
    // Save snapshot for Undo (only save on human turn so Undo returns to human's decision!)
    if (session.kind === 'passplay' || session.state.currentPlayer === 1) {
        session.history.push(structuredClone(session.state));
        if (session.history.length > 8) session.history.shift();
    }

    const moverPlayer = session.state.currentPlayer;
    const moverName = moverPlayer === 1 ? session.p1Name : session.p2Name;

    const res = makeMove(session.state, move);
    if (!res.ok) {
        audio.playInvalid();
        showToast(res.error || 'Invalid move', 'error');
        return;
    }

    if (session.kind === 'offline-ai' && Array.isArray(session.moveLog)) {
        const resolved = res.finalState?.lastMove || move;
        const recorded = { pitIndex: resolved.pitIndex ?? move.pitIndex };
        const dir = resolved.direction || move.direction;
        const kichwa = resolved.kichwa || move.kichwa;
        if (dir === 'cw' || dir === 'ccw') recorded.direction = dir;
        if (kichwa === 'left' || kichwa === 'right') recorded.kichwa = kichwa;
        session.moveLog.push(recorded);
    }

    res.finalState.player1_name = session.p1Name;
    res.finalState.player2_name = session.p2Name;
    res.finalState.vsAi = session.kind === 'offline-ai';
    session.state = res.finalState;

    hideDirectionPicker();
    selectedPitForChoice = null;
    activeBoard?.setSelectedPit(null);
    activeBoard?.setHintPit(null);
    activeBoard?.setLegalMoves([]);

    const msgEl = document.getElementById('ui-message');
    if (msgEl) {
        if (session.kind === 'offline-ai' && moverPlayer === 2) {
            msgEl.textContent = `${moverName} is playing…`;
        } else {
            msgEl.textContent = 'Sowing…';
        }
    }

    const viewP1 = session.kind === 'passplay' && settings.autoFlipPassPlay
        ? session.state.currentPlayer === 1
        : true;
    activeBoard?.playMoveAnimation(res.moveSequence, session.state, viewP1);

    await saveOfflineMatch(session.kind === 'passplay' ? 'passplay' : 'ai', session);
}

async function triggerOfflineAiTurn() {
    if (!session || session.kind !== 'offline-ai' || session.state.gameOver || session.state.currentPlayer !== 2) return;
    const msgEl = document.getElementById('ui-message');
    if (msgEl) msgEl.textContent = `${session.p2Name} is thinking…`;

    const startedAt = Date.now();
    const stateSnapshot = session.state;
    const move = await requestAiMove(stateSnapshot, session.difficulty, 'move');

    // Ensure session wasn't exited or undone while AI thought
    if (!session || session.kind !== 'offline-ai' || session.state !== stateSnapshot || session.state.gameOver) return;

    const elapsed = Date.now() - startedAt;
    if (elapsed < 950) await new Promise((r) => setTimeout(r, 950 - elapsed));
    if (!session || session.state !== stateSnapshot) return;

    if (!move) return;

    // Briefly telegraph the pit the AI chose so the player clearly sees where the move starts
    activeBoard?.telegraphPit?.(move.pitIndex);
    await new Promise((r) => setTimeout(r, 350));
    if (!session || session.state !== stateSnapshot) {
        activeBoard?.telegraphPit?.(null);
        return;
    }

    await executeOfflineMove(move);
}

async function handleUndo() {
    if (!session || session.kind === 'online' || activeBoard?.isAnimating) return;
    if (!session.history.length) {
        showToast('No previous move to undo.', 'info');
        return;
    }
    session.state = session.history.pop();
    if (session.kind === 'offline-ai') {
        session.usedUndo = true;
    }
    selectedPitForChoice = null;
    hideDirectionPicker();
    const viewP1 = session.kind === 'passplay' && settings.autoFlipPassPlay
        ? session.state.currentPlayer === 1
        : true;
    activeBoard?.renderGameState(session.state, viewP1);
    updateGameHud();
    refreshLegalHighlights();
    await saveOfflineMatch(session.kind === 'passplay' ? 'passplay' : 'ai', session);
}

async function handleHint() {
    if (!session || session.kind === 'online' || activeBoard?.isAnimating || session.state.gameOver) return;
    if (session.kind === 'offline-ai' && session.state.currentPlayer !== 1) return;
    const msgEl = document.getElementById('ui-message');
    if (msgEl) msgEl.textContent = 'Analyzing best move…';

    const hint = await requestAiMove(session.state, 'hard', 'hint');
    if (!hint || !session) return;
    activeBoard?.setHintPit(hint.pitIndex);
    const dirLabel = session.variant === 'kiswahili'
        ? ` (${hint.kichwa ? `${hint.kichwa} Kichwa` : (hint.direction === 'cw' ? 'Right ↻' : 'Left ↺')})`
        : '';
    if (msgEl) msgEl.textContent = `Hint: Play highlighted pit${dirLabel}`;
    hapticLight();
}

// =========================================================================
// UNIFIED PIT TAP & KISWAHILI DIRECTION PICKER
// =========================================================================
function isMyInteractiveTurn() {
    if (!session || !session.state || session.state.gameOver) return false;
    if (session.kind === 'passplay') return true;
    if (session.kind === 'offline-ai') return session.state.currentPlayer === 1;
    if (session.kind === 'online') {
        return session.state.status === 'active' && session.state.currentPlayer === session.myPlayerNum;
    }
    return false;
}

function handlePitTap(pitIndex) {
    if (!session || activeBoard?.isAnimating) return;
    if (!isMyInteractiveTurn()) {
        if (session.state?.status === 'waiting') {
            showToast('Waiting for an opponent to join.', 'info');
        }
        return;
    }

    const legal = getLegalMoves(session.state, session.state.currentPlayer);
    const matching = legal.filter((m) => m.pitIndex === pitIndex);

    if (matching.length === 0) {
        audio.playInvalid();
        const mustCapture = legal.some((m) => m.isCapture);
        showToast(
            mustCapture
                ? 'Capture is mandatory — tap a green highlighted pit.'
                : 'Tap one of the highlighted pits on your side.',
            'info',
            2400
        );
        return;
    }

    // Single unambiguous move -> execute immediately!
    if (matching.length === 1) {
        commitPlayerMove(matching[0]);
        return;
    }

    // Multiple choices (e.g., Kiswahili clockwise vs counter-clockwise, or Left vs Right Kichwa)
    selectedPitForChoice = pitIndex;
    activeBoard?.setSelectedPit(pitIndex);
    hapticLight();
    showDirectionPicker(matching);
}

function showDirectionPicker(moves) {
    const picker = document.getElementById('direction-picker');
    const btns = document.getElementById('direction-buttons');
    const label = document.getElementById('direction-picker-label');
    if (!picker || !btns) return;

    const isCapture = moves[0]?.isCapture;
    if (label) {
        label.textContent = isCapture ? 'Enter captured seeds from:' : 'Choose sowing direction:';
    }

    btns.replaceChildren();
    for (const move of moves) {
        const text = move.kichwa
            ? (move.kichwa === 'left' ? '↻ Left Kichwa' : '↺ Right Kichwa')
            : (move.direction === 'cw' ? '↻ Right (Kuliani)' : '↺ Left (Kushoto)');
        btns.appendChild(
            el('button', {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                textContent: text,
                onClick: () => commitPlayerMove(move),
            })
        );
    }
    picker.hidden = false;
}

function hideDirectionPicker() {
    const picker = document.getElementById('direction-picker');
    if (picker) picker.hidden = true;
}

function commitPlayerMove(move) {
    hideDirectionPicker();
    selectedPitForChoice = null;
    activeBoard?.setSelectedPit(null);

    if (session.kind === 'online') {
        activeBoard?.setLegalMoves([]);
        sendMove(
            session.gameId,
            { pitIndex: move.pitIndex, direction: move.direction, kichwa: move.kichwa || undefined },
            session.state.moveNumber
        );
    } else {
        executeOfflineMove(move);
    }
}

// =========================================================================
// HUD, LEGAL HIGHLIGHTS, ANIMATION COMPLETION & TIMERS
// =========================================================================
function setupGameControlsForSession() {
    const isOnlineSession = session?.kind === 'online';
    document.getElementById('offline-controls').hidden = isOnlineSession;
    document.getElementById('online-controls').hidden = !isOnlineSession;
    document.getElementById('emote-tray').hidden = true;
    document.getElementById('draw-offer-banner').hidden = true;
    document.getElementById('reconnect-banner').hidden = true;
}

function refreshLegalHighlights() {
    if (!session || !activeBoard) return;
    if (isMyInteractiveTurn()) {
        const legal = getLegalMoves(session.state, session.state.currentPlayer);
        activeBoard.setLegalMoves(legal);
        const msgEl = document.getElementById('ui-message');
        if (msgEl && !session.state.gameOver) {
            const mustCapture = legal.some((m) => m.isCapture);
            if (mustCapture) {
                msgEl.textContent = 'Your turn — capture (mtaji) is mandatory!';
            } else if (session.variant === 'kiswahili' && session.state.phase === 'namua') {
                msgEl.textContent = 'Your turn — tap a pit to drop a seed from hand';
            } else {
                msgEl.textContent = 'Your turn — tap a highlighted pit';
            }
        }
    } else {
        activeBoard.setLegalMoves([]);
    }
}

function updateGameHud() {
    if (!session?.state) return;
    const st = session.state;
    const p1Counts = countPlayerSeeds(st, 1);
    const p2Counts = countPlayerSeeds(st, 2);

    const p1Name = st.player1_name || session.p1Name || 'Player 1';
    const p2Name = st.player2_name || session.p2Name || 'Player 2';

    const p1Card = document.getElementById('player1-card');
    const p2Card = document.getElementById('player2-card');
    const p1NameEl = document.getElementById('player1-card-name');
    const p2NameEl = document.getElementById('player2-card-name');
    const p1Meta = document.getElementById('player1-card-meta');
    const p2Meta = document.getElementById('player2-card-meta');
    const modePill = document.getElementById('hud-mode-pill');
    const msgEl = document.getElementById('ui-message');

    const isP1You = session.kind !== 'passplay' && session.myPlayerNum === 1;
    const isP2You = session.kind === 'online' && session.myPlayerNum === 2;

    if (p1NameEl) p1NameEl.textContent = isP1You ? `${p1Name} (You)` : p1Name;
    if (p2NameEl) p2NameEl.textContent = isP2You ? `${p2Name} (You)` : p2Name;

    const formatMeta = (counts, elo) => {
        const parts = [`${counts.inner} inner`];
        if (counts.hand > 0) parts.push(`${counts.hand} hand`);
        else parts.push(`${counts.total} total`);
        if (session.kind === 'online' && elo) parts.push(`${elo} ELO`);
        return parts.join(' · ');
    };
    if (p1Meta) p1Meta.textContent = formatMeta(p1Counts, st.player1_elo);
    if (p2Meta) p2Meta.textContent = formatMeta(p2Counts, st.player2_elo);

    p1Card?.classList.toggle('active-turn', !st.gameOver && st.currentPlayer === 1);
    p2Card?.classList.toggle('active-turn', !st.gameOver && st.currentPlayer === 2);

    if (modePill) {
        modePill.textContent = st.variant === 'kiswahili'
            ? (st.phase === 'namua' ? 'NAMUA' : 'KISWAHILI')
            : 'CLASSIC';
    }
    if (msgEl && st.message) {
        msgEl.textContent = st.message;
    }

    // Undo button disabled state
    const undoBtn = document.getElementById('undo-btn');
    if (undoBtn) undoBtn.disabled = !session.history?.length;

    updateTurnClocks();
}

function updateTurnClocks() {
    const p1Clock = document.getElementById('player1-clock');
    const p2Clock = document.getElementById('player2-clock');
    if (!p1Clock || !p2Clock) return;

    const st = session?.state;
    const hasClock = session?.kind === 'online' && st?.status === 'active' && st?.turnDeadline && !st.gameOver;
    p1Clock.hidden = !hasClock;
    p2Clock.hidden = !hasClock;
    if (!hasClock) return;

    const rem = Math.max(0, st.turnDeadline - Date.now());
    const formatted = formatTimeClock(rem);
    const urgent = rem <= 10000;

    if (st.currentPlayer === 1) {
        p1Clock.textContent = formatted;
        p1Clock.classList.toggle('urgent', urgent);
        p2Clock.textContent = '--:--';
        p2Clock.classList.remove('urgent');
    } else {
        p2Clock.textContent = formatted;
        p2Clock.classList.toggle('urgent', urgent);
        p1Clock.textContent = '--:--';
        p1Clock.classList.remove('urgent');
    }
}

function startTurnClockLoop() {
    stopTimers();
    clockInterval = setInterval(updateTurnClocks, 250);
}

function stopTimers() {
    if (clockInterval) { clearInterval(clockInterval); clockInterval = null; }
    if (reconnectInterval) { clearInterval(reconnectInterval); reconnectInterval = null; }
}

async function submitAiResultToServer(payload) {
    if (!token || !authUser) return { ok: false, offline: false };
    try {
        const res = await apiFetch('/api/games/ai-result', {
            method: 'POST',
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            return { ok: false, status: res.status, message: err.message };
        }
        const data = await res.json();
        if (data.profile?.elo != null && authUser) {
            authUser.elo = data.profile.elo;
            refreshAccountUI();
            refreshHomeHub();
        }
        return { ok: true, data };
    } catch {
        return { ok: false, offline: true };
    }
}

async function flushPendingAiResults() {
    if (!token || !authUser || !isOnline) return;
    const queue = await loadPendingAiResults();
    if (!queue.length) return;
    let syncedCount = 0;
    for (const item of queue) {
        const res = await submitAiResultToServer(item);
        if (res.ok || (res.status >= 400 && res.status < 500)) {
            await removePendingAiResult(item.clientMatchId);
            if (res.ok && !res.data?.alreadyRecorded) syncedCount++;
        } else if (res.offline) {
            break;
        }
    }
    if (syncedCount > 0) {
        showToast(`Synced ${syncedCount} offline vs-Computer match${syncedCount === 1 ? '' : 'es'} to the leaderboard.`, 'success');
    }
}

async function handleAnimationComplete(finalState) {
    if (!session) return;
    hideTurnProgressBar();
    updateGameHud();

    if (finalState.gameOver) {
        let aiEloSummary = lastEloSummary;
        let rankingNote = null;

        if (session.kind !== 'online') {
            await clearOfflineSave(session.kind === 'passplay' ? 'passplay' : 'ai');
            await recordOfflineOutcome({
                mode: session.kind === 'passplay' ? 'passplay' : 'ai',
                difficulty: session.difficulty,
                playerWon: finalState.winner === 1,
            });

            if (session.kind === 'offline-ai') {
                if (session.usedUndo) {
                    rankingNote = 'Not submitted to the leaderboard because Undo was used in this match.';
                } else if (session.incompleteMoveLog) {
                    rankingNote = 'Resumed matches started before the leaderboard update cannot be verified — start a new vs-Computer game to rank!';
                } else if (Array.isArray(session.moveLog) && session.moveLog.length > 0) {
                    const payload = {
                        clientMatchId: session.clientMatchId || generateClientMatchId(),
                        variant: session.state?.variant || session.variant,
                        difficulty: session.difficulty,
                        moveLog: session.moveLog,
                        usedUndo: false,
                        durationSec: Math.max(0, Math.round((Date.now() - (session.startedAt || Date.now())) / 1000)),
                        platform: getPlatformName(),
                    };
                    if (token && authUser) {
                        if (isOnline) {
                            const sub = await submitAiResultToServer(payload);
                            if (sub.ok && sub.data?.eloSummary) {
                                aiEloSummary = sub.data.eloSummary;
                            } else if (sub.offline) {
                                await enqueuePendingAiResult(payload);
                                rankingNote = 'Saved offline — will sync to the global leaderboard once connected.';
                            } else if (sub.status === 401 || sub.status === 403) {
                                rankingNote = 'Your online session expired — sign in again in Online Lobby to rank vs-Computer games.';
                            } else {
                                rankingNote = sub.message
                                    ? `Match could not be ranked: ${sub.message}`
                                    : 'Could not submit this match to the leaderboard right now.';
                            }
                        } else {
                            await enqueuePendingAiResult(payload);
                            rankingNote = 'Saved offline — will sync to the global leaderboard once connected.';
                        }
                    } else {
                        rankingNote = 'Sign in or tap Quick Guest in Online Lobby so vs-Computer games count on the leaderboard.';
                    }
                }
            }
        }
        showGameOverDialog(finalState, aiEloSummary, rankingNote);
        return;
    }

    if (session.kind === 'passplay' && settings.autoFlipPassPlay) {
        activeBoard?.orientCameraForPlayer(finalState.currentPlayer === 1, false);
    }

    showTurnBannerPill(finalState);
    refreshLegalHighlights();

    if (session.kind === 'offline-ai' && finalState.currentPlayer === 2) {
        triggerOfflineAiTurn();
    }
}

function showTurnBannerPill(finalState) {
    const pill = document.getElementById('turn-banner-pill');
    if (!pill || !session || finalState.gameOver) return;
    const nextNum = finalState.currentPlayer;
    const nextName = nextNum === 1
        ? (finalState.player1_name || session.p1Name || 'Player 1')
        : (finalState.player2_name || session.p2Name || 'Player 2');
    const isMe = session.kind !== 'passplay' && nextNum === session.myPlayerNum;
    pill.textContent = isMe ? 'Your turn' : `${nextName}'s turn`;
    pill.hidden = false;
    clearTimeout(pill._hideTimer);
    pill._hideTimer = setTimeout(() => { pill.hidden = true; }, 750);
}

function showGameOverDialog(finalState, eloSummary = null, rankingNote = null) {
    const dialog = document.getElementById('gameover-dialog');
    const titleEl = document.getElementById('gameover-title');
    const subEl = document.getElementById('gameover-subtitle');
    const quoteCard = document.getElementById('gameover-quote-card');
    const quoteText = document.getElementById('gameover-quote-text');
    const quoteMeta = document.getElementById('gameover-quote-meta');
    const statsEl = document.getElementById('gameover-stats');
    const eloBanner = document.getElementById('gameover-elo-banner');
    const rematchBtn = document.getElementById('gameover-rematch-btn');

    const p1Name = finalState.player1_name || session?.p1Name || 'Player 1';
    const p2Name = finalState.player2_name || session?.p2Name || 'Player 2';
    const p1Counts = countPlayerSeeds(finalState, 1);
    const p2Counts = countPlayerSeeds(finalState, 2);

    let quoteOutcome = 'victory';
    if (finalState.finishReason === 'draw' || finalState.winner == null) {
        quoteOutcome = 'draw';
        titleEl.textContent = 'Match drawn';
        subEl.textContent = 'Both players agreed to a draw.';
    } else if (session?.kind === 'passplay') {
        quoteOutcome = 'victory';
        const winnerName = finalState.winner === 1 ? p1Name : p2Name;
        titleEl.textContent = `${winnerName} wins`;
        subEl.textContent = 'Great local match.';
    } else {
        const isMyWin = finalState.winner === session?.myPlayerNum;
        quoteOutcome = isMyWin ? 'victory' : 'defeat';
        titleEl.textContent = isMyWin ? 'Victory' : 'Defeat';
        const winnerName = finalState.winner === 1 ? p1Name : p2Name;
        subEl.textContent = isMyWin
            ? `You won against ${finalState.winner === 1 ? p2Name : p1Name}.`
            : `${winnerName} won this match.`;
    }

    if (quoteCard && quoteText && quoteMeta) {
        const q = pickHistoryQuote(quoteOutcome);
        quoteText.textContent = q.text;
        quoteMeta.textContent = `${q.region} · ${q.figure} (${q.era})`;
        quoteCard.hidden = false;
    }

    statsEl.replaceChildren(
        el('div', { className: 'stat-tile' },
            el('span', { textContent: p1Name }),
            el('strong', { textContent: `${p1Counts.total} seeds` })
        ),
        el('div', { className: 'stat-tile' },
            el('span', { textContent: p2Name }),
            el('strong', { textContent: `${p2Counts.total} seeds` })
        )
    );

    if (eloBanner) {
        eloBanner.classList.remove('is-muted');
        if (eloSummary && authUser && (session?.kind === 'online' || session?.kind === 'offline-ai')) {
            let delta = null;
            let nextElo = null;
            if (eloSummary.isDraw) {
                delta = session.myPlayerNum === 1 ? eloSummary.p1Delta : eloSummary.p2Delta;
                nextElo = session.myPlayerNum === 1 ? eloSummary.p1After : eloSummary.p2After;
            } else if (eloSummary.winnerId === authUser.baoProfileId) {
                delta = eloSummary.winnerDelta;
                nextElo = eloSummary.winnerAfter;
            } else if (eloSummary.loserId === authUser.baoProfileId) {
                delta = eloSummary.loserDelta;
                nextElo = eloSummary.loserAfter;
            }
            if (delta !== null && nextElo !== null) {
                authUser.elo = nextElo;
                const sign = delta >= 0 ? '+' : '';
                const label = eloSummary.isVsAi ? 'Leaderboard ELO (vs AI)' : 'Ranked ELO';
                eloBanner.textContent = `${label}: ${nextElo} (${sign}${delta})`;
                eloBanner.hidden = false;
            } else if (rankingNote) {
                eloBanner.textContent = rankingNote;
                eloBanner.classList.add('is-muted');
                eloBanner.hidden = false;
            } else {
                eloBanner.hidden = true;
            }
        } else if (rankingNote) {
            eloBanner.textContent = rankingNote;
            eloBanner.classList.add('is-muted');
            eloBanner.hidden = false;
        } else {
            eloBanner.hidden = true;
        }
    }

    if (rematchBtn) {
        rematchBtn.disabled = false;
        rematchBtn.textContent = session?.kind === 'online' ? 'Request rematch' : 'Play again';
    }

    openModal(dialog);
}

// =========================================================================
// ONLINE AUTH, LOBBY & MULTIPLAYER
// =========================================================================
async function fetchAuthConfig() {
    try {
        const res = await apiFetch('/api/auth/config');
        if (!res.ok) return;
        googleAuthConfig = await res.json();
        if (googleAuthConfig.googleSignInEnabled && googleAuthConfig.googleClientId && !isNativeApp()) {
            loadGoogleGsiScript(googleAuthConfig.googleClientId);
        }
    } catch {
        // Offline — fine
    }
}

function loadGoogleGsiScript(clientId) {
    if (document.getElementById('google-gsi-script')) return;
    const script = document.createElement('script');
    script.id = 'google-gsi-script';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => {
        if (!window.google?.accounts?.id) return;
        window.google.accounts.id.initialize({
            client_id: clientId,
            callback: async (response) => {
                if (!response?.credential) return;
                try {
                    const res = await apiFetch('/api/auth/google', {
                        method: 'POST',
                        body: JSON.stringify({ idToken: response.credential }),
                    });
                    const data = await res.json();
                    if (!res.ok) {
                        showToast(data.message || 'Google Sign-In failed.', 'error');
                        return;
                    }
                    await completeSignIn(data.token, data.profile);
                } catch {
                    showToast('Could not complete Google Sign-In.', 'error');
                }
            },
        });
        const wrap = document.getElementById('google-signin-wrap');
        const target = document.getElementById('google-signin-button');
        if (wrap && target) {
            wrap.hidden = false;
            window.google.accounts.id.renderButton(target, {
                theme: 'filled_black',
                size: 'large',
                width: 320,
                text: 'continue_with',
            });
        }
    };
    document.head.appendChild(script);
}

async function completeSignIn(newToken, profileObj = null) {
    token = newToken;
    await saveToken(token);
    const payload = parseJwt(token);
    authUser = {
        userId: payload.userId,
        baoProfileId: payload.baoProfileId,
        displayName: profileObj?.displayName || payload.displayName,
        isGuest: Boolean(profileObj?.isGuest ?? payload.isGuest),
        authProvider: profileObj?.authProvider || payload.authProvider || 'pin',
        elo: profileObj?.elo ?? 1200,
    };

    connectSocketWithHandlers();
    closeModal(document.getElementById('auth-dialog'));
    refreshAccountUI();
    refreshHomeHub();
    flushPendingAiResults();

    if (pendingPostAuthAction) {
        const fn = pendingPostAuthAction;
        pendingPostAuthAction = null;
        await fn();
    } else {
        await openOnlineLobby();
    }
}

async function hydrateOnlineProfile() {
    if (!token || !isOnline) return;
    try {
        const res = await apiFetch('/api/auth/me');
        if (res.status === 401 || res.status === 403 || res.status === 404) {
            await logoutUser(false);
            return;
        }
        if (!res.ok) return;
        const me = await res.json();
        authUser = {
            ...authUser,
            displayName: me.displayName,
            elo: me.elo,
            isGuest: me.isGuest,
            authProvider: me.authProvider,
            username: me.username,
            pvpRank: me.pvpRank,
            pvpWins: me.pvpWins,
            pvpLosses: me.pvpLosses,
        };
        refreshAccountUI();
        refreshHomeHub();
    } catch {
        // Offline — keep cached token
    }
}

function refreshAccountUI() {
    const nameEl = document.getElementById('player-name');
    const eloEl = document.getElementById('lobby-elo-pill');
    const accBox = document.getElementById('settings-account-section');
    const accSum = document.getElementById('settings-account-summary');

    if (authUser) {
        if (nameEl) nameEl.textContent = authUser.displayName;
        if (eloEl) eloEl.textContent = `${authUser.elo ?? 1200} ELO`;
        if (accBox) accBox.hidden = false;
        if (accSum) {
            accSum.textContent = `Signed in as ${authUser.displayName} (${authUser.elo ?? 1200} ELO${authUser.isGuest ? ' · Guest' : ''})`;
        }
    } else {
        if (accBox) accBox.hidden = true;
    }
}

async function logoutUser(notify = true) {
    disconnectServer();
    token = null;
    authUser = null;
    await saveToken(null);
    refreshAccountUI();
    await refreshHomeHub();
    if (activeScreen === 'lobby-screen' || session?.kind === 'online') {
        session = null;
        showScreen('home-screen');
    }
    if (notify) showToast('Signed out of online account.', 'info');
}

function connectSocketWithHandlers() {
    if (!token) return;
    connectToServer(token, {
        onConnect: () => {
            updateNetworkUI(true);
            if (activeScreen === 'lobby-screen') refreshLobbyData();
        },
        onDisconnect: () => {
            // Keep UI calm; auto-reconnection is enabled
        },
        onLobbyUpdate: () => {
            if (activeScreen === 'lobby-screen') refreshLobbyData();
        },
        onQueueStatus: ({ queued }) => {
            isInQueue = Boolean(queued);
            document.getElementById('queue-status-box').hidden = !isInQueue;
            document.getElementById('quick-match-btn').hidden = isInQueue;
        },
        onMatchFound: async ({ gameId, opponentName }) => {
            isInQueue = false;
            document.getElementById('queue-status-box').hidden = true;
            document.getElementById('quick-match-btn').hidden = false;
            showToast(`Match found vs ${opponentName}!`, 'success');
            await enterOnlineGame(gameId);
        },
        onOpponentJoined: ({ player2_name }) => {
            hideWaitingRoom();
            showToast(`${player2_name} joined the board!`, 'success');
            audio.playTurnChime();
        },
        onGameStateUpdate: (data) => handleOnlineStateUpdate(data),
        onGameOver: ({ finalState, eloSummary }) => {
            lastEloSummary = eloSummary || null;
            if (!session || session.kind !== 'online') return;
            session.state = finalState;
            document.getElementById('reconnect-banner').hidden = true;
            document.getElementById('draw-offer-banner').hidden = true;
            updateGameHud();
            if (!activeBoard?.isAnimating) {
                showGameOverDialog(finalState, lastEloSummary);
            }
        },
        onRoomPresence: ({ player1Online, player2Online, reconnectingProfileId, graceDeadline }) => {
            document.getElementById('player1-presence')?.classList.toggle('offline', !player1Online);
            document.getElementById('player2-presence')?.classList.toggle('offline', !player2Online);
            const banner = document.getElementById('reconnect-banner');
            if (reconnectingProfileId && reconnectingProfileId !== authUser?.baoProfileId && graceDeadline) {
                reconnectGraceDeadline = graceDeadline;
                banner.hidden = false;
                if (reconnectInterval) clearInterval(reconnectInterval);
                const tick = () => {
                    const sec = Math.max(0, Math.ceil((reconnectGraceDeadline - Date.now()) / 1000));
                    document.getElementById('reconnect-banner-text').textContent = `Opponent reconnecting… ${sec}s`;
                    if (sec <= 0) {
                        clearInterval(reconnectInterval);
                        reconnectInterval = null;
                    }
                };
                tick();
                reconnectInterval = setInterval(tick, 500);
            } else if (player1Online && player2Online) {
                if (reconnectInterval) { clearInterval(reconnectInterval); reconnectInterval = null; }
                banner.hidden = true;
            }
        },
        onDrawOffered: ({ fromName }) => {
            document.getElementById('draw-offer-text').textContent = `${fromName} offered a draw`;
            document.getElementById('draw-offer-banner').hidden = false;
        },
        onDrawDeclined: ({ byName }) => {
            showToast(`${byName} declined the draw offer.`, 'info');
        },
        onRematchRequested: ({ fromName }) => {
            showToast(`${fromName} wants a rematch!`, 'info');
            const btn = document.getElementById('gameover-rematch-btn');
            if (btn) btn.textContent = 'Accept rematch';
        },
        onRematchStarted: async ({ newGameId }) => {
            closeModal(document.getElementById('gameover-dialog'));
            showToast('Rematch started!', 'success');
            await enterOnlineGame(newGameId);
        },
        onEmoteReceived: ({ fromName, text }) => {
            const bubble = document.getElementById('emote-bubble');
            if (!bubble) return;
            bubble.textContent = `${fromName}: ${text}`;
            bubble.hidden = false;
            clearTimeout(bubble._hideTimer);
            bubble._hideTimer = setTimeout(() => { bubble.hidden = true; }, 2800);
        },
        onError: (msg) => {
            showToast(msg, 'error');
            refreshLegalHighlights();
        },
    });
}

async function requireOnlineAuth(afterAuth) {
    const connected = await isOnlineNow();
    updateNetworkUI(connected);
    if (!connected) {
        showToast('You are offline. Play vs Computer or Pass & Play anytime!', 'info');
        return false;
    }
    if (token && authUser) {
        return true;
    }
    pendingPostAuthAction = afterAuth || null;
    openModal(document.getElementById('auth-dialog'));
    return false;
}

async function openOnlineLobby() {
    if (!(await requireOnlineAuth(openOnlineLobby))) return;
    showScreen('lobby-screen');
    document.getElementById('online-variant-select').value = settings.variant;
    updateLobbyInviteBanner();
    await Promise.all([hydrateOnlineProfile(), refreshLobbyData()]);
}

function updateLobbyInviteBanner() {
    const banner = document.getElementById('lobby-invite-banner');
    const txt = document.getElementById('lobby-invite-text');
    if (!banner) return;
    banner.hidden = !pendingInviteCode;
    if (pendingInviteCode && txt) {
        const host = pendingInviteInfo?.hostName || 'A friend';
        txt.textContent = `${host} invited you to match code ${pendingInviteCode}.`;
    }
}

async function refreshLobbyData() {
    await Promise.all([refreshOpenGames(), refreshActiveGames(), refreshRecentResults()]);
}

async function refreshOpenGames() {
    const list = document.getElementById('open-games-list');
    if (!list) return;
    try {
        const res = await apiFetch('/api/games');
        if (!res.ok) return;
        const games = await res.json();
        list.replaceChildren();
        if (!games.length) {
            list.appendChild(el('li', { className: 'empty-state', textContent: 'No open tables right now. Start Quick Match or create one!' }));
            return;
        }
        for (const g of games) {
            const vLabel = g.variant === 'kiswahili' ? 'Kiswahili' : 'Classic';
            const cLabel = g.timeControl === 'blitz30' ? '30s' : g.timeControl === 'rapid60' ? '60s' : 'Untimed';
            const btn = el('button', {
                type: 'button',
                className: 'game-item',
                onClick: () => joinOnlineTable(g.id),
            },
                el('div', { className: 'game-item-main' },
                    el('span', { className: 'game-item-name', textContent: `${g.player1_name} (${g.player1_elo})` }),
                    el('span', { className: 'game-item-sub', textContent: `${vLabel} · ${cLabel}` })
                ),
                el('span', { className: 'game-item-badge', textContent: 'Join' })
            );
            list.appendChild(el('li', {}, btn));
        }
    } catch {
        // Silent
    }
}

async function refreshActiveGames() {
    const container = document.getElementById('active-games-container');
    const list = document.getElementById('active-games-list');
    if (!container || !list) return;
    try {
        const res = await apiFetch('/api/games/active');
        if (!res.ok) return;
        const games = await res.json();
        list.replaceChildren();
        container.hidden = games.length === 0;
        for (const g of games) {
            const vLabel = g.variant === 'kiswahili' ? 'Kiswahili' : 'Classic';
            const badgeText = g.status === 'waiting' ? 'Waiting' : (g.isMyTurn ? 'Your turn' : 'Opponent turn');
            const badgeCls = g.status === 'waiting' ? 'waiting' : (g.isMyTurn ? 'your-turn' : '');
            const btn = el('button', {
                type: 'button',
                className: 'game-item',
                onClick: () => enterOnlineGame(g.id),
            },
                el('div', { className: 'game-item-main' },
                    el('span', { className: 'game-item-name', textContent: `vs ${g.opponentName}` }),
                    el('span', { className: 'game-item-sub', textContent: `${vLabel}${g.inviteCode ? ` · Code ${g.inviteCode}` : ''}` })
                ),
                el('span', { className: `game-item-badge ${badgeCls}`, textContent: badgeText })
            );
            list.appendChild(el('li', {}, btn));
        }
    } catch {
        // Silent
    }
}

async function refreshRecentResults() {
    const list = document.getElementById('game-results-list');
    if (!list) return;
    try {
        const res = await apiFetch('/api/games/results');
        if (!res.ok) return;
        const results = await res.json();
        list.replaceChildren();
        if (!results.length) {
            list.appendChild(el('li', { className: 'empty-state', textContent: 'No completed matches yet.' }));
            return;
        }
        for (const r of results) {
            const when = new Date(r.created_at).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
            const vLabel = r.variant === 'kiswahili' ? 'Kiswahili' : 'Classic';
            const line = r.is_draw
                ? `${r.winner_name} drew with ${r.loser_name}`
                : `${r.winner_name} beat ${r.loser_name}`;
            list.appendChild(
                el('li', { className: 'result-item' },
                    el('div', { className: 'result-winner', textContent: line }),
                    el('div', { className: 'result-meta', textContent: `${vLabel}${r.is_vs_ai ? ' · vs AI' : ''}${r.winner_elo_delta ? ` · +${r.winner_elo_delta} ELO` : ''} · ${when}` })
                )
            );
        }
    } catch {
        // Silent
    }
}

async function createOnlineTable({ isPrivate = false }) {
    const variant = document.getElementById('online-variant-select')?.value || settings.variant;
    const timeControl = document.getElementById('online-clock-select')?.value || 'rapid60';
    try {
        const res = await apiFetch('/api/games', {
            method: 'POST',
            body: JSON.stringify({ isPrivate, vsAi: false, variant, timeControl, platform: getPlatformName() }),
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.message || 'Could not create game.', 'error');
            return;
        }
        await enterOnlineGame(data.id, { inviteCode: data.inviteCode, isPrivate: data.isPrivate, waiting: true });
    } catch {
        showToast('Network error while creating game.', 'error');
    }
}

async function joinOnlineTable(gameId) {
    try {
        const res = await apiFetch(`/api/games/${gameId}/join`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.message || 'Could not join game.', 'error');
            refreshOpenGames();
            return;
        }
        await enterOnlineGame(gameId);
    } catch {
        showToast('Network error while joining game.', 'error');
    }
}

async function joinByInviteCode(code) {
    const clean = String(code || '').toUpperCase().trim();
    if (!clean) return;
    if (!(await requireOnlineAuth(() => joinByInviteCode(clean)))) return;
    try {
        const res = await apiFetch(`/api/games/invite/${encodeURIComponent(clean)}`);
        const data = await res.json();
        if (!res.ok) {
            showToast(data.message || 'Invite code expired or already used.', 'error');
            return;
        }
        pendingInviteCode = null;
        pendingInviteInfo = null;
        updateLobbyInviteBanner();
        await joinOnlineTable(data.id);
    } catch {
        showToast('Could not look up room code.', 'error');
    }
}

async function enterOnlineGame(gameId, initialMeta = {}) {
    lastEloSummary = null;
    selectedPitForChoice = null;
    hideDirectionPicker();

    session = {
        kind: 'online',
        gameId,
        variant: settings.variant,
        state: null,
        history: [],
        myPlayerNum: 1,
        inviteCode: initialMeta.inviteCode || null,
        isPrivate: Boolean(initialMeta.isPrivate),
    };

    showScreen('game-screen');
    setupGameControlsForSession();
    await ensureActiveBoard();

    if (initialMeta.waiting) {
        showWaitingRoom(initialMeta.inviteCode, initialMeta.isPrivate);
    } else {
        hideWaitingRoom();
    }

    joinGameRoom(gameId);
    startTurnClockLoop();
}

function handleOnlineStateUpdate(payload) {
    if (!session || session.kind !== 'online') return;

    const isAnimated = Boolean(payload?.moveSequence && payload?.finalState);
    const nextState = isAnimated ? payload.finalState : payload;
    if (!nextState?.board) return;
    if (payload?.eloSummary) lastEloSummary = payload.eloSummary;

    session.variant = normalizeVariant(nextState.variant);
    session.myPlayerNum = nextState.player1_id === authUser?.baoProfileId ? 1 : 2;
    session.inviteCode = nextState.inviteCode || session.inviteCode;
    session.state = nextState;

    if (nextState.status === 'waiting') {
        showWaitingRoom(nextState.inviteCode, nextState.isPrivate);
    } else {
        hideWaitingRoom();
    }

    const viewP1 = session.myPlayerNum === 1;
    if (isAnimated) {
        activeBoard?.playMoveAnimation(payload.moveSequence, nextState, viewP1);
    } else {
        activeBoard?.orientCameraForPlayer(viewP1, !activeBoard.cameraOriented);
        activeBoard?.renderGameState(nextState, viewP1);
        updateGameHud();
        refreshLegalHighlights();
    }
}

function showWaitingRoom(inviteCode, isPrivate) {
    const card = document.getElementById('waiting-room-card');
    const badge = document.getElementById('waiting-room-badge');
    const codeWrap = document.getElementById('waiting-room-code-wrap');
    const codeEl = document.getElementById('waiting-room-code');
    const subEl = document.getElementById('waiting-room-subtitle');
    if (!card) return;

    badge.textContent = isPrivate ? 'Private room' : 'Public table';
    if (inviteCode) {
        codeWrap.hidden = false;
        codeEl.textContent = inviteCode;
        subEl.textContent = 'Share this code or invite link so your friend can jump straight into your match.';
    } else {
        codeWrap.hidden = true;
        subEl.textContent = 'Your table is live in the public lobby. Play begins automatically when someone joins.';
    }
    card.hidden = false;
}

function hideWaitingRoom() {
    const card = document.getElementById('waiting-room-card');
    if (card) card.hidden = true;
}

// =========================================================================
// LEADERBOARD MODAL
// =========================================================================
function syncLeaderboardModeTabs() {
    document.querySelectorAll('#leaderboard-dialog .lb-mode-tab[data-lb-mode]').forEach((btn) => {
        const active = btn.dataset.lbMode === leaderboardMode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
    });
}

async function openLeaderboardModal(page = 1, mode = leaderboardMode) {
    leaderboardMode = mode;
    syncLeaderboardModeTabs();
    const dialog = document.getElementById('leaderboard-dialog');
    openModal(dialog);
    await loadLeaderboardPage(page, leaderboardMode);
}

async function loadLeaderboardPage(page, mode = leaderboardMode) {
    leaderboardMode = mode;
    syncLeaderboardModeTabs();

    const tbody = document.getElementById('lb-dialog-body');
    const myRankEl = document.getElementById('lb-my-rank');
    const prevBtn = document.getElementById('lb-prev-btn');
    const nextBtn = document.getElementById('lb-next-btn');
    const infoEl = document.getElementById('lb-page-info');

    tbody.replaceChildren(
        el('tr', {}, el('td', { colSpan: 5, className: 'empty-state', textContent: 'Loading rankings…' }))
    );

    try {
        const res = await apiFetch(`/api/games/leaderboard?mode=${encodeURIComponent(leaderboardMode)}&page=${page}`);
        if (!res.ok) throw new Error('Offline');
        const data = await res.json();

        if (data.myRank) {
            myRankEl.hidden = false;
            myRankEl.textContent = `Your rank: #${data.myRank.rank} · ${data.myRank.elo} ELO (${data.myRank.wins ?? data.myRank.pvpWins}W – ${data.myRank.losses ?? data.myRank.pvpLosses}L)`;
        } else {
            myRankEl.hidden = true;
        }

        tbody.replaceChildren();
        if (!data.profiles?.length) {
            tbody.appendChild(el('tr', {}, el('td', { colSpan: 5, className: 'empty-state', textContent: 'No ranked matches yet.' })));
            return;
        }
        for (const p of data.profiles) {
            const medal = p.rank === 1 ? '🥇' : p.rank === 2 ? '🥈' : p.rank === 3 ? '🥉' : String(p.rank);
            tbody.appendChild(
                el('tr', {},
                    el('td', { className: 'num-col', textContent: medal }),
                    el('td', { className: p.rank <= 3 ? 'top3-name' : '', textContent: p.displayName || p.username }),
                    el('td', { className: 'num-col elo-cell', textContent: p.elo }),
                    el('td', { className: 'num-col', textContent: `${p.wins} – ${p.losses}` }),
                    el('td', { className: 'num-col', textContent: `${p.winRate}%` })
                )
            );
        }
        leaderboardPage = data.page;
        infoEl.textContent = `Page ${data.page} of ${data.totalPages}`;
        prevBtn.disabled = data.page <= 1;
        nextBtn.disabled = data.page >= data.totalPages;
    } catch {
        tbody.replaceChildren(
            el('tr', {}, el('td', { colSpan: 5, className: 'empty-state', textContent: 'Leaderboard requires an internet connection.' }))
        );
    }
}

// =========================================================================
// SETTINGS SYNC
// =========================================================================
function syncSettingsDialogUI() {
    document.getElementById('setting-render-mode').value = settings.renderMode;
    document.getElementById('setting-board-theme').value = settings.boardTheme || 'mahogany';
    document.getElementById('setting-seed-style').value = settings.seedStyle || 'classic';
    document.getElementById('setting-quality').value = settings.graphicsQuality;
    document.getElementById('setting-env').value = settings.environment;
    document.getElementById('setting-speed').value = String(settings.animSpeed);
    document.getElementById('setting-pit-counts').checked = settings.showPitCounts;
    document.getElementById('setting-sound').checked = settings.soundEnabled;
    document.getElementById('setting-haptics').checked = settings.hapticsEnabled;
    document.getElementById('setting-autoflip').checked = settings.autoFlipPassPlay;
    document.getElementById('toggle-sound-btn').textContent = settings.soundEnabled ? '🔊' : '🔇';
    refreshAccountUI();
}

async function applySettingsChange(patch) {
    const prevRenderMode = settings.renderMode;
    settings = await saveSettings(patch);
    audio.setEnabled(settings.soundEnabled);
    setHapticsEnabled(settings.hapticsEnabled);
    syncSettingsDialogUI();

    if (activeScreen === 'game-screen' && session?.state) {
        if (patch.renderMode && patch.renderMode !== prevRenderMode) {
            const board = await ensureActiveBoard();
            const viewP1 = session.kind === 'online'
                ? session.myPlayerNum === 1
                : (session.kind === 'passplay' && settings.autoFlipPassPlay ? session.state.currentPlayer === 1 : true);
            board.orientCameraForPlayer(viewP1, true);
            board.renderGameState(session.state, viewP1);
            refreshLegalHighlights();
        } else {
            activeBoard?.setOptions(patch);
        }
    }
}

// =========================================================================
// EVENT WIRING
// =========================================================================
function wireAllEvents() {
    // Dialog close buttons
    document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
        btn.addEventListener('click', () => {
            closeModal(document.getElementById(btn.dataset.closeDialog));
        });
    });

    // Variant selector on Home
    document.querySelectorAll('[data-variant]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            settings = await saveSettings({ variant: btn.dataset.variant });
            await refreshHomeHub();
        });
    });

    // Difficulty chips on Home
    document.querySelectorAll('.chip-btn[data-diff]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            settings = await saveSettings({ difficulty: btn.dataset.diff });
            await refreshHomeHub();
        });
    });

    // Offline launchers
    document.getElementById('start-offline-ai-btn')?.addEventListener('click', () => {
        audio.unlock();
        startOfflineMatch({ kind: 'offline-ai' });
    });
    document.getElementById('resume-offline-ai-btn')?.addEventListener('click', async () => {
        audio.unlock();
        const saved = await loadOfflineSave('ai');
        if (saved) startOfflineMatch({ kind: 'offline-ai', resumeSave: saved });
    });
    document.getElementById('start-passplay-btn')?.addEventListener('click', () => {
        audio.unlock();
        startOfflineMatch({ kind: 'passplay' });
    });
    document.getElementById('resume-passplay-btn')?.addEventListener('click', async () => {
        audio.unlock();
        const saved = await loadOfflineSave('passplay');
        if (saved) startOfflineMatch({ kind: 'passplay', resumeSave: saved });
    });

    // Home navigation
    document.getElementById('open-online-btn')?.addEventListener('click', () => openOnlineLobby());
    document.getElementById('open-leaderboard-btn')?.addEventListener('click', () => openLeaderboardModal(1));
    document.getElementById('lobby-leaderboard-btn')?.addEventListener('click', () => openLeaderboardModal(1));
    document.getElementById('home-rules-btn')?.addEventListener('click', () => openModal(document.getElementById('rules-dialog')));
    document.getElementById('game-rules-btn')?.addEventListener('click', () => openModal(document.getElementById('rules-dialog')));
    document.getElementById('home-settings-btn')?.addEventListener('click', () => { syncSettingsDialogUI(); openModal(document.getElementById('settings-dialog')); });
    document.getElementById('lobby-settings-btn')?.addEventListener('click', () => { syncSettingsDialogUI(); openModal(document.getElementById('settings-dialog')); });
    document.getElementById('game-settings-btn')?.addEventListener('click', () => { syncSettingsDialogUI(); openModal(document.getElementById('settings-dialog')); });
    document.getElementById('lobby-home-btn')?.addEventListener('click', async () => {
        if (isInQueue) leaveMatchQueue();
        showScreen('home-screen');
        await refreshHomeHub();
    });

    // Home invite banner
    document.getElementById('home-accept-invite-btn')?.addEventListener('click', () => {
        if (pendingInviteCode) joinByInviteCode(pendingInviteCode);
    });
    document.getElementById('home-dismiss-invite-btn')?.addEventListener('click', () => {
        pendingInviteCode = null;
        pendingInviteInfo = null;
        refreshHomeHub();
    });
    document.getElementById('lobby-join-invite-btn')?.addEventListener('click', () => {
        if (pendingInviteCode) joinByInviteCode(pendingInviteCode);
    });

    // Rules modal tabs
    document.getElementById('rules-tab-kiswahili')?.addEventListener('click', () => {
        document.getElementById('rules-tab-kiswahili').classList.add('active');
        document.getElementById('rules-tab-classic').classList.remove('active');
        document.getElementById('rules-content-kiswahili').classList.remove('hidden');
        document.getElementById('rules-content-classic').classList.add('hidden');
    });
    document.getElementById('rules-tab-classic')?.addEventListener('click', () => {
        document.getElementById('rules-tab-classic').classList.add('active');
        document.getElementById('rules-tab-kiswahili').classList.remove('active');
        document.getElementById('rules-content-classic').classList.remove('hidden');
        document.getElementById('rules-content-kiswahili').classList.add('hidden');
    });

    // Auth modal tabs & forms
    document.getElementById('tab-login')?.addEventListener('click', () => switchAuthTab('login'));
    document.getElementById('tab-register')?.addEventListener('click', () => switchAuthTab('register'));

    document.getElementById('guest-signin-btn')?.addEventListener('click', async () => {
        const btn = document.getElementById('guest-signin-btn');
        btn.disabled = true;
        try {
            const res = await apiFetch('/api/auth/guest', { method: 'POST', body: JSON.stringify({}) });
            const data = await res.json();
            if (!res.ok) { showToast(data.message || 'Could not start guest session.', 'error'); return; }
            await completeSignIn(data.token, data.profile);
        } catch {
            showToast('Network error. Try again.', 'error');
        } finally {
            btn.disabled = false;
        }
    });

    document.getElementById('login-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = document.getElementById('login-username').value.trim();
        const pin = document.getElementById('login-pin').value.trim();
        const errEl = document.getElementById('login-error');
        const btn = document.getElementById('login-btn');
        errEl.textContent = '';
        btn.disabled = true;
        try {
            const res = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, pin }) });
            const data = await res.json();
            if (!res.ok) { errEl.textContent = data.message || 'Login failed.'; return; }
            await completeSignIn(data.token, data.profile);
        } catch {
            errEl.textContent = 'Network error. Please try again.';
        } finally {
            btn.disabled = false;
        }
    });

    document.getElementById('register-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = document.getElementById('reg-username').value.trim();
        const pin = document.getElementById('reg-pin').value.trim();
        const displayName = document.getElementById('reg-displayname').value.trim();
        const errEl = document.getElementById('register-error');
        const btn = document.getElementById('register-btn');
        errEl.textContent = '';
        if (!/^\d{4,8}$/.test(pin)) { errEl.textContent = 'PIN must be 4–8 digits.'; return; }
        btn.disabled = true;
        try {
            const res = await apiFetch('/api/auth/register', { method: 'POST', body: JSON.stringify({ username, pin, displayName }) });
            const data = await res.json();
            if (!res.ok) { errEl.textContent = data.message || 'Registration failed.'; return; }
            await completeSignIn(data.token, data.profile);
        } catch {
            errEl.textContent = 'Network error. Please try again.';
        } finally {
            btn.disabled = false;
        }
    });

    const populateSuggestion = async () => {
        const box = document.getElementById('generate-box');
        box.hidden = false;
        const res = await apiFetch('/api/auth/generate');
        if (!res.ok) return;
        const { username, pin } = await res.json();
        document.getElementById('gen-username').textContent = username;
        document.getElementById('gen-pin').textContent = pin;
    };
    document.getElementById('gen-suggest-btn')?.addEventListener('click', populateSuggestion);
    document.getElementById('gen-refresh-btn')?.addEventListener('click', populateSuggestion);
    document.getElementById('gen-use-btn')?.addEventListener('click', () => {
        document.getElementById('reg-username').value = document.getElementById('gen-username').textContent;
        document.getElementById('reg-pin').value = document.getElementById('gen-pin').textContent;
        document.getElementById('generate-box').hidden = true;
    });

    // Lobby actions
    document.getElementById('quick-match-btn')?.addEventListener('click', () => {
        const variant = document.getElementById('online-variant-select').value;
        const timeControl = document.getElementById('online-clock-select').value;
        joinMatchQueue({ variant, timeControl });
    });
    document.getElementById('cancel-queue-btn')?.addEventListener('click', () => leaveMatchQueue());
    document.getElementById('create-public-btn')?.addEventListener('click', () => createOnlineTable({ isPrivate: false }));
    document.getElementById('create-private-btn')?.addEventListener('click', () => createOnlineTable({ isPrivate: true }));
    document.getElementById('refresh-lobby-btn')?.addEventListener('click', () => refreshLobbyData());
    document.getElementById('join-code-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const input = document.getElementById('join-code-input');
        const code = input.value.trim();
        if (code) {
            input.value = '';
            joinByInviteCode(code);
        }
    });

    // Waiting Room Share / Copy / Cancel
    document.getElementById('share-invite-btn')?.addEventListener('click', async () => {
        if (!session?.inviteCode) return;
        const url = `${getPublicWebBase()}/invite/${session.inviteCode}`;
        const result = await shareInvite({
            title: 'Play Bao with me',
            text: `Join my Bao game with code ${session.inviteCode}`,
            url,
        });
        if (result === 'copied') showToast('Invite link copied to clipboard.', 'success');
    });
    document.getElementById('copy-invite-btn')?.addEventListener('click', async () => {
        const url = session?.inviteCode
            ? `${getPublicWebBase()}/invite/${session.inviteCode}`
            : getPublicWebBase();
        try {
            await navigator.clipboard.writeText(url);
            showToast('Invite link copied.', 'success');
        } catch {
            showToast(`Room code: ${session?.inviteCode || 'Open lobby'}`, 'info');
        }
    });
    document.getElementById('cancel-waiting-btn')?.addEventListener('click', async () => {
        if (session?.gameId) {
            await apiFetch(`/api/games/${session.gameId}`, { method: 'DELETE' }).catch(() => {});
            leaveGameRoom(session.gameId);
        }
        hideWaitingRoom();
        session = null;
        await openOnlineLobby();
    });

    // In-Game HUD & Dock buttons
    document.getElementById('back-to-lobby-btn')?.addEventListener('click', handleLeaveGameScreen);
    document.getElementById('skip-animation-btn')?.addEventListener('click', () => {
        activeBoard?.skipAnimation?.();
    });
    document.getElementById('toggle-render-btn')?.addEventListener('click', () => {
        applySettingsChange({ renderMode: settings.renderMode === '3d' ? '2d' : '3d' });
    });
    document.getElementById('toggle-sound-btn')?.addEventListener('click', () => {
        applySettingsChange({ soundEnabled: !settings.soundEnabled });
    });
    document.getElementById('direction-cancel-btn')?.addEventListener('click', () => {
        hideDirectionPicker();
        selectedPitForChoice = null;
        activeBoard?.setSelectedPit(null);
    });

    // Offline dock
    document.getElementById('undo-btn')?.addEventListener('click', handleUndo);
    document.getElementById('hint-btn')?.addEventListener('click', handleHint);
    document.getElementById('flip-view-btn')?.addEventListener('click', () => {
        if (!activeBoard) return;
        const nextFlip = !(activeBoard.currentOrientationP1 ?? activeBoard.isPlayer1View ?? true);
        activeBoard.orientCameraForPlayer(nextFlip, false);
    });
    const cycleScene = () => {
        if (settings.renderMode !== '3d' || !scene3D) {
            showToast('Switch to 3D board to change environments.', 'info');
            return;
        }
        const nextEnv = scene3D.cycleEnvironment();
        saveSettings({ environment: nextEnv }).then((s) => { settings = s; });
        const labels = { zanzibar: 'Zanzibar Coast', serengeti: 'Serengeti Plains', kilwa: 'Kilwa Ruins' };
        showToast(`Scene: ${labels[nextEnv] || nextEnv}`, 'info', 2000);
    };
    document.getElementById('switch-env-btn')?.addEventListener('click', cycleScene);
    document.getElementById('switch-env-online-btn')?.addEventListener('click', cycleScene);

    // Online dock
    document.getElementById('emote-toggle-btn')?.addEventListener('click', () => {
        const tray = document.getElementById('emote-tray');
        tray.hidden = !tray.hidden;
    });
    document.querySelectorAll('.emote-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (session?.kind === 'online' && session.gameId) {
                sendEmote(session.gameId, btn.dataset.emote);
                document.getElementById('emote-tray').hidden = true;
            }
        });
    });
    document.getElementById('offer-draw-btn')?.addEventListener('click', () => {
        if (session?.kind === 'online' && session.gameId) {
            offerDraw(session.gameId);
            showToast('Draw offer sent to opponent.', 'info');
        }
    });
    document.getElementById('accept-draw-btn')?.addEventListener('click', () => {
        document.getElementById('draw-offer-banner').hidden = true;
        if (session?.gameId) respondDraw(session.gameId, true);
    });
    document.getElementById('decline-draw-btn')?.addEventListener('click', () => {
        document.getElementById('draw-offer-banner').hidden = true;
        if (session?.gameId) respondDraw(session.gameId, false);
    });
    document.getElementById('resign-btn')?.addEventListener('click', async () => {
        if (!session?.gameId || session.state?.gameOver) return;
        const ok = await confirmAction({
            title: 'Resign match?',
            body: 'Your opponent will win this match and your ranked ELO will update accordingly.',
            confirmLabel: 'Resign match',
            cancelLabel: 'Keep playing',
            danger: true,
        });
        if (ok) resignGame(session.gameId);
    });

    // Game Over modal buttons
    document.getElementById('gameover-rematch-btn')?.addEventListener('click', async () => {
        if (!session) return;
        if (session.kind === 'online') {
            requestRematch(session.gameId);
            const btn = document.getElementById('gameover-rematch-btn');
            btn.disabled = true;
            btn.textContent = 'Waiting for opponent…';
        } else {
            closeModal(document.getElementById('gameover-dialog'));
            await startOfflineMatch({ kind: session.kind });
        }
    });
    document.getElementById('gameover-exit-btn')?.addEventListener('click', async () => {
        closeModal(document.getElementById('gameover-dialog'));
        await leaveCurrentGame();
    });

    // Settings changes
    document.getElementById('setting-render-mode')?.addEventListener('change', (e) => applySettingsChange({ renderMode: e.target.value }));
    document.getElementById('setting-board-theme')?.addEventListener('change', (e) => applySettingsChange({ boardTheme: e.target.value }));
    document.getElementById('setting-seed-style')?.addEventListener('change', (e) => applySettingsChange({ seedStyle: e.target.value }));
    document.getElementById('setting-quality')?.addEventListener('change', (e) => applySettingsChange({ graphicsQuality: e.target.value }));
    document.getElementById('setting-env')?.addEventListener('change', (e) => applySettingsChange({ environment: e.target.value }));
    document.getElementById('setting-speed')?.addEventListener('change', (e) => applySettingsChange({ animSpeed: Number(e.target.value) }));
    document.getElementById('setting-pit-counts')?.addEventListener('change', (e) => applySettingsChange({ showPitCounts: e.target.checked }));
    document.getElementById('setting-sound')?.addEventListener('change', (e) => applySettingsChange({ soundEnabled: e.target.checked }));
    document.getElementById('setting-haptics')?.addEventListener('change', (e) => applySettingsChange({ hapticsEnabled: e.target.checked }));
    document.getElementById('setting-autoflip')?.addEventListener('change', (e) => applySettingsChange({ autoFlipPassPlay: e.target.checked }));

    document.getElementById('logout-btn')?.addEventListener('click', async () => {
        closeModal(document.getElementById('settings-dialog'));
        await logoutUser(true);
    });
    document.getElementById('delete-account-btn')?.addEventListener('click', async () => {
        closeModal(document.getElementById('settings-dialog'));
        const ok = await confirmAction({
            title: 'Delete online account?',
            body: 'Your username, credentials, and profile link will be permanently deleted right away. Active online games will be forfeited. Local offline stats stay on your device.',
            confirmLabel: 'Delete account',
            cancelLabel: 'Keep account',
            danger: true,
        });
        if (!ok) return;
        try {
            const res = await apiFetch('/api/auth/account', { method: 'DELETE' });
            if (!res.ok) { showToast('Could not delete account.', 'error'); return; }
            await logoutUser(false);
            showToast('Your online account was permanently deleted.', 'success');
        } catch {
            showToast('Network error while deleting account.', 'error');
        }
    });

    // Leaderboard pagination & mode filter tabs
    document.querySelectorAll('#leaderboard-dialog .lb-mode-tab[data-lb-mode]').forEach((btn) => {
        btn.addEventListener('click', () => loadLeaderboardPage(1, btn.dataset.lbMode));
    });
    document.getElementById('lb-prev-btn')?.addEventListener('click', () => loadLeaderboardPage(leaderboardPage - 1));
    document.getElementById('lb-next-btn')?.addEventListener('click', () => loadLeaderboardPage(leaderboardPage + 1));
}

function switchAuthTab(tab) {
    document.getElementById('login-form').classList.toggle('hidden', tab !== 'login');
    document.getElementById('register-form').classList.toggle('hidden', tab !== 'register');
    document.getElementById('tab-login').classList.toggle('active', tab === 'login');
    document.getElementById('tab-register').classList.toggle('active', tab === 'register');
    document.getElementById('login-error').textContent = '';
    document.getElementById('register-error').textContent = '';
}

async function handleLeaveGameScreen() {
    if (session?.kind === 'online' && session.state?.status === 'active' && !session.state.gameOver) {
        const ok = await confirmAction({
            title: 'Return to lobby?',
            body: 'Your match will stay active and you can rejoin from Your Active Matches before the reconnect timer expires.',
            confirmLabel: 'Return to lobby',
            cancelLabel: 'Stay in match',
        });
        if (!ok) return;
    }
    await leaveCurrentGame();
}

async function leaveCurrentGame() {
    const wasOnline = session?.kind === 'online';
    if (wasOnline && session?.gameId) {
        leaveGameRoom(session.gameId);
    }
    hideWaitingRoom();
    hideDirectionPicker();
    stopTimers();
    session = null;
    if (wasOnline && authUser) {
        await openOnlineLobby();
    } else {
        showScreen('home-screen');
        await refreshHomeHub();
    }
}

function handleHardwareBack() {
    const openDialog = document.querySelector('dialog[open]');
    if (openDialog) {
        closeModal(openDialog);
        return true;
    }
    if (activeScreen === 'game-screen') {
        handleLeaveGameScreen();
        return true;
    }
    if (activeScreen === 'lobby-screen') {
        if (isInQueue) leaveMatchQueue();
        showScreen('home-screen');
        refreshHomeHub();
        return true;
    }
    return false;
}

// =========================================================================
// BOOTSTRAP
// =========================================================================
async function init() {
    settings = await loadSettings();
    audio.setEnabled(settings.soundEnabled);
    setHapticsEnabled(settings.hapticsEnabled);
    syncSettingsDialogUI();
    wireAllEvents();

    // Update web-only guide/legal links to point to live server when running inside Capacitor Android
    if (isNativeApp()) {
        const webBase = getPublicWebBase();
        const externalLinks = [
            ['privacy-link', '/privacy'],
            ['deletion-link', '/account-deletion'],
            ['how-to-play-link', '/how-to-play'],
            ['kiswahili-guide-link', '/bao-la-kiswahili'],
            ['sw-guide-link', '/sw'],
            ['leaderboard-footer-link', '/leaderboard'],
            ['about-link', '/about'],
        ];
        for (const [id, route] of externalLinks) {
            const link = document.getElementById(id);
            if (link) {
                link.href = `${webBase}${route}`;
                link.target = '_blank';
                link.rel = 'noopener';
            }
        }
    }

    // Register Service Worker on Web/PWA (not needed inside Capacitor local bundle)
    if (!isNativeApp() && 'serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    // Network status tracking
    updateNetworkUI(await isOnlineNow());
    watchNetwork((connected) => {
        updateNetworkUI(connected);
        if (connected && token && !session) {
            hydrateOnlineProfile();
            flushPendingAiResults();
        }
    });

    // Native Android lifecycle, back button & App Links
    await initNativeBridge({
        onBack: handleHardwareBack,
        onInviteCode: (code) => {
            pendingInviteCode = code;
            fetchInvitePreview(code);
        },
        onPause: () => scene3D?.setPaused(true),
        onResume: () => {
            if (activeScreen === 'game-screen' && settings.renderMode === '3d') {
                scene3D?.setPaused(false);
            }
        },
    });

    // Parse URL ?invite=CODE and ?variant=kiswahili|classic if opened from web links or SEO guide CTAs
    const params = new URLSearchParams(window.location.search);
    const urlInvite = params.get('invite');
    const urlVariant = params.get('variant');
    let cleanUrl = false;
    if (urlVariant === 'kiswahili' || urlVariant === 'classic') {
        settings = await saveSettings({ variant: urlVariant });
        syncSettingsDialogUI();
        cleanUrl = true;
    }
    if (urlInvite) {
        pendingInviteCode = urlInvite.toUpperCase().trim();
        cleanUrl = true;
        fetchInvitePreview(pendingInviteCode);
    }
    if (cleanUrl) {
        window.history.replaceState({}, '', window.location.pathname);
    }

    // Restore saved online session non-blockingly (NEVER blocks offline home hub!)
    const saved = await loadToken();
    if (saved) {
        const payload = parseJwt(saved);
        if (payload && (!payload.exp || payload.exp * 1000 > Date.now())) {
            token = saved;
            authUser = {
                userId: payload.userId,
                baoProfileId: payload.baoProfileId,
                displayName: payload.displayName,
                isGuest: Boolean(payload.isGuest),
                authProvider: payload.authProvider || 'pin',
                elo: 1200,
            };
            if (isOnline) {
                connectSocketWithHandlers();
                hydrateOnlineProfile();
                flushPendingAiResults();
            }
        } else {
            await saveToken(null);
        }
    }

    if (isOnline) fetchAuthConfig();

    showScreen('home-screen');
    await refreshHomeHub();
}

async function fetchInvitePreview(code) {
    try {
        const res = await apiFetch(`/api/games/invite/${encodeURIComponent(code)}/preview`);
        if (res.ok) {
            pendingInviteInfo = await res.json();
        }
    } catch {
        // Offline
    }
    await refreshHomeHub();
    updateLobbyInviteBanner();
}

init();
