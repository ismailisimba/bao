// Service Worker for Bao — Offline-First App Shell & Asset Cache.
const CACHE_NAME = 'bao-cache-v2.3.1';

const PRECACHE_URLS = [
    '/',
    '/how-to-play',
    '/bao-la-kiswahili',
    '/sw',
    '/leaderboard',
    '/about',
    '/privacy',
    '/account-deletion',
    '/style.css',
    '/manifest.webmanifest',
    '/icons/icon.svg',
    '/shared/bao-engine.js',
    '/shared/bao-ai.js',
    '/shared/elo.js',
    '/js/config.js',
    '/js/main.js',
    '/js/native.js',
    '/js/audio.js',
    '/js/ui-helpers.js',
    '/js/offline-store.js',
    '/js/socket-client.js',
    '/js/gameObjects.js',
    '/js/boardThemes.js',
    '/js/seedStyles.js',
    '/js/historyQuotes.js',
    '/js/GameScene.js',
    '/js/EnvironmentManager.js',
    '/js/Board2D.js',
    '/js/ai-worker.js',
    '/vendor/three/three.module.js',
    '/vendor/three/three.core.js',
    '/vendor/three/addons/controls/OrbitControls.js',
    '/vendor/three/addons/loaders/GLTFLoader.js',
    '/vendor/three/addons/loaders/DRACOLoader.js',
    '/vendor/three/addons/libs/draco/draco_decoder.wasm',
    '/vendor/three/addons/libs/draco/draco_wasm_wrapper.js',
    '/vendor/gsap/gsap.min.js',
    '/vendor/socket.io/socket.io.min.js',
    '/assets/bao_board.glb',
    '/assets/seed.glb',
    '/assets/wood_albedo.webp',
    '/assets/wood_albedo.jpg',
    '/assets/pbr/mahogany/albedo.webp',
    '/assets/pbr/mahogany/normal.webp',
    '/assets/pbr/mahogany/roughness.webp',
    '/assets/pbr/ebony/albedo.webp',
    '/assets/pbr/ebony/normal.webp',
    '/assets/pbr/ebony/roughness.webp',
    '/assets/pbr/teak/albedo.webp',
    '/assets/pbr/teak/normal.webp',
    '/assets/pbr/teak/roughness.webp',
    '/assets/pbr/coral/albedo.webp',
    '/assets/pbr/coral/normal.webp',
    '/assets/pbr/coral/roughness.webp',
    '/assets/pbr/walnut/albedo.webp',
    '/assets/pbr/walnut/normal.webp',
    '/assets/pbr/walnut/roughness.webp',
    '/assets/pbr/obsidian/albedo.webp',
    '/assets/pbr/obsidian/normal.webp',
    '/assets/pbr/obsidian/roughness.webp',
    '/assets/pbr/marble/albedo.webp',
    '/assets/pbr/marble/normal.webp',
    '/assets/pbr/marble/roughness.webp',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            // Cache each asset individually so one missing optional file never fails install
            await Promise.allSettled(
                PRECACHE_URLS.map((url) =>
                    fetch(url, { cache: 'reload' }).then((res) => {
                        if (res.ok) return cache.put(url, res);
                    })
                )
            );
        }).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    // Never intercept Socket.IO, crawler files, verification files, or cross-origin requests
    if (url.origin !== self.location.origin) return;
    if (
        url.pathname.startsWith('/socket.io') ||
        url.pathname === '/robots.txt' ||
        url.pathname === '/sitemap.xml' ||
        url.pathname.startsWith('/.well-known/')
    ) {
        return;
    }

    // Network-first for API requests, with clean offline JSON error
    if (url.pathname.startsWith('/api/')) {
        event.respondWith(
            fetch(req).catch(() =>
                new Response(
                    JSON.stringify({ offline: true, message: 'You are currently offline.' }),
                    { status: 503, headers: { 'Content-Type': 'application/json' } }
                )
            )
        );
        return;
    }

    // Network-first for HTML navigations and app code (/js/, /shared/, /style.css)
    // so online users always receive consistent module versions after a deploy,
    // with seamless offline cache fallback.
    const isAppCode =
        req.mode === 'navigate' ||
        url.pathname.startsWith('/js/') ||
        url.pathname.startsWith('/shared/') ||
        url.pathname === '/style.css';

    if (isAppCode) {
        event.respondWith(
            fetch(req)
                .then((res) => {
                    if (res && res.ok) {
                        const clone = res.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
                    }
                    return res;
                })
                .catch(async () => {
                    const cached = await caches.match(req);
                    if (cached) return cached;
                    if (req.mode === 'navigate') {
                        const home = await caches.match('/');
                        if (home) return home;
                    }
                    return new Response('Offline', { status: 503 });
                })
        );
        return;
    }

    // Cache-first with background refresh for static assets & app shell
    event.respondWith(
        caches.match(req).then((cached) => {
            const networkFetch = fetch(req)
                .then((res) => {
                    if (res && res.ok) {
                        const clone = res.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
                    }
                    return res;
                })
                .catch(() => null);

            if (cached) {
                event.waitUntil(networkFetch);
                return cached;
            }
            return networkFetch.then((res) => {
                if (res) return res;
                return new Response('Offline', { status: 503 });
            });
        })
    );
});
