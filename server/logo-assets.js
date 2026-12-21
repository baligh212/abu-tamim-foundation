'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Official logo assets, served lazily and de-duplicated.
//
// Before: this file embedded all six images as base64 (~974 KB) and
// server/app.js decoded every one of them into a Buffer at startup, even
// though the same files ship under web/public/ and /icon-512.png is
// byte-identical to /assets/logo.png (the same payload stored twice).
//
// Now: this module is only route metadata. On the first request for a route
// it reads the file from web/public/ (present in local runs and in the
// Docker/Fly image, which copies web/). The embedded base64 payloads in
// ./logo-payloads.js are required ONLY as a fallback when the binary file is
// missing (e.g. a text-only push that dropped binaries), and each unique
// image is decoded/cached once — logo.png and icon-512.png share one Buffer.
const ROUTES = {
  '/assets/logo.png': { type: 'image/png', payload: 'logo' },
  '/assets/logo-og.jpg': { type: 'image/jpeg', payload: 'logoOg' },
  '/favicon.png': { type: 'image/png', payload: 'favicon' },
  '/apple-touch-icon.png': { type: 'image/png', payload: 'appleTouchIcon' },
  '/icon-192.png': { type: 'image/png', payload: 'icon192' },
  '/icon-512.png': { type: 'image/png', payload: 'logo' },
};
const logoRoutes = Object.keys(ROUTES);
const webDir = path.resolve(__dirname, '..', 'web', 'public');
const cache = new Map(); // payload key -> Buffer (shared by aliased routes)

function hasImageSignature(buf, type) {
  if (!buf || buf.length < 4) return false;
  if (type === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (type === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return true;
}

function loadBuffer(routePath, meta) {
  try {
    const fromDisk = fs.readFileSync(path.join(webDir, routePath));
    if (hasImageSignature(fromDisk, meta.type)) return fromDisk;
  } catch (e) { /* missing on disk: fall through to the embedded payload */ }
  const payloads = require('./logo-payloads');
  return Buffer.from(payloads[meta.payload], 'base64');
}

// Returns { type, buf, len } for a known logo route, or null otherwise.
function getLogoAsset(routePath) {
  const meta = ROUTES[routePath];
  if (!meta) return null;
  if (!cache.has(meta.payload)) cache.set(meta.payload, loadBuffer(routePath, meta));
  const buf = cache.get(meta.payload);
  return { type: meta.type, buf, len: String(buf.length) };
}

module.exports = { logoRoutes, getLogoAsset };
