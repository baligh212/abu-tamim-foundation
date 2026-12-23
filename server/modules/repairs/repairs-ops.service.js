'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');
const { ensureBranchStock, recordStockMovement } = require('../inventory/stock.service');
const { getActiveShift } = require('../shifts/shifts.service');
const { recalcTicketTotals, getTicketDetails } = require('./repairs.service');
const { CUSTODY_ITEM_TYPES, CUSTODY_ITEM_LABELS } = require('../../config/constants');

const ALLOWED_REPAIR_PAY_METHODS = ['cash', 'kuraimi', 'bank_transfer', 'card', 'wallet'];
const CLOSED_STATUSES = new Set(['delivered', 'abandoned', 'cancelled']);

async function addCustodyItem({ ticketId, branchId, body, actor }) {
  const c = body || {};
  const itemType = String(c.item_type || 'other').trim();
  if (!CUSTODY_ITEM_TYPES.includes(itemType)) throw httpError(400, `نوع الأمانة غير صالح (${itemType})`);
  const qty = Math.max(1, Math.trunc(Number(c.qty) || 1));
  const id = uid(), t = nowIso();
  await db.run(
    "INSERT INTO repair_custody_items (id,ticket_id,branch_id,item_type,description,qty,condition_notes,status,received_by,returned_by,returned_at,created_at) VALUES (?,?,?,?,?,?,?,'held',?,'','',?)",
    [id, ticketId, branchId, itemType, String(c.description || CUSTODY_ITEM_LABELS[itemType] || '').trim().slice(0, 200), qty, String(c.condition_notes || '').trim().slice(0, 200), actor.id, t]
  );
  return db.get('SELECT * FROM repair_custody_items WHERE id=?', [id]);
}

async function updateCustodyItemStatus({ ticketId, custodyId, status, actor }) {
  const cur = await db.get('SELECT * FROM repair_custody_items WHERE id=? AND ticket_id=?', [custodyId, ticketId]);
  if (!cur) throw httpError(404, 'الأمانة غير موجودة في هذه التذكرة');
  if (!['held', 'returned', 'lost'].includes(status)) throw httpError(400, 'حالة الأمانة يجب أن تكون محفوظة أو مُسلّمة أو مفقودة');
  const t = nowIso();
  await db.run(
    'UPDATE repair_custody_items SET status=?, returned_by=?, returned_at=? WHERE id=?',
    [status, status === 'returned' ? actor.id : cur.returned_by, status === 'returned' ? t : cur.returned_at, cur.id]
  );
  return db.get('SELECT * FROM repair_custody_items WHERE id=?', [cur.id]);
}

async function issueSparePart({ ticketId, body, actor }) {
  const tk = await db.get('SELECT * FROM repair_tickets WHERE id=?', [ticketId]);
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');
  if (CLOSED_STATUSES.has(tk.status)) throw httpError(400, 'لا يمكن صرف قطع غيار لتذكرة مغلقة');

  const b = body || {};
  const prod = await db.get('SELECT * FROM products WHERE id=? AND active=1', [String(b.product_id || '').trim()]);
  if (!prod) throw httpError(404, 'قطعة الغيار غير موجودة في الكتالوج');
  if (Number(prod.is_serialized) === 1) throw httpError(400, 'قطع الغيار المصروفة للصيانة يجب أن تكون أصنافاً غير مسلسلة بالـ IMEI');

  const qty = Math.trunc(Number(b.qty) || 1);
  if (!Number.isFinite(qty) || qty <= 0) throw httpError(400, 'الكمية يجب أن تكون موجبة');

  const stock = await ensureBranchStock(tk.branch_id, prod.id);
  if (Number(stock.qty_on_hand) < qty) {
    throw httpError(400, `الرصيد المتاح لقطعة الغيار (${prod.name}) هو ${stock.qty_on_hand} فقط — المطلوب ${qty}`);
  }

  const cfg = await getCurrencyConfig(db);
  const unitCostBase = Number(stock.avg_cost_base) || roundMoney((Number(prod.cost_price) || 0) * rateBetween(prod.price_currency, cfg.baseCurrency, cfg.rates));
  const defaultPriceBase = roundMoney((Number(prod.retail_price) || 0) * rateBetween(prod.price_currency, cfg.baseCurrency, cfg.rates));
  const unitPriceBase = b.unit_price !== undefined
    ? roundMoney(Math.max(0, Number(b.unit_price)) * rateBetween(normCurrency(b.currency || tk.base_currency, tk.base_currency), tk.base_currency, cfg.rates))
    : defaultPriceBase;
  const lineTotalBase = roundMoney(unitPriceBase * qty);

  const partUsageId = uid(), t = nowIso();
  await recordStockMovement({
    branchId: tk.branch_id, productId: prod.id, movementType: 'adjustment_out', qtyDelta: -qty,
    unitCost: unitCostBase, currency: cfg.baseCurrency, fxRate: 1, baseCurrency: cfg.baseCurrency, baseUnitCost: unitCostBase,
    sourceRef: `repair_part_out:${partUsageId}`, referenceType: 'repair_ticket', referenceId: tk.id,
    notes: `صرف قطعة غيار (${prod.name}) لتذكرة الصيانة ${tk.ticket_no}`, actor,
  });

  await db.run(
    "INSERT INTO repair_parts_used (id,ticket_id,branch_id,product_id,qty,unit_cost_base,unit_price_base,line_total_base,status,notes,issued_by,returned_by,returned_at,created_at) VALUES (?,?,?,?,?,?,?,?,'used',?,?,'','',?)",
    [partUsageId, tk.id, tk.branch_id, prod.id, qty, unitCostBase, unitPriceBase, lineTotalBase, String(b.notes || '').trim().slice(0, 300), actor.id, t]
  );

  await recalcTicketTotals(tk.id);
  return getTicketDetails(tk.id);
}

async function returnSparePart({ ticketId, partUsageId, actor }) {
  const tk = await db.get('SELECT * FROM repair_tickets WHERE id=?', [ticketId]);
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');
  const pu = await db.get('SELECT * FROM repair_parts_used WHERE id=? AND ticket_id=?', [partUsageId, ticketId]);
  if (!pu) throw httpError(404, 'سجل قطعة الغيار غير موجود');
  if (pu.status !== 'used') throw httpError(400, 'تمت إعادة هذه القطعة للمخزن مسبقاً');

  const cfg = await getCurrencyConfig(db);
  const t = nowIso();
  await recordStockMovement({
    branchId: tk.branch_id, productId: pu.product_id, movementType: 'adjustment_in', qtyDelta: Number(pu.qty),
    unitCost: Number(pu.unit_cost_base) || 0, currency: cfg.baseCurrency, fxRate: 1, baseCurrency: cfg.baseCurrency, baseUnitCost: Number(pu.unit_cost_base) || 0,
    sourceRef: `repair_part_ret:${pu.id}`, referenceType: 'repair_ticket', referenceId: tk.id,
    notes: `إعادة قطعة غيار غير مستخدمة من تذكرة ${tk.ticket_no}`, actor,
  });

  await db.run("UPDATE repair_parts_used SET status='returned', returned_by=?, returned_at=? WHERE id=?", [actor.id, t, pu.id]);
  await recalcTicketTotals(tk.id);
  return getTicketDetails(tk.id);
}

async function collectRepairPayment({ ticketId, body, actor }) {
  const tk = await db.get('SELECT * FROM repair_tickets WHERE id=?', [ticketId]);
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');

  const b = body || {};
  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef && await db.get('SELECT id FROM repair_payments WHERE source_ref=?', [sourceRef])) {
    throw httpError(409, 'تم تسجيل دفعة الصيانة بهذا المرجع مسبقاً (منع ازدواج القيد)');
  }

  const method = String(b.payment_method || 'cash').trim();
  if (!ALLOWED_REPAIR_PAY_METHODS.includes(method)) throw httpError(400, 'وسيلة الدفع غير صالحة');

  const kind = ['deposit', 'partial', 'final'].includes(String(b.payment_kind || 'final')) ? String(b.payment_kind || 'final') : 'final';
  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || tk.base_currency || cfg.baseCurrency, cfg.baseCurrency);
  const amount = roundMoney(Number(b.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'مبلغ الدفعة يجب أن يكون موجباً');

  const fxRate = rateBetween(currency, tk.base_currency, cfg.rates);
  const baseAmount = roundMoney(amount * fxRate);

  let shiftId = b.shift_id || null;
  if (!shiftId) {
    const activeShift = await getActiveShift(tk.branch_id);
    if (activeShift) shiftId = activeShift.id;
  }

  const payId = uid(), t = nowIso();
  await db.run(
    `INSERT INTO repair_payments (
      id,ticket_id,branch_id,shift_id,source_ref,payment_kind,payment_method,
      currency,amount,fx_rate_at_txn,base_currency,base_amount,reference_no,notes,received_by,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      payId, tk.id, tk.branch_id, shiftId, sourceRef, kind, method,
      currency, amount, fxRate, tk.base_currency, baseAmount,
      String(b.reference_no || '').trim().slice(0, 80), String(b.notes || '').trim().slice(0, 300),
      actor.id, t,
    ]
  );

  await recalcTicketTotals(tk.id);
  return { payment_id: payId, base_amount: baseAmount, ...(await getTicketDetails(tk.id)) };
}


module.exports = {
  addCustodyItem, updateCustodyItemStatus, issueSparePart, returnSparePart, collectRepairPayment,
};
