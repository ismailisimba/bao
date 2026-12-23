// Runtime configuration for Bao client.
// On Web/PWA, apiBase defaults to same-origin ('').
// On Capacitor Android, scripts/build-mobile.js writes apiBase = 'https://bao.mnembo.com'.
window.BAO_CONFIG = Object.assign(
    {
        apiBase: '',
        isMobileApp: false,
        version: '2.1.0',
    },
    window.BAO_CONFIG || {}
);
