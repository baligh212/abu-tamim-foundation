'use strict';
const CACHE_NAME = 'abu-tamim-shell-v6.7.0';
const SHELL_ASSETS = [
  '/erp',
  '/store',
  '/print',
  '/quote',
  '/app.css?v=6.7.0',
  '/store.css?v=6.7.0',
  '/print.css?v=6.7.0',
  '/qr-svg.js?v=6.7.0',
  '/app-db.js?v=6.7.0',
  '/app-offline.js?v=6.7.0',
  '/app.js?v=6.7.0',
  '/app-ops.js?v=6.7.0',
  '/app-inv.js?v=6.7.0',
  '/app-flow.js?v=6.7.0',
  '/app-ext.js?v=6.7.0',
  '/app-scan-voice.js?v=6.7.0',
  '/store.js?v=6.7.0',
  '/print.js?v=6.7.0',
  '/quote.js?v=6.7.0',
  '/manifest.webmanifest',
  '/assets/logo.png',
  '/favicon.png',
  '/icon-192.png',
  '/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => Promise.allSettled(SHELL_ASSETS.map((u) => cache.add(u)))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache /api/* in Service Worker — authenticated data lives in scoped IndexedDB (AtOfflineDB)
  if (url.pathname.startsWith('/api/')) return;

  // Cache-First for static images & icons
  if (/\.(?:png|jpg|jpeg|webp|ico|svg)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      }))
    );
    return;
  }

  // Network-First with Offline Cache Fallback for HTML/CSS/JS
  event.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((c) => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: false }).then((hit) => hit || caches.match(url.pathname)))
  );
});
