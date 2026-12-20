'use strict';
const db = require('../../db/client');
const { uid, nowIso, adenDateStr, verifySecret } = require('../../shared/crypto');
const { getCurrencyConfig, convert } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { isValidPin, roundMoney } = require('../../shared/validators');
const { resolveUserPermissions } = require('../../middleware/rbac');

function generateShiftNo() {
  return `SH-${adenDateStr().replace(/-/g, '')}-${uid().slice(0, 4).toUpperCase()}`;
}

function sumCurrenciesToBase(sar, yer, usd, baseCurrency, rates) {
  const s = convert(Number(sar) || 0, 'SAR', baseCurrency, rates);
  const y = convert(Number(yer) || 0, 'YER', baseCurrency, rates);
  const u = convert(Number(usd) || 0, 'USD', baseCurrency, rates);
  return roundMoney(s + y + u);
}

async function verifyBranchPin(branchId, pin, preferredUserId = '', preferredUsername = '') {
  const cleanPin = String(pin || '').trim();
  if (!isValidPin(cleanPin)) throw httpError(400, 'رمز PIN يجب أن يتكون من 4 إلى 6 أرقام');

  let candidates = [];
  if (preferredUserId) {
    const u = await db.get("SELECT * FROM users WHERE id=? AND active=1 AND pin_hash<>''", [preferredUserId]);
    if (u && (u.role === 'super_admin' || u.branch_id === branchId)) candidates = [u];
  } else if (preferredUsername) {
    const u = await db.get("SELECT * FROM users WHERE LOWER(username)=LOWER(?) AND active=1 AND pin_hash<>''", [String(preferredUsername).trim()]);
    if (u && (u.role === 'super_admin' || u.branch_id === branchId)) candidates = [u];
  } else {
    candidates = await db.all(
      "SELECT * FROM users WHERE active=1 AND pin_hash<>'' AND (branch_id=? OR role='super_admin')",
      [branchId]
    );
  }

  for (const c of candidates) {
    if (verifySecret(cleanPin, c.pin_salt, c.pin_hash)) {
      return {
        id: c.id,
        name: c.name,
        username: c.username,
        role: c.role,
        branch_id: c.role === 'super_admin' ? null : c.branch_id,
        is_super_admin: c.role === 'super_admin',
        max_discount_pct: Number(c.max_discount_pct) || 0,
        permissions: resolveUserPermissions(c.role, c.permissions_json),
      };
    }
  }
  return null;
}

async function getActiveShift(branchId) {
  return db.get("SELECT * FROM pos_shifts WHERE branch_id=? AND status='open' ORDER BY opened_at DESC LIMIT 1", [branchId]);
}

async function computeShiftCashSummary(shift) {
  const rates = { usdToSar: Number(shift.fx_usd_to_sar) || 3.75, sarToYer: Number(shift.fx_sar_to_yer) || 530 };
  const baseCur = shift.base_currency || 'SAR';

  const cashIn = { SAR: Number(shift.opening_cash_sar) || 0, YER: Number(shift.opening_cash_yer) || 0, USD: Number(shift.opening_cash_usd) || 0 };
  const nonCashBase = {};

  const applyPayments = (rows, sign = 1) => {
    for (const p of rows) {
      if (p.payment_method === 'cash' && cashIn[p.currency] !== undefined) {
        cashIn[p.currency] = roundMoney(cashIn[p.currency] + sign * (Number(p.amount) || 0));
      } else {
        nonCashBase[p.payment_method] = roundMoney((nonCashBase[p.payment_method] || 0) + sign * (Number(p.base_amount) || 0));
      }
    }
  };

  applyPayments(await db.all('SELECT payment_method, currency, amount, base_amount FROM sales_payments WHERE shift_id=?', [shift.id]), 1);
  applyPayments(await db.all('SELECT payment_method, currency, amount, base_amount FROM installment_payments WHERE shift_id=?', [shift.id]), 1);
  applyPayments(await db.all('SELECT payment_method, currency, amount, base_amount FROM repair_payments WHERE shift_id=?', [shift.id]), 1);
  applyPayments(await db.all("SELECT payment_method, currency, amount, base_amount FROM expenses WHERE shift_id=? AND status='approved'", [shift.id]), -1);

  const debtPays = await db.all(
    'SELECT dp.payment_method, dp.currency, dp.amount, dp.base_amount, d.debt_type FROM debt_payments dp JOIN debt_accounts d ON d.id=dp.debt_id WHERE dp.shift_id=?',
    [shift.id]
  );
  for (const p of debtPays) applyPayments([p], p.debt_type === 'receivable' ? 1 : -1);

  // Subtract cash change returned to customers (in base currency)
  const changeRow = await db.get("SELECT COALESCE(SUM(change_base_amount),0) AS chg, COUNT(*) AS cnt, COALESCE(SUM(base_total_amount),0) AS total_sales FROM sales_invoices WHERE shift_id=? AND status<>'voided'", [shift.id]);
  const totalChangeBase = roundMoney(Number(changeRow && changeRow.chg) || 0);
  if (totalChangeBase > 0 && cashIn[baseCur] !== undefined) {
    cashIn[baseCur] = roundMoney(cashIn[baseCur] - totalChangeBase);
  }

  // Subtract cash refunds processed in this shift
  const refunds = await db.all("SELECT refund_currency, refund_amount FROM sales_returns WHERE shift_id=? AND refund_method='cash' AND refund_amount>0", [shift.id]);
  for (const r of refunds) {
    if (cashIn[r.refund_currency] !== undefined) {
      cashIn[r.refund_currency] = roundMoney(cashIn[r.refund_currency] - (Number(r.refund_amount) || 0));
    }
  }

  const expectedTotalBase = sumCurrenciesToBase(cashIn.SAR, cashIn.YER, cashIn.USD, baseCur, rates);
  return {
    sales_count: Number(changeRow && changeRow.cnt) || 0,
    sales_total_base: roundMoney(Number(changeRow && changeRow.total_sales) || 0),
    expected_cash: cashIn,
    expected_total_base: expectedTotalBase,
    non_cash_totals_base: nonCashBase,
  };
}

async function openShift({ branchId, openingCashSar = 0, openingCashYer = 0, openingCashUsd = 0, notes = '', actor }) {
  const existing = await getActiveShift(branchId);
  if (existing) {
    throw httpError(409, `توجد وردية مفتوحة بالفعل لهذا الفرع (${existing.shift_no}) — أغلقها بـ PIN مزدوج أولاً`);
  }
  const cfg = await getCurrencyConfig(db);
  const sar = roundMoney(Math.max(0, Number(openingCashSar) || 0));
  const yer = roundMoney(Math.max(0, Number(openingCashYer) || 0));
  const usd = roundMoney(Math.max(0, Number(openingCashUsd) || 0));
  const openingTotalBase = sumCurrenciesToBase(sar, yer, usd, cfg.baseCurrency, cfg.rates);

  const id = uid();
  const shiftNo = generateShiftNo();
  const t = nowIso();

  await db.run(
    `INSERT INTO pos_shifts (
      id,shift_no,branch_id,opened_by,opened_by_name,status,base_currency,fx_usd_to_sar,fx_sar_to_yer,
      opening_cash_sar,opening_cash_yer,opening_cash_usd,opening_total_base,
      expected_cash_sar,expected_cash_yer,expected_cash_usd,expected_total_base,
      closing_cash_sar,closing_cash_yer,closing_cash_usd,closing_total_base,variance_base,
      dual_pin_verified,closed_by,closed_by_name,handover_to_user_id,handover_to_name,
      notes,opened_at,closed_at,created_at,updated_at
    ) VALUES (?,?,?,?,?,'open',?,?,?,?,?,?,?,?,?,?,?,0,0,0,0,0,0,NULL,'',NULL,'',?,?,'',?,?)`,
    [
      id, shiftNo, branchId, actor.id, actor.name, cfg.baseCurrency, cfg.rates.usdToSar, cfg.rates.sarToYer,
      sar, yer, usd, openingTotalBase,
      sar, yer, usd, openingTotalBase,
      String(notes || '').trim().slice(0, 400), t, t, t,
    ]
  );

  const shift = await db.get('SELECT * FROM pos_shifts WHERE id=?', [id]);
  return { shift, summary: await computeShiftCashSummary(shift) };
}

async function closeShiftDualPin({
  shiftId, closerPin, handoverPin, handoverUsername = '',
  closingCashSar = 0, closingCashYer = 0, closingCashUsd = 0, notes = '', actor,
}) {
  const shift = await db.get('SELECT * FROM pos_shifts WHERE id=?', [shiftId]);
  if (!shift) throw httpError(404, 'الوردية غير موجودة');
  if (shift.status !== 'open') throw httpError(400, 'هذه الوردية مغلقة مسبقاً');

  if (!closerPin || !handoverPin) {
    throw httpError(400, 'إغلاق الوردية يتطلب رمز PIN مزدوجاً: رمز الموظف المسلِّم (closer_pin) ورمز المستلم/المشرف (handover_pin)');
  }

  // 1) Verify closer PIN belongs to the current user (or shift opener) in the same branch
  const closer = await verifyBranchPin(shift.branch_id, closerPin, actor.id);
  if (!closer) {
    throw httpError(401, 'رمز PIN للموظف المسلِّم (closer_pin) غير صحيح أو غير مفعّل لحسابك');
  }

  // 2) Verify second staff member PIN within the SAME branch (or super_admin)
  const receiver = await verifyBranchPin(shift.branch_id, handoverPin, '', handoverUsername);
  if (!receiver) {
    throw httpError(401, 'رمز PIN للمستلم / المشرف (handover_pin) غير صحيح داخل نطاق هذا الفرع');
  }

  if (closer.id === receiver.id) {
    throw httpError(400, 'لا يمكن إغلاق الوردية بنفس الموظف مرتين — يجب مصادقة موظف/مشرف ثانٍ مختلف في نفس الفرع');
  }

  const summary = await computeShiftCashSummary(shift);
  const rates = { usdToSar: Number(shift.fx_usd_to_sar) || 3.75, sarToYer: Number(shift.fx_sar_to_yer) || 530 };
  const baseCur = shift.base_currency || 'SAR';

  const cSar = roundMoney(Math.max(0, Number(closingCashSar) || 0));
  const cYer = roundMoney(Math.max(0, Number(closingCashYer) || 0));
  const cUsd = roundMoney(Math.max(0, Number(closingCashUsd) || 0));
  const closingTotalBase = sumCurrenciesToBase(cSar, cYer, cUsd, baseCur, rates);
  const varianceBase = roundMoney(closingTotalBase - summary.expected_total_base);
  const t = nowIso();

  await db.run(
    `UPDATE pos_shifts SET
      status='closed', expected_cash_sar=?, expected_cash_yer=?, expected_cash_usd=?, expected_total_base=?,
      closing_cash_sar=?, closing_cash_yer=?, closing_cash_usd=?, closing_total_base=?, variance_base=?,
      dual_pin_verified=1, closed_by=?, closed_by_name=?, handover_to_user_id=?, handover_to_name=?,
      notes=?, closed_at=?, updated_at=?
     WHERE id=?`,
    [
      summary.expected_cash.SAR, summary.expected_cash.YER, summary.expected_cash.USD, summary.expected_total_base,
      cSar, cYer, cUsd, closingTotalBase, varianceBase,
      closer.id, closer.name, receiver.id, receiver.name,
      String(notes || shift.notes || '').trim().slice(0, 400), t, t, shift.id,
    ]
  );

  const closed = await db.get('SELECT * FROM pos_shifts WHERE id=?', [shift.id]);
  return { shift: closed, summary, variance_base: varianceBase };
}

module.exports = { verifyBranchPin, getActiveShift, computeShiftCashSummary, openShift, closeShiftDualPin };
