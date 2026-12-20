'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');
const { recordStockMovement } = require('../inventory/stock.service');
const { appendImeiTimeline } = require('../imei/imei.service');
const { genCode, resolveShiftForSale, checkoutSale } = require('../pos/pos.service');

const ALLOWED_RESTOCK = ['in_stock', 'damaged', 'in_repair'];
const ALLOWED_REFUND_METHODS = ['cash', 'kuraimi', 'bank_transfer', 'credit_balance', 'none'];

async function getReturnDetails(returnId) {
  const ret = await db.get(
    `SELECT sr.*, si.invoice_no AS original_invoice_no, b.name AS branch_name
     FROM sales_returns sr
     JOIN sales_invoices si ON si.id=sr.original_sale_id
     JOIN branches b ON b.id=sr.branch_id
     WHERE sr.id=?`,
    [returnId]
  );
  if (!ret) return null;
  const items = await db.all(
    'SELECT ri.*, p.sku, p.name AS product_name FROM sales_return_items ri JOIN products p ON p.id=ri.product_id WHERE ri.return_id=?',
    [returnId]
  );
  return {
    return_record: {
      ...ret,
      return_total_base: Number(ret.return_total_base),
      replacement_total_base: Number(ret.replacement_total_base),
      net_settlement_base: Number(ret.net_settlement_base),
      refund_amount: Number(ret.refund_amount),
      refund_fx_rate: Number(ret.refund_fx_rate),
    },
    items: items.map((i) => ({
      ...i, qty: Number(i.qty), refund_unit_base: Number(i.refund_unit_base), refund_total_base: Number(i.refund_total_base),
    })),
  };
}

async function processReturnOrExchange({ branchId, body, actor }) {
  const b = body || {};
  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef) {
    const dup = await db.get('SELECT id, return_no FROM sales_returns WHERE source_ref=?', [sourceRef]);
    if (dup) throw httpError(409, `تم تسجيل المرتجع/الاستبدال بهذا المرجع مسبقاً (${dup.return_no})`);
  }

  const origSale = await db.get('SELECT * FROM sales_invoices WHERE id=?', [String(b.original_sale_id || '').trim()]);
  if (!origSale) throw httpError(404, 'فاتورة البيع الأصلية غير موجودة');
  if (origSale.branch_id !== branchId) throw httpError(403, 'فاتورة البيع الأصلية تتبع فرعاً آخر');
  if (origSale.status === 'returned' || origSale.status === 'voided') {
    throw httpError(400, 'تم إرجاع أو إلغاء هذه الفاتورة بالكامل مسبقاً');
  }

  const returnType = String(b.return_type || 'return').trim();
  if (!['return', 'exchange'].includes(returnType)) throw httpError(400, 'نوع العملية يجب أن يكون return أو exchange');

  const itemsIn = Array.isArray(b.items) ? b.items : [];
  if (!itemsIn.length) throw httpError(400, 'حدد بنداً واحداً على الأقل للإرجاع');

  const shift = await resolveShiftForSale(branchId, b.shift_id);
  const cfg = await getCurrencyConfig(db);
  const baseCur = origSale.base_currency || cfg.baseCurrency;
  const discountFactor = 1 - ((Number(origSale.discount_pct) || 0) / 100);

  const preparedRetItems = [];
  let returnTotalBase = 0;

  for (const raw of itemsIn) {
    const si = await db.get('SELECT * FROM sales_items WHERE id=? AND sale_id=?', [String(raw.sale_item_id || '').trim(), origSale.id]);
    if (!si) throw httpError(404, `بند الفاتورة غير موجود (${raw.sale_item_id})`);
    const availToReturn = (Number(si.qty) || 0) - (Number(si.returned_qty) || 0);
    const retQty = Math.trunc(Number(raw.qty) || 1);
    if (retQty <= 0 || retQty > availToReturn) {
      throw httpError(400, `الكمية المطلوب إرجاعها (${retQty}) تتجاوز المتبقي القابل للإرجاع (${availToReturn})`);
    }
    const restockStatus = String(raw.restock_status || 'in_stock').trim();
    if (!ALLOWED_RESTOCK.includes(restockStatus)) throw httpError(400, 'حالة إعادة التخزين غير صالحة');

    const unitNetBase = roundMoney((Number(si.base_line_total) / Number(si.qty)) * discountFactor);
    const lineRefundBase = roundMoney(unitNetBase * retQty);
    returnTotalBase = roundMoney(returnTotalBase + lineRefundBase);

    preparedRetItems.push({ saleItem: si, qty: retQty, restockStatus, unitNetBase, lineRefundBase });
  }

  const returnId = uid();
  const returnNo = genCode(returnType === 'exchange' ? 'EXC' : 'RET');
  const t = nowIso();

  // Execute stock restock & IMEI timeline return FIRST (so even exchanging same SKU works)
  for (const r of preparedRetItems) {
    const si = r.saleItem;
    await db.run('UPDATE sales_items SET returned_qty=returned_qty+? WHERE id=?', [r.qty, si.id]);

    if (si.imei_unit_id) {
      await db.run('UPDATE imei_units SET status=?, updated_at=? WHERE id=?', [r.restockStatus, t, si.imei_unit_id]);
      await appendImeiTimeline({
        imeiUnitId: si.imei_unit_id, eventType: 'returned',
        fromBranchId: branchId, toBranchId: branchId, fromStatus: 'sold', toStatus: r.restockStatus,
        referenceType: 'sales_return', referenceId: returnId,
        note: `${returnType === 'exchange' ? 'استبدال' : 'مرتجع'} ${returnNo} — السبب: ${b.reason || 'بدون ملاحظة'}`, actor,
      });
      await db.run(
        'UPDATE warranties SET status=?, updated_at=? WHERE sale_item_id=?',
        [returnType === 'exchange' ? 'replaced' : 'voided', t, si.id]
      );
    } else {
      await db.run(
        'UPDATE warranties SET status=?, updated_at=? WHERE sale_item_id=?',
        [returnType === 'exchange' ? 'replaced' : 'voided', t, si.id]
      );
    }

    if (r.restockStatus === 'in_stock') {
      await recordStockMovement({
        branchId, productId: si.product_id, imeiUnitId: si.imei_unit_id || null,
        movementType: 'return_in', qtyDelta: r.qty,
        unitCost: Number(si.unit_cost_base) || 0, currency: baseCur, fxRate: 1,
        baseCurrency: baseCur, baseUnitCost: Number(si.unit_cost_base) || 0,
        sourceRef: `ret:${returnId}:item:${si.id}`,
        referenceType: 'sales_return', referenceId: returnId,
        notes: `${returnType === 'exchange' ? 'استبدال' : 'مرتجع'} ${returnNo} من فاتورة ${origSale.invoice_no}`, actor,
      });
    }
  }

  // Handle Exchange replacement sale if returnType === 'exchange'
  let replacementSale = null;
  let replacementTotalBase = 0;
  if (returnType === 'exchange') {
    const repItems = Array.isArray(b.replacement_items) ? b.replacement_items : [];
    if (!repItems.length) throw httpError(400, 'عملية الاستبدال تتطلب تحديد الأصناف البديلة (replacement_items)');

    const extraPayments = Array.isArray(b.payments) ? b.payments : [];
    replacementSale = await checkoutSale({
      branchId,
      forceSaleType: 'exchange',
      body: {
        shift_id: shift.id,
        customer_id: origSale.customer_id || undefined,
        customer_name: origSale.customer_name,
        customer_phone: origSale.customer_phone,
        currency: b.replacement_currency || origSale.currency,
        items: repItems,
        payments: extraPayments,
        exchange_credit_base: returnTotalBase,
        exchange_ref: returnNo,
        notes: `استبدال مرتبط بالمرتجع ${returnNo} للفاتورة ${origSale.invoice_no}`,
      },
      actor,
    });
    replacementTotalBase = replacementSale.invoice.base_total_amount;
  }

  // net_settlement_base > 0 => customer paid extra; < 0 => shop refunds customer
  const netSettlementBase = roundMoney(replacementTotalBase - returnTotalBase);
  const refundNeededBase = netSettlementBase < 0 ? roundMoney(Math.abs(netSettlementBase)) : 0;

  const refundMethod = refundNeededBase <= 0 ? 'none' : String(b.refund_method || 'cash').trim();
  if (!ALLOWED_REFUND_METHODS.includes(refundMethod)) throw httpError(400, 'طريقة الاسترداد غير صالحة');

  const refundCurrency = normCurrency(b.refund_currency || baseCur, baseCur);
  const refundFxRate = rateBetween(baseCur, refundCurrency, cfg.rates);
  const refundAmount = refundNeededBase > 0 ? roundMoney(refundNeededBase * refundFxRate) : 0;

  await db.run(
    `INSERT INTO sales_returns (
      id,return_no,branch_id,shift_id,original_sale_id,replacement_sale_id,source_ref,return_type,
      reason,base_currency,return_total_base,replacement_total_base,net_settlement_base,
      refund_currency,refund_amount,refund_fx_rate,refund_method,approved_by,processed_by,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      returnId, returnNo, branchId, shift.id, origSale.id,
      replacementSale ? replacementSale.invoice.id : null, sourceRef, returnType,
      String(b.reason || '').trim().slice(0, 300), baseCur, returnTotalBase,
      replacementTotalBase, netSettlementBase, refundCurrency, refundAmount,
      refundFxRate, refundMethod, actor.id, actor.id, t,
    ]
  );

  for (const r of preparedRetItems) {
    await db.run(
      'INSERT INTO sales_return_items (id,return_id,sale_item_id,product_id,imei_unit_id,imei1,qty,restock_status,refund_unit_base,refund_total_base,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [
        uid(), returnId, r.saleItem.id, r.saleItem.product_id, r.saleItem.imei_unit_id || null,
        r.saleItem.imei1 || '', r.qty, r.restockStatus, r.unitNetBase, r.lineRefundBase, t,
      ]
    );
  }

  // Update original invoice status
  const remRow = await db.get('SELECT COALESCE(SUM(qty - returned_qty), 0) AS rem FROM sales_items WHERE sale_id=?', [origSale.id]);
  const origStatus = Number(remRow && remRow.rem) <= 0 ? 'returned' : 'partial_return';
  await db.run('UPDATE sales_invoices SET status=?, updated_at=? WHERE id=?', [origStatus, t, origSale.id]);

  // Adjust customer balance if refund is applied to credit_balance
  if (origSale.customer_id && refundNeededBase > 0 && refundMethod === 'credit_balance') {
    const cust = await db.get('SELECT balance_base FROM customers WHERE id=?', [origSale.customer_id]);
    if (cust) {
      await db.run('UPDATE customers SET balance_base=?, updated_at=? WHERE id=?', [roundMoney(Number(cust.balance_base) - refundNeededBase), t, origSale.customer_id]);
    }
  }

  const details = await getReturnDetails(returnId);
  return { ...details, replacement_sale: replacementSale };
}

module.exports = { getReturnDetails, processReturnOrExchange };
