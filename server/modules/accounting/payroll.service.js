'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');
const { genCode } = require('../pos/pos.service');
const { paymentMethodToAccount, postJournalEntry } = require('./ledger.service');

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const PAYROLL_METHODS = ['cash', 'kuraimi', 'bank_transfer', 'wallet'];

async function getPayrollRunDetails(runId) {
  const run = await db.get('SELECT pr.*, b.name AS branch_name FROM payroll_runs pr JOIN branches b ON b.id=pr.branch_id WHERE pr.id=?', [runId]);
  if (!run) return null;
  const items = await db.all('SELECT * FROM payroll_items WHERE run_id=? ORDER BY staff_name ASC', [runId]);
  return {
    run: {
      ...run,
      total_gross_base: Number(run.total_gross_base),
      total_allowances_base: Number(run.total_allowances_base),
      total_bonuses_base: Number(run.total_bonuses_base),
      total_deductions_base: Number(run.total_deductions_base),
      total_net_base: Number(run.total_net_base),
    },
    items: items.map((it) => ({
      ...it,
      base_salary: Number(it.base_salary), fx_rate_at_txn: Number(it.fx_rate_at_txn),
      base_salary_base: Number(it.base_salary_base), allowances_base: Number(it.allowances_base),
      commission_base: Number(it.commission_base), bonuses_base: Number(it.bonuses_base),
      deductions_base: Number(it.deductions_base), advances_deducted_base: Number(it.advances_deducted_base),
      net_salary_base: Number(it.net_salary_base),
    })),
  };
}

async function createPayrollRun({ branchId, body, actor }) {
  const b = body || {};
  const periodMonth = String(b.period_month || '').trim();
  if (!PERIOD_RE.test(periodMonth)) throw httpError(400, 'شهر المسير يجب أن يكون بصيغة YYYY-MM (مثل 2026-12)');
  if (await db.get('SELECT id, run_no FROM payroll_runs WHERE branch_id=? AND period_month=?', [branchId, periodMonth])) {
    throw httpError(409, `يوجد مسير رواتب مسجّل مسبقاً لفرع (${branchId}) لشهر ${periodMonth}`);
  }

  const itemsIn = Array.isArray(b.items) ? b.items : [];
  if (!itemsIn.length) throw httpError(400, 'يجب إدخال راتب موظف واحد على الأقل في المسير');

  const cfg = await getCurrencyConfig(db);
  const prepared = [];
  const seenUsers = new Set();
  let sumGross = 0, sumAllow = 0, sumBonus = 0, sumDed = 0, sumNet = 0;

  for (const raw of itemsIn) {
    const userId = String(raw.user_id || '').trim();
    const u = await db.get("SELECT id, name, role, branch_id, active FROM users WHERE id=? AND role<>'super_admin'", [userId]);
    if (!u) throw httpError(404, `الموظف غير موجود (${userId})`);
    if (u.branch_id !== branchId) throw httpError(403, `الموظف (${u.name}) يتبع فرعاً آخر (${u.branch_id}) ولا يمكن إدراجه في مسير هذا الفرع`);
    if (seenUsers.has(u.id)) throw httpError(409, `تكرار الموظف (${u.name}) في نفس المسير`);
    seenUsers.add(u.id);

    const cur = normCurrency(raw.currency || cfg.baseCurrency, cfg.baseCurrency);
    const fxRate = rateBetween(cur, cfg.baseCurrency, cfg.rates);
    const baseSalary = roundMoney(Math.max(0, Number(raw.base_salary) || 0));
    const baseSalaryBase = roundMoney(baseSalary * fxRate);
    const allowBase = roundMoney(Math.max(0, Number(raw.allowances_base) || 0));
    const commBase = roundMoney(Math.max(0, Number(raw.commission_base) || 0));
    const bonusBase = roundMoney(Math.max(0, Number(raw.bonuses_base) || 0));
    const dedBase = roundMoney(Math.max(0, Number(raw.deductions_base) || 0));
    const advBase = roundMoney(Math.max(0, Number(raw.advances_deducted_base) || 0));
    const gross = roundMoney(baseSalaryBase + allowBase + commBase + bonusBase);
    const totalDed = roundMoney(dedBase + advBase);
    const netBase = roundMoney(Math.max(0, gross - totalDed));
    const payMethod = PAYROLL_METHODS.includes(String(raw.payment_method || 'cash')) ? String(raw.payment_method || 'cash') : 'cash';

    sumGross = roundMoney(sumGross + baseSalaryBase);
    sumAllow = roundMoney(sumAllow + allowBase);
    sumBonus = roundMoney(sumBonus + commBase + bonusBase);
    sumDed = roundMoney(sumDed + totalDed);
    sumNet = roundMoney(sumNet + netBase);

    prepared.push({
      user: u, cur, baseSalary, fxRate, baseSalaryBase, allowBase, commBase, bonusBase,
      dedBase, advBase, netBase, payMethod, notes: String(raw.notes || '').trim().slice(0, 300),
    });
  }

  const runId = uid(), runNo = genCode('PAY'), t = nowIso();
  await db.run(
    `INSERT INTO payroll_runs (
      id,run_no,branch_id,period_month,status,base_currency,
      total_gross_base,total_allowances_base,total_bonuses_base,total_deductions_base,total_net_base,
      notes,created_by,approved_by,approved_at,paid_at,journal_entry_id,created_at,updated_at
    ) VALUES (?,?,?,?,'draft',?,?,?,?,?,?,?,?,'','','',NULL,?,?)`,
    [runId, runNo, branchId, periodMonth, cfg.baseCurrency, sumGross, sumAllow, sumBonus, sumDed, sumNet, String(b.notes || '').trim().slice(0, 400), actor.id, t, t]
  );

  for (const it of prepared) {
    await db.run(
      `INSERT INTO payroll_items (
        id,run_id,branch_id,user_id,staff_name,staff_role,currency,base_salary,fx_rate_at_txn,
        base_currency,base_salary_base,allowances_base,commission_base,bonuses_base,
        deductions_base,advances_deducted_base,net_salary_base,payment_method,paid_status,paid_at,notes,created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'unpaid','',?,?)`,
      [
        uid(), runId, branchId, it.user.id, it.user.name, it.user.role, it.cur, it.baseSalary, it.fxRate,
        cfg.baseCurrency, it.baseSalaryBase, it.allowBase, it.commBase, it.bonusBase,
        it.dedBase, it.advBase, it.netBase, it.payMethod, it.notes, t,
      ]
    );
  }

  return getPayrollRunDetails(runId);
}

async function approvePayrollRun({ runId, actor }) {
  const details = await getPayrollRunDetails(runId);
  if (!details) throw httpError(404, 'مسير الرواتب غير موجود');
  if (details.run.status !== 'draft') throw httpError(400, 'مسير الرواتب معتمد أو مدفوع مسبقاً');

  const t = nowIso();
  let jeId = null;
  if (details.run.total_net_base > 0) {
    const je = await postJournalEntry({
      branchId: details.run.branch_id,
      sourceRef: `payroll_accrual:${details.run.id}`,
      referenceType: 'payroll_run',
      referenceId: details.run.id,
      currency: details.run.base_currency,
      fxRate: 1,
      description: `استحقاق رواتب شهر ${details.run.period_month} — مسير ${details.run.run_no}`,
      lines: [
        { account_code: '5200', debit_base: details.run.total_net_base },
        { account_code: '2100', credit_base: details.run.total_net_base },
      ],
      actor,
    });
    jeId = je.entry.id;
  }

  await db.run(
    "UPDATE payroll_runs SET status='approved', approved_by=?, approved_at=?, journal_entry_id=?, updated_at=? WHERE id=?",
    [actor.id, t, jeId, t, details.run.id]
  );
  return getPayrollRunDetails(details.run.id);
}

async function payPayrollRun({ runId, actor }) {
  const details = await getPayrollRunDetails(runId);
  if (!details) throw httpError(404, 'مسير الرواتب غير موجود');
  if (details.run.status === 'paid') throw httpError(409, 'تم صرف مسير الرواتب مسبقاً (منع ازدواج الصرف)');
  if (details.run.status !== 'approved') throw httpError(400, 'يجب اعتماد مسير الرواتب أولاً قبل الصرف');

  const t = nowIso();
  const byAcc = {};
  for (const it of details.items) {
    if (it.net_salary_base > 0) {
      const acc = paymentMethodToAccount(it.payment_method);
      byAcc[acc] = roundMoney((byAcc[acc] || 0) + it.net_salary_base);
    }
  }

  if (details.run.total_net_base > 0) {
    const lines = [{ account_code: '2100', debit_base: details.run.total_net_base }];
    for (const [acc, amt] of Object.entries(byAcc)) lines.push({ account_code: acc, credit_base: amt });
    await postJournalEntry({
      branchId: details.run.branch_id,
      sourceRef: `payroll_payout:${details.run.id}`,
      referenceType: 'payroll_payout',
      referenceId: details.run.id,
      currency: details.run.base_currency,
      fxRate: 1,
      description: `صرف رواتب شهر ${details.run.period_month} — مسير ${details.run.run_no}`,
      lines,
      actor,
    });
  }

  await db.run("UPDATE payroll_items SET paid_status='paid', paid_at=? WHERE run_id=?", [t, details.run.id]);
  await db.run("UPDATE payroll_runs SET status='paid', paid_at=?, updated_at=? WHERE id=?", [t, t, details.run.id]);
  return getPayrollRunDetails(details.run.id);
}

module.exports = { getPayrollRunDetails, createPayrollRun, approvePayrollRun, payPayrollRun };
