'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { getInstallmentPlanDetails, payInstallment } = require('./installments.service');

function createInstallmentsRouter() {
  const router = express.Router();

  router.get('/', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('ip.branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('ip.status=?'); params.push(String(req.query.status).trim()); }
    if (req.query.customer_id) { conds.push('ip.customer_id=?'); params.push(String(req.query.customer_id).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(
      `SELECT ip.*, c.name AS customer_name, c.phone AS customer_phone, si.invoice_no
       FROM installment_plans ip
       JOIN customers c ON c.id=ip.customer_id
       JOIN sales_invoices si ON si.id=ip.sale_id${w}
       ORDER BY ip.created_at DESC LIMIT 100`,
      params
    );
    res.json({ ok: true, count: rows.length, plans: rows });
  }));

  router.get('/:id', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const details = await getInstallmentPlanDetails(req.params.id);
    if (!details) throw httpError(404, 'خطة التقسيط غير موجودة');
    if (!assertRecordBranch(req, details.plan.branch_id)) throw httpError(403, 'خطة التقسيط تتبع فرعاً آخر');
    res.json({ ok: true, ...details });
  }));

  router.post('/:id/pay', requireAuth, enforceBranchScope, requirePerm('pos', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, plan_no FROM installment_plans WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'خطة التقسيط غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'installment_plan', entityId: cur.id, branchId: req.user.branch_id, summary: 'محاولة تحصيل قسط يتبع فرعاً آخر' });
      throw httpError(403, 'خطة التقسيط تتبع فرعاً آخر');
    }
    const result = await payInstallment({ planId: cur.id, body: req.body, actor: req.user });
    await writeAudit(req, {
      action: 'update', entityType: 'installment_plan', entityId: cur.id, branchId: cur.branch_id,
      summary: `تحصيل قسط لخطة ${cur.plan_no} بمبلغ ${result.base_amount} ${result.plan.base_currency} — المتبقي: ${result.plan.remaining_base}`,
      after: { remaining_base: result.plan.remaining_base, status: result.plan.status },
    });
    res.status(201).json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createInstallmentsRouter };
