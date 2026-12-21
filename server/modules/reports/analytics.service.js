'use strict';
const db = require('../../db/client');
const { adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { roundMoney } = require('../../shared/validators');
async function computeAdvancedAnalytics({ branchId = null, days = 30 }) {
  const span = Math.max(7, Math.min(365, Math.trunc(Number(days) || 30))), fromIso = adenDateStr(-span) + 'T00:00:00.000Z', cfg = await getCurrencyConfig(db);
  const bInv = branchId ? 'inv.branch_id=?' : '1=1', bStk = branchId ? 'bs.branch_id=?' : '1=1', bRep = branchId ? 'branch_id=?' : '1=1', bP = branchId ? [branchId] : [];
  const [topProducts, byBrand, byCategory, slowStock, deliveredRepairs] = await Promise.all([
    db.all(`SELECT p.id, p.sku, p.name, p.brand, SUM(si.qty - si.returned_qty) AS units_sold, ROUND(SUM(si.base_line_total), 2) AS revenue_base, ROUND(SUM(si.base_line_total - ((si.qty - si.returned_qty) * si.unit_cost_base)), 2) AS profit_base FROM sales_items si JOIN sales_invoices inv ON inv.id=si.sale_id JOIN products p ON p.id=si.product_id WHERE ${bInv} AND inv.status<>'voided' AND inv.created_at>=? GROUP BY p.id, p.sku, p.name, p.brand ORDER BY revenue_base DESC LIMIT 10`, [...bP, fromIso]),
    db.all(`SELECT COALESCE(NULLIF(TRIM(p.brand),''),'غير مصنّف') AS brand, SUM(si.qty - si.returned_qty) AS units_sold, ROUND(SUM(si.base_line_total), 2) AS revenue_base, ROUND(SUM(si.base_line_total - ((si.qty - si.returned_qty) * si.unit_cost_base)), 2) AS profit_base FROM sales_items si JOIN sales_invoices inv ON inv.id=si.sale_id JOIN products p ON p.id=si.product_id WHERE ${bInv} AND inv.status<>'voided' AND inv.created_at>=? GROUP BY brand ORDER BY profit_base DESC LIMIT 10`, [...bP, fromIso]),
    db.all(`SELECT c.name AS category_name, SUM(si.qty - si.returned_qty) AS units_sold, ROUND(SUM(si.base_line_total), 2) AS revenue_base, ROUND(SUM(si.base_line_total - ((si.qty - si.returned_qty) * si.unit_cost_base)), 2) AS profit_base FROM sales_items si JOIN sales_invoices inv ON inv.id=si.sale_id JOIN products p ON p.id=si.product_id JOIN categories c ON c.id=p.category_id WHERE ${bInv} AND inv.status<>'voided' AND inv.created_at>=? GROUP BY c.name ORDER BY profit_base DESC LIMIT 10`, [...bP, fromIso]),
    db.all(`SELECT p.id, p.sku, p.name, bs.branch_id, bs.qty_on_hand, ROUND(bs.qty_on_hand * bs.avg_cost_base, 2) AS tied_value_base FROM branch_stock bs JOIN products p ON p.id=bs.product_id WHERE ${bStk} AND bs.qty_on_hand > 0 AND p.id NOT IN (SELECT si.product_id FROM sales_items si JOIN sales_invoices inv ON inv.id=si.sale_id WHERE ${bInv} AND inv.status<>'voided' AND inv.created_at>=?) ORDER BY tied_value_base DESC LIMIT 15`, [...bP, ...bP, fromIso]),
    db.all(`SELECT created_at, ready_at, delivered_at FROM repair_tickets WHERE ${bRep} AND status IN ('ready','delivered') AND created_at>=? LIMIT 200`, [...bP, fromIso]),
  ]);
  let totalHours = 0, timedCnt = 0;
  for (const r of deliveredRepairs) { const st = Date.parse(r.created_at || ''), en = Date.parse(r.ready_at || r.delivered_at || ''); if (Number.isFinite(st) && Number.isFinite(en) && en >= st) { totalHours += (en - st) / 3600000; timedCnt++; } }
  return { scope_branch_id: branchId || 'ALL', base_currency: cfg.baseCurrency, days: span, avg_repair_turnaround_hours: timedCnt > 0 ? roundMoney(totalHours / timedCnt) : 0, completed_repairs_measured: timedCnt, top_products: topProducts, by_brand: byBrand, by_category: byCategory, slow_moving_stock: slowStock };
}
module.exports = { computeAdvancedAnalytics };
