// Runtime bridge for Capacitor Android native features with graceful Web/PWA fallbacks.

let hapticsEnabled = true;

export function isNativeApp() {
    return Boolean(window.Capacitor?.isNativePlatform?.() || window.BAO_CONFIG?.isMobileApp);
}

export function getPlatformName() {
    if (isNativeApp()) return 'android';
    if (window.matchMedia?.('(display-mode: standalone)')?.matches) return 'pwa';
    return 'web';
}

export function getApiBase() {
    const base = window.BAO_CONFIG?.apiBase || '';
    return base.replace(/\/+$/, '');
}

export function apiUrl(path) {
    const p = path.startsWith('/') ? path : `/${path}`;
    return `${getApiBase()}${p}`;
}

export function getPublicWebBase() {
    return getApiBase() || window.location.origin;
}

export function setHapticsEnabled(enabled) {
    hapticsEnabled = Boolean(enabled);
}

export function hapticLight() {
    if (!hapticsEnabled) return;
    const Haptics = window.Capacitor?.Plugins?.Haptics;
    if (Haptics) {
        Haptics.impact({ style: 'LIGHT' }).catch(() => {});
    } else if (navigator.vibrate) {
        navigator.vibrate(10);
    }
}

export function hapticMedium() {
    if (!hapticsEnabled) return;
    const Haptics = window.Capacitor?.Plugins?.Haptics;
    if (Haptics) {
        Haptics.impact({ style: 'MEDIUM' }).catch(() => {});
    } else if (navigator.vibrate) {
        navigator.vibrate([18, 25, 18]);
    }
}

export function hapticSuccess() {
    if (!hapticsEnabled) return;
    const Haptics = window.Capacitor?.Plugins?.Haptics;
    if (Haptics) {
        Haptics.notification({ type: 'SUCCESS' }).catch(() => {});
    } else if (navigator.vibrate) {
        navigator.vibrate([25, 40, 45]);
    }
}

/**
 * Shares a game invite using Capacitor native Share Sheet (Android), Web Share API, or Clipboard fallback.
 */
export async function shareInvite({ title, text, url }) {
    const Share = window.Capacitor?.Plugins?.Share;
    if (Share) {
        try {
            await Share.share({ title, text, url, dialogTitle: title });
            return 'shared';
        } catch {
            // User dismissed or share unavailable; fall through
        }
    }
    if (navigator.share) {
        try {
            await navigator.share({ title, text, url });
            return 'shared';
        } catch {
            // User dismissed
            return 'cancelled';
        }
    }
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        return 'copied';
    }
    return 'unsupported';
}

export async function isOnlineNow() {
    const Network = window.Capacitor?.Plugins?.Network;
    if (Network) {
        try {
            const status = await Network.getStatus();
            return Boolean(status.connected);
        } catch {
            return navigator.onLine !== false;
        }
    }
    return navigator.onLine !== false;
}

export function watchNetwork(onChange) {
    window.addEventListener('online', () => onChange(true));
    window.addEventListener('offline', () => onChange(false));

    const Network = window.Capacitor?.Plugins?.Network;
    if (Network) {
        Network.addListener('networkStatusChange', (status) => {
            onChange(Boolean(status.connected));
        }).catch?.(() => {});
    }
}

/**
 * Wires Android StatusBar, SplashScreen, hardware Back button, App Links (/invite/CODE), and lifecycle pause/resume.
 */
export async function initNativeBridge({ onBack, onInviteCode, onPause, onResume } = {}) {
    // Web visibility lifecycle
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) onPause?.();
        else onResume?.();
    });

    const Plugins = window.Capacitor?.Plugins;
    if (!Plugins) return;

    try {
        if (Plugins.StatusBar) {
            await Plugins.StatusBar.setStyle({ style: 'DARK' });
            await Plugins.StatusBar.setBackgroundColor({ color: '#0d0805' });
        }
    } catch {
        // Non-fatal on web or edge-to-edge Android 15+
    }

    try {
        if (Plugins.SplashScreen) {
            await Plugins.SplashScreen.hide();
        }
    } catch {
        // Ignore
    }

    if (Plugins.App) {
        Plugins.App.addListener('backButton', ({ canGoBack }) => {
            const handled = onBack?.();
            if (!handled && !canGoBack) {
                Plugins.App.minimizeApp?.().catch(() => {});
            }
        });

        Plugins.App.addListener('appStateChange', ({ isActive }) => {
            if (isActive) onResume?.();
            else onPause?.();
        });

        const extractInvite = (urlStr) => {
            if (!urlStr) return null;
            try {
                const u = new URL(urlStr);
                const q = u.searchParams.get('invite');
                if (q) return q.toUpperCase();
                const m = u.pathname.match(/\/invite\/([A-Za-z0-9]+)/i);
                if (m) return m[1].toUpperCase();
            } catch {
                return null;
            }
            return null;
        };

        Plugins.App.addListener('appUrlOpen', ({ url }) => {
            const code = extractInvite(url);
            if (code) onInviteCode?.(code);
        });

        try {
            const launch = await Plugins.App.getLaunchUrl();
            const code = extractInvite(launch?.url);
            if (code) onInviteCode?.(code);
        } catch {
            // Ignore
        }
    }
}
