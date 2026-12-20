'use strict';
const db = require('../../db/client');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');
const { genCode } = require('../pos/pos.service');
const { listAbandonedCandidates } = require('../repairs/quotes-abandoned.service');

async function computeBranchReconciliation({ branchId, periodFrom = '', periodTo = '' }) {
  const fromDt = String(periodFrom || adenDateStr(-30)).slice(0, 10);
  const toDt = String(periodTo || adenDateStr(0)).slice(0, 10);
  const fromIso = fromDt + 'T00:00:00.000Z';
  const toIso = toDt + 'T23:59:59.999Z';
  const cfg = await getCurrencyConfig(db);

  const bCond = branchId ? 'branch_id=?' : '1=1';
  const bParam = branchId ? [branchId] : [];

  const [
    salesRow, cogsSalesRow, returnsRow, repairsRevRow, repairPartsCogsRow,
    expensesRow, payrollRow, invValRow, shiftVarRow, inTransitRow,
    custBalRow, debtRecRow, supBalRow, debtPayRow,
  ] = await Promise.all([
    db.get(`SELECT COUNT(*) AS cnt, COALESCE(SUM(base_total_amount),0) AS rev, COALESCE(SUM(paid_base_amount),0) AS paid, COALESCE(SUM(due_base_amount),0) AS due FROM sales_invoices WHERE ${bCond} AND status<>'voided' AND created_at>=? AND created_at<=?`, [...bParam, fromIso, toIso]),
    db.get(`SELECT COALESCE(SUM((si.qty - si.returned_qty) * si.unit_cost_base),0) AS cogs FROM sales_items si JOIN sales_invoices inv ON inv.id=si.sale_id WHERE ${branchId ? 'inv.branch_id=?' : '1=1'} AND inv.status<>'voided' AND inv.created_at>=? AND inv.created_at<=?`, [...bParam, fromIso, toIso]),
    db.get(`SELECT COALESCE(SUM(return_total_base),0) AS ret FROM sales_returns WHERE ${bCond} AND created_at>=? AND created_at<=?`, [...bParam, fromIso, toIso]),
    db.get(`SELECT COUNT(*) AS cnt, COALESCE(SUM(total_base),0) AS rev, COALESCE(SUM(paid_base),0) AS paid FROM repair_tickets WHERE ${bCond} AND status IN ('delivered','ready') AND created_at>=? AND created_at<=?`, [...bParam, fromIso, toIso]),
    db.get(`SELECT COALESCE(SUM(rp.qty * rp.unit_cost_base),0) AS cogs FROM repair_parts_used rp JOIN repair_tickets rt ON rt.id=rp.ticket_id WHERE ${branchId ? 'rp.branch_id=?' : '1=1'} AND rp.status='used' AND rt.status IN ('delivered','ready') AND rp.created_at>=? AND rp.created_at<=?`, [...bParam, fromIso, toIso]),
    db.get(`SELECT COUNT(*) AS cnt, COALESCE(SUM(base_amount),0) AS exp FROM expenses WHERE ${bCond} AND status='approved' AND expense_date>=? AND expense_date<=?`, [...bParam, fromDt, toDt]),
    db.get(`SELECT COALESCE(SUM(total_net_base),0) AS pay FROM payroll_runs WHERE ${bCond} AND status IN ('approved','paid') AND period_month>=? AND period_month<=?`, [...bParam, fromDt.slice(0, 7), toDt.slice(0, 7)]),
    db.get(`SELECT COALESCE(SUM(qty_on_hand * avg_cost_base),0) AS val, COALESCE(SUM(qty_on_hand),0) AS units FROM branch_stock WHERE ${bCond}`, bParam),
    db.get(`SELECT COALESCE(SUM(variance_base),0) AS v, COUNT(*) AS cnt FROM pos_shifts WHERE ${bCond} AND status='closed' AND closed_at>=? AND closed_at<=?`, [...bParam, fromIso, toIso]),
    db.get(`SELECT COUNT(*) AS cnt FROM stock_transfers WHERE status='in_transit' ${branchId ? 'AND (from_branch_id=? OR to_branch_id=?)' : ''}`, branchId ? [branchId, branchId] : []),
    db.get(`SELECT COALESCE(SUM(balance_base),0) AS bal FROM customers WHERE ${bCond} AND balance_base>0`, bParam),
    db.get(`SELECT COALESCE(SUM(remaining_base),0) AS bal FROM debt_accounts WHERE ${bCond} AND debt_type='receivable' AND status IN ('open','partial')`, bParam),
    branchId
      ? db.get("SELECT COALESCE(SUM(base_total_amount - base_paid_amount),0) AS bal FROM purchase_invoices WHERE branch_id=? AND status='posted' AND base_total_amount > base_paid_amount", [branchId])
      : db.get('SELECT COALESCE(SUM(balance_base),0) AS bal FROM suppliers WHERE balance_base>0'),
    db.get(`SELECT COALESCE(SUM(remaining_base),0) AS bal FROM debt_accounts WHERE ${bCond} AND debt_type='payable' AND status IN ('open','partial')`, bParam),
  ]);

  const salesRev = roundMoney(Number(salesRow && salesRow.rev) || 0);
  const returnsBase = roundMoney(Number(returnsRow && returnsRow.ret) || 0);
  const netSalesRev = roundMoney(Math.max(0, salesRev - returnsBase));
  const repairsRev = roundMoney(Number(repairsRevRow && repairsRevRow.rev) || 0);
  const totalRevenue = roundMoney(netSalesRev + repairsRev);
  const cogsBase = roundMoney((Number(cogsSalesRow && cogsSalesRow.cogs) || 0) + (Number(repairPartsCogsRow && repairPartsCogsRow.cogs) || 0));
  const grossProfit = roundMoney(totalRevenue - cogsBase);
  const expensesBase = roundMoney(Number(expensesRow && expensesRow.exp) || 0);
  const payrollBase = roundMoney(Number(payrollRow && payrollRow.pay) || 0);
  const netProfit = roundMoney(grossProfit - expensesBase - payrollBase);
  const invValue = roundMoney(Number(invValRow && invValRow.val) || 0);
  const shiftVariance = roundMoney(Number(shiftVarRow && shiftVarRow.v) || 0);
  const inTransitCount = Number(inTransitRow && inTransitRow.cnt) || 0;
  const receivables = roundMoney((Number(custBalRow && custBalRow.bal) || 0) + (Number(debtRecRow && debtRecRow.bal) || 0));
  const payables = roundMoney((Number(supBalRow && supBalRow.bal) || 0) + (Number(debtPayRow && debtPayRow.bal) || 0));

  return {
    branch_id: branchId || 'ALL',
    period_from: fromDt,
    period_to: toDt,
    base_currency: cfg.baseCurrency,
    sales_count: Number(salesRow && salesRow.cnt) || 0,
    sales_revenue_base: salesRev,
    returns_base: returnsBase,
    net_sales_revenue_base: netSalesRev,
    repairs_count: Number(repairsRevRow && repairsRevRow.cnt) || 0,
    repairs_revenue_base: repairsRev,
    total_revenue_base: totalRevenue,
    cogs_base: cogsBase,
    gross_profit_base: grossProfit,
    gross_margin_pct: totalRevenue > 0 ? roundMoney((grossProfit / totalRevenue) * 100) : 0,
    expenses_count: Number(expensesRow && expensesRow.cnt) || 0,
    expenses_base: expensesBase,
    payroll_base: payrollBase,
    net_profit_base: netProfit,
    net_margin_pct: totalRevenue > 0 ? roundMoney((netProfit / totalRevenue) * 100) : 0,
    inventory_value_base: invValue,
    inventory_units: Number(invValRow && invValRow.units) || 0,
    closed_shifts_count: Number(shiftVarRow && shiftVarRow.cnt) || 0,
    shift_variance_base: shiftVariance,
    transfers_in_transit_count: inTransitCount,
    receivables_base: receivables,
    payables_base: payables,
    has_discrepancy: Math.abs(shiftVariance) > 0.01 || inTransitCount > 0,
  };
}

async function saveBranchReconciliation({ branchId, periodFrom, periodTo, notes = '', actor }) {
  const snap = await computeBranchReconciliation({ branchId, periodFrom, periodTo });
  const id = uid(), reconNo = genCode('REC'), t = nowIso();
  const status = snap.has_discrepancy ? 'discrepancy' : 'reconciled';
  await db.run(
    `INSERT INTO branch_reconciliations (
      id,recon_no,branch_id,period_from,period_to,base_currency,
      sales_revenue_base,repairs_revenue_base,returns_base,cogs_base,expenses_base,payroll_base,
      net_profit_base,inventory_value_base,shift_variance_base,transfers_in_transit_count,
      receivables_base,payables_base,status,notes,reconciled_by,reconciled_at,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id, reconNo, branchId, snap.period_from, snap.period_to, snap.base_currency,
      snap.sales_revenue_base, snap.repairs_revenue_base, snap.returns_base, snap.cogs_base,
      snap.expenses_base, snap.payroll_base, snap.net_profit_base, snap.inventory_value_base,
      snap.shift_variance_base, snap.transfers_in_transit_count, snap.receivables_base, snap.payables_base,
      status, String(notes || '').trim().slice(0, 400), actor.id, t, t,
    ]
  );
  const record = await db.get('SELECT * FROM branch_reconciliations WHERE id=?', [id]);
  return { reconciliation: record, snapshot: snap };
}

async function getBranchesComparison({ periodFrom = '', periodTo = '' }) {
  const branches = await db.all('SELECT id, code, name FROM branches WHERE active=1 ORDER BY code ASC');
  const perBranch = [];
  for (const b of branches) {
    const snap = await computeBranchReconciliation({ branchId: b.id, periodFrom, periodTo });
    perBranch.push({ branch_code: b.code, branch_name: b.name, ...snap });
  }
  const consolidated = await computeBranchReconciliation({ branchId: null, periodFrom, periodTo });
  return { branches: perBranch, consolidated };
}

async function getSmartDashboard({ branchId = null, days = 30 }) {
  const span = Math.max(1, Math.min(365, Math.trunc(Number(days) || 30)));
  const today = adenDateStr(0);
  const fromDt = adenDateStr(-span);

  const [todaySnap, periodSnap, lowStock, overdueInst, pendingQuotes, pendingExp, abandoned, topProducts] = await Promise.all([
    computeBranchReconciliation({ branchId, periodFrom: today, periodTo: today }),
    computeBranchReconciliation({ branchId, periodFrom: fromDt, periodTo: today }),
    db.all(`SELECT bs.branch_id, p.sku, p.name AS product_name, bs.qty_on_hand, bs.reorder_level FROM branch_stock bs JOIN products p ON p.id=bs.product_id WHERE ${branchId ? 'bs.branch_id=? AND' : ''} bs.qty_on_hand <= bs.reorder_level ORDER BY bs.qty_on_hand ASC LIMIT 20`, branchId ? [branchId] : []),
    db.all(`SELECT ip.plan_no, ip.branch_id, c.name AS customer_name, s.installment_no, s.due_date, (s.due_amount_base - s.paid_amount_base) AS due_rem FROM installment_schedules s JOIN installment_plans ip ON ip.id=s.plan_id JOIN customers c ON c.id=ip.customer_id WHERE ${branchId ? 'ip.branch_id=? AND' : ''} s.status IN ('pending','partial','overdue') AND s.due_date < ? ORDER BY s.due_date ASC LIMIT 20`, [...(branchId ? [branchId] : []), today]),
    db.all(`SELECT q.quote_no, q.branch_id, q.base_total_amount, q.valid_until, rt.ticket_no, rt.customer_name FROM repair_quotes q JOIN repair_tickets rt ON rt.id=q.ticket_id WHERE ${branchId ? 'q.branch_id=? AND' : ''} q.status='pending' ORDER BY q.created_at ASC LIMIT 20`, branchId ? [branchId] : []),
    db.all(`SELECT id, expense_no, branch_id, category, base_amount, description FROM expenses WHERE ${branchId ? 'branch_id=? AND' : ''} status='pending_approval' ORDER BY created_at ASC LIMIT 20`, branchId ? [branchId] : []),
    listAbandonedCandidates({ branchId }),
    db.all(`SELECT p.sku, p.name AS product_name, SUM(si.qty - si.returned_qty) AS units_sold, ROUND(SUM(si.base_line_total), 2) AS revenue_base FROM sales_items si JOIN sales_invoices inv ON inv.id=si.sale_id JOIN products p ON p.id=si.product_id WHERE ${branchId ? 'inv.branch_id=? AND' : ''} inv.status<>'voided' AND inv.created_at>=? GROUP BY p.id, p.sku, p.name ORDER BY revenue_base DESC LIMIT 10`, [...(branchId ? [branchId] : []), fromDt + 'T00:00:00.000Z']),
  ]);

  const alerts = [];
  if (Math.abs(periodSnap.shift_variance_base) > 0.01) alerts.push({ severity: 'high', code: 'SHIFT_VARIANCE', message: `يوجد فارق في صناديق الورديات المغلقة بقيمة (${periodSnap.shift_variance_base} ${periodSnap.base_currency})` });
  if (overdueInst.length) alerts.push({ severity: 'high', code: 'OVERDUE_INSTALLMENTS', message: `يوجد ${overdueInst.length} قسط متأخر عن تاريخ الاستحقاق` });
  if (pendingExp.length) alerts.push({ severity: 'medium', code: 'PENDING_EXPENSES', message: `يوجد ${pendingExp.length} مصروف بانتظار اعتماد المشرف/المدير` });
  if (lowStock.length) alerts.push({ severity: 'medium', code: 'LOW_STOCK', message: `يوجد ${lowStock.length} صنف وصل أو انخفض عن حد إعادة الطلب` });
  if (pendingQuotes.length) alerts.push({ severity: 'info', code: 'PENDING_QUOTES', message: `يوجد ${pendingQuotes.length} تسعيرة صيانة بانتظار موافقة العملاء عبر واتساب` });
  if (abandoned.count > 0) alerts.push({ severity: 'info', code: 'ABANDONED_DEVICES', message: `يوجد ${abandoned.count} جهاز جاهز تجاوز مهلة الحفظ (${abandoned.threshold_days} يوماً)` });
  if (periodSnap.transfers_in_transit_count > 0) alerts.push({ severity: 'info', code: 'TRANSFERS_IN_TRANSIT', message: `يوجد ${periodSnap.transfers_in_transit_count} تحويل مخزني قيد النقل بانتظار تأكيد المسح` });

  return {
    scope_branch_id: branchId || 'ALL',
    base_currency: periodSnap.base_currency,
    today: todaySnap,
    period: periodSnap,
    alerts,
    low_stock: lowStock,
    overdue_installments: overdueInst,
    pending_quotes: pendingQuotes,
    pending_expenses: pendingExp,
    abandoned_candidates_count: abandoned.count,
    top_products: topProducts,
  };
}

module.exports = { computeBranchReconciliation, saveBranchReconciliation, getBranchesComparison, getSmartDashboard };
