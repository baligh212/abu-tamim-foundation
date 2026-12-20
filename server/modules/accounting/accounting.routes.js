'use strict';
const express = require('express');
const db = require('../../db/client');
const { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } = require('../../config/constants');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm, hasPermission } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { getJournalDetails, postJournalEntry, voidJournalEntry, getTrialBalance } = require('./ledger.service');
const { createExpense, decideExpense, createDebtAccount, getDebtDetails, payDebtAccount } = require('./expenses-debts.service');
const { getPayrollRunDetails, createPayrollRun, approvePayrollRun, payPayrollRun } = require('./payroll.service');

function createAccountingRouter() {
  const router = express.Router();

  router.get('/meta', requireAuth, ah(async (req, res) => {
    res.json({ ok: true, expense_categories: EXPENSE_CATEGORIES.map((k) => ({ key: k, label: EXPENSE_CATEGORY_LABELS[k] })) });
  }));

  router.get('/accounts', requireAuth, requirePerm('accounting', 'read'), ah(async (req, res) => {
    res.json({ ok: true, accounts: await db.all('SELECT * FROM accounts ORDER BY code ASC') });
  }));

  // --- Unified Double-Entry Journal (Historical FX in SAR) ---
  router.get('/journal', requireAuth, enforceBranchScope, requirePerm('accounting', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('je.branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('je.status=?'); params.push(String(req.query.status).trim()); }
    if (req.query.reference_type) { conds.push('je.reference_type=?'); params.push(String(req.query.reference_type).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(`SELECT je.*, b.name AS branch_name FROM journal_entries je JOIN branches b ON b.id=je.branch_id${w} ORDER BY je.entry_date DESC, je.created_at DESC LIMIT 100`, params);
    res.json({ ok: true, count: rows.length, entries: rows });
  }));

  router.get('/journal/:id', requireAuth, enforceBranchScope, requirePerm('accounting', 'read'), ah(async (req, res) => {
    const details = await getJournalDetails(req.params.id);
    if (!details) throw httpError(404, 'القيد المحاسبي غير موجود');
    if (!assertRecordBranch(req, details.entry.branch_id)) throw httpError(403, 'هذا القيد يتبع فرعاً آخر');
    res.json({ ok: true, ...details });
  }));

  router.post('/journal', requireAuth, enforceBranchScope, requirePerm('accounting', 'create'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const result = await postJournalEntry({
      branchId: branch.id, entryDate: b.entry_date, sourceRef: b.source_ref,
      referenceType: b.reference_type || 'manual', referenceId: b.reference_id || '',
      currency: b.currency, fxRate: b.fx_rate_at_txn, description: b.description, lines: b.lines, actor: req.user,
    });
    await writeAudit(req, { action: 'create', entityType: 'journal_entry', entityId: result.entry.id, branchId: branch.id, summary: `قيد محاسبي ${result.entry.entry_no} (${result.entry.total_debit_base} ${result.entry.base_currency})` });
    res.status(201).json({ ok: true, ...result });
  }));

  router.post('/journal/:id/void', requireAuth, enforceBranchScope, requirePerm('accounting', 'approve'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, entry_no FROM journal_entries WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'القيد المحاسبي غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا القيد يتبع فرعاً آخر');
    const result = await voidJournalEntry({ entryId: cur.id, reason: (req.body && req.body.reason) || '', actor: req.user });
    await writeAudit(req, { action: 'approve', entityType: 'journal_entry', entityId: cur.id, branchId: cur.branch_id, summary: `عكس وإلغاء القيد المحاسبي ${cur.entry_no}` });
    res.json({ ok: true, ...result });
  }));

  router.get('/trial-balance', requireAuth, enforceBranchScope, requirePerm('accounting', 'read'), ah(async (req, res) => {
    const tb = await getTrialBalance({ branchId: req.branchScope, dateFrom: req.query.from || '', dateTo: req.query.to || '' });
    res.json({ ok: true, ...tb });
  }));

  // --- Expenses ---
  router.get('/expenses', requireAuth, enforceBranchScope, requirePerm('accounting', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('e.branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('e.status=?'); params.push(String(req.query.status).trim()); }
    if (req.query.category) { conds.push('e.category=?'); params.push(String(req.query.category).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(`SELECT e.*, b.name AS branch_name FROM expenses e JOIN branches b ON b.id=e.branch_id${w} ORDER BY e.expense_date DESC, e.created_at DESC LIMIT 100`, params);
    res.json({ ok: true, count: rows.length, expenses: rows });
  }));

  router.post('/expenses', requireAuth, enforceBranchScope, requirePerm('accounting', 'create'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const exp = await createExpense({ branchId: branch.id, body: b, actor: req.user, canApprove: hasPermission(req.user, 'accounting:approve') });
    await writeAudit(req, { action: 'create', entityType: 'expense', entityId: exp.id, branchId: branch.id, summary: `تسجيل مصروف ${exp.expense_no} (${exp.base_amount} ${exp.base_currency}) — الحالة: ${exp.status}` });
    res.status(201).json({ ok: true, expense: exp });
  }));

  router.post('/expenses/:id/decide', requireAuth, enforceBranchScope, requirePerm('accounting', 'approve'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, expense_no FROM expenses WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'المصروف غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا المصروف يتبع فرعاً آخر');
    const exp = await decideExpense({ expenseId: cur.id, decision: req.body && req.body.decision, actor: req.user });
    await writeAudit(req, { action: 'approve', entityType: 'expense', entityId: cur.id, branchId: cur.branch_id, summary: `قرار مصروف ${cur.expense_no}: ${exp.status}` });
    res.json({ ok: true, expense: exp });
  }));

  // --- Debts (Receivables & Payables) ---
  router.get('/debts', requireAuth, enforceBranchScope, requirePerm('accounting', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('d.branch_id=?'); params.push(req.branchScope); }
    if (req.query.debt_type) { conds.push('d.debt_type=?'); params.push(String(req.query.debt_type).trim()); }
    if (req.query.status) { conds.push('d.status=?'); params.push(String(req.query.status).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(`SELECT d.*, b.name AS branch_name FROM debt_accounts d JOIN branches b ON b.id=d.branch_id${w} ORDER BY d.created_at DESC LIMIT 100`, params);
    res.json({ ok: true, count: rows.length, debts: rows });
  }));

  router.post('/debts', requireAuth, enforceBranchScope, requirePerm('accounting', 'create'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const result = await createDebtAccount({ branchId: branch.id, body: b, actor: req.user });
    await writeAudit(req, { action: 'create', entityType: 'debt_account', entityId: result.debt.id, branchId: branch.id, summary: `تسجيل دين ${result.debt.debt_no} (${result.debt.original_base} ${result.debt.base_currency})` });
    res.status(201).json({ ok: true, ...result });
  }));

  router.get('/debts/:id', requireAuth, enforceBranchScope, requirePerm('accounting', 'read'), ah(async (req, res) => {
    const details = await getDebtDetails(req.params.id);
    if (!details) throw httpError(404, 'سجل الدين غير موجود');
    if (!assertRecordBranch(req, details.debt.branch_id)) throw httpError(403, 'هذا السجل يتبع فرعاً آخر');
    res.json({ ok: true, ...details });
  }));

  router.post('/debts/:id/pay', requireAuth, enforceBranchScope, requirePerm('accounting', 'create'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, debt_no FROM debt_accounts WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'سجل الدين غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'debt_account', entityId: cur.id, branchId: req.user.branch_id, summary: 'محاولة سداد دين يتبع فرعاً آخر' });
      throw httpError(403, 'هذا السجل يتبع فرعاً آخر');
    }
    const result = await payDebtAccount({ debtId: cur.id, body: req.body, actor: req.user });
    await writeAudit(req, { action: 'update', entityType: 'debt_account', entityId: cur.id, branchId: cur.branch_id, summary: `دفعة دين ${cur.debt_no} (${result.base_amount} ${result.debt.base_currency}) — المتبقي: ${result.debt.remaining_base}` });
    res.status(201).json({ ok: true, ...result });
  }));

  // --- Payroll ---
  router.get('/payroll', requireAuth, enforceBranchScope, requirePerm('accounting', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('pr.branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('pr.status=?'); params.push(String(req.query.status).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(`SELECT pr.*, b.name AS branch_name FROM payroll_runs pr JOIN branches b ON b.id=pr.branch_id${w} ORDER BY pr.period_month DESC LIMIT 50`, params);
    res.json({ ok: true, count: rows.length, runs: rows });
  }));

  router.get('/payroll/:id', requireAuth, enforceBranchScope, requirePerm('accounting', 'read'), ah(async (req, res) => {
    const details = await getPayrollRunDetails(req.params.id);
    if (!details) throw httpError(404, 'مسير الرواتب غير موجود');
    if (!assertRecordBranch(req, details.run.branch_id)) throw httpError(403, 'هذا المسير يتبع فرعاً آخر');
    res.json({ ok: true, ...details });
  }));

  router.post('/payroll', requireAuth, enforceBranchScope, requirePerm('accounting', 'create'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const result = await createPayrollRun({ branchId: branch.id, body: b, actor: req.user });
    await writeAudit(req, { action: 'create', entityType: 'payroll_run', entityId: result.run.id, branchId: branch.id, summary: `إنشاء مسير رواتب ${result.run.run_no} لشهر ${result.run.period_month} (${result.run.total_net_base} ${result.run.base_currency})` });
    res.status(201).json({ ok: true, ...result });
  }));

  router.post('/payroll/:id/approve', requireAuth, enforceBranchScope, requirePerm('accounting', 'approve'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, run_no FROM payroll_runs WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'مسير الرواتب غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا المسير يتبع فرعاً آخر');
    const result = await approvePayrollRun({ runId: cur.id, actor: req.user });
    await writeAudit(req, { action: 'approve', entityType: 'payroll_run', entityId: cur.id, branchId: cur.branch_id, summary: `اعتماد مسير رواتب ${cur.run_no}` });
    res.json({ ok: true, ...result });
  }));

  router.post('/payroll/:id/pay', requireAuth, enforceBranchScope, requirePerm('accounting', 'approve'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, run_no FROM payroll_runs WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'مسير الرواتب غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا المسير يتبع فرعاً آخر');
    const result = await payPayrollRun({ runId: cur.id, actor: req.user });
    await writeAudit(req, { action: 'approve', entityType: 'payroll_run', entityId: cur.id, branchId: cur.branch_id, summary: `صرف مسير رواتب ${cur.run_no} (${result.run.total_net_base} ${result.run.base_currency})` });
    res.json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createAccountingRouter };
