'use strict';
const express = require('express');
const db = require('../../db/client');
const { CURRENCY_LABELS } = require('../../config/constants');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency } = require('../../shared/currency');
const { ah, txh } = require('../../shared/http');
const { requireAuth, requireSuperAdmin } = require('../../middleware/auth');
const { writeAudit } = require('../../middleware/audit');

function createSettingsRouter() {
  const router = express.Router();
  router.get('/currency', requireAuth, ah(async (req, res) => {
    const cfg = await getCurrencyConfig(db), history = await db.all('SELECT * FROM fx_rates ORDER BY created_at DESC LIMIT 30');
    res.json({ ok: true, base_currency: cfg.baseCurrency, base_currency_ar: CURRENCY_LABELS[cfg.baseCurrency], supported_currencies: CURRENCY_LABELS, rates: cfg.rates, history });
  }));
  router.put('/currency', requireAuth, requireSuperAdmin, txh(async (req, res) => {
    const b = req.body || {}, before = await getCurrencyConfig(db), t = nowIso(), today = adenDateStr();
    if (b.base_currency !== undefined) {
      const nextCur = normCurrency(b.base_currency, '');
      if (!CURRENCY_LABELS[nextCur]) return res.status(400).json({ error: 'العملة الأساسية يجب أن تكون SAR أو YER أو USD' });
      await db.run("INSERT INTO settings (key,value,updated_by,updated_at) VALUES ('base_currency',?,?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at", [nextCur, req.user.username, t]);
    }
    if (b.usd_to_sar !== undefined) {
      const r = Number(b.usd_to_sar); if (!Number.isFinite(r) || r <= 0) return res.status(400).json({ error: 'سعر صرف الدولار مقابل السعودي يجب أن يكون موجباً' });
      await db.run("INSERT INTO settings (key,value,updated_by,updated_at) VALUES ('fx_usd_to_sar',?,?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at", [String(r), req.user.username, t]);
      await db.run('INSERT INTO fx_rates (id,from_currency,to_currency,rate,effective_date,created_by,created_at) VALUES (?,?,?,?,?,?,?)', [uid(), 'USD', 'SAR', r, today, req.user.username, t]);
    }
    if (b.sar_to_yer !== undefined) {
      const r = Number(b.sar_to_yer); if (!Number.isFinite(r) || r <= 0) return res.status(400).json({ error: 'سعر صرف السعودي مقابل اليمني يجب أن يكون موجباً' });
      await db.run("INSERT INTO settings (key,value,updated_by,updated_at) VALUES ('fx_sar_to_yer',?,?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at", [String(r), req.user.username, t]);
      await db.run('INSERT INTO fx_rates (id,from_currency,to_currency,rate,effective_date,created_by,created_at) VALUES (?,?,?,?,?,?,?)', [uid(), 'SAR', 'YER', r, today, req.user.username, t]);
    }
    const after = await getCurrencyConfig(db);
    await writeAudit(req, { action: 'update_currency', entityType: 'settings', entityId: 'currency', summary: `تحديث إعدادات العملة الأساسية (${after.baseCurrency}) وأسعار الصرف`, before, after });
    res.json({ ok: true, base_currency: after.baseCurrency, base_currency_ar: CURRENCY_LABELS[after.baseCurrency], rates: after.rates });
  }));
  router.get('/security/lockouts', requireAuth, requireSuperAdmin, ah(async (req, res) => {
    res.json({ ok: true, active_lockouts: await db.all('SELECT lock_key,attempts,locked_until,updated_at FROM login_lockouts WHERE locked_until>? ORDER BY updated_at DESC', [Date.now()]) });
  }));
  router.delete('/security/lockouts/:lockKey', requireAuth, requireSuperAdmin, ah(async (req, res) => {
    const lk = decodeURIComponent(req.params.lockKey || '');
    await db.run('DELETE FROM login_lockouts WHERE lock_key=?', [lk]);
    await writeAudit(req, { action: 'unlock_account', entityType: 'security', entityId: lk, summary: 'فك القفل المؤقت عن الحساب: ' + lk });
    res.json({ ok: true });
  }));
  return router;
}
module.exports = { createSettingsRouter };
