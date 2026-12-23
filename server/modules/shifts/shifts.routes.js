'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { getActiveShift, computeShiftCashSummary, openShift, closeShiftDualPin } = require('./shifts.service');

function createShiftsRouter() {
  const router = express.Router();

  router.get('/', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('s.branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('s.status=?'); params.push(String(req.query.status).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(
      `SELECT s.*, b.name AS branch_name FROM pos_shifts s JOIN branches b ON b.id=s.branch_id${w} ORDER BY s.opened_at DESC LIMIT 100`,
      params
    );
    res.json({ ok: true, count: rows.length, shifts: rows });
  }));

  router.get('/active', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const branch = await resolveActiveBranch(req, req.query.branch_id);
    const shift = await getActiveShift(branch.id);
    if (!shift) return res.json({ ok: true, active: false, shift: null });
    const summary = await computeShiftCashSummary(shift);
    res.json({ ok: true, active: true, shift, summary });
  }));

  router.get('/:id', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const shift = await db.get('SELECT * FROM pos_shifts WHERE id=?', [req.params.id]);
    if (!shift) throw httpError(404, 'الوردية غير موجودة');
    if (!assertRecordBranch(req, shift.branch_id)) throw httpError(403, 'هذه الوردية تتبع فرعاً آخر');
    const summary = await computeShiftCashSummary(shift);
    res.json({ ok: true, shift, summary });
  }));

  router.post('/open', requireAuth, enforceBranchScope, requirePerm('pos', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const result = await openShift({
      branchId: branch.id,
      openingCashSar: b.opening_cash_sar,
      openingCashYer: b.opening_cash_yer,
      openingCashUsd: b.opening_cash_usd,
      notes: b.notes || '',
      actor: req.user,
    });
    await writeAudit(req, {
      action: 'create', entityType: 'pos_shift', entityId: result.shift.id, branchId: branch.id,
      summary: `فتح وردية ${result.shift.shift_no} بعهدة افتتاحية ${result.shift.opening_total_base} ${result.shift.base_currency}`,
      after: result.shift,
    });
    res.status(201).json({ ok: true, ...result });
  }));

  router.post('/:id/close', requireAuth, enforceBranchScope, requirePerm('pos', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id FROM pos_shifts WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'الوردية غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'pos_shift', entityId: cur.id, branchId: req.user.branch_id, summary: 'محاولة إغلاق وردية تتبع فرعاً آخر' });
      throw httpError(403, 'هذه الوردية تتبع فرعاً آخر');
    }
    const b = req.body || {};
    const result = await closeShiftDualPin({
      shiftId: cur.id,
      closerPin: b.closer_pin,
      handoverPin: b.handover_pin,
      handoverUsername: b.handover_username || '',
      closingCashSar: b.closing_cash_sar,
      closingCashYer: b.closing_cash_yer,
      closingCashUsd: b.closing_cash_usd,
      notes: b.notes || '',
      actor: req.user,
    });
    await writeAudit(req, {
      action: 'approve', entityType: 'pos_shift', entityId: cur.id, branchId: cur.branch_id,
      summary: `إغلاق وتسليم وردية ${result.shift.shift_no} بـ رقم سري مزدوج (${result.shift.closed_by_name} -> ${result.shift.handover_to_name}) — الفارق: ${result.variance_base} ${result.shift.base_currency}`,
      after: { shift_no: result.shift.shift_no, expected_total_base: result.shift.expected_total_base, closing_total_base: result.shift.closing_total_base, variance_base: result.variance_base, handover_to: result.shift.handover_to_name },
    });
    res.json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createShiftsRouter };
