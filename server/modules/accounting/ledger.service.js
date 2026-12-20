'use strict';
const db = require('../../db/client');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');
const { genCode } = require('../pos/pos.service');

function paymentMethodToAccount(method) {
  return String(method || 'cash').trim() === 'cash' ? '1010' : '1020';
}

async function getJournalDetails(entryId) {
  const entry = await db.get(
    'SELECT je.*, b.name AS branch_name FROM journal_entries je JOIN branches b ON b.id=je.branch_id WHERE je.id=?',
    [entryId]
  );
  if (!entry) return null;
  const lines = await db.all(
    'SELECT jl.*, a.name AS account_name, a.account_type FROM journal_lines jl JOIN accounts a ON a.code=jl.account_code WHERE jl.entry_id=? ORDER BY jl.created_at ASC',
    [entryId]
  );
  return {
    entry: {
      ...entry,
      fx_rate_at_txn: Number(entry.fx_rate_at_txn),
      total_debit_base: Number(entry.total_debit_base),
      total_credit_base: Number(entry.total_credit_base),
    },
    lines: lines.map((l) => ({
      ...l,
      debit_base: Number(l.debit_base),
      credit_base: Number(l.credit_base),
      orig_amount: Number(l.orig_amount),
      fx_rate_at_txn: Number(l.fx_rate_at_txn),
    })),
  };
}

async function postJournalEntry({
  branchId, entryDate = '', sourceRef = '', referenceType = 'manual', referenceId = '',
  currency = '', fxRate = null, description = '', lines = [], actor = null,
}) {
  const cleanRef = String(sourceRef || '').trim();
  if (cleanRef) {
    const dup = await db.get('SELECT id, entry_no FROM journal_entries WHERE source_ref=?', [cleanRef]);
    if (dup) throw httpError(409, `تم ترحيل هذا القيد المحاسبي مسبقاً (${dup.entry_no} — منع ازدواج القيد)`);
  }
  if (!Array.isArray(lines) || lines.length < 2) {
    throw httpError(400, 'القيد المحاسبي المزدوج يتطلب سطرين على الأقل (مدين ودائن)');
  }

  const cfg = await getCurrencyConfig(db);
  const origCur = normCurrency(currency || cfg.baseCurrency, cfg.baseCurrency);
  const rate = Number(fxRate) > 0 ? Number(fxRate) : rateBetween(origCur, cfg.baseCurrency, cfg.rates);

  const prepared = [];
  let totalDebit = 0, totalCredit = 0;

  for (const ln of lines) {
    const accCode = String(ln.account_code || '').trim();
    const acc = await db.get('SELECT code FROM accounts WHERE code=? AND active=1', [accCode]);
    if (!acc) throw httpError(400, `رمز الحساب غير موجود في دليل الحسابات (${accCode})`);

    const lineCur = normCurrency(ln.currency || origCur, origCur);
    const lineRate = Number(ln.fx_rate_at_txn) > 0 ? Number(ln.fx_rate_at_txn) : (lineCur === origCur ? rate : rateBetween(lineCur, cfg.baseCurrency, cfg.rates));

    let debitBase = roundMoney(Math.max(0, Number(ln.debit_base) || 0));
    let creditBase = roundMoney(Math.max(0, Number(ln.credit_base) || 0));
    let origAmt = roundMoney(Math.max(0, Number(ln.orig_amount) || 0));

    if (debitBase === 0 && creditBase === 0) {
      const rawDebit = roundMoney(Math.max(0, Number(ln.debit) || 0));
      const rawCredit = roundMoney(Math.max(0, Number(ln.credit) || 0));
      if (rawDebit > 0 && rawCredit > 0) throw httpError(400, 'لا يمكن أن يحتوي السطر الواحد على مدين ودائن معاً');
      if (rawDebit > 0) { origAmt = rawDebit; debitBase = roundMoney(rawDebit * lineRate); }
      else if (rawCredit > 0) { origAmt = rawCredit; creditBase = roundMoney(rawCredit * lineRate); }
    } else if (origAmt === 0) {
      origAmt = debitBase > 0 ? debitBase : creditBase;
    }

    if ((debitBase <= 0 && creditBase <= 0) || (debitBase > 0 && creditBase > 0)) {
      throw httpError(400, 'كل سطر في القيد يجب أن يكون مديناً فقط أو دائناً فقط وبقيمة موجبة');
    }

    totalDebit = roundMoney(totalDebit + debitBase);
    totalCredit = roundMoney(totalCredit + creditBase);
    prepared.push({
      account_code: accCode, debit_base: debitBase, credit_base: creditBase,
      orig_currency: lineCur, orig_amount: origAmt, fx_rate_at_txn: lineRate,
      memo: String(ln.memo || description || '').trim().slice(0, 300),
    });
  }

  if (totalDebit <= 0 || Math.abs(totalDebit - totalCredit) > 0.01) {
    throw httpError(400, `القيد المحاسبي غير متوازن — إجمالي المدين (${totalDebit}) لا يساوي إجمالي الدائن (${totalCredit})`);
  }

  const balancedTotal = totalDebit;
  const entryId = uid(), entryNo = genCode('JE'), t = nowIso();
  const dt = String(entryDate || adenDateStr(0)).trim().slice(0, 10);

  await db.run(
    `INSERT INTO journal_entries (
      id,entry_no,branch_id,entry_date,source_ref,reference_type,reference_id,status,
      currency,fx_rate_at_txn,base_currency,total_debit_base,total_credit_base,
      description,created_by,created_by_name,approved_by,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,'posted',?,?,?,?,?,?,?,?,?,?,?)`,
    [
      entryId, entryNo, branchId, dt, cleanRef, String(referenceType || 'manual'), String(referenceId || ''),
      origCur, rate, cfg.baseCurrency, balancedTotal, balancedTotal,
      String(description || '').trim().slice(0, 400),
      actor ? actor.id : 'system', actor ? actor.name : 'system', actor ? actor.id : 'system', t, t,
    ]
  );

  for (const l of prepared) {
    await db.run(
      'INSERT INTO journal_lines (id,entry_id,account_code,branch_id,debit_base,credit_base,orig_currency,orig_amount,fx_rate_at_txn,memo,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [uid(), entryId, l.account_code, branchId, l.debit_base, l.credit_base, l.orig_currency, l.orig_amount, l.fx_rate_at_txn, l.memo, t]
    );
  }

  return getJournalDetails(entryId);
}

async function voidJournalEntry({ entryId, reason = '', actor }) {
  const details = await getJournalDetails(entryId);
  if (!details) throw httpError(404, 'القيد المحاسبي غير موجود');
  if (details.entry.status !== 'posted') throw httpError(400, 'تم عكس/إلغاء هذا القيد مسبقاً');

  const revLines = details.lines.map((l) => ({
    account_code: l.account_code,
    debit_base: l.credit_base,
    credit_base: l.debit_base,
    currency: l.orig_currency,
    orig_amount: l.orig_amount,
    fx_rate_at_txn: l.fx_rate_at_txn,
    memo: `عكس قيد ${details.entry.entry_no}`,
  }));

  const reversal = await postJournalEntry({
    branchId: details.entry.branch_id,
    sourceRef: `void_je:${details.entry.id}`,
    referenceType: 'journal_void',
    referenceId: details.entry.id,
    currency: details.entry.currency,
    fxRate: details.entry.fx_rate_at_txn,
    description: `قيد عكسي لإلغاء ${details.entry.entry_no}` + (reason ? ` — ${reason}` : ''),
    lines: revLines,
    actor,
  });

  await db.run("UPDATE journal_entries SET status='voided', updated_at=? WHERE id=?", [nowIso(), details.entry.id]);
  return { voided_entry_id: details.entry.id, reversal };
}

async function getTrialBalance({ branchId = null, dateFrom = '', dateTo = '' }) {
  const cleanRows = await db.all(
    `SELECT a.code, a.name, a.account_type, a.normal_side,
            COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.debit_base ELSE 0 END), 0) AS total_debit_base,
            COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.credit_base ELSE 0 END), 0) AS total_credit_base
     FROM accounts a
     LEFT JOIN journal_lines jl ON jl.account_code=a.code ${branchId ? 'AND jl.branch_id=?' : ''}
     LEFT JOIN journal_entries je ON je.id=jl.entry_id AND je.status='posted' ${dateFrom ? 'AND je.entry_date >= ?' : ''} ${dateTo ? 'AND je.entry_date <= ?' : ''}
     GROUP BY a.code, a.name, a.account_type, a.normal_side
     ORDER BY a.code ASC`,
    [...(branchId ? [branchId] : []), ...(dateFrom ? [String(dateFrom).slice(0, 10)] : []), ...(dateTo ? [String(dateTo).slice(0, 10)] : [])]
  );

  const cfg = await getCurrencyConfig(db);
  let sumDebit = 0, sumCredit = 0;
  const accounts = cleanRows.map((r) => {
    const d = roundMoney(Number(r.total_debit_base) || 0);
    const c = roundMoney(Number(r.total_credit_base) || 0);
    sumDebit = roundMoney(sumDebit + d);
    sumCredit = roundMoney(sumCredit + c);
    const net = r.normal_side === 'debit' ? roundMoney(d - c) : roundMoney(c - d);
    return { ...r, total_debit_base: d, total_credit_base: c, net_balance_base: net };
  });

  return {
    base_currency: cfg.baseCurrency,
    total_debit_base: sumDebit,
    total_credit_base: sumCredit,
    is_balanced: Math.abs(sumDebit - sumCredit) <= 0.01,
    accounts,
  };
}

module.exports = { paymentMethodToAccount, getJournalDetails, postJournalEntry, voidJournalEntry, getTrialBalance };
