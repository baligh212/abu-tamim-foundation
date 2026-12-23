'use strict';
const express = require('express');
const db = require('../../db/client');
const {
  REPAIR_SERVICE_TYPES, REPAIR_SERVICE_LABELS, REPAIR_STATUSES, REPAIR_STATUS_LABELS,
  CUSTODY_ITEM_TYPES, CUSTODY_ITEM_LABELS, ABANDONMENT_DISPOSITIONS,
} = require('../../config/constants');
const { ah, txh, httpError } = require('../../shared/http');
const { rateLimit } = require('../../middleware/security');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm, hasPermission } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const {
  getTicketDetails, createRepairTicket, updateRepairTicket,
} = require('./repairs.service');
const {
  addCustodyItem, updateCustodyItemStatus, issueSparePart, returnSparePart, collectRepairPayment,
} = require('./repairs-ops.service');
const { emitRepairEventNotifications } = require('../notifications/in-app-notif.service');
const {
  createRepairQuote, getPublicQuoteByToken, respondToQuote,
  listAbandonedCandidates, sendAbandonmentNotice, markTicketAbandoned,
} = require('./quotes-abandoned.service');

function createRepairsRouter() {
  const router = express.Router();

  // --- Public Customer WhatsApp Quote Approval Endpoints (Token-Protected) ---
  router.get('/public/quote/:token', rateLimit({ windowMs: 60000, max: 30, prefix: 'pub_qt' }), ah(async (req, res) => {
    const quote = await getPublicQuoteByToken(req.params.token);
    if (!quote) throw httpError(404, 'رابط التسعيرة غير صحيح أو غير موجود');
    res.json({ ok: true, quote });
  }));

  router.post('/public/quote/:token/respond', rateLimit({ windowMs: 60000, max: 15, prefix: 'pub_qt_res' }), txh(async (req, res) => {
    const q = await db.get('SELECT * FROM repair_quotes WHERE approval_token=?', [String(req.params.token || '').trim()]);
    if (!q) throw httpError(404, 'رابط التسعيرة غير صحيح');
    const b = req.body || {};
    const result = await respondToQuote({
      quote: q, decision: b.decision, channel: 'whatsapp_link', customerNote: b.customer_note || '', actor: null,
    });
    await writeAudit(req, {
      action: 'quote_' + b.decision, entityType: 'repair_quote', entityId: q.id, branchId: q.branch_id,
      summary: `رد العميل عبر رابط واتساب على التسعيرة ${q.quote_no}: ${b.decision}`,
    });
    res.json({ ok: true, quote_status: result.quote.status, ticket_status: result.ticket.status });
  }));

  // --- Authenticated & Branch-Isolated Repair Endpoints ---
  router.get('/meta', requireAuth, ah(async (req, res) => {
    res.json({
      ok: true,
      service_types: REPAIR_SERVICE_TYPES.map((k) => ({ key: k, label: REPAIR_SERVICE_LABELS[k] })),
      statuses: REPAIR_STATUSES.map((k) => ({ key: k, label: REPAIR_STATUS_LABELS[k] })),
      custody_types: CUSTODY_ITEM_TYPES.map((k) => ({ key: k, label: CUSTODY_ITEM_LABELS[k] })),
      abandonment_dispositions: ABANDONMENT_DISPOSITIONS,
    });
  }));

  router.get('/abandoned/candidates', requireAuth, enforceBranchScope, requirePerm('repairs', 'read'), ah(async (req, res) => {
    const days = req.query.days !== undefined ? Number(req.query.days) : null;
    const data = await listAbandonedCandidates({ branchId: req.branchScope, daysOverride: days });
    res.json({ ok: true, ...data });
  }));

  router.get('/', requireAuth, enforceBranchScope, requirePerm('repairs', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('rt.branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('rt.status=?'); params.push(String(req.query.status).trim()); }
    if (req.query.service_type) { conds.push('rt.service_type=?'); params.push(String(req.query.service_type).trim()); }
    if (req.query.assigned_tech_id) { conds.push('rt.assigned_tech_id=?'); params.push(String(req.query.assigned_tech_id).trim()); }
    if (req.query.q) {
      const q = '%' + String(req.query.q).trim() + '%';
      conds.push('(rt.ticket_no LIKE ? OR LOWER(rt.customer_name) LIKE LOWER(?) OR rt.customer_phone LIKE ? OR rt.imei_or_serial LIKE ?)');
      params.push(q, q, q, q);
    }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 100));
    const rows = await db.all(
      `SELECT rt.*, b.name AS branch_name FROM repair_tickets rt JOIN branches b ON b.id=rt.branch_id${w} ORDER BY rt.created_at DESC LIMIT ${limit}`,
      params
    );
    res.json({ ok: true, count: rows.length, tickets: rows.map((r) => ({ ...r, status_label: REPAIR_STATUS_LABELS[r.status] || r.status, service_type_label: REPAIR_SERVICE_LABELS[r.service_type] || r.service_type })) });
  }));

  router.get('/:id', requireAuth, enforceBranchScope, requirePerm('repairs', 'read'), ah(async (req, res) => {
    const details = await getTicketDetails(req.params.id);
    if (!details) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, details.ticket.branch_id)) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'repair_ticket', entityId: req.params.id, branchId: req.user.branch_id, summary: 'محاولة اطلاع على تذكرة صيانة لفرع آخر' });
      throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    }
    res.json({ ok: true, ...details });
  }));

  router.post('/', requireAuth, enforceBranchScope, requirePerm('repairs', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const result = await createRepairTicket({ branchId: branch.id, body: b, actor: req.user });
    await writeAudit(req, {
      action: 'create', entityType: 'repair_ticket', entityId: result.ticket.id, branchId: branch.id,
      summary: `فتح تذكرة ${result.ticket.ticket_no} (${result.ticket.service_type_label}) للعميل ${result.ticket.customer_name}`,
      after: { ticket_no: result.ticket.ticket_no, custody_count: result.custody_items.length },
    });
    res.status(201).json({ ok: true, ...result });
  }));

  router.patch('/:id', requireAuth, enforceBranchScope, requirePerm('repairs', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, ticket_no, assigned_tech_id FROM repair_tickets WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    const result = await updateRepairTicket({ ticketId: cur.id, body: req.body, actor: req.user, canApprove: hasPermission(req.user, 'repairs:approve') });
    await emitRepairEventNotifications({ ticket: result.ticket, nextStatus: req.body && req.body.status, prevTechId: cur.assigned_tech_id, actor: req.user });
    await writeAudit(req, { action: 'update', entityType: 'repair_ticket', entityId: cur.id, branchId: cur.branch_id, summary: `تحديث تذكرة ${cur.ticket_no} -> ${result.ticket.status}` });
    res.json({ ok: true, ...result });
  }));

  // --- Quotes (WhatsApp Quote Generation & Staff-recorded Reply) ---
  router.post('/:id/quotes', requireAuth, enforceBranchScope, requirePerm('repairs', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id FROM repair_tickets WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    const origin = `${req.protocol}://${req.get('host')}`;
    const result = await createRepairQuote({ ticketId: cur.id, body: req.body, actor: req.user, publicBaseUrl: origin });
    await writeAudit(req, { action: 'create', entityType: 'repair_quote', entityId: result.quote.id, branchId: cur.branch_id, summary: `إصدار تسعيرة واتساب ${result.quote.quote_no} (${result.quote.base_total_amount} ${result.quote.base_currency})` });
    res.status(201).json({ ok: true, ...result });
  }));

  router.post('/:id/quotes/:quoteId/respond', requireAuth, enforceBranchScope, requirePerm('repairs', 'update'), txh(async (req, res) => {
    const q = await db.get('SELECT * FROM repair_quotes WHERE id=? AND ticket_id=?', [req.params.quoteId, req.params.id]);
    if (!q) throw httpError(404, 'التسعيرة غير موجودة');
    if (!assertRecordBranch(req, q.branch_id)) throw httpError(403, 'التسعيرة تتبع فرعاً آخر');
    const b = req.body || {};
    const result = await respondToQuote({ quote: q, decision: b.decision, channel: b.channel || 'whatsapp_reply', customerNote: b.customer_note || '', actor: req.user });
    await writeAudit(req, { action: 'update', entityType: 'repair_quote', entityId: q.id, branchId: q.branch_id, summary: `تسجيل رد العميل على التسعيرة ${q.quote_no}: ${b.decision}` });
    res.json({ ok: true, ...result });
  }));

  // --- Spare Parts Issued from Branch Stock ---
  router.post('/:id/parts', requireAuth, enforceBranchScope, requirePerm('repairs', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, ticket_no FROM repair_tickets WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    const result = await issueSparePart({ ticketId: cur.id, body: req.body, actor: req.user });
    await writeAudit(req, { action: 'update', entityType: 'repair_ticket', entityId: cur.id, branchId: cur.branch_id, summary: `صرف قطعة غيار لتذكرة ${cur.ticket_no}` });
    res.status(201).json({ ok: true, ...result });
  }));

  router.post('/:id/parts/:partUsageId/return', requireAuth, enforceBranchScope, requirePerm('repairs', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, ticket_no FROM repair_tickets WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    const result = await returnSparePart({ ticketId: cur.id, partUsageId: req.params.partUsageId, actor: req.user });
    await writeAudit(req, { action: 'update', entityType: 'repair_ticket', entityId: cur.id, branchId: cur.branch_id, summary: `إعادة قطعة غيار للمخزن من تذكرة ${cur.ticket_no}` });
    res.json({ ok: true, ...result });
  }));

  // --- Custody Items (SIM, SD, Case, Charger...) ---
  router.post('/:id/custody', requireAuth, enforceBranchScope, requirePerm('repairs', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id FROM repair_tickets WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    const item = await addCustodyItem({ ticketId: cur.id, branchId: cur.branch_id, body: req.body, actor: req.user });
    res.status(201).json({ ok: true, custody_item: item });
  }));

  router.patch('/:id/custody/:custodyId', requireAuth, enforceBranchScope, requirePerm('repairs', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id FROM repair_tickets WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    const item = await updateCustodyItemStatus({ ticketId: cur.id, custodyId: req.params.custodyId, status: req.body && req.body.status, actor: req.user });
    res.json({ ok: true, custody_item: item });
  }));

  // --- Repair Payments ---
  router.post('/:id/payments', requireAuth, enforceBranchScope, requirePerm('repairs', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, ticket_no FROM repair_tickets WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    const result = await collectRepairPayment({ ticketId: cur.id, body: req.body, actor: req.user });
    await writeAudit(req, { action: 'create', entityType: 'repair_payment', entityId: result.payment_id, branchId: cur.branch_id, summary: `تحصيل دفعة صيانة لتذكرة ${cur.ticket_no} (${result.base_amount} ${result.ticket.base_currency})` });
    res.status(201).json({ ok: true, ...result });
  }));

  // --- Abandoned Devices Notices & Disposition ---
  router.post('/:id/abandonment-notice', requireAuth, enforceBranchScope, requirePerm('repairs', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, ticket_no FROM repair_tickets WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    const result = await sendAbandonmentNotice({ ticketId: cur.id, channel: req.body && req.body.channel, actor: req.user });
    await writeAudit(req, { action: 'create', entityType: 'repair_abandonment_notice', entityId: result.notice.id, branchId: cur.branch_id, summary: `إرسال تذكير استلام رقم ${result.notice.notice_no} لتذكرة ${cur.ticket_no}` });
    res.status(201).json({ ok: true, ...result });
  }));

  router.post('/:id/mark-abandoned', requireAuth, enforceBranchScope, requirePerm('repairs', 'approve'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, ticket_no FROM repair_tickets WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذه التذكرة تتبع فرعاً آخر');
    const b = req.body || {};
    const result = await markTicketAbandoned({ ticketId: cur.id, disposition: b.disposition || 'stored_archive', note: b.note || '', actor: req.user });
    await writeAudit(req, { action: 'approve', entityType: 'repair_ticket', entityId: cur.id, branchId: cur.branch_id, summary: `اعتماد تحويل التذكرة ${cur.ticket_no} إلى سجل الأجهزة المهجورة (${result.ticket.abandonment_disposition})` });
    res.json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createRepairsRouter };
