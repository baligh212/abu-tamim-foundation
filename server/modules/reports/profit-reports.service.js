'use strict';
const db = require('../../db/client');
const { adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { roundMoney } = require('../../shared/validators');

function bucketKey(rawDate, granularity) {
  const d = String(rawDate || '').slice(0, 10);
  if (!d) return '';
  return granularity === 'monthly' ? d.slice(0, 7) : d;
}

function emptyBucket(key) {
  return {
    period: key, sales_count: 0, sales_revenue_base: 0, returns_base: 0, net_sales_base: 0,
    repairs_count: 0, repairs_revenue_base: 0, total_revenue_base: 0, cogs_base: 0,
    gross_profit_base: 0, expenses_base: 0, payroll_base: 0, net_profit_base: 0, margin_pct: 0,
  };
}

async function computeProfitSeries({ branchId = null, granularity = 'daily', periodFrom = '', periodTo = '' }) {
  const gran = granularity === 'monthly' ? 'monthly' : 'daily';
  const defaultDays = gran === 'monthly' ? -180 : -30;
  const fromDt = String(periodFrom || adenDateStr(defaultDays)).slice(0, 10);
  const toDt = String(periodTo || adenDateStr(0)).slice(0, 10);
  const fromIso = fromDt + 'T00:00:00.000Z', toIso = toDt + 'T23:59:59.999Z';
  const cfg = await getCurrencyConfig(db);
  const bCond = branchId ? 'branch_id=?' : '1=1';
  const bParam = branchId ? [branchId] : [];

  const [sales, cogsRows, returns, repairs, repairCogs, expenses, payrolls] = await Promise.all([
    db.all(`SELECT created_at, base_total_amount FROM sales_invoices WHERE ${bCond} AND status<>'voided' AND created_at>=? AND created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT inv.created_at, ((si.qty - si.returned_qty) * si.unit_cost_base) AS cogs FROM sales_items si JOIN sales_invoices inv ON inv.id=si.sale_id WHERE ${branchId ? 'inv.branch_id=?' : '1=1'} AND inv.status<>'voided' AND inv.created_at>=? AND inv.created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT created_at, return_total_base FROM sales_returns WHERE ${bCond} AND created_at>=? AND created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT created_at, total_base FROM repair_tickets WHERE ${bCond} AND status IN ('delivered','ready') AND created_at>=? AND created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT rp.created_at, (rp.qty * rp.unit_cost_base) AS cogs FROM repair_parts_used rp JOIN repair_tickets rt ON rt.id=rp.ticket_id WHERE ${branchId ? 'rp.branch_id=?' : '1=1'} AND rp.status='used' AND rt.status IN ('delivered','ready') AND rp.created_at>=? AND rp.created_at<=?`, [...bParam, fromIso, toIso]),
    db.all(`SELECT expense_date, base_amount FROM expenses WHERE ${bCond} AND status='approved' AND expense_date>=? AND expense_date<=?`, [...bParam, fromDt, toDt]),
    db.all(`SELECT period_month, total_net_base FROM payroll_runs WHERE ${bCond} AND status IN ('approved','paid') AND period_month>=? AND period_month<=?`, [...bParam, fromDt.slice(0, 7), toDt.slice(0, 7)]),
  ]);

  const map = new Map();
  const ensure = (k) => { if (!map.has(k)) map.set(k, emptyBucket(k)); return map.get(k); };

  for (const r of sales) { const b = ensure(bucketKey(r.created_at, gran)); b.sales_count++; b.sales_revenue_base = roundMoney(b.sales_revenue_base + (Number(r.base_total_amount) || 0)); }
  for (const r of cogsRows) { const b = ensure(bucketKey(r.created_at, gran)); b.cogs_base = roundMoney(b.cogs_base + (Number(r.cogs) || 0)); }
  for (const r of returns) { const b = ensure(bucketKey(r.created_at, gran)); b.returns_base = roundMoney(b.returns_base + (Number(r.return_total_base) || 0)); }
  for (const r of repairs) { const b = ensure(bucketKey(r.created_at, gran)); b.repairs_count++; b.repairs_revenue_base = roundMoney(b.repairs_revenue_base + (Number(r.total_base) || 0)); }
  for (const r of repairCogs) { const b = ensure(bucketKey(r.created_at, gran)); b.cogs_base = roundMoney(b.cogs_base + (Number(r.cogs) || 0)); }
  for (const r of expenses) { const b = ensure(bucketKey(r.expense_date, gran)); b.expenses_base = roundMoney(b.expenses_base + (Number(r.base_amount) || 0)); }
  for (const r of payrolls) {
    const pk = gran === 'monthly' ? String(r.period_month).slice(0, 7) : (String(r.period_month).slice(0, 7) + '-01');
    const b = ensure(pk);
    b.payroll_base = roundMoney(b.payroll_base + (Number(r.total_net_base) || 0));
  }

  const rows = Array.from(map.values()).filter((x) => x.period).sort((a, b) => b.period.localeCompare(a.period));
  const totals = emptyBucket('TOTAL');
  for (const b of rows) {
    b.net_sales_base = roundMoney(Math.max(0, b.sales_revenue_base - b.returns_base));
    b.total_revenue_base = roundMoney(b.net_sales_base + b.repairs_revenue_base);
    b.gross_profit_base = roundMoney(b.total_revenue_base - b.cogs_base);
    b.net_profit_base = roundMoney(b.gross_profit_base - b.expenses_base - b.payroll_base);
    b.margin_pct = b.total_revenue_base > 0 ? roundMoney((b.net_profit_base / b.total_revenue_base) * 100) : 0;

    totals.sales_count += b.sales_count;
    totals.sales_revenue_base = roundMoney(totals.sales_revenue_base + b.sales_revenue_base);
    totals.returns_base = roundMoney(totals.returns_base + b.returns_base);
    totals.net_sales_base = roundMoney(totals.net_sales_base + b.net_sales_base);
    totals.repairs_count += b.repairs_count;
    totals.repairs_revenue_base = roundMoney(totals.repairs_revenue_base + b.repairs_revenue_base);
    totals.total_revenue_base = roundMoney(totals.total_revenue_base + b.total_revenue_base);
    totals.cogs_base = roundMoney(totals.cogs_base + b.cogs_base);
    totals.gross_profit_base = roundMoney(totals.gross_profit_base + b.gross_profit_base);
    totals.expenses_base = roundMoney(totals.expenses_base + b.expenses_base);
    totals.payroll_base = roundMoney(totals.payroll_base + b.payroll_base);
    totals.net_profit_base = roundMoney(totals.net_profit_base + b.net_profit_base);
  }
  totals.margin_pct = totals.total_revenue_base > 0 ? roundMoney((totals.net_profit_base / totals.total_revenue_base) * 100) : 0;
  return { scope_branch_id: branchId || 'ALL', granularity: gran, period_from: fromDt, period_to: toDt, base_currency: cfg.baseCurrency, totals, rows };
}

function profitSeriesToCsv(report) {
  const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const hdr = ['period', 'sales_count', 'sales_revenue', 'returns', 'repairs_revenue', 'total_revenue', 'cogs', 'gross_profit', 'expenses', 'payroll', 'net_profit', 'margin_pct', 'currency'].join(',');
  const lines = report.rows.map((r) => [r.period, r.sales_count, r.sales_revenue_base, r.returns_base, r.repairs_revenue_base, r.total_revenue_base, r.cogs_base, r.gross_profit_base, r.expenses_base, r.payroll_base, r.net_profit_base, r.margin_pct, report.base_currency].map(esc).join(','));
  const t = report.totals;
  lines.push(['TOTAL', t.sales_count, t.sales_revenue_base, t.returns_base, t.repairs_revenue_base, t.total_revenue_base, t.cogs_base, t.gross_profit_base, t.expenses_base, t.payroll_base, t.net_profit_base, t.margin_pct, report.base_currency].map(esc).join(','));
  return '\uFEFF' + hdr + '\n' + lines.join('\n');
}

module.exports = { computeProfitSeries, profitSeriesToCsv };
