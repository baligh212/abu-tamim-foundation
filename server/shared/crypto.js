'use strict';
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { config } = require('../config/env');

function uid() { return crypto.randomUUID(); }
function nowIso() { return new Date().toISOString(); }
function adenDateStr(offsetDays = 0) {
  return new Date(Date.now() + (3 * 3600 * 1000) + (Number(offsetDays) || 0) * 86400000).toISOString().slice(0, 10);
}

function hashSecret(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, 64).toString('hex');
  return { salt, hash };
}
function verifySecret(plain, salt, expectedHash) {
  if (!plain || !salt || !expectedHash) return false;
  const actual = crypto.scryptSync(String(plain), salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
function signToken(payload) {
  return jwt.sign(payload, config.jwtSecret, { algorithm: 'HS256', expiresIn: `${config.sessionTtlDays}d` });
}
function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function generateTotpSecret() {
  const bytes = crypto.randomBytes(20);
  let bits = 0, val = 0, out = '';
  for (const b of bytes) {
    val = (val << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out;
}
function decodeBase32(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, val = 0; const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch); if (idx < 0) continue;
    val = (val << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}
function totpAt(secret, step) {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  buf.writeUInt32BE(step >>> 0, 4);
  const h = crypto.createHmac('sha1', decodeBase32(secret)).update(buf).digest();
  const off = h[h.length - 1] & 0x0f;
  const code = ((h[off] & 0x7f) << 24) | ((h[off + 1] & 0xff) << 16) | ((h[off + 2] & 0xff) << 8) | (h[off + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}
function verifyTotp(secret, code) {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return false;
  const step = Math.floor(Date.now() / 30000);
  for (let d = -1; d <= 1; d++) {
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(totpAt(secret, step + d)))) return true;
  }
  return false;
}

module.exports = { uid, nowIso, adenDateStr, hashSecret, verifySecret, signToken, verifyToken, generateTotpSecret, totpAt, verifyTotp };
