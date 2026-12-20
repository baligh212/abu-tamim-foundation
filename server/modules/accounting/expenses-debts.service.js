'use strict';
const db = require('../../db/client');
const { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } = require('../../config/constants');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { normPhone, roundMoney } = require('../../shared/validators');
const { getActiveShift } = require('../shifts/shifts.service');
const { genCode } = require('../pos/pos.service');
const { paymentMethodToAccount, postJournalEntry } = require('./ledger.service');

const ALLOWED_METHODS = ['cash', 'kuraimi', 'bank_transfer', 'card', 'wallet'];

async function postExpenseJournal(exp, actor) {
  const cashAcc = paymentMethodToAccount(exp.payment_method);
  const posted = await postJournalEntry({
    branchId: exp.branch_id,
    entryDate: exp.expense_date,
    sourceRef: `exp:${exp.id}`,
    referenceType: 'expense',
    referenceId: exp.id,
    currency: exp.currency,
    fxRate: Number(exp.fx_rate_at_txn),
    description: `مصروف ${exp.expense_no} (${EXPENSE_CATEGORY_LABELS[exp.category] || exp.category}) — ${exp.description || exp.vendor_name}`,
    lines: [
      { account_code: '5100', debit_base: Number(exp.base_amount), currency: exp.currency, orig_amount: Number(exp.amount), fx_rate_at_txn: Number(exp.fx_rate_at_txn) },
      { account_code: cashAcc, credit_base: Number(exp.base_amount), currency: exp.currency, orig_amount: Number(exp.amount), fx_rate_at_txn: Number(exp.fx_rate_at_txn) },
    ],
    actor,
  });
  await db.run('UPDATE expenses SET journal_entry_id=?, updated_at=? WHERE id=?', [posted.entry.id, nowIso(), exp.id]);
  return posted.entry.id;
}

async function createExpense({ branchId, body, actor, canApprove }) {
  const b = body || {};
  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef && await db.get('SELECT id, expense_no FROM expenses WHERE source_ref=?', [sourceRef])) {
    throw httpError(409, 'تم تسجيل هذا المصروف بهذا المرجع مسبقاً (منع ازدواج القيد)');
  }

  const category = String(b.category || 'other').trim();
  if (!EXPENSE_CATEGORIES.includes(category)) throw httpError(400, 'تصنيف المصروف غير صالح');
  const method = String(b.payment_method || 'cash').trim();
  if (!ALLOWED_METHODS.includes(method)) throw httpError(400, 'وسيلة الدفع غير صالحة');

  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || cfg.baseCurrency, cfg.baseCurrency);
  const amount = roundMoney(Number(b.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'مبلغ المصروف يجب أن يكون موجباً');
  const fxRate = rateBetween(currency, cfg.baseCurrency, cfg.rates);
  const baseAmount = roundMoney(amount * fxRate);

  const limitRow = await db.get("SELECT value FROM settings WHERE key='expense_auto_approve_limit_base'");
  const autoLimit = Number(limitRow && limitRow.value) >= 0 ? Number(limitRow.value) : 200;
  const approved = canApprove || baseAmount <= autoLimit;

  let shiftId = b.shift_id || null;
  if (!shiftId && method === 'cash') {
    const activeShift = await getActiveShift(branchId);
    if (activeShift) shiftId = activeShift.id;
  }

  const id = uid(), expenseNo = genCode('EXP'), t = nowIso();
  const expDate = String(b.expense_date || adenDateStr(0)).trim().slice(0, 10);

  await db.run(
    `INSERT INTO expenses (
      id,expense_no,branch_id,shift_id,source_ref,category,payment_method,currency,amount,
      fx_rate_at_txn,base_currency,base_amount,expense_date,vendor_name,description,status,
      journal_entry_id,created_by,created_by_name,approved_by,approved_at,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,?,?)`,
    [
      id, expenseNo, branchId, shiftId, sourceRef, category, method, currency, amount,
      fxRate, cfg.baseCurrency, baseAmount, expDate,
      String(b.vendor_name || '').trim().slice(0, 120),
      String(b.description || '').trim().slice(0, 400),
      approved ? 'approved' : 'pending_approval',
      actor.id, actor.name, approved ? actor.id : '', approved ? t : '', t, t,
    ]
  );

  const created = await db.get('SELECT * FROM expenses WHERE id=?', [id]);
  if (approved) await postExpenseJournal(created, actor);
  const finalExp = await db.get('SELECT * FROM expenses WHERE id=?', [id]);
  return { ...finalExp, amount: Number(finalExp.amount), fx_rate_at_txn: Number(finalExp.fx_rate_at_txn), base_amount: Number(finalExp.base_amount), category_label: EXPENSE_CATEGORY_LABELS[finalExp.category] || finalExp.category };
}

async function decideExpense({ expenseId, decision, actor }) {
  const cur = await db.get('SELECT * FROM expenses WHERE id=?', [expenseId]);
  if (!cur) throw httpError(404, 'المصروف غير موجود');
  if (cur.status !== 'pending_approval') throw httpError(400, `تم البت في هذا المصروف مسبقاً (${cur.status})`);
  const clean = String(decision || '').trim().toLowerCase();
  if (!['approved', 'rejected'].includes(clean)) throw httpError(400, 'القرار يجب أن يكون approved أو rejected');

  const t = nowIso();
  await db.run('UPDATE expenses SET status=?, approved_by=?, approved_at=?, updated_at=? WHERE id=?', [clean, actor.id, t, t, cur.id]);
  const updated = await db.get('SELECT * FROM expenses WHERE id=?', [cur.id]);
  if (clean === 'approved') await postExpenseJournal(updated, actor);
  const finalExp = await db.get('SELECT * FROM expenses WHERE id=?', [cur.id]);
  return { ...finalExp, amount: Number(finalExp.amount), base_amount: Number(finalExp.base_amount) };
}

// --- Debts Ledger (Receivables & Payables) ---
async function createDebtAccount({ branchId, body, actor }) {
  const b = body || {};
  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef && await db.get('SELECT id FROM debt_accounts WHERE source_ref=?', [sourceRef])) {
    throw httpError(409, 'تم تسجيل هذا الدين بهذا المرجع مسبقاً (منع ازدواج القيد)');
  }

  const debtType = String(b.debt_type || '').trim();
  if (!['receivable', 'payable'].includes(debtType)) throw httpError(400, 'نوع الدين يجب أن يكون receivable (لنا) أو payable (علينا)');
  const partyType = ['customer', 'supplier', 'staff', 'external'].includes(String(b.party_type || 'external')) ? String(b.party_type || 'external') : 'external';
  const partyName = String(b.party_name || '').trim().slice(0, 140);
  if (!partyName) throw httpError(400, 'أدخل اسم الطرف المدين أو الدائن');

  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || cfg.baseCurrency, cfg.baseCurrency);
  const amount = roundMoney(Number(b.original_amount || b.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'مبلغ الدين يجب أن يكون موجباً');
  const fxRate = rateBetween(currency, cfg.baseCurrency, cfg.rates);
  const originalBase = roundMoney(amount * fxRate);

  const id = uid(), debtNo = genCode(debtType === 'receivable' ? 'DR' : 'DP'), t = nowIso();
  await db.run(
    `INSERT INTO debt_accounts (
      id,debt_no,branch_id,debt_type,party_type,party_id,party_name,party_phone,source_ref,
      currency,original_amount,fx_rate_at_txn,base_currency,original_base,paid_base,remaining_base,
      due_date,status,notes,journal_entry_id,created_by,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,'open',?,NULL,?,?,?)`,
    [
      id, debtNo, branchId, debtType, partyType, String(b.party_id || '').trim(), partyName, normPhone(b.party_phone),
      sourceRef, currency, amount, fxRate, cfg.baseCurrency, originalBase, originalBase,
      String(b.due_date || '').trim().slice(0, 10), String(b.notes || '').trim().slice(0, 400), actor.id, t, t,
    ]
  );

  // Post opening debt journal entry (receivable: Dr 1100 / Cr 1010 or 4090; payable: Dr 1010 or 5100 / Cr 2010)
  const contra = String(b.contra_account_code || (debtType === 'receivable' ? '1010' : '1010')).trim();
  const lines = debtType === 'receivable'
    ? [{ account_code: '1100', debit_base: originalBase, currency, orig_amount: amount, fx_rate_at_txn: fxRate }, { account_code: contra, credit_base: originalBase, currency, orig_amount: amount, fx_rate_at_txn: fxRate }]
    : [{ account_code: contra, debit_base: originalBase, currency, orig_amount: amount, fx_rate_at_txn: fxRate }, { account_code: '2010', credit_base: originalBase, currency, orig_amount: amount, fx_rate_at_txn: fxRate }];

  const je = await postJournalEntry({
    branchId, sourceRef: `debt_open:${id}`, referenceType: 'debt_account', referenceId: id,
    currency, fxRate, description: `تسجيل دين ${debtNo} (${debtType === 'receivable' ? 'لنا عند' : 'علينا لصالح'} ${partyName})`,
    lines, actor,
  });
  await db.run('UPDATE debt_accounts SET journal_entry_id=?, updated_at=? WHERE id=?', [je.entry.id, nowIso(), id]);

  return getDebtDetails(id);
}

async function getDebtDetails(debtId) {
  const debt = await db.get('SELECT d.*, b.name AS branch_name FROM debt_accounts d JOIN branches b ON b.id=d.branch_id WHERE d.id=?', [debtId]);
  if (!debt) return null;
  const payments = await db.all('SELECT * FROM debt_payments WHERE debt_id=? ORDER BY created_at DESC', [debtId]);
  return {
    debt: { ...debt, original_amount: Number(debt.original_amount), fx_rate_at_txn: Number(debt.fx_rate_at_txn), original_base: Number(debt.original_base), paid_base: Number(debt.paid_base), remaining_base: Number(debt.remaining_base) },
    payments: payments.map((p) => ({ ...p, amount: Number(p.amount), fx_rate_at_txn: Number(p.fx_rate_at_txn), base_amount: Number(p.base_amount) })),
  };
}

async function payDebtAccount({ debtId, body, actor }) {
  const debt = await db.get('SELECT * FROM debt_accounts WHERE id=?', [debtId]);
  if (!debt) throw httpError(404, 'سجل الدين غير موجود');
  if (!['open', 'partial'].includes(debt.status)) throw httpError(400, 'هذا الدين مسدّد أو مشطوب مسبقاً');

  const b = body || {}, sourceRef = String(b.source_ref || '').trim();
  if (sourceRef && await db.get('SELECT id FROM debt_payments WHERE source_ref=?', [sourceRef])) {
    throw httpError(409, 'تم تسجيل دفعة السداد بهذا المرجع مسبقاً (منع ازدواج القيد)');
  }

  const method = String(b.payment_method || 'cash').trim();
  if (!ALLOWED_METHODS.includes(method)) throw httpError(400, 'وسيلة الدفع غير صالحة');

  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || debt.base_currency || cfg.baseCurrency, cfg.baseCurrency);
  const amount = roundMoney(Number(b.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'مبلغ السداد يجب أن يكون موجباً');
  const fxRate = rateBetween(currency, debt.base_currency, cfg.rates);
  const baseAmount = roundMoney(amount * fxRate);
  const remaining = roundMoney(Number(debt.remaining_base) || 0);
  if (baseAmount > roundMoney(remaining + 0.05)) {
    throw httpError(400, `مبلغ السداد (${baseAmount} ${debt.base_currency}) يتجاوز المتبقي من الدين (${remaining} ${debt.base_currency})`);
  }

  let shiftId = b.shift_id || null;
  if (!shiftId && method === 'cash') {
    const activeShift = await getActiveShift(debt.branch_id);
    if (activeShift) shiftId = activeShift.id;
  }

  const payId = uid(), t = nowIso();
  const cashAcc = paymentMethodToAccount(method);
  const lines = debt.debt_type === 'receivable'
    ? [{ account_code: cashAcc, debit_base: baseAmount, currency, orig_amount: amount, fx_rate_at_txn: fxRate }, { account_code: '1100', credit_base: baseAmount, currency, orig_amount: amount, fx_rate_at_txn: fxRate }]
    : [{ account_code: '2010', debit_base: baseAmount, currency, orig_amount: amount, fx_rate_at_txn: fxRate }, { account_code: cashAcc, credit_base: baseAmount, currency, orig_amount: amount, fx_rate_at_txn: fxRate }];

  const je = await postJournalEntry({
    branchId: debt.branch_id, sourceRef: `debt_pay:${payId}`, referenceType: 'debt_payment', referenceId: payId,
    currency, fxRate, description: `${debt.debt_type === 'receivable' ? 'تحصيل' : 'سداد'} دين ${debt.debt_no} (${debt.party_name})`,
    lines, actor,
  });

  await db.run(
    `INSERT INTO debt_payments (
      id,debt_id,branch_id,shift_id,source_ref,payment_method,currency,amount,
      fx_rate_at_txn,base_currency,base_amount,reference_no,notes,journal_entry_id,received_by,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [payId, debt.id, debt.branch_id, shiftId, sourceRef, method, currency, amount, fxRate, debt.base_currency, baseAmount, String(b.reference_no || '').trim().slice(0, 80), String(b.notes || '').trim().slice(0, 300), je.entry.id, actor.id, t]
  );

  const nextPaid = roundMoney((Number(debt.paid_base) || 0) + baseAmount);
  const nextRem = roundMoney(Math.max(0, remaining - baseAmount));
  const nextStatus = nextRem <= 0.01 ? 'settled' : 'partial';
  await db.run('UPDATE debt_accounts SET paid_base=?, remaining_base=?, status=?, updated_at=? WHERE id=?', [nextPaid, nextRem <= 0.01 ? 0 : nextRem, nextStatus, t, debt.id]);

  return { payment_id: payId, base_amount: baseAmount, ...(await getDebtDetails(debt.id)) };
}

module.exports = { createExpense, decideExpense, createDebtAccount, getDebtDetails, payDebtAccount };
