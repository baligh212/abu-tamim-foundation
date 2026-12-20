'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');
const { getActiveShift } = require('../shifts/shifts.service');

const ALLOWED_INST_METHODS = ['cash', 'kuraimi', 'bank_transfer', 'card', 'wallet'];

async function getInstallmentPlanDetails(planId) {
  const plan = await db.get(
    `SELECT ip.*, c.name AS customer_name, c.phone AS customer_phone, si.invoice_no, b.name AS branch_name
     FROM installment_plans ip
     JOIN customers c ON c.id=ip.customer_id
     JOIN sales_invoices si ON si.id=ip.sale_id
     JOIN branches b ON b.id=ip.branch_id
     WHERE ip.id=?`,
    [planId]
  );
  if (!plan) return null;
  const schedules = await db.all('SELECT * FROM installment_schedules WHERE plan_id=? ORDER BY installment_no ASC', [planId]);
  const payments = await db.all('SELECT * FROM installment_payments WHERE plan_id=? ORDER BY created_at DESC', [planId]);
  return {
    plan: {
      ...plan,
      principal_base: Number(plan.principal_base),
      down_payment_base: Number(plan.down_payment_base),
      remaining_base: Number(plan.remaining_base),
    },
    schedules: schedules.map((s) => ({
      ...s,
      due_amount_base: Number(s.due_amount_base),
      paid_amount_base: Number(s.paid_amount_base),
      remaining_base: roundMoney(Math.max(0, Number(s.due_amount_base) - Number(s.paid_amount_base))),
    })),
    payments: payments.map((p) => ({
      ...p,
      amount: Number(p.amount),
      fx_rate_at_txn: Number(p.fx_rate_at_txn),
      base_amount: Number(p.base_amount),
    })),
  };
}

async function payInstallment({ planId, body, actor }) {
  const b = body || {};
  const plan = await db.get('SELECT * FROM installment_plans WHERE id=?', [planId]);
  if (!plan) throw httpError(404, 'خطة التقسيط غير موجودة');
  if (plan.status !== 'active') throw httpError(400, 'خطة التقسيط ليست نشطة (مسدّدة أو ملغاة)');

  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef) {
    const dup = await db.get('SELECT id FROM installment_payments WHERE source_ref=?', [sourceRef]);
    if (dup) throw httpError(409, 'تم تسجيل دفعة القسط بهذا المرجع مسبقاً (منع ازدواج القيد)');
  }

  const method = String(b.payment_method || 'cash').trim();
  if (!ALLOWED_INST_METHODS.includes(method)) throw httpError(400, 'وسيلة الدفع غير صالحة');

  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || plan.base_currency || cfg.baseCurrency, cfg.baseCurrency);
  const amount = roundMoney(Number(b.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'مبلغ السداد يجب أن يكون أكبر من صفر');

  const fxRate = rateBetween(currency, plan.base_currency, cfg.rates);
  const baseAmount = roundMoney(amount * fxRate);
  const remaining = roundMoney(Number(plan.remaining_base) || 0);
  if (baseAmount > roundMoney(remaining + 0.05)) {
    throw httpError(400, `مبلغ السداد (${baseAmount} ${plan.base_currency}) يتجاوز المتبقي من خطة التقسيط (${remaining} ${plan.base_currency})`);
  }

  let shiftId = b.shift_id || null;
  if (!shiftId) {
    const activeShift = await getActiveShift(plan.branch_id);
    if (activeShift) shiftId = activeShift.id;
  }

  const t = nowIso();
  const schedules = await db.all(
    "SELECT * FROM installment_schedules WHERE plan_id=? AND status IN ('pending','partial','overdue') ORDER BY installment_no ASC",
    [plan.id]
  );

  let toAllocate = Math.min(baseAmount, remaining);
  let primaryScheduleId = null;

  for (const s of schedules) {
    if (toAllocate <= 0.001) break;
    const due = Number(s.due_amount_base) || 0;
    const paid = Number(s.paid_amount_base) || 0;
    const need = roundMoney(Math.max(0, due - paid));
    if (need <= 0) continue;

    if (!primaryScheduleId) primaryScheduleId = s.id;
    const alloc = roundMoney(Math.min(toAllocate, need));
    const nextPaid = roundMoney(paid + alloc);
    const nextStatus = nextPaid + 0.01 >= due ? 'paid' : 'partial';
    await db.run(
      'UPDATE installment_schedules SET paid_amount_base=?, status=?, paid_at=? WHERE id=?',
      [nextPaid, nextStatus, nextStatus === 'paid' ? t : s.paid_at, s.id]
    );
    toAllocate = roundMoney(toAllocate - alloc);
  }

  const payId = uid();
  await db.run(
    `INSERT INTO installment_payments (
      id,plan_id,schedule_id,branch_id,shift_id,source_ref,payment_method,currency,
      amount,fx_rate_at_txn,base_currency,base_amount,reference_no,notes,received_by,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      payId, plan.id, primaryScheduleId, plan.branch_id, shiftId, sourceRef, method,
      currency, amount, fxRate, plan.base_currency, baseAmount,
      String(b.reference_no || '').trim().slice(0, 80),
      String(b.notes || '').trim().slice(0, 300), actor.id, t,
    ]
  );

  const nextRemaining = roundMoney(Math.max(0, remaining - baseAmount));
  const nextPending = await db.get(
    "SELECT due_date FROM installment_schedules WHERE plan_id=? AND status<>'paid' ORDER BY installment_no ASC LIMIT 1",
    [plan.id]
  );
  const nextPlanStatus = nextRemaining <= 0.01 ? 'paid' : 'active';
  await db.run(
    'UPDATE installment_plans SET remaining_base=?, status=?, next_due_date=?, updated_at=? WHERE id=?',
    [nextRemaining <= 0.01 ? 0 : nextRemaining, nextPlanStatus, nextPending ? nextPending.due_date : '', t, plan.id]
  );

  // Update original invoice paid/due amounts and customer balance
  const sale = await db.get('SELECT paid_base_amount, due_base_amount, base_total_amount FROM sales_invoices WHERE id=?', [plan.sale_id]);
  if (sale) {
    const newPaid = roundMoney(Math.min(Number(sale.base_total_amount), (Number(sale.paid_base_amount) || 0) + baseAmount));
    const newDue = roundMoney(Math.max(0, (Number(sale.due_base_amount) || 0) - baseAmount));
    const newPayStatus = newDue <= 0.01 ? 'paid' : 'partial';
    await db.run(
      'UPDATE sales_invoices SET paid_base_amount=?, due_base_amount=?, payment_status=?, updated_at=? WHERE id=?',
      [newPaid, newDue <= 0.01 ? 0 : newDue, newPayStatus, t, plan.sale_id]
    );
  }

  const cust = await db.get('SELECT balance_base FROM customers WHERE id=?', [plan.customer_id]);
  if (cust) {
    const nextCustBal = roundMoney(Math.max(0, (Number(cust.balance_base) || 0) - baseAmount));
    await db.run('UPDATE customers SET balance_base=?, updated_at=? WHERE id=?', [nextCustBal, t, plan.customer_id]);
  }

  return { payment_id: payId, base_amount: baseAmount, ...(await getInstallmentPlanDetails(plan.id)) };
}

module.exports = { getInstallmentPlanDetails, payInstallment };
