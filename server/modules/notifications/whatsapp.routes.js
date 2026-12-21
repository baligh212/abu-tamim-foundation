'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { sendWhatsAppNotification, VALID_TEMPLATES } = require('./whatsapp.service');

function createNotificationsRouter() {
  const router = express.Router();

  router.get('/meta', requireAuth, ah(async (req, res) => {
    const cloudReady = Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);
    res.json({ ok: true, cloud_api_configured: cloudReady, templates: VALID_TEMPLATES });
  }));

  router.get('/whatsapp', requireAuth, enforceBranchScope, requirePerm('crm', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); }
    if (req.query.template_type) { conds.push('template_type=?'); params.push(String(req.query.template_type).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all('SELECT * FROM whatsapp_notifications' + w + ' ORDER BY created_at DESC LIMIT 80', params);
    res.json({ ok: true, count: rows.length, notifications: rows });
  }));

  router.post('/whatsapp/send', requireAuth, enforceBranchScope, requirePerm('whatsapp:send'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const notif = await sendWhatsAppNotification({ branchId: branch.id, body: b, actor: req.user });
    await writeAudit(req, { action: 'create', entityType: 'whatsapp_notification', entityId: notif.id, branchId: branch.id, summary: `إشعار واتساب (${notif.template_type}) إلى ${notif.recipient_phone} — ${notif.status}` });
    res.status(201).json({ ok: true, notification: notif });
  }));

  router.patch('/whatsapp/:id/opened', requireAuth, enforceBranchScope, requirePerm('whatsapp:send'), ah(async (req, res) => {
    const cur = await db.get('SELECT * FROM whatsapp_notifications WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'الإشعار غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا الإشعار يتبع فرعاً آخر');
    await db.run("UPDATE whatsapp_notifications SET status='link_opened' WHERE id=?", [cur.id]);
    res.json({ ok: true, status: 'link_opened' });
  }));

  return router;
}

module.exports = { createNotificationsRouter };
