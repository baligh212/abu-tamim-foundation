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
  const b = body || {}, t = nowIso(), cur = await getAlertRules(branchId);
  const low = b.low_stock_threshold_default !== undefined ? Math.max(0, Math.trunc(Number(b.low_stock_threshold_default) || 0)) : Number(cur.low_stock_threshold_default);
  const upDays = b.installment_upcoming_days !== undefined ? Math.max(1, Math.min(90, Math.trunc(Number(b.installment_upcoming_days) || 7))) : Number(cur.installment_upcoming_days);
  const abDays = b.abandoned_days !== undefined ? Math.max(7, Math.min(365, Math.trunc(Number(b.abandoned_days) || 60))) : Number(cur.abandoned_days);
  const shiftFlag = b.notify_on_shift_variance !== undefined ? (b.notify_on_shift_variance ? 1 : 0) : Number(cur.notify_on_shift_variance);
  await db.run('INSERT INTO app_alert_rules (branch_id,low_stock_threshold_default,installment_upcoming_days,abandoned_days,notify_on_shift_variance,updated_by,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (branch_id) DO UPDATE SET low_stock_threshold_default=excluded.low_stock_threshold_default, installment_upcoming_days=excluded.installment_upcoming_days, abandoned_days=excluded.abandoned_days, notify_on_shift_variance=excluded.notify_on_shift_variance, updated_by=excluded.updated_by, updated_at=excluded.updated_at', [branchId, low, upDays, abDays, shiftFlag, actor ? actor.username : 'system', t]);
  return getAlertRules(branchId);
}
function diffDays(fromDate, toDate) { return Math.max(0, Math.round((Date.parse(String(toDate).slice(0, 10) + 'T00:00:00Z') - Date.parse(String(fromDate).slice(0, 10) + 'T00:00:00Z')) / 86400000)); }
async function getAlertsSummary({ branchId = null }) {
  const cfg = await getCurrencyConfig(db), rules = await getAlertRules(branchId || 'abutamim');
  const today = adenDateStr(0), upcomingDt = adenDateStr(Number(rules.installment_upcoming_days) || 7);
  const [lowStock, outOfStock, overdueInst, upcomingInst, pendingExp, pendingQuotes, inTransit, abandoned, unreadInApp] = await Promise.all([
    db.all(`SELECT bs.branch_id, b.name AS branch_name, p.id AS product_id, p.sku, p.name AS product_name, bs.qty_on_hand, bs.reorder_level FROM branch_stock bs JOIN products p ON p.id=bs.product_id JOIN branches b ON b.id=bs.branch_id WHERE p.active=1 AND ${branchId ? 'bs.branch_id=? AND' : ''} bs.qty_on_hand > 0 AND bs.qty_on_hand <= CASE WHEN bs.reorder_level > 0 THEN bs.reorder_level ELSE ? END ORDER BY bs.qty_on_hand ASC LIMIT 30`, branchId ? [branchId, Number(rules.low_stock_threshold_default)] : [Number(rules.low_stock_threshold_default)]),
    db.all(`SELECT bs.branch_id, b.name AS branch_name, p.id AS product_id, p.sku, p.name AS product_name, bs.qty_on_hand, bs.reorder_level FROM branch_stock bs JOIN products p ON p.id=bs.product_id JOIN branches b ON b.id=bs.branch_id WHERE p.active=1 AND ${branchId ? 'bs.branch_id=? AND' : ''} bs.qty_on_hand <= 0 ORDER BY p.name ASC LIMIT 30`, branchId ? [branchId] : []),
    db.all(`SELECT ip.id AS plan_id, ip.plan_no, ip.branch_id, b.name AS branch_name, c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, s.installment_no, s.due_date, (s.due_amount_base - s.paid_amount_base) AS due_rem FROM installment_schedules s JOIN installment_plans ip ON ip.id=s.plan_id JOIN customers c ON c.id=ip.customer_id JOIN branches b ON b.id=ip.branch_id WHERE ${branchId ? 'ip.branch_id=? AND' : ''} s.status IN ('pending','partial','overdue') AND s.due_date < ? ORDER BY s.due_date ASC LIMIT 30`, [...(branchId ? [branchId] : []), today]),
    db.all(`SELECT ip.id AS plan_id, ip.plan_no, ip.branch_id, b.name AS branch_name, c.id AS customer_id, c.name AS customer_name, c.phone AS customer_phone, s.installment_no, s.due_date, (s.due_amount_base - s.paid_amount_base) AS due_rem FROM installment_schedules s JOIN installment_plans ip ON ip.id=s.plan_id JOIN customers c ON c.id=ip.customer_id JOIN branches b ON b.id=ip.branch_id WHERE ${branchId ? 'ip.branch_id=? AND' : ''} s.status IN ('pending','partial') AND s.due_date >= ? AND s.due_date <= ? ORDER BY s.due_date ASC LIMIT 20`, [...(branchId ? [branchId] : []), today, upcomingDt]),
    db.all(`SELECT id, expense_no, branch_id, category, base_amount, description, created_at FROM expenses WHERE ${branchId ? 'branch_id=? AND' : ''} status='pending_approval' ORDER BY created_at ASC LIMIT 20`, branchId ? [branchId] : []),
    db.all(`SELECT q.quote_no, q.branch_id, q.base_total_amount, rt.ticket_no, rt.customer_name FROM repair_quotes q JOIN repair_tickets rt ON rt.id=q.ticket_id WHERE ${branchId ? 'q.branch_id=? AND' : ''} q.status='pending' ORDER BY q.created_at ASC LIMIT 20`, branchId ? [branchId] : []),
    db.all(`SELECT id, transfer_no, from_branch_id, to_branch_id, created_at FROM stock_transfers WHERE status='in_transit' ${branchId ? 'AND (from_branch_id=? OR to_branch_id=?)' : ''} ORDER BY created_at ASC LIMIT 20`, branchId ? [branchId, branchId] : []),
    listAbandonedCandidates({ branchId, daysOverride: Number(rules.abandoned_days) || 60 }),
    db.all(`SELECT * FROM in_app_notifications WHERE is_read=0 ${branchId ? "AND (branch_id='' OR branch_id=?)" : ''} ORDER BY created_at DESC LIMIT 20`, branchId ? [branchId] : []),
  ]);
  const enrichInst = (arr, isOver) => arr.map((x) => {
    const rem = roundMoney(x.due_rem);
    const msg = renderTemplate('installment_reminder', { customer_name: x.customer_name, ref_no: `${x.plan_no} (#${x.installment_no})`, amount: rem, currency: cfg.baseCurrency, due_date: x.due_date, branch_name: x.branch_name });
    return { ...x, due_rem: rem, ...(isOver ? { days_overdue: diffDays(x.due_date, today) } : {}), whatsapp_url: buildWaLink(x.customer_phone, msg) };
  });
  const overdueEnriched = enrichInst(overdueInst, true), upcomingEnriched = enrichInst(upcomingInst, false);
  const totalCount = outOfStock.length + lowStock.length + overdueEnriched.length + upcomingEnriched.length + pendingExp.length + pendingQuotes.length + inTransit.length + abandoned.count + unreadInApp.length; // v6.10.6: upcoming installments counted
  return { scope_branch_id: branchId || 'ALL', base_currency: cfg.baseCurrency, today, rules, total_count: totalCount, critical_count: outOfStock.length + overdueEnriched.length, out_of_stock: outOfStock, low_stock: lowStock, overdue_installments: overdueEnriched, upcoming_installments: upcomingEnriched, pending_expenses: pendingExp, pending_quotes: pendingQuotes, transfers_in_transit: inTransit, abandoned_candidates: abandoned.candidates || [], in_app_notifications: unreadInApp };
}
async function dispatchCriticalAlerts({ branchId = null, actor = null } = {}) {
  const s = await getAlertsSummary({ branchId });
  const items = [];
  for (const x of s.out_of_stock) items.push({ branch_id: x.branch_id, severity: 'critical', event_type: 'stock_out', title: `نفد المخزون: ${x.product_name}`, body: `${x.branch_name} — ${x.sku || ''}`, entity_type: 'product', entity_id: String(x.product_id) });
  for (const x of s.low_stock) items.push({ branch_id: x.branch_id, severity: 'medium', event_type: 'stock_low', title: `مخزون منخفض: ${x.product_name}`, body: `${x.branch_name} — المتبقي ${x.qty_on_hand}`, entity_type: 'product', entity_id: String(x.product_id) });
  for (const x of s.overdue_installments) items.push({ branch_id: x.branch_id, severity: 'critical', event_type: 'installment_overdue', title: `قسط متأخر: ${x.customer_name}`, body: `${x.plan_no} — مستحق ${x.due_date} — المتبقي ${x.due_rem} ${s.base_currency}`, entity_type: 'installment_plan', entity_id: String(x.plan_id) });
  let created = 0, skipped = 0;
  const since = new Date(Date.now() - 86400000).toISOString();
  for (const it of items.slice(0, 100)) {
    const dup = await db.get('SELECT id FROM in_app_notifications WHERE branch_id=? AND event_type=? AND entity_type=? AND entity_id=? AND created_at>=? LIMIT 1', [it.branch_id, it.event_type, it.entity_type, it.entity_id, since]);
    if (dup) { skipped++; continue; }
    await db.run('INSERT INTO in_app_notifications (id,branch_id,target_role,target_user_id,severity,event_type,title,body,entity_type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)',
      [require('../../shared/crypto').uid(), it.branch_id, 'branch_manager', '', it.severity, it.event_type, it.title.slice(0,180), it.body.slice(0,500), it.entity_type, it.entity_id, nowIso()]);
    created++;
  }
  return { created, skipped_duplicates: skipped, candidates: items.length, critical_count: s.critical_count, total_count: s.total_count };
}
module.exports = { getAlertRules, updateAlertRules, getAlertsSummary, dispatchCriticalAlerts };
