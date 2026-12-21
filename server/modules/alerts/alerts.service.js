'use strict';
const db = require('../../db/client');
const { nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { roundMoney } = require('../../shared/validators');
const { buildWaLink, renderTemplate } = require('../notifications/whatsapp.service');
const { listAbandonedCandidates } = require('../repairs/quotes-abandoned.service');

async function getAlertRules(branchId) {
  const row = branchId ? await db.get('SELECT * FROM app_alert_rules WHERE branch_id=?', [branchId]) : null;
  return row || { branch_id: branchId || 'ALL', low_stock_threshold_default: 3, installment_upcoming_days: 7, abandoned_days: 60, notify_on_shift_variance: 1 };
}

async function updateAlertRules(branchId, body, actor) {
  const b = body || {}, t = nowIso();
  const cur = await getAlertRules(branchId);
  const low = b.low_stock_threshold_default !== undefined ? Math.max(0, Math.trunc(Number(b.low_stock_threshold_default) || 0)) : Number(cur.low_stock_threshold_default);
  const upDays = b.installment_upcoming_days !== undefined ? Math.max(1, Math.min(90, Math.trunc(Number(b.installment_upcoming_days) || 7))) : Number(cur.installment_upcoming_days);
  const abDays = b.abandoned_days !== undefined ? Math.max(7, Math.min(365, Math.trunc(Number(b.abandoned_days) || 60))) : Number(cur.abandoned_days);
  const shiftFlag = b.notify_on_shift_variance !== undefined ? (b.notify_on_shift_variance ? 1 : 0) : Number(cur.notify_on_shift_variance);
  await db.run(
    'INSERT INTO app_alert_rules (branch_id,low_stock_threshold_default,installment_upcoming_days,abandoned_days,notify_on_shift_variance,updated_by,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (branch_id) DO UPDATE SET low_stock_threshold_default=excluded.low_stock_threshold_default, installment_upcoming_days=excluded.installment_upcoming_days, abandoned_days=excluded.abandoned_days, notify_on_shift_variance=excluded.notify_on_shift_variance, updated_by=excluded.updated_by, updated_at=excluded.updated_at',
    [branchId, low, upDays, abDays, shiftFlag, actor ? actor.username : 'system', t]
  );
  return getAlertRules(branchId);
}

function diffDays(fromDate, toDate) {
  const a = Date.parse(String(fromDate).slice(0, 10) + 'T00:00:00Z');
  const b = Date.parse(String(toDate).slice(0, 10) + 'T00:00:00Z');
  return Math.max(0, Math.round((b - a) / 86400000));
}

async function getAlertsSummary({ branchId = null }) {
  const cfg = await getCurrencyConfig(db);
  const rules = await getAlertRules(branchId || 'abutamim');
  const today = adenDateStr(0);
  const upcomingDt = adenDateStr(Number(rules.installment_upcoming_days) || 7);

  const [lowStock, outOfStock, overdueInst, upcomingInst, pendingExp, pendingQuotes, inTransit, abandoned] = await Promise.all([
    db.all(`SELECT bs.branch_id, b.name AS branch_name, p.id AS product_id, p.sku, p.name AS product_name, bs.qty_on_hand, bs.reorder_level FROM branch_stock bs JOIN products p ON p.id=bs.product_id JOIN branches b ON b.id=bs.branch_id WHERE ${branchId ? 'bs.branch_id=? AND' : ''} bs.qty_on_hand > 0 AND bs.qty_on_hand <= CASE WHEN bs.reorder_level > 0 THEN bs.reorder_level ELSE ? END ORDER BY bs.qty_on_hand ASC LIMIT 30`, branchId ? [branchId, Number(rules.low_stock_threshold_default)] : [Number(rules.low_stock_threshold_default)]),
    db.all(`SELECT bs.branch_id, b.name AS branch_name, p.id AS product_id, p.sku, p.name AS product_name, bs.qty_on_hand, bs.reorder_level FROM branch_stock bs JOIN products p ON p.id=bs.product_id JOIN branches b ON b.id=bs.branch_id WHERE ${branchId ? 'bs.branch_id=? AND' : ''} bs.qty_on_hand <= 0 ORDER BY p.name ASC LIMIT 30`, branchId ? [branchId] : []),
    db.all(`SELECT ip.id AS plan_id, ip.plan_no, ip.branch_id, b.name AS branch_name, c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, s.installment_no, s.due_date, (s.due_amount_base - s.paid_amount_base) AS due_rem FROM installment_schedules s JOIN installment_plans ip ON ip.id=s.plan_id JOIN customers c ON c.id=ip.customer_id JOIN branches b ON b.id=ip.branch_id WHERE ${branchId ? 'ip.branch_id=? AND' : ''} s.status IN ('pending','partial','overdue') AND s.due_date < ? ORDER BY s.due_date ASC LIMIT 30`, [...(branchId ? [branchId] : []), today]),
    db.all(`SELECT ip.id AS plan_id, ip.plan_no, ip.branch_id, b.name AS branch_name, c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, s.installment_no, s.due_date, (s.due_amount_base - s.paid_amount_base) AS due_rem FROM installment_schedules s JOIN installment_plans ip ON ip.id=s.plan_id JOIN customers c ON c.id=ip.customer_id JOIN branches b ON b.id=ip.branch_id WHERE ${branchId ? 'ip.branch_id=? AND' : ''} s.status IN ('pending','partial') AND s.due_date >= ? AND s.due_date <= ? ORDER BY s.due_date ASC LIMIT 20`, [...(branchId ? [branchId] : []), today, upcomingDt]),
    db.all(`SELECT id, expense_no, branch_id, category, base_amount, description, created_at FROM expenses WHERE ${branchId ? 'branch_id=? AND' : ''} status='pending_approval' ORDER BY created_at ASC LIMIT 20`, branchId ? [branchId] : []),
    db.all(`SELECT q.quote_no, q.branch_id, q.base_total_amount, rt.ticket_no, rt.customer_name FROM repair_quotes q JOIN repair_tickets rt ON rt.id=q.ticket_id WHERE ${branchId ? 'q.branch_id=? AND' : ''} q.status='pending' ORDER BY q.created_at ASC LIMIT 20`, branchId ? [branchId] : []),
    db.all(`SELECT id, transfer_no, from_branch_id, to_branch_id, created_at FROM stock_transfers WHERE status='in_transit' ${branchId ? 'AND (from_branch_id=? OR to_branch_id=?)' : ''} ORDER BY created_at ASC LIMIT 20`, branchId ? [branchId, branchId] : []),
    listAbandonedCandidates({ branchId, daysOverride: Number(rules.abandoned_days) || 60 }),
  ]);

  const overdueEnriched = overdueInst.map((x) => {
    const rem = roundMoney(x.due_rem);
    const msg = renderTemplate('installment_reminder', { customer_name: x.customer_name, ref_no: `${x.plan_no} (#${x.installment_no})`, amount: rem, currency: cfg.baseCurrency, due_date: x.due_date, branch_name: x.branch_name });
    return { ...x, due_rem: rem, days_overdue: diffDays(x.due_date, today), whatsapp_url: buildWaLink(x.customer_phone, msg) };
  });
  const upcomingEnriched = upcomingInst.map((x) => {
    const rem = roundMoney(x.due_rem);
    const msg = renderTemplate('installment_reminder', { customer_name: x.customer_name, ref_no: `${x.plan_no} (#${x.installment_no})`, amount: rem, currency: cfg.baseCurrency, due_date: x.due_date, branch_name: x.branch_name });
    return { ...x, due_rem: rem, whatsapp_url: buildWaLink(x.customer_phone, msg) };
  });

  const totalCount = outOfStock.length + lowStock.length + overdueEnriched.length + pendingExp.length + pendingQuotes.length + inTransit.length + abandoned.count;
  return {
    scope_branch_id: branchId || 'ALL',
    base_currency: cfg.baseCurrency,
    today,
    rules,
    total_count: totalCount,
    critical_count: outOfStock.length + overdueEnriched.length,
    out_of_stock: outOfStock,
    low_stock: lowStock,
    overdue_installments: overdueEnriched,
    upcoming_installments: upcomingEnriched,
    pending_expenses: pendingExp,
    pending_quotes: pendingQuotes,
    transfers_in_transit: inTransit,
    abandoned_candidates: abandoned.candidates || [],
  };
}

module.exports = { getAlertRules, updateAlertRules, getAlertsSummary };
