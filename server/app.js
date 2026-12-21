'use strict';
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const { config } = require('./config/env');
const { APP_VERSION } = require('./config/constants');
const db = require('./db/client');
const { getCurrencyConfig } = require('./shared/currency');
const { securityHeaders, gzipMiddleware, rateLimit } = require('./middleware/security');
const { registerModules } = require('./modules');
// Logo images load lazily on first request (disk first, embedded fallback);
// see server/logo-assets.js. Nothing is decoded at startup.
const { logoRoutes, getLogoAsset } = require('./logo-assets');

function sendFreshHtml(res, filePath) {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.sendFile(filePath);
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(gzipMiddleware);
  app.use(cors({ origin: (o, cb) => (!o || !config.corsOrigins.length || config.corsOrigins.includes(o)) ? cb(null, true) : cb(null, false), credentials: true }));
  app.use(express.json({
    limit: '10mb',
    // Meta signs the exact raw bytes (X-Hub-Signature-256); keep them only
    // for the WhatsApp webhook so the signature can be verified before use.
    verify: (req, res, buf) => {
      if (req.method === 'POST' && String(req.url || '').split('?')[0].endsWith('/notifications/whatsapp/webhook')) {
        req.rawBody = Buffer.from(buf);
      }
    },
  }));

  app.get('/api/health', rateLimit({ windowMs: 60000, max: 120, prefix: 'health' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let baseCurrency = config.defaultBaseCurrency;
    try { baseCurrency = (await getCurrencyConfig(db)).baseCurrency; } catch (e) {}
    res.json({ ok: true, app: 'abu-tamim-erp', version: APP_VERSION, phase: 6, base_currency: baseCurrency });
  });

  registerModules(app);

  const webDir = path.resolve(__dirname, '..', 'web', 'public');
  const landingIsStore = String(process.env.LANDING_MODE || '').trim().toLowerCase() === 'store';

  if (logoRoutes.length) {
    app.get(logoRoutes, (req, res) => {
      const item = getLogoAsset(req.path);
      if (!item) return res.status(404).end();
      res.setHeader('Content-Type', item.type);
      res.setHeader('Content-Length', item.len);
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
      res.send(item.buf);
    });
  }

  app.get('/', (req, res) => sendFreshHtml(res, path.join(webDir, landingIsStore ? 'store.html' : 'index.html')));
  app.get('/erp', (req, res) => sendFreshHtml(res, path.join(webDir, 'index.html')));
  app.get('/store', (req, res) => sendFreshHtml(res, path.join(webDir, 'store.html')));
  app.get('/print', (req, res) => sendFreshHtml(res, path.join(webDir, 'print.html')));
  app.get('/quote', (req, res) => sendFreshHtml(res, path.join(webDir, 'quote.html')));
  app.get('/quote/:token', (req, res) => sendFreshHtml(res, path.join(webDir, 'quote.html')));
  app.get('/sw.js', (req, res) => { res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate'); res.setHeader('Service-Worker-Allowed', '/'); res.sendFile(path.join(webDir, 'sw.js')); });
  app.use(express.static(webDir, {
    etag: true,
    setHeaders(res, filePath) {
      if (/\.html$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      } else if (/\.(?:css|js)$/i.test(filePath)) {
        // Versioned (?v=x.y.z) assets: serve from cache instantly, revalidate in background.
        res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
      }
    },
  }));

  app.use((err, req, res, _next) => {
    const status = err && Number(err.status) >= 400 ? Number(err.status) : 500;
    if (status >= 500) console.error('[ERP ERROR]', err);
    if (!res.headersSent) res.status(status).json({ error: status >= 500 ? 'حدث خطأ داخلي في الخادم' : String(err.message || 'طلب غير صحيح') });
  });
  return app;
}
module.exports = { createApp };
