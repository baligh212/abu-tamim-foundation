'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const crypto = require('node:crypto');
const { sendWhatsAppNotification, sendWhatsAppBulk, sendWhatsAppToCustomers, dispatchDueWhatsAppNotifications, retryWhatsAppNotification, VALID_TEMPLATES, TEMPLATE_CATALOG, normalizeYemenPhone, verifyMetaSignature } = require('./whatsapp.service');
const { pushInAppNotification } = require('./in-app-notif.service');
const { respondToQuote } = require('../repairs/quotes-abandoned.service');

function createNotificationsRouter() {
  const router = express.Router();
  router.get('/meta', requireAuth, ah(async (req, res) => { res.json({ ok: true, cloud_api_configured: Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID), templates: VALID_TEMPLATES, template_catalog: TEMPLATE_CATALOG, segments: ['all','debtors','overdue_installments','repair_ready'] }); }));
  router.get('/whatsapp', requireAuth, enforceBranchScope, requirePerm('crm', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); }
    if (req.query.template_type) { conds.push('template_type=?'); params.push(String(req.query.template_type).trim()); }
    const rows = await db.all('SELECT * FROM whatsapp_notifications' + (conds.length ? ' WHERE ' + conds.join(' AND ') : '') + ' ORDER BY created_at DESC LIMIT 80', params);
    res.json({ ok: true, count: rows.length, notifications: rows });
  }));
  router.post('/whatsapp/send', requireAuth, enforceBranchScope, requirePerm('whatsapp:send'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const notif = await sendWhatsAppNotification({ branchId: branch.id, body: b, actor: req.user });
    await writeAudit(req, { action: 'create', entityType: 'whatsapp_notification', entityId: notif.id, branchId: branch.id, summary: `إشعار واتساب (${notif.template_type}) إلى ${notif.recipient_phone}` });
    res.status(201).json({ ok: true, notification: notif });
  }));
  router.post('/whatsapp/bulk', requireAuth, enforceBranchScope, requirePerm('notifications:bulk'), ah(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const out = await sendWhatsAppBulk({ branchId: branch.id, body: b, actor: req.user });
    await writeAudit(req, { action: 'create', entityType: 'whatsapp_bulk', entityId: branch.id, branchId: branch.id, summary: `إشعارات واتساب جماعية: ${out.queued_or_sent}/${out.total}` });
    res.status(201).json({ ok: true, ...out });
  }));

  router.post('/whatsapp/customers', requireAuth, enforceBranchScope, requirePerm('notifications:bulk'), ah(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const out = await sendWhatsAppToCustomers({ branchId: branch.id, body: b, actor: req.user });
    await writeAudit(req, { action: 'create', entityType: 'whatsapp_customer_campaign', entityId: out.campaign_key, branchId: branch.id, summary: `إشعارات واتساب للعملاء (${out.segment}): ${out.queued_or_sent}/${out.total}` });
    res.status(201).json({ ok: true, ...out });
  }));
  router.post('/whatsapp/dispatch-due', requireAuth, enforceBranchScope, requirePerm('notifications:bulk'), ah(async (req, res) => {
    const branch = await resolveActiveBranch(req, (req.body || {}).branch_id);
    const out = await dispatchDueWhatsAppNotifications({ branchId: branch.id, limit: (req.body || {}).limit });
    res.json({ ok: true, ...out });
  }));
  router.post('/whatsapp/:id/retry', requireAuth, enforceBranchScope, requirePerm('whatsapp:send'), ah(async (req, res) => {
    const branch = await resolveActiveBranch(req, (req.body || {}).branch_id);
    const notification = await retryWhatsAppNotification({ branchId: branch.id, id: req.params.id });
    res.json({ ok: true, notification });
  }));
  router.get('/whatsapp/stats', requireAuth, enforceBranchScope, requirePerm('crm', 'read'), ah(async (req, res) => {
    const branch = await resolveActiveBranch(req, req.query.branch_id);
    const byStatus = await db.all('SELECT status,COUNT(*) AS c FROM whatsapp_notifications WHERE branch_id=? GROUP BY status', [branch.id]);
    const due = await db.get("SELECT COUNT(*) AS c FROM whatsapp_notifications WHERE branch_id=? AND status IN ('queued','failed') AND (scheduled_at='' OR scheduled_at<=?)", [branch.id, new Date().toISOString()]);
    const scheduled = await db.get("SELECT COUNT(*) AS c FROM whatsapp_notifications WHERE branch_id=? AND status='queued' AND scheduled_at>?", [branch.id, new Date().toISOString()]);
    const opted = await db.get('SELECT COUNT(*) AS c FROM customers WHERE branch_id=? AND active=1 AND whatsapp_opt_in=1', [branch.id]);
    res.json({ ok: true, by_status: byStatus, due_count: Number(due.c || 0), scheduled_count: Number(scheduled.c || 0), opted_in_customers: Number(opted.c || 0), cloud_api_configured: Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID) });
  }));
  router.patch('/whatsapp/customers/:id/opt-in', requireAuth, enforceBranchScope, requirePerm('crm', 'update'), ah(async (req, res) => {
    const branch = await resolveActiveBranch(req, (req.body || {}).branch_id);
    const c = await db.get('SELECT id,branch_id FROM customers WHERE id=?', [req.params.id]);
    if (!c) throw httpError(404, 'العميل غير موجود');
    if (c.branch_id !== branch.id) throw httpError(403, 'العميل يتبع فرعاً آخر');
    const on = (req.body || {}).opt_in === true || (req.body || {}).opt_in === 1;
    await db.run('UPDATE customers SET whatsapp_opt_in=?,whatsapp_opt_out_at=?,updated_at=? WHERE id=?', [on ? 1 : 0, on ? '' : new Date().toISOString(), new Date().toISOString(), c.id]);
    res.json({ ok: true, customer_id: c.id, whatsapp_opt_in: on ? 1 : 0 });
  }));
  router.patch('/whatsapp/:id/opened', requireAuth, enforceBranchScope, requirePerm('whatsapp:send'), ah(async (req, res) => {
    const cur = await db.get('SELECT * FROM whatsapp_notifications WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'الإشعار غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'يتبع فرعاً آخر');
    // v6.10.6: never overwrite sent/delivered with link_opened.
    if (cur.status !== 'queued') return res.json({ ok: true, status: cur.status, unchanged: true });
    await db.run("UPDATE whatsapp_notifications SET status='link_opened' WHERE id=? AND status='queued'", [cur.id]);
    res.json({ ok: true, status: 'link_opened' });
  }));
  router.get('/whatsapp/webhook', (req, res) => {
    const token = String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
    const provided = String(req.query['hub.verify_token'] || '');
    const modeOk = !req.query['hub.mode'] || req.query['hub.mode'] === 'subscribe';
    const tokenOk = Boolean(token) && provided.length === token.length
      && crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(token));
    if (modeOk && tokenOk) return res.status(200).send(String(req.query['hub.challenge'] || ''));
    res.status(403).json({ error: 'Verify token mismatch' });
  });
  router.post('/whatsapp/webhook', ah(async (req, res) => {
    // Fail closed: with WHATSAPP_APP_SECRET set, only Meta-signed payloads are
    // processed. Without it, the webhook is refused in production and whenever
    // any WhatsApp credential is configured (i.e. the webhook is meant to be
    // live); unsigned payloads are tolerated only in unconfigured local dev.
    const appSecret = String(process.env.WHATSAPP_APP_SECRET || '').trim();
    if (appSecret) {
      if (!verifyMetaSignature(req.rawBody, req.get('x-hub-signature-256'), appSecret)) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }
    } else {
      const whatsappConfigured = Boolean(
        String(process.env.WHATSAPP_TOKEN || '').trim()
        || String(process.env.WHATSAPP_PHONE_ID || '').trim()
        || String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim()
      );
      if (process.env.NODE_ENV === 'production' || whatsappConfigured) {
        return res.status(503).json({ error: 'WhatsApp webhook disabled: WHATSAPP_APP_SECRET is not configured' });
      }
    }
    // v6.10.6: process delivery statuses and dedupe repeated Meta message ids.
    const values = [];
    for (const e of (req.body && req.body.entry) || []) for (const ch of e.changes || []) if (ch.value) values.push(ch.value);
    let statusUpdates = 0;
    for (const v of values) for (const st of v.statuses || []) {
      if (!st.id || !['sent','delivered','read','failed'].includes(st.status)) continue;
      const mapped = st.status === 'failed' ? 'failed' : 'sent'; // delivered/read map to sent (status CHECK)
      const r = await db.run('UPDATE whatsapp_notifications SET status=? WHERE provider_message_id=?', [mapped, String(st.id)]).catch(() => null);
      if (r && r.changes) statusUpdates++;
    }
    const msg = values.flatMap((v) => v.messages || [])[0];
    if (msg && msg.id) {
      global.__waSeenMsgIds = global.__waSeenMsgIds || new Set();
      if (global.__waSeenMsgIds.has(msg.id)) return res.json({ ok: true, handled: false, duplicate: true, status_updates: statusUpdates });
      global.__waSeenMsgIds.add(msg.id);
      if (global.__waSeenMsgIds.size > 500) global.__waSeenMsgIds = new Set([...global.__waSeenMsgIds].slice(-250));
    }
    if (!msg || !msg.from || !msg.text) return res.json({ ok: true, handled: statusUpdates > 0, status_updates: statusUpdates });
    const phone9 = normalizeYemenPhone(msg.from).slice(-9), bodyTxt = String(msg.text.body || '').trim();
    const decision = /^(موافق|أوافق|نعم|approve|yes)/i.test(bodyTxt) ? 'approved' : (/^(رفض|لا|أرفض|reject|no)/i.test(bodyTxt) ? 'rejected' : '');
    if (decision && phone9.length === 9) {
      const pending = await db.all("SELECT q.id, q.approval_token, q.quote_no, rt.branch_id, rt.customer_phone, rt.customer_whatsapp FROM repair_quotes q JOIN repair_tickets rt ON rt.id=q.ticket_id WHERE q.status='pending' ORDER BY q.created_at DESC LIMIT 30");
      const q = pending.find((x) => normalizeYemenPhone(x.customer_phone).slice(-9) === phone9 || normalizeYemenPhone(x.customer_whatsapp).slice(-9) === phone9);
      if (q) {
        await respondToQuote({ approvalToken: q.approval_token, decision, customerNote: 'رد واتساب تلقائي: ' + bodyTxt.slice(0, 100), channel: 'whatsapp_reply' });
        await pushInAppNotification({ branchId: q.branch_id, severity: 'high', eventType: 'quote_reply', title: `رد عميل واتساب على ${q.quote_no}`, body: decision === 'approved' ? 'تمت الموافقة على التسعيرة' : 'تم رفض التسعيرة', entityType: 'repair_quote', entityId: q.id });
        return res.json({ ok: true, handled: true, decision });
      }
    }
    res.json({ ok: true, handled: false });
  }));
  router.get('/in-app', requireAuth, enforceBranchScope, ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push("(branch_id='' OR branch_id=?)"); params.push(req.branchScope); }
    if (!req.user.is_super_admin) { conds.push("(target_user_id='' OR target_user_id=?)"); params.push(req.user.id); }
    const rows = await db.all('SELECT * FROM in_app_notifications' + (conds.length ? ' WHERE ' + conds.join(' AND ') : '') + ' ORDER BY created_at DESC LIMIT 50', params);
    res.json({ ok: true, unread_count: rows.filter((r) => !Number(r.is_read)).length, notifications: rows });
  }));
  router.post('/in-app/:id/read', requireAuth, enforceBranchScope, ah(async (req, res) => {
    const n = await db.get('SELECT * FROM in_app_notifications WHERE id=?', [req.params.id]);
    if (!n) throw httpError(404, 'الإشعار غير موجود');
    if (!req.user.is_super_admin && ((n.branch_id && req.branchScope && n.branch_id !== req.branchScope) || (n.target_user_id && n.target_user_id !== req.user.id))) throw httpError(403, 'هذا الإشعار ليس موجهاً إليك');
    await db.run('UPDATE in_app_notifications SET is_read=1 WHERE id=?', [req.params.id]); res.json({ ok: true });
  }));
  router.post('/in-app/read-all', requireAuth, enforceBranchScope, ah(async (req, res) => {
    if (req.branchScope) await db.run('UPDATE in_app_notifications SET is_read=1 WHERE branch_id=?', [req.branchScope]);
    else await db.run('UPDATE in_app_notifications SET is_read=1');
    res.json({ ok: true });
  }));
  return router;
}
module.exports = { createNotificationsRouter };
