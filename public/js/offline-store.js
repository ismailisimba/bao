// Offline persistence layer backed by Capacitor Preferences (Android) with localStorage fallback (Web/PWA).

const KEYS = {
    SETTINGS: 'bao_settings_v2',
    OFFLINE_AI_SAVE: 'bao_offline_ai_save_v2',
    OFFLINE_PVP_SAVE: 'bao_offline_pvp_save_v2',
    OFFLINE_STATS: 'bao_offline_stats_v2',
    PENDING_AI_RESULTS: 'bao_pending_ai_results_v1',
    AUTH_TOKEN: 'bao_token',
};

const DEFAULT_SETTINGS = {
    variant: 'classic',       // 'classic' | 'kiswahili'
    difficulty: 'medium',     // 'easy' | 'medium' | 'hard' | 'master'
    renderMode: '3d',         // '3d' | '2d'
    boardTheme: 'mahogany',   // 'mahogany' | 'canoe' | 'ebony' | 'teak' | 'kilwa_stone' | 'zanzibar_door' | 'rift_obsidian' | 'malachite_copper'
    seedStyle: 'classic',     // 'classic' | 'cowrie' | 'komwe' | 'gemstones' | 'brass' | 'kilwa_coins' | 'maasai_beads' | 'kisii_soapstone'
    graphicsQuality: 'auto',  // 'auto' | 'high' | 'low'
    environment: 'zanzibar',  // 'zanzibar' | 'serengeti' | 'kilwa'
    soundEnabled: true,
    hapticsEnabled: true,
    showPitCounts: true,
    animSpeed: 1,             // 1 | 1.5 | 2
    autoFlipPassPlay: true,
    tutorialSeen: false,
    player1LocalName: 'Player 1',
    player2LocalName: 'Player 2',
};

const DEFAULT_STATS = {
    ai: {
        easy: { wins: 0, losses: 0 },
        medium: { wins: 0, losses: 0 },
        hard: { wins: 0, losses: 0 },
        master: { wins: 0, losses: 0 },
    },
    passAndPlayGames: 0,
    currentStreak: 0,
    bestStreak: 0,
};

function getNativePrefs() {
    return window.Capacitor?.Plugins?.Preferences || null;
}

async function rawGet(key) {
    try {
        const prefs = getNativePrefs();
        if (prefs) {
            const { value } = await prefs.get({ key });
            return value;
        }
        return window.localStorage.getItem(key);
    } catch {
        return null;
    }
}

async function rawSet(key, value) {
    try {
        const prefs = getNativePrefs();
        if (prefs) {
            await prefs.set({ key, value: String(value) });
        }
        window.localStorage.setItem(key, String(value));
    } catch {
        // Storage quota or private browsing; fail silently
    }
}

async function rawRemove(key) {
    try {
        const prefs = getNativePrefs();
        if (prefs) {
            await prefs.remove({ key });
        }
        window.localStorage.removeItem(key);
    } catch {
        // Ignore
    }
}

export async function loadSettings() {
    const raw = await rawGet(KEYS.SETTINGS);
    if (!raw) return { ...DEFAULT_SETTINGS };
    try {
        return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}

export async function saveSettings(patch) {
    const current = await loadSettings();
    const next = { ...current, ...patch };
    await rawSet(KEYS.SETTINGS, JSON.stringify(next));
    return next;
}

export async function loadOfflineSave(mode = 'ai') {
    const key = mode === 'passplay' ? KEYS.OFFLINE_PVP_SAVE : KEYS.OFFLINE_AI_SAVE;
    const raw = await rawGet(key);
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        if (!parsed?.state?.board || parsed.state.gameOver) return null;
        return parsed;
    } catch {
        return null;
    }
}

export async function saveOfflineMatch(mode, payload) {
    const key = mode === 'passplay' ? KEYS.OFFLINE_PVP_SAVE : KEYS.OFFLINE_AI_SAVE;
    if (!payload || payload.state?.gameOver) {
        await rawRemove(key);
        return;
    }
    // Trim undo stack to max 8 snapshots to keep storage tiny
    const compact = {
        ...payload,
        history: Array.isArray(payload.history) ? payload.history.slice(-8) : [],
        updatedAt: Date.now(),
    };
    await rawSet(key, JSON.stringify(compact));
}

export async function clearOfflineSave(mode = 'ai') {
    const key = mode === 'passplay' ? KEYS.OFFLINE_PVP_SAVE : KEYS.OFFLINE_AI_SAVE;
    await rawRemove(key);
}

export async function loadOfflineStats() {
    const raw = await rawGet(KEYS.OFFLINE_STATS);
    if (!raw) return structuredClone(DEFAULT_STATS);
    try {
        const parsed = JSON.parse(raw);
        return {
            ...DEFAULT_STATS,
            ...parsed,
            ai: {
                ...DEFAULT_STATS.ai,
                ...(parsed.ai || {}),
            },
        };
    } catch {
        return structuredClone(DEFAULT_STATS);
    }
}

export async function recordOfflineOutcome({ mode, difficulty = 'medium', playerWon = false }) {
    const stats = await loadOfflineStats();
    if (mode === 'ai') {
        const bucket = stats.ai[difficulty] || { wins: 0, losses: 0 };
        if (playerWon) {
            bucket.wins += 1;
            stats.currentStreak = (stats.currentStreak || 0) + 1;
            stats.bestStreak = Math.max(stats.bestStreak || 0, stats.currentStreak);
        } else {
            bucket.losses += 1;
            stats.currentStreak = 0;
        }
        stats.ai[difficulty] = bucket;
    } else if (mode === 'passplay') {
        stats.passAndPlayGames = (stats.passAndPlayGames || 0) + 1;
    }
    await rawSet(KEYS.OFFLINE_STATS, JSON.stringify(stats));
    return stats;
}

export async function loadPendingAiResults() {
    const raw = await rawGet(KEYS.PENDING_AI_RESULTS);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export async function enqueuePendingAiResult(item) {
    if (!item?.clientMatchId) return;
    const list = await loadPendingAiResults();
    if (list.some((x) => x.clientMatchId === item.clientMatchId)) return;
    list.push(item);
    // Keep queue bounded so local storage stays tiny
    const trimmed = list.slice(-25);
    await rawSet(KEYS.PENDING_AI_RESULTS, JSON.stringify(trimmed));
}

export async function removePendingAiResult(clientMatchId) {
    const list = await loadPendingAiResults();
    const next = list.filter((x) => x.clientMatchId !== clientMatchId);
    if (next.length === 0) {
        await rawRemove(KEYS.PENDING_AI_RESULTS);
    } else {
        await rawSet(KEYS.PENDING_AI_RESULTS, JSON.stringify(next));
    }
}

export async function loadToken() {
    return rawGet(KEYS.AUTH_TOKEN);
}

export async function saveToken(token) {
    if (!token) return rawRemove(KEYS.AUTH_TOKEN);
    return rawSet(KEYS.AUTH_TOKEN, token);
}
