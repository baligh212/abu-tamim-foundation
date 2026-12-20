'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { getReturnDetails, processReturnOrExchange } = require('./returns.service');

function createReturnsRouter() {
  const router = express.Router();

  router.get('/', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('sr.branch_id=?'); params.push(req.branchScope); }
    if (req.query.return_type) { conds.push('sr.return_type=?'); params.push(String(req.query.return_type).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(
      `SELECT sr.*, si.invoice_no AS original_invoice_no
       FROM sales_returns sr JOIN sales_invoices si ON si.id=sr.original_sale_id${w}
       ORDER BY sr.created_at DESC LIMIT 100`,
      params
    );
    res.json({ ok: true, count: rows.length, returns: rows });
  }));

  router.get('/:id', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const details = await getReturnDetails(req.params.id);
    if (!details) throw httpError(404, 'سجل المرتجع/الاستبدال غير موجود');
    if (!assertRecordBranch(req, details.return_record.branch_id)) throw httpError(403, 'هذا السجل يتبع فرعاً آخر');
    res.json({ ok: true, ...details });
  }));

  router.post('/', requireAuth, enforceBranchScope, requirePerm('pos', 'approve'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const result = await processReturnOrExchange({ branchId: branch.id, body: b, actor: req.user });
    const rec = result.return_record;
    await writeAudit(req, {
      action: 'approve', entityType: 'sales_return', entityId: rec.id, branchId: branch.id,
      summary: `${rec.return_type === 'exchange' ? 'استبدال' : 'مرتجع'} ${rec.return_no} — قيمة المرتجع: ${rec.return_total_base} ${rec.base_currency} — صافي التسوية: ${rec.net_settlement_base}`,
      after: { return_no: rec.return_no, return_total_base: rec.return_total_base, replacement_total_base: rec.replacement_total_base, net_settlement_base: rec.net_settlement_base },
    });
    res.status(201).json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createReturnsRouter };
