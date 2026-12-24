'use strict';
const db = require('../../db/client');
const { adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { roundMoney } = require('../../shared/validators');
function bucketKey(rawDate, g) {
  // v6.10.6: timestamps are UTC; bucket by Aden day (UTC+3). Plain dates stay as-is.
  const raw = String(rawDate || '');
  let d = raw.slice(0, 10);
  if (/T\d{2}:\d{2}/.test(raw)) { const t = Date.parse(raw); if (!Number.isNaN(t)) d = new Date(t + 3 * 3600000).toISOString().slice(0, 10); }
  return !d ? '' : (g === 'monthly' ? d.slice(0, 7) : d);
}
function zeroFillPeriods(map, g, fromDt, toDt) {
  const start = g === 'monthly' ? fromDt.slice(0, 7) + '-01' : fromDt;
  const end = g === 'monthly' ? toDt.slice(0, 7) + '-01' : toDt;
  let cur = Date.parse(start + 'T00:00:00Z'); const last = Date.parse(end + 'T00:00:00Z');
  let guard = 0;
  while (cur <= last && guard++ < 400) {
    const iso = new Date(cur).toISOString().slice(0, 10);
    const key = g === 'monthly' ? iso.slice(0, 7) : iso;
    if (!map.has(key)) map.set(key, emptyBucket(key));
    const d = new Date(cur); if (g === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1); else d.setUTCDate(d.getUTCDate() + 1); cur = d.getTime();
  }
}
function emptyBucket(period) { return { period, sales_count: 0, sales_revenue_base: 0, returns_base: 0, net_sales_base: 0, repairs_count: 0, repairs_revenue_base: 0, total_revenue_base: 0, cogs_base: 0, gross_profit_base: 0, expenses_base: 0, payroll_base: 0, net_profit_base: 0, margin_pct: 0 }; }
async function computeProfitSeries({ branchId = null, granularity = 'daily', periodFrom = '', periodTo = '' }) {
  const g = granularity === 'monthly' ? 'monthly' : 'daily', fromDt = String(periodFrom || adenDateStr(g === 'monthly' ? -180 : -30)).slice(0, 10), toDt = String(periodTo || adenDateStr(0)).slice(0, 10);
  const fromIso = fromDt + 'T00:00:00.000Z', toIso = toDt + 'T23:59:59.999Z', cfg = await getCurrencyConfig(db), bCond = branchId ? 'branch_id=?' : '1=1', bParam = branchId ? [branchId] : [];
  const [sales, cogsRows, returns, repairs, repairCogs, expenses, payrolls] = await Promise.all([
    db.all(`SELECT created_at, base_total_amount FROM sales_invoices WHERE ${bCond} AND status<>'voided' AND created_at>=? AND created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT inv.created_at, ((si.qty - si.returned_qty) * si.unit_cost_base) AS cogs FROM sales_items si JOIN sales_invoices inv ON inv.id=si.sale_id WHERE ${branchId ? 'inv.branch_id=?' : '1=1'} AND inv.status<>'voided' AND inv.created_at>=? AND inv.created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT created_at, return_total_base FROM sales_returns WHERE ${bCond} AND created_at>=? AND created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT created_at, total_base FROM repair_tickets WHERE ${bCond} AND status IN ('delivered','ready') AND created_at>=? AND created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT rp.created_at, (rp.qty * rp.unit_cost_base) AS cogs FROM repair_parts_used rp JOIN repair_tickets rt ON rt.id=rp.ticket_id WHERE ${branchId ? 'rp.branch_id=?' : '1=1'} AND rp.status='used' AND rt.status IN ('delivered','ready') AND rp.created_at>=? AND rp.created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT expense_date, base_amount FROM expenses WHERE ${bCond} AND status='approved' AND expense_date>=? AND expense_date<=?`, [...bParam, fromDt, toDt]),
    db.all(`SELECT period_month, total_net_base FROM payroll_runs WHERE ${bCond} AND status IN ('approved','paid') AND period_month>=? AND period_month<=?`, [...bParam, fromDt.slice(0, 7), toDt.slice(0, 7)]),
  ]);
  const map = new Map(), ensure = (k) => { if (!map.has(k)) map.set(k, emptyBucket(k)); return map.get(k); };
  for (const r of sales) { const b = ensure(bucketKey(r.created_at, g)); b.sales_count++; b.sales_revenue_base = roundMoney(b.sales_revenue_base + (Number(r.base_total_amount) || 0)); }
  for (const r of cogsRows) { const b = ensure(bucketKey(r.created_at, g)); b.cogs_base = roundMoney(b.cogs_base + (Number(r.cogs) || 0)); }
  for (const r of returns) { const b = ensure(bucketKey(r.created_at, g)); b.returns_base = roundMoney(b.returns_base + (Number(r.return_total_base) || 0)); }
  for (const r of repairs) { const b = ensure(bucketKey(r.created_at, g)); b.repairs_count++; b.repairs_revenue_base = roundMoney(b.repairs_revenue_base + (Number(r.total_base) || 0)); }
  for (const r of repairCogs) { const b = ensure(bucketKey(r.created_at, g)); b.cogs_base = roundMoney(b.cogs_base + (Number(r.cogs) || 0)); }
  for (const r of expenses) { const b = ensure(bucketKey(r.expense_date, g)); b.expenses_base = roundMoney(b.expenses_base + (Number(r.base_amount) || 0)); }
  for (const r of payrolls) { const b = ensure(g === 'monthly' ? String(r.period_month).slice(0, 7) : (String(r.period_month).slice(0, 7) + '-01')); b.payroll_base = roundMoney(b.payroll_base + (Number(r.total_net_base) || 0)); }
  zeroFillPeriods(map, g, fromDt, toDt);
  const rows = Array.from(map.values()).filter((x) => x.period >= (g === 'monthly' ? fromDt.slice(0, 7) : fromDt) && x.period <= (g === 'monthly' ? toDt.slice(0, 7) : toDt)).sort((a, b) => b.period.localeCompare(a.period)), totals = emptyBucket('TOTAL');
  for (const b of rows) {
    b.net_sales_base = roundMoney(Math.max(0, b.sales_revenue_base - b.returns_base)); b.total_revenue_base = roundMoney(b.net_sales_base + b.repairs_revenue_base);
    b.gross_profit_base = roundMoney(b.total_revenue_base - b.cogs_base); b.net_profit_base = roundMoney(b.gross_profit_base - b.expenses_base - b.payroll_base);
    b.margin_pct = b.total_revenue_base > 0 ? roundMoney((b.net_profit_base / b.total_revenue_base) * 100) : 0;
    for (const k of ['sales_count','sales_revenue_base','returns_base','net_sales_base','repairs_count','repairs_revenue_base','total_revenue_base','cogs_base','gross_profit_base','expenses_base','payroll_base','net_profit_base']) totals[k] = roundMoney(totals[k] + b[k]);
  }
  totals.margin_pct = totals.total_revenue_base > 0 ? roundMoney((totals.net_profit_base / totals.total_revenue_base) * 100) : 0;
  return { scope_branch_id: branchId || 'ALL', granularity: g, period_from: fromDt, period_to: toDt, base_currency: cfg.baseCurrency, totals, rows };
}
function profitSeriesToCsv(report) {
  const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const hdr = ['period','sales_count','sales_revenue','returns','repairs_revenue','total_revenue','cogs','gross_profit','expenses','payroll','net_profit','margin_pct','currency'].join(',');
  const mk = (r, lbl) => [lbl || r.period, r.sales_count, r.sales_revenue_base, r.returns_base, r.repairs_revenue_base, r.total_revenue_base, r.cogs_base, r.gross_profit_base, r.expenses_base, r.payroll_base, r.net_profit_base, r.margin_pct, report.base_currency].map(esc).join(',');
  return '\uFEFF' + hdr + '\n' + report.rows.map((r) => mk(r)).join('\n') + '\n' + mk(report.totals, 'TOTAL');
}
async function computeProfitInsights({ branchId = null, granularity = 'daily' } = {}) {
  const g = granularity === 'monthly' ? 'monthly' : 'daily';
  const cur = await computeProfitSeries({ branchId, granularity: g });
  const days = g === 'monthly' ? 180 : 30;
  const prev = await computeProfitSeries({ branchId, granularity: g, periodFrom: adenDateStr(-days * 2), periodTo: adenDateStr(-days - 1) });
  const pct = (a, b) => b ? roundMoney(((a - b) / Math.abs(b)) * 100) : (a ? 100 : 0);
  const sorted = [...cur.rows].sort((a, b) => b.net_profit_base - a.net_profit_base);
  return { granularity: g, base_currency: cur.base_currency, current: cur.totals, previous: prev.totals,
    change_pct: { revenue: pct(cur.totals.total_revenue_base, prev.totals.total_revenue_base), net_profit: pct(cur.totals.net_profit_base, prev.totals.net_profit_base), sales_count: pct(cur.totals.sales_count, prev.totals.sales_count) },
    best_period: sorted[0] || null, worst_period: sorted[sorted.length - 1] || null, rows: cur.rows };
}
module.exports = { bucketKey, computeProfitSeries, profitSeriesToCsv, computeProfitInsights };
