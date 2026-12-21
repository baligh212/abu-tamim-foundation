'use strict';
const CACHE_NAME = 'abu-tamim-shell-v6.9.0';
const SHELL_ASSETS = [
  '/erp', '/store', '/print', '/quote',
  '/app.css?v=6.9.0', '/store.css?v=6.9.0', '/print.css?v=6.9.0',
  '/qr-svg.js?v=6.9.0', '/app-db.js?v=6.9.0', '/app-offline.js?v=6.9.0',
  '/app.js?v=6.9.0', '/app-ops.js?v=6.9.0', '/app-inv.js?v=6.9.0',
  '/app-flow.js?v=6.9.0', '/app-ext.js?v=6.9.0', '/app-scan-voice.js?v=6.9.0',
  '/app-v68.js?v=6.9.0', '/app-v69.js?v=6.9.0',
  '/store.js?v=6.9.0', '/print.js?v=6.9.0', '/quote.js?v=6.9.0',
  '/manifest.webmanifest', '/assets/logo.png', '/favicon.png', '/icon-192.png', '/icon-512.png',
];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE_NAME).then((c) => Promise.allSettled(SHELL_ASSETS.map((u) => c.add(u)))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('message', (e) => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (/\.(?:png|jpg|jpeg|webp|ico|svg)$/i.test(url.pathname)) {
    e.respondWith(caches.match(req).then((h) => h || fetch(req).then((res) => { if (res && res.ok) { const c = res.clone(); caches.open(CACHE_NAME).then((x) => x.put(req, c)); } return res; })));
    return;
  }
  e.respondWith(fetch(req).then((res) => { if (res && res.ok) { const c = res.clone(); caches.open(CACHE_NAME).then((x) => x.put(req, c)); } return res; }).catch(() => caches.match(req, { ignoreSearch: false }).then((h) => h || caches.match(url.pathname))));
});
