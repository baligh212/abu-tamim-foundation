'use strict';
const express = require('express');
const db = require('../../db/client');
const { nowIso } = require('../../shared/crypto');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { openStocktakeSession, scanStocktakeCode, getStocktakeReport, approveStocktakeSession } = require('./stocktakes.service');

function createStocktakesRouter() {
  const router = express.Router();

  router.get('/', requireAuth, enforceBranchScope, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('s.branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('s.status=?'); params.push(String(req.query.status).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(
      `SELECT s.*, b.name AS branch_name FROM stocktake_sessions s JOIN branches b ON b.id=s.branch_id${w} ORDER BY s.created_at DESC LIMIT 100`,
      params
    );
    res.json({ ok: true, count: rows.length, sessions: rows });
  }));

  router.post('/', requireAuth, enforceBranchScope, requirePerm('inventory', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const result = await openStocktakeSession({
      branchId: branch.id, scope: b.scope || 'full', categoryId: b.category_id || null, notes: b.notes || '', actor: req.user,
    });
    await writeAudit(req, {
      action: 'create', entityType: 'stocktake_session', entityId: result.session.id, branchId: branch.id,
      summary: `فتح جلسة جرد ${result.session.session_no} لفرع ${branch.id} (${result.summary.total_lines} صنف)`,
      after: result.session,
    });
    res.status(201).json({ ok: true, ...result });
  }));

  router.get('/:id/variance', requireAuth, enforceBranchScope, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const report = await getStocktakeReport(req.params.id);
    if (!report) throw httpError(404, 'جلسة الجرد غير موجودة');
    if (!assertRecordBranch(req, report.session.branch_id)) throw httpError(403, 'جلسة الجرد تتبع فرعاً آخر');
    res.json({ ok: true, ...report });
  }));

  router.post('/:id/scan', requireAuth, enforceBranchScope, requirePerm('inventory', 'update'), txh(async (req, res) => {
    const sess = await db.get('SELECT id, branch_id FROM stocktake_sessions WHERE id=?', [req.params.id]);
    if (!sess) throw httpError(404, 'جلسة الجرد غير موجودة');
    if (!assertRecordBranch(req, sess.branch_id)) throw httpError(403, 'جلسة الجرد تتبع فرعاً آخر');
    const b = req.body || {};
    const result = await scanStocktakeCode({ sessionId: sess.id, code: b.code, qty: b.qty, actor: req.user });
    res.json({ ok: true, ...result });
  }));

  router.post('/:id/approve', requireAuth, enforceBranchScope, requirePerm('inventory', 'approve'), txh(async (req, res) => {
    const sess = await db.get('SELECT id, branch_id FROM stocktake_sessions WHERE id=?', [req.params.id]);
    if (!sess) throw httpError(404, 'جلسة الجرد غير موجودة');
    if (!assertRecordBranch(req, sess.branch_id)) throw httpError(403, 'جلسة الجرد تتبع فرعاً آخر');
    const result = await approveStocktakeSession({ sessionId: sess.id, actor: req.user });
    await writeAudit(req, {
      action: 'approve', entityType: 'stocktake_session', entityId: sess.id, branchId: sess.branch_id,
      summary: `اعتماد جرد ${result.session.session_no} (${result.adjustments_count} تسوية، صافي الفروقات: ${result.summary.net_variance_value_base} SAR)`,
      after: result.summary,
    });
    res.json({ ok: true, ...result });
  }));

  router.post('/:id/cancel', requireAuth, enforceBranchScope, requirePerm('inventory', 'update'), txh(async (req, res) => {
    const sess = await db.get('SELECT * FROM stocktake_sessions WHERE id=?', [req.params.id]);
    if (!sess) throw httpError(404, 'جلسة الجرد غير موجودة');
    if (!assertRecordBranch(req, sess.branch_id)) throw httpError(403, 'جلسة الجرد تتبع فرعاً آخر');
    if (sess.status !== 'open') throw httpError(400, 'لا يمكن إلغاء جلسة جرد مغلقة');
    await db.run("UPDATE stocktake_sessions SET status='cancelled', updated_at=? WHERE id=?", [nowIso(), sess.id]);
    await writeAudit(req, { action: 'update', entityType: 'stocktake_session', entityId: sess.id, branchId: sess.branch_id, summary: `إلغاء جلسة جرد ${sess.session_no}` });
    res.json({ ok: true, status: 'cancelled' });
  }));

  return router;
}

module.exports = { createStocktakesRouter };
