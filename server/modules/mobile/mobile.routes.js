'use strict';
const express = require('express');
const db = require('../../db/client');
const { APP_VERSION } = require('../../config/constants');
const { uid, nowIso } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { ah, txh, httpError } = require('../../shared/http');
const { rateLimit } = require('../../middleware/security');
const { requireAuth, requireSuperAdmin } = require('../../middleware/auth');
const { writeAudit } = require('../../middleware/audit');
const { getActiveShift } = require('../shifts/shifts.service');

function createMobileRouter() {
  const router = express.Router();

  // Public Android App version & force-update check
  router.get('/version', rateLimit({ windowMs: 60000, max: 120, prefix: 'mob_ver' }), ah(async (req, res) => {
    const appId = String(req.query.app_id || 'net.abutamim.foundation').trim();
    const currentCode = Math.max(0, parseInt(req.query.version_code, 10) || 0);
    const latest = await db.get('SELECT * FROM android_app_releases WHERE app_id=? AND active=1 ORDER BY version_code DESC LIMIT 1', [appId]);
    if (!latest) return res.json({ ok: true, server_version: APP_VERSION, app_id: appId, latest: null, update_available: false, force_update: false });
    const updateAvailable = currentCode > 0 && Number(latest.version_code) > currentCode;
    const forceUpdate = updateAvailable && (Boolean(latest.force_update) || currentCode < Number(latest.min_supported_version_code));
    res.json({
      ok: true,
      server_version: APP_VERSION,
      update_available: updateAvailable,
      force_update: forceUpdate,
      latest: {
        app_id: latest.app_id,
        version_code: Number(latest.version_code),
        version_name: latest.version_name,
        min_supported_version_code: Number(latest.min_supported_version_code),
        download_url: latest.download_url,
        sha256: latest.sha256,
        release_notes: latest.release_notes,
        created_at: latest.created_at,
      },
    });
  }));

  // Single-call mobile bootstrap after login
  router.get('/bootstrap', requireAuth, ah(async (req, res) => {
    const [cfg, latest, branches] = await Promise.all([
      getCurrencyConfig(db),
      db.get("SELECT version_code, version_name, download_url, force_update FROM android_app_releases WHERE app_id='net.abutamim.foundation' AND active=1 ORDER BY version_code DESC LIMIT 1"),
      req.user.is_super_admin
        ? db.all('SELECT id,code,name,supports_repair,supports_wholesale,whatsapp FROM branches WHERE active=1 ORDER BY code ASC')
        : db.all('SELECT id,code,name,supports_repair,supports_wholesale,whatsapp FROM branches WHERE id=?', [req.user.branch_id]),
    ]);
    const activeShift = req.user.branch_id ? await getActiveShift(req.user.branch_id) : null;
    res.json({
      ok: true,
      server_version: APP_VERSION,
      server_time: nowIso(),
      user: req.user,
      branches,
      currency: { base_currency: cfg.baseCurrency, rates: cfg.rates },
      active_shift: activeShift ? { id: activeShift.id, shift_no: activeShift.shift_no, opened_at: activeShift.opened_at } : null,
      android_release: latest || null,
      endpoints: {
        sync_pull: '/api/v1/sync/pull',
        sync_push: '/api/v1/sync/push',
        pos_sales: '/api/v1/pos/sales',
        imei_lookup: '/api/v1/imei/lookup/:code',
        repairs: '/api/v1/repairs',
        ai_ask: '/api/v1/ai/ask',
      },
    });
  }));

  router.get('/releases', requireAuth, requireSuperAdmin, ah(async (req, res) => {
    const rows = await db.all('SELECT * FROM android_app_releases ORDER BY app_id ASC, version_code DESC LIMIT 60');
    res.json({ ok: true, count: rows.length, releases: rows });
  }));

  // Publish new Android APK release (super_admin only)
  router.post('/releases', requireAuth, requireSuperAdmin, txh(async (req, res) => {
    const b = req.body || {};
    const versionCode = Math.trunc(Number(b.version_code));
    const versionName = String(b.version_name || '').trim().slice(0, 40);
    if (!Number.isFinite(versionCode) || versionCode <= 0 || !versionName) {
      throw httpError(400, 'أدخل رقم إصدار موجباً واسم إصدار صحيحاً');
    }
    const targetAppId = String(b.app_id || 'net.abutamim.foundation').trim();
    if (await db.get('SELECT id FROM android_app_releases WHERE app_id=? AND version_code=?', [targetAppId, versionCode])) {
      await db.run('DELETE FROM android_app_releases WHERE app_id=? AND version_code=?', [targetAppId, versionCode]);
    }
    const id = uid(), t = nowIso();
    await db.run(
      'INSERT INTO android_app_releases (id,app_id,version_code,version_name,min_supported_version_code,force_update,download_url,sha256,release_notes,active,published_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)',
      [
        id, String(b.app_id || 'net.abutamim.foundation').trim(), versionCode, versionName,
        Math.max(1, Math.trunc(Number(b.min_supported_version_code) || 1)),
        b.force_update ? 1 : 0, String(b.download_url || '').trim().slice(0, 400),
        String(b.sha256 || '').trim().slice(0, 128), String(b.release_notes || '').trim().slice(0, 500),
        req.user.id, t,
      ]
    );
    const created = await db.get('SELECT * FROM android_app_releases WHERE id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'android_release', entityId: id, summary: `نشر إصدار Android جديد v${versionName} (${versionCode})` });
    res.status(201).json({ ok: true, release: created });
  }));

  return router;
}

module.exports = { createMobileRouter };
