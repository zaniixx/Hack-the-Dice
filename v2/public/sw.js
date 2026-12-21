/**
 * Hack the Dice v2 — lightweight offline-capable PWA Service Worker.
 *
 * Strategy:
 *   - Skip non-GET, cross-origin, and any `/api/` requests (live board stays live).
 *   - Network-first for HTML navigations, falling back to cached app shell offline.
 *   - Cache-first for immutable hashed `/assets/`, `/voice/` clips, and `/icons/`.
 *   - Network-first with cache fallback for other same-origin static files.
 */
const CACHE_NAME = 'htd-v2-shell-v1';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isCacheFirstAsset(pathname) {
  // The voice manifest is the one file under /voice/ that changes in place:
  // cached forever, a returning player would never hear newly rendered lines.
  if (pathname.endsWith('/manifest.json')) return false;
  return pathname.includes('/assets/')
    || pathname.includes('/voice/')
    || pathname.includes('/icons/');
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/')) return;

  // Network-first for navigations so fresh builds load immediately when online.
  if (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => (await caches.match(request))
          || (await caches.match('./index.html'))
          || (await caches.match('./'))
          || new Response('Offline, and this page is not cached yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } })),
    );
    return;
  }

  // Cache-first for hashed Vite assets, voice clips, and static icons.
  if (isCacheFirstAsset(url.pathname)) {
    event.respondWith(
      caches.match(request).then(cached => {
        if (cached) return cached;
        return fetch(request).then(response => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
          }
          return response;
        });
      }),
    );
    return;
  }

  // Network-first with cache fallback for remaining same-origin files.
  event.respondWith(
    fetch(request)
      .then(response => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request)),
  );
});
