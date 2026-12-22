'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh } = require('../../shared/http');
const { requireAuth, requireSuperAdmin } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { computeBranchReconciliation, saveBranchReconciliation, getBranchesComparison, getSmartDashboard } = require('./reports.service');
const { computeProfitSeries, profitSeriesToCsv, computeProfitInsights } = require('./profit-reports.service');
const { computeAdvancedAnalytics } = require('./analytics.service');
const { getCustomerStatement, getSupplierStatement, getShiftZReport } = require('./statements.service');

function createReportsRouter() {
  const router = express.Router();

  router.get('/dashboard', requireAuth, enforceBranchScope, requirePerm('reports', 'read'), ah(async (req, res) => {
    const data = await getSmartDashboard({ branchId: req.branchScope, days: req.query.days || 30 });
    res.json({ ok: true, ...data });
  }));

  router.get('/pnl', requireAuth, enforceBranchScope, requirePerm('reports', 'read'), ah(async (req, res) => {
    const snap = await computeBranchReconciliation({ branchId: req.branchScope, periodFrom: req.query.from || '', periodTo: req.query.to || '' });
    res.json({ ok: true, pnl: snap });
  }));

  router.get('/reconciliation', requireAuth, enforceBranchScope, requirePerm('reports', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('br.branch_id=?'); params.push(req.branchScope); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(`SELECT br.*, b.name AS branch_name FROM branch_reconciliations br JOIN branches b ON b.id=br.branch_id${w} ORDER BY br.reconciled_at DESC LIMIT 60`, params);
    res.json({ ok: true, count: rows.length, reconciliations: rows });
  }));

  router.get('/reconciliation/preview', requireAuth, enforceBranchScope, requirePerm('reports', 'read'), ah(async (req, res) => {
    const branch = await resolveActiveBranch(req, req.query.branch_id);
    const snapshot = await computeBranchReconciliation({ branchId: branch.id, periodFrom: req.query.from || '', periodTo: req.query.to || '' });
    res.json({ ok: true, snapshot });
  }));

  router.post('/reconciliation', requireAuth, enforceBranchScope, requirePerm('accounting', 'approve'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const result = await saveBranchReconciliation({ branchId: branch.id, periodFrom: b.period_from, periodTo: b.period_to, notes: b.notes || '', actor: req.user });
    await writeAudit(req, {
      action: 'approve', entityType: 'branch_reconciliation', entityId: result.reconciliation.id, branchId: branch.id,
      summary: `مطابقة مالية للفرع (${branch.id}) رقم ${result.reconciliation.recon_no} — صافي الربح: ${result.reconciliation.net_profit_base} ${result.reconciliation.base_currency} — الحالة: ${result.reconciliation.status}`,
    });
    res.status(201).json({ ok: true, ...result });
  }));

  router.get('/branches-comparison', requireAuth, requireSuperAdmin, ah(async (req, res) => {
    const data = await getBranchesComparison({ periodFrom: req.query.from || '', periodTo: req.query.to || '' });
    res.json({ ok: true, ...data });
  }));

  router.get('/profits', requireAuth, enforceBranchScope, requirePerm('reports:profit_view'), ah(async (req, res) => { res.json({ ok: true, ...(await computeProfitSeries({ branchId: req.branchScope, granularity: req.query.granularity || 'daily', periodFrom: req.query.from || '', periodTo: req.query.to || '' })) }); }));
  router.get('/profits/export', requireAuth, enforceBranchScope, requirePerm('reports:profit_view'), ah(async (req, res) => { const out = await computeProfitSeries({ branchId: req.branchScope, granularity: req.query.granularity || 'daily', periodFrom: req.query.from || '', periodTo: req.query.to || '' }); res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="profits-${out.granularity}.csv"`); res.send(profitSeriesToCsv(out)); }));
  router.get('/profits/insights', requireAuth, enforceBranchScope, requirePerm('reports:profit_view'), ah(async (req, res) => { res.json({ ok: true, ...(await computeProfitInsights({ branchId: req.branchScope, granularity: req.query.granularity || 'daily' })) }); }));
  router.get('/analytics', requireAuth, enforceBranchScope, requirePerm('reports:profit_view'), ah(async (req, res) => { res.json({ ok: true, ...(await computeAdvancedAnalytics({ branchId: req.branchScope, days: req.query.days || 30 })) }); }));
  router.get('/statements/customer/:id', requireAuth, enforceBranchScope, requirePerm('crm', 'read'), ah(async (req, res) => { const d = await getCustomerStatement(req.params.id); if (!assertRecordBranch(req, d.customer.branch_id)) return res.status(403).json({ error: 'يتبع فرعاً آخر' }); res.json({ ok: true, ...d }); }));
  router.get('/statements/supplier/:id', requireAuth, requirePerm('purchases', 'read'), ah(async (req, res) => { res.json({ ok: true, ...(await getSupplierStatement(req.params.id)) }); }));
  router.get('/z-report/:shiftId', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => { const d = await getShiftZReport(req.params.shiftId); if (!assertRecordBranch(req, d.shift.branch_id)) return res.status(403).json({ error: 'تتبع فرعاً آخر' }); res.json({ ok: true, ...d }); }));

  return router;
}

module.exports = { createReportsRouter };
