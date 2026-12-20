'use strict';
const db = require('../../db/client');
const { adenDateStr } = require('../../shared/crypto');
const { roundMoney } = require('../../shared/validators');

function computeCustomerTier({ lifetimeSpendBase, balanceBase, creditLimitBase, totalOrders }) {
  if (creditLimitBase > 0 && balanceBase > creditLimitBase) return 'credit_risk';
  if (lifetimeSpendBase >= 5000 || totalOrders >= 5) return 'vip';
  if (totalOrders >= 2) return 'repeat';
  return 'regular';
}

async function buildCustomerProfile360(customerId) {
  const customer = await db.get(
    'SELECT c.*, b.name AS branch_name FROM customers c JOIN branches b ON b.id=c.branch_id WHERE c.id=?',
    [customerId]
  );
  if (!customer) return null;

  const [sales, installments, warranties, returns, repairs, openCustody, notes] = await Promise.all([
    db.all('SELECT id,invoice_no,sale_type,status,currency,total_amount,base_currency,base_total_amount,paid_base_amount,due_base_amount,payment_status,created_at FROM sales_invoices WHERE customer_id=? ORDER BY created_at DESC LIMIT 50', [customerId]),
    db.all('SELECT id,plan_no,sale_id,base_currency,principal_base,down_payment_base,remaining_base,installment_count,status,next_due_date,created_at FROM installment_plans WHERE customer_id=? ORDER BY created_at DESC LIMIT 30', [customerId]),
    db.all('SELECT w.id,w.warranty_no,w.verification_code,w.imei1,w.warranty_days,w.start_date,w.end_date,w.status,p.name AS product_name FROM warranties w JOIN products p ON p.id=w.product_id WHERE w.customer_id=? ORDER BY w.created_at DESC LIMIT 50', [customerId]),
    db.all('SELECT sr.id,sr.return_no,sr.return_type,sr.return_total_base,sr.replacement_total_base,sr.net_settlement_base,sr.created_at FROM sales_returns sr JOIN sales_invoices si ON si.id=sr.original_sale_id WHERE si.customer_id=? ORDER BY sr.created_at DESC LIMIT 30', [customerId]),
    db.all('SELECT id,ticket_no,service_type,programming_service,status,device_brand,device_model,imei_or_serial,base_currency,total_base,paid_base,due_base,created_at,delivered_at FROM repair_tickets WHERE customer_id=? ORDER BY created_at DESC LIMIT 50', [customerId]),
    db.all("SELECT rc.id,rc.item_type,rc.description,rc.qty,rc.status,rt.ticket_no FROM repair_custody_items rc JOIN repair_tickets rt ON rt.id=rc.ticket_id WHERE rt.customer_id=? AND rc.status='held' ORDER BY rc.created_at DESC", [customerId]),
    db.all('SELECT * FROM customer_notes WHERE customer_id=? ORDER BY created_at DESC LIMIT 50', [customerId]),
  ]);

  const today = adenDateStr(0);
  const salesTotalBase = roundMoney(sales.filter((s) => s.status !== 'voided').reduce((a, s) => a + (Number(s.base_total_amount) || 0), 0));
  const repairsTotalBase = roundMoney(repairs.filter((r) => r.status !== 'cancelled').reduce((a, r) => a + (Number(r.total_base) || 0), 0));
  const repairsDueBase = roundMoney(repairs.filter((r) => !['cancelled', 'abandoned'].includes(r.status)).reduce((a, r) => a + (Number(r.due_base) || 0), 0));
  const lifetimeSpendBase = roundMoney(salesTotalBase + repairsTotalBase);
  const activeWarrantiesCount = warranties.filter((w) => w.status === 'active' && w.end_date >= today).length;
  const activeRepairsCount = repairs.filter((r) => !['delivered', 'abandoned', 'cancelled'].includes(r.status)).length;
  const activeInstallmentsBase = roundMoney(installments.filter((p) => p.status === 'active').reduce((a, p) => a + (Number(p.remaining_base) || 0), 0));

  const totalsByCurrency = {};
  for (const s of sales) {
    if (s.status === 'voided') continue;
    const c = s.currency || 'SAR';
    totalsByCurrency[c] = roundMoney((totalsByCurrency[c] || 0) + (Number(s.total_amount) || 0));
  }
  const tier = computeCustomerTier({
    lifetimeSpendBase,
    balanceBase: Number(customer.balance_base) || 0,
    creditLimitBase: Number(customer.credit_limit_base) || 0,
    totalOrders: sales.length + repairs.length,
  });

  return {
    customer: {
      ...customer,
      credit_limit_base: Number(customer.credit_limit_base) || 0,
      balance_base: Number(customer.balance_base) || 0,
      active: Boolean(customer.active),
      tier,
    },
    kpis: {
      lifetime_value_base: lifetimeSpendBase,
      sales_count: sales.length,
      sales_total_base: salesTotalBase,
      repairs_count: repairs.length,
      repairs_total_base: repairsTotalBase,
      active_repairs_count: activeRepairsCount,
      repairs_due_base: repairsDueBase,
      active_installments_remaining_base: activeInstallmentsBase,
      active_warranties_count: activeWarrantiesCount,
      returns_count: returns.length,
      held_custody_count: openCustody.length,
    },
    totals_by_currency: totalsByCurrency,
    sales,
    installments,
    warranties: warranties.map((w) => ({ ...w, is_valid: w.status === 'active' && w.end_date >= today })),
    returns,
    repairs,
    open_custody_items: openCustody,
    notes,
  };
}

module.exports = { buildCustomerProfile360 };
