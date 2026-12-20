'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { requirePerm, hasPermission } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { getTransferDetails, dispatchTransfer, scanTransferItem, receiveTransfer, cancelTransfer } = require('./transfers.service');

function canViewTransfer(user, tr) {
  if (user.is_super_admin) return true;
  return tr.from_branch_id === user.branch_id || tr.to_branch_id === user.branch_id;
}

function createTransfersRouter() {
  const router = express.Router();

  router.get('/', requireAuth, enforceBranchScope, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.user.is_super_admin) {
      if (req.branchScope) { conds.push('(t.from_branch_id=? OR t.to_branch_id=?)'); params.push(req.branchScope, req.branchScope); }
    } else {
      conds.push('(t.from_branch_id=? OR t.to_branch_id=?)');
      params.push(req.user.branch_id, req.user.branch_id);
    }
    if (req.query.status) { conds.push('t.status=?'); params.push(String(req.query.status).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 100));
    const rows = await db.all(
      `SELECT t.*, fb.name AS from_branch_name, tb.name AS to_branch_name
       FROM stock_transfers t
       JOIN branches fb ON fb.id=t.from_branch_id
       JOIN branches tb ON tb.id=t.to_branch_id${w}
       ORDER BY t.created_at DESC LIMIT ${limit}`,
      params
    );
    res.json({ ok: true, count: rows.length, transfers: rows });
  }));

  router.get('/:id', requireAuth, enforceBranchScope, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const details = await getTransferDetails(req.params.id);
    if (!details) throw httpError(404, 'أمر التحويل غير موجود');
    if (!canViewTransfer(req.user, details.transfer)) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'stock_transfer', entityId: req.params.id, branchId: req.user.branch_id, summary: 'محاولة اطلاع مرفوضة على تحويل بين فرعين آخرين' });
      throw httpError(403, 'هذا التحويل لا يخص فرعك');
    }
    res.json({ ok: true, ...details });
  }));

  router.post('/', requireAuth, enforceBranchScope, requirePerm('inventory', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const fromBranchId = req.user.is_super_admin
      ? String(b.from_branch_id || '').trim().toLowerCase()
      : req.user.branch_id;
    const requestedFrom = String(b.from_branch_id || '').trim().toLowerCase();
    if (!req.user.is_super_admin && requestedFrom && requestedFrom !== req.user.branch_id) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'stock_transfer', entityId: requestedFrom, branchId: req.user.branch_id, summary: `محاولة إنشاء تحويل صادر من فرع آخر (${requestedFrom})` });
      throw httpError(403, 'لا يمكنك إرسال تحويل إلا من فرعك فقط');
    }
    const toBranchId = String(b.to_branch_id || '').trim().toLowerCase();
    const result = await dispatchTransfer({
      fromBranchId, toBranchId, itemsIn: b.items, notes: b.notes, sourceRef: b.source_ref, actor: req.user,
    });
    await writeAudit(req, {
      action: 'create', entityType: 'stock_transfer', entityId: result.transfer.id, branchId: fromBranchId,
      summary: `إرسال تحويل ${result.transfer.transfer_no} من ${fromBranchId} إلى ${toBranchId} (${result.progress.total_expected} قطعة)`,
      after: result.transfer,
    });
    res.status(201).json({ ok: true, ...result });
  }));

  router.post('/:id/scan', requireAuth, enforceBranchScope, requirePerm('inventory', 'update'), txh(async (req, res) => {
    const tr = await db.get('SELECT * FROM stock_transfers WHERE id=?', [req.params.id]);
    if (!tr) throw httpError(404, 'أمر التحويل غير موجود');
    if (!req.user.is_super_admin && tr.to_branch_id !== req.user.branch_id) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'stock_transfer', entityId: tr.id, branchId: req.user.branch_id, summary: `محاولة مسح استلام تحويل لا يتبع فرع المستلم (${tr.to_branch_id})` });
      throw httpError(403, 'تأكيد المسح مسموح لموظفي الفرع المستلم فقط');
    }
    const b = req.body || {};
    const result = await scanTransferItem({ transferId: tr.id, code: b.code, qty: b.qty, actor: req.user });
    res.json({ ok: true, ...result });
  }));

  router.post('/:id/receive', requireAuth, enforceBranchScope, requirePerm('inventory', 'update'), txh(async (req, res) => {
    const tr = await db.get('SELECT * FROM stock_transfers WHERE id=?', [req.params.id]);
    if (!tr) throw httpError(404, 'أمر التحويل غير موجود');
    if (!req.user.is_super_admin && tr.to_branch_id !== req.user.branch_id) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'stock_transfer', entityId: tr.id, branchId: req.user.branch_id, summary: 'محاولة تأكيد استلام تحويل من خارج الفرع المستلم' });
      throw httpError(403, 'تأكيد الاستلام مسموح لموظفي الفرع المستلم فقط');
    }
    const b = req.body || {};
    const allowDiscrepancy = Boolean(b.allow_discrepancy);
    if (allowDiscrepancy && !hasPermission(req.user, 'inventory:approve')) {
      throw httpError(403, 'إغلاق تحويل بوجود عجز يتطلب صلاحية (inventory:approve)');
    }
    const result = await receiveTransfer({ transferId: tr.id, allowDiscrepancy, note: b.note || '', actor: req.user });
    await writeAudit(req, {
      action: 'approve', entityType: 'stock_transfer', entityId: tr.id, branchId: tr.to_branch_id,
      summary: `استلام تحويل ${result.transfer.transfer_no} (${result.transfer.status}) — ممسوح ${result.progress.total_scanned}/${result.progress.total_expected}`,
      after: result.transfer,
    });
    res.json({ ok: true, ...result });
  }));

  router.post('/:id/cancel', requireAuth, enforceBranchScope, requirePerm('inventory', 'update'), txh(async (req, res) => {
    const tr = await db.get('SELECT * FROM stock_transfers WHERE id=?', [req.params.id]);
    if (!tr) throw httpError(404, 'أمر التحويل غير موجود');
    if (!req.user.is_super_admin && tr.from_branch_id !== req.user.branch_id) {
      throw httpError(403, 'إلغاء التحويل مسموح للفرع المرسل أو المدير العام فقط');
    }
    const result = await cancelTransfer({ transferId: tr.id, reason: (req.body && req.body.reason) || '', actor: req.user });
    await writeAudit(req, { action: 'update', entityType: 'stock_transfer', entityId: tr.id, branchId: tr.from_branch_id, summary: `إلغاء التحويل ${result.transfer.transfer_no}` });
    res.json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createTransfersRouter };
