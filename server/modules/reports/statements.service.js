'use strict';
const db = require('../../db/client');
const { getCurrencyConfig } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');
const { computeShiftCashSummary } = require('../shifts/shifts.service');
const { buildWaLink } = require('../notifications/whatsapp.service');
async function getCustomerStatement(customerId) {
  const cust = await db.get('SELECT c.*, b.name AS branch_name, b.address AS branch_address, b.phones AS branch_phones FROM customers c JOIN branches b ON b.id=c.branch_id WHERE c.id=?', [customerId]);
  if (!cust) throw httpError(404, 'العميل غير موجود');
  const [cfg, sales, repairs, instPays] = await Promise.all([
    getCurrencyConfig(db),
    db.all("SELECT invoice_no, sale_type, base_total_amount, paid_base_amount, due_base_amount, created_at FROM sales_invoices WHERE customer_id=? AND status<>'voided' ORDER BY created_at ASC LIMIT 200", [cust.id]),
    db.all("SELECT ticket_no, device_model, total_base, paid_base, due_base, created_at FROM repair_tickets WHERE customer_id=? AND status<>'cancelled' ORDER BY created_at ASC LIMIT 100", [cust.id]),
    db.all('SELECT ip.base_amount, ip.payment_method, ip.created_at, p.plan_no FROM installment_payments ip JOIN installment_plans p ON p.id=ip.plan_id WHERE p.customer_id=? ORDER BY ip.created_at ASC LIMIT 100', [cust.id]),
  ]);
  const lines = [];
  for (const s of sales) lines.push({ date: s.created_at, ref: s.invoice_no, desc: `فاتورة بيع (${s.sale_type})`, debit: roundMoney(s.base_total_amount), credit: roundMoney(s.paid_base_amount) });
  for (const r of repairs) lines.push({ date: r.created_at, ref: r.ticket_no, desc: `صيانة ${r.device_model || ''}`, debit: roundMoney(r.total_base), credit: roundMoney(r.paid_base) });
  for (const p of instPays) lines.push({ date: p.created_at, ref: p.plan_no, desc: `تحصيل قسط (${p.payment_method})`, debit: 0, credit: roundMoney(p.base_amount) });
  lines.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  let running = 0; for (const l of lines) { running = roundMoney(running + l.debit - l.credit); l.balance = running; }
  return { customer: cust, base_currency: cfg.baseCurrency, lines, final_balance: roundMoney(cust.balance_base || running), whatsapp_url: buildWaLink(cust.whatsapp || cust.phone, `كشف حساب ${cust.name} — ${cust.branch_name}\nالرصيد الحالي: ${roundMoney(cust.balance_base)} ${cfg.baseCurrency}`) };
}
async function getSupplierStatement(supplierId) {
  const sup = await db.get('SELECT * FROM suppliers WHERE id=?', [supplierId]); if (!sup) throw httpError(404, 'المورد غير موجود');
  const [cfg, invoices] = await Promise.all([getCurrencyConfig(db), db.all("SELECT invoice_no, branch_id, currency, total_amount, base_total_amount, base_paid_amount, status, created_at FROM purchase_invoices WHERE supplier_id=? AND status='posted' ORDER BY created_at ASC LIMIT 200", [sup.id])]);
  const lines = invoices.map((inv) => ({ date: inv.created_at, ref: inv.invoice_no, desc: `فاتورة شراء (${inv.branch_id})`, debit: roundMoney(inv.base_paid_amount), credit: roundMoney(inv.base_total_amount) }));
  let running = 0; for (const l of lines) { running = roundMoney(running + l.credit - l.debit); l.balance = running; }
  return { supplier: sup, base_currency: cfg.baseCurrency, lines, final_balance: roundMoney(sup.balance_base || running), whatsapp_url: buildWaLink(sup.whatsapp || sup.phone, `كشف حساب مورد ${sup.name}\nالرصيد المستحق: ${roundMoney(sup.balance_base)} ${cfg.baseCurrency}`) };
}
async function getShiftZReport(shiftId) {
  const shift = await db.get('SELECT s.*, b.name AS branch_name, b.address AS branch_address, b.phones AS branch_phones FROM pos_shifts s JOIN branches b ON b.id=s.branch_id WHERE s.id=?', [shiftId]);
  if (!shift) throw httpError(404, 'الوردية غير موجودة');
  return { shift, summary: await computeShiftCashSummary(shift) };
}
module.exports = { getCustomerStatement, getSupplierStatement, getShiftZReport };
