'use strict';
const zlib = require('node:zlib');
const db = require('../db/client');

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'");
  next();
}
function gzipMiddleware(req, res, next) {
  const ae = String(req.headers['accept-encoding'] || '');
  if (!ae.includes('gzip') || req.method === 'HEAD') return next();
  const origSend = res.send.bind(res);
  res.send = function (body) {
    try {
      if (res.headersSent || res.getHeader('Content-Encoding')) return origSend(body);
      const ct = String(res.getHeader('Content-Type') || '');
      const buf = Buffer.isBuffer(body) ? body : (typeof body === 'string' ? Buffer.from(body, 'utf8') : null);
      if (!buf || buf.length < 1024) return origSend(body);
      if (!/(text|javascript|json|xml|svg|css)/i.test(ct) && typeof body !== 'string') return origSend(body);
      const gz = zlib.gzipSync(buf, { level: 6 });
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(gz.length));
      return origSend(gz);
    } catch (e) { return origSend(body); }
  };
  next();
}
function rateLimit({ windowMs = 60000, max = 60, prefix = 'rl' } = {}) {
  return async (req, res, next) => {
    try {
      const key = `${prefix}:${req.ip || 'local'}`, nowMs = Date.now();
      const row = await db.get('SELECT count, window_start FROM rate_limits WHERE bucket_key=?', [key]);
      if (!row || nowMs - Number(row.window_start) >= windowMs) {
        await db.run('INSERT INTO rate_limits (bucket_key,count,window_start) VALUES (?,1,?) ON CONFLICT (bucket_key) DO UPDATE SET count=1, window_start=excluded.window_start', [key, nowMs]);
        return next();
      }
      if (Number(row.count) >= max) return res.status(429).json({ error: 'تم تجاوز الحد المسموح للطلبات — حاول بعد قليل' });
      await db.run('UPDATE rate_limits SET count=count+1 WHERE bucket_key=?', [key]);
      next();
    } catch (e) { next(); }
  };
}
module.exports = { securityHeaders, gzipMiddleware, rateLimit };
