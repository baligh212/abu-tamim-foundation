'use strict';
const express = require('express');
const db = require('../../db/client');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { ah, txh, httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { createPayrollRun } = require('../accounting/payroll.service');
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function createHrRouter() {
  const router = express.Router();
  router.get('/commissions', requireAuth, enforceBranchScope, requirePerm('hr:manage'), ah(async (req, res) => {
    const conds = [], params = []; if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); } if (req.query.period_month) { conds.push('period_month=?'); params.push(String(req.query.period_month).trim()); }
    const rows = await db.all('SELECT * FROM staff_commissions' + (conds.length ? ' WHERE ' + conds.join(' AND ') : '') + ' ORDER BY created_at DESC LIMIT 100', params);
    res.json({ ok: true, count: rows.length, commissions: rows });
  }));
  router.post('/commissions', requireAuth, enforceBranchScope, requirePerm('hr:manage'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const u = await db.get("SELECT id, name, branch_id FROM users WHERE id=? AND role<>'super_admin'", [String(b.user_id || '').trim()]);
    if (!u || u.branch_id !== branch.id) throw httpError(404, 'الموظف غير موجود ضمن هذا الفرع');
    const pm = String(b.period_month || adenDateStr(0).slice(0, 7)).trim(); if (!PERIOD_RE.test(pm)) throw httpError(400, 'الشهر بصيغة YYYY-MM');
    const amt = roundMoney(Number(b.amount_base)); if (!Number.isFinite(amt) || amt <= 0) throw httpError(400, 'قيمة العمولة يجب أن تكون موجبة');
    const cfg = await getCurrencyConfig(db), id = uid(), t = nowIso();
    const src = ['sale', 'repair', 'bonus', 'manual'].includes(String(b.source_type || 'sale')) ? String(b.source_type || 'sale') : 'sale';
    await db.run("INSERT INTO staff_commissions (id,branch_id,user_id,staff_name,period_month,source_type,source_id,base_currency,amount_base,notes,status,payroll_run_id,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,'pending',NULL,?,?)", [id, branch.id, u.id, u.name, pm, src, String(b.source_id || '').slice(0, 80), cfg.baseCurrency, amt, String(b.notes || '').slice(0, 300), req.user.id, t]);
    await writeAudit(req, { action: 'create', entityType: 'staff_commission', entityId: id, branchId: branch.id, summary: `عمولة ${amt} ${cfg.baseCurrency} للموظف ${u.name}` });
    res.status(201).json({ ok: true, commission: await db.get('SELECT * FROM staff_commissions WHERE id=?', [id]) });
  }));
  router.get('/advances', requireAuth, enforceBranchScope, requirePerm('hr:manage'), ah(async (req, res) => {
    const conds = [], params = []; if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); } if (req.query.period_month) { conds.push('period_month=?'); params.push(String(req.query.period_month).trim()); }
    const rows = await db.all('SELECT * FROM staff_advances' + (conds.length ? ' WHERE ' + conds.join(' AND ') : '') + ' ORDER BY created_at DESC LIMIT 100', params);
    res.json({ ok: true, count: rows.length, advances: rows });
  }));
  router.post('/advances', requireAuth, enforceBranchScope, requirePerm('hr:manage'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const u = await db.get("SELECT id, name, branch_id FROM users WHERE id=? AND role<>'super_admin'", [String(b.user_id || '').trim()]);
    if (!u || u.branch_id !== branch.id) throw httpError(404, 'الموظف غير موجود ضمن هذا الفرع');
    const pm = String(b.period_month || adenDateStr(0).slice(0, 7)).trim(); if (!PERIOD_RE.test(pm)) throw httpError(400, 'الشهر بصيغة YYYY-MM');
    const amt = roundMoney(Number(b.amount_base)); if (!Number.isFinite(amt) || amt <= 0) throw httpError(400, 'قيمة السلفة يجب أن تكون موجبة');
    const cfg = await getCurrencyConfig(db), id = uid(), t = nowIso();
    await db.run("INSERT INTO staff_advances (id,branch_id,user_id,staff_name,period_month,base_currency,amount_base,reason,status,payroll_run_id,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,'pending',NULL,?,?)", [id, branch.id, u.id, u.name, pm, cfg.baseCurrency, amt, String(b.reason || 'سلفة موظف').slice(0, 300), req.user.id, t]);
    await writeAudit(req, { action: 'create', entityType: 'staff_advance', entityId: id, branchId: branch.id, summary: `سلفة ${amt} ${cfg.baseCurrency} للموظف ${u.name}` });
    res.status(201).json({ ok: true, advance: await db.get('SELECT * FROM staff_advances WHERE id=?', [id]) });
  }));
  router.get('/attendance', requireAuth, enforceBranchScope, requirePerm('hr:manage'), ah(async (req, res) => {
    const conds = [], params = []; if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); } if (req.query.work_date) { conds.push('work_date=?'); params.push(String(req.query.work_date).slice(0, 10)); }
    const rows = await db.all('SELECT * FROM staff_attendance' + (conds.length ? ' WHERE ' + conds.join(' AND ') : '') + ' ORDER BY work_date DESC LIMIT 120', params);
    res.json({ ok: true, count: rows.length, records: rows });
  }));
  router.post('/attendance', requireAuth, enforceBranchScope, requirePerm('hr:manage'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const u = await db.get("SELECT id, name, branch_id FROM users WHERE id=? AND role<>'super_admin'", [String(b.user_id || '').trim()]);
    if (!u || u.branch_id !== branch.id) throw httpError(404, 'الموظف غير موجود ضمن هذا الفرع');
    const wd = String(b.work_date || adenDateStr(0)).slice(0, 10);
    const st = ['present', 'late', 'absent', 'leave'].includes(String(b.status || 'present')) ? String(b.status || 'present') : 'present';
    await db.run('INSERT INTO staff_attendance (id,branch_id,user_id,staff_name,work_date,status,check_in_at,check_out_at,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (user_id, work_date) DO UPDATE SET status=excluded.status, check_in_at=excluded.check_in_at, check_out_at=excluded.check_out_at, notes=excluded.notes', [uid(), branch.id, u.id, u.name, wd, st, String(b.check_in_at || ''), String(b.check_out_at || ''), String(b.notes || '').slice(0, 200), nowIso()]);
    res.status(201).json({ ok: true, record: await db.get('SELECT * FROM staff_attendance WHERE user_id=? AND work_date=?', [u.id, wd]) });
  }));
  router.get('/payroll-preview', requireAuth, enforceBranchScope, requirePerm('hr:manage'), ah(async (req, res) => {
    const branch = await resolveActiveBranch(req, req.query.branch_id), pm = String(req.query.period_month || adenDateStr(0).slice(0, 7)).trim();
    if (!PERIOD_RE.test(pm)) throw httpError(400, 'الشهر بصيغة YYYY-MM');
    const [staff, comms, advs, att] = await Promise.all([
      db.all("SELECT id, name, role FROM users WHERE branch_id=? AND role<>'super_admin' AND active=1 ORDER BY name ASC", [branch.id]),
      db.all("SELECT user_id, COALESCE(SUM(amount_base),0) AS tot FROM staff_commissions WHERE branch_id=? AND period_month=? AND status='pending' GROUP BY user_id", [branch.id, pm]),
      db.all("SELECT user_id, COALESCE(SUM(amount_base),0) AS tot FROM staff_advances WHERE branch_id=? AND period_month=? AND status='pending' GROUP BY user_id", [branch.id, pm]),
      db.all("SELECT user_id, SUM(CASE WHEN status IN ('present','late') THEN 1 ELSE 0 END) AS dp, SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) AS da FROM staff_attendance WHERE branch_id=? AND work_date LIKE ? GROUP BY user_id", [branch.id, pm + '%']),
    ]);
    const cMap = new Map(comms.map((x) => [x.user_id, roundMoney(x.tot)])), aMap = new Map(advs.map((x) => [x.user_id, roundMoney(x.tot)]));
    const tMap = new Map(att.map((x) => [x.user_id, { dp: Number(x.dp) || 0, da: Number(x.da) || 0 }]));
    res.json({ ok: true, branch_id: branch.id, period_month: pm, employees: staff.map((s) => ({ user_id: s.id, name: s.name, role: s.role, commission_base: cMap.get(s.id) || 0, advances_deducted_base: aMap.get(s.id) || 0, days_present: (tMap.get(s.id) && tMap.get(s.id).dp) || 0, days_absent: (tMap.get(s.id) && tMap.get(s.id).da) || 0 })) });
  }));
  router.post('/payroll-generate', requireAuth, enforceBranchScope, requirePerm('accounting', 'approve'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id), pm = String(b.period_month || adenDateStr(0).slice(0, 7)).trim();
    const salaries = Array.isArray(b.salaries) ? b.salaries : []; if (!salaries.length) throw httpError(400, 'أرسل قائمة الرواتب الأساسية');
    const items = [];
    for (const row of salaries) {
      const comm = await db.get("SELECT COALESCE(SUM(amount_base),0) AS tot FROM staff_commissions WHERE branch_id=? AND user_id=? AND period_month=? AND status='pending'", [branch.id, row.user_id, pm]);
      const adv = await db.get("SELECT COALESCE(SUM(amount_base),0) AS tot FROM staff_advances WHERE branch_id=? AND user_id=? AND period_month=? AND status='pending'", [branch.id, row.user_id, pm]);
      items.push({ user_id: row.user_id, currency: row.currency || 'SAR', base_salary: Number(row.base_salary) || 0, commission_base: roundMoney((comm && comm.tot) || 0), advances_deducted_base: roundMoney((adv && adv.tot) || 0) });
    }
    const created = await createPayrollRun({ branchId: branch.id, body: { period_month: pm, notes: 'تم التوليد التلقائي مع العمولات والسلف', items }, actor: req.user });
    await db.run("UPDATE staff_commissions SET status='applied', payroll_run_id=? WHERE branch_id=? AND period_month=? AND status='pending'", [created.run.id, branch.id, pm]);
    await db.run("UPDATE staff_advances SET status='deducted', payroll_run_id=? WHERE branch_id=? AND period_month=? AND status='pending'", [created.run.id, branch.id, pm]);
    res.status(201).json({ ok: true, ...created });
  }));
  return router;
}
module.exports = { createHrRouter };
