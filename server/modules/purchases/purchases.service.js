'use strict';
const db = require('../../db/client');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { isValidCondition, isValidImei, normImei, roundMoney } = require('../../shared/validators');
const { recordStockMovement } = require('../inventory/stock.service');
const { registerImeiUnit } = require('../imei/imei.service');

function parseImeisInput(rawImeis, defaultCondition) {
  if (!Array.isArray(rawImeis)) return [];
  return rawImeis.map((entry) => {
    if (typeof entry === 'string') {
      return { imei1: normImei(entry), imei2: '', serial_no: '', condition: defaultCondition, battery_health_pct: 100, cosmetic_notes: '' };
    }
    const obj = entry || {};
    return {
      imei1: normImei(obj.imei1 || obj.imei || ''),
      imei2: normImei(obj.imei2 || ''),
      serial_no: String(obj.serial_no || '').trim().toUpperCase(),
      condition: String(obj.condition || defaultCondition).trim(),
      battery_health_pct: obj.battery_health_pct !== undefined ? Math.max(0, Math.min(100, Number(obj.battery_health_pct))) : 100,
      cosmetic_notes: String(obj.cosmetic_notes || '').trim().slice(0, 300),
    };
  });
}

async function generateInvoiceNo() {
  const day = adenDateStr().replace(/-/g, '');
  const rand = uid().slice(0, 4).toUpperCase();
  return `PO-${day}-${rand}`;
}

async function createPurchaseInvoice({ branchId, supplierId, body, actor, canApprove }) {
  const b = body || {};
  const supplier = await db.get('SELECT * FROM suppliers WHERE id=? AND active=1', [String(supplierId || '').trim()]);
  if (!supplier) throw httpError(404, 'المورد غير موجود أو غير نشط');

  const itemsIn = Array.isArray(b.items) ? b.items : [];
  if (!itemsIn.length) throw httpError(400, 'يجب إضافة صنف واحد على الأقل في فاتورة الشراء');

  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef) {
    const dup = await db.get('SELECT id, invoice_no FROM purchase_invoices WHERE source_ref=?', [sourceRef]);
    if (dup) throw httpError(409, `تم تسجيل فاتورة الشراء بهذا المرجع مسبقاً (${dup.invoice_no})`);
  }

  const autoPost = Boolean(b.auto_post);
  if (autoPost && !canApprove) {
    throw httpError(403, 'الترحيل الفوري لفاتورة الشراء يتطلب صلاحية (المشتريات — اعتماد)');
  }

  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || supplier.default_currency || cfg.baseCurrency, cfg.baseCurrency);
  const fxRate = Number(b.fx_rate_at_txn) > 0
    ? Number(b.fx_rate_at_txn)
    : rateBetween(currency, cfg.baseCurrency, cfg.rates);

  const preparedItems = [];
  const seenImeis = new Set();
  let subtotal = 0;

  for (const raw of itemsIn) {
    const product = await db.get('SELECT * FROM products WHERE id=? AND active=1', [String(raw.product_id || '').trim()]);
    if (!product) throw httpError(404, `المنتج غير موجود (${raw.product_id})`);

    const qty = Math.trunc(Number(raw.qty));
    const unitCost = roundMoney(Math.max(0, Number(raw.unit_cost)));
    if (!Number.isFinite(qty) || qty <= 0) throw httpError(400, `الكمية يجب أن تكون أكبر من صفر للصنف ${product.name}`);

    const condition = String(raw.condition || product.default_condition || 'new_sealed').trim();
    if (!isValidCondition(condition)) throw httpError(400, `حالة الجهاز غير صالحة للصنف ${product.name}`);

    const imeis = parseImeisInput(raw.imeis, condition);
    if (Number(product.is_serialized) === 1 && (autoPost || imeis.length > 0)) {
      if (imeis.length !== qty) {
        throw httpError(400, `الصنف (${product.name}) متتبَّع بالـ IMEI — يجب إدخال ${qty} رقم IMEI بالضبط`);
      }
      for (const u of imeis) {
        if (!isValidImei(u.imei1)) throw httpError(400, `رقم IMEI غير صالح (${u.imei1})`);
        if (seenImeis.has(u.imei1)) throw httpError(409, `رقم IMEI مكرر داخل نفس الفاتورة (${u.imei1})`);
        seenImeis.add(u.imei1);
      }
    }

    const lineTotal = roundMoney(qty * unitCost);
    const baseUnitCost = roundMoney(unitCost * fxRate);
    const baseLineTotal = roundMoney(lineTotal * fxRate);
    subtotal = roundMoney(subtotal + lineTotal);

    preparedItems.push({
      product, qty, condition, unitCost, lineTotal, baseUnitCost, baseLineTotal, imeis,
      notes: String(raw.notes || '').trim().slice(0, 300),
    });
  }

  const discount = roundMoney(Math.max(0, Number(b.discount_amount) || 0));
  const shipping = roundMoney(Math.max(0, Number(b.shipping_cost) || 0));
  const totalAmount = roundMoney(Math.max(0, subtotal - discount + shipping));
  const baseTotalAmount = roundMoney(totalAmount * fxRate);
  const paidAmount = roundMoney(Math.max(0, Math.min(totalAmount, Number(b.paid_amount) || 0)));
  const basePaidAmount = roundMoney(paidAmount * fxRate);
  const paymentStatus = paidAmount <= 0 ? 'unpaid' : (paidAmount >= totalAmount ? 'paid' : 'partial');

  const id = uid();
  const invoiceNo = await generateInvoiceNo();
  const t = nowIso();

  await db.run(
    `INSERT INTO purchase_invoices (
      id,invoice_no,branch_id,supplier_id,supplier_invoice_no,source_ref,status,
      currency,fx_rate_at_txn,base_currency,subtotal,discount_amount,shipping_cost,
      total_amount,base_total_amount,paid_amount,base_paid_amount,payment_status,
      notes,created_by,posted_by,posted_at,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,'draft',?,?,?,?,?,?,?,?,?,?,?,?,?,'','',?,?)`,
    [
      id, invoiceNo, branchId, supplier.id, String(b.supplier_invoice_no || '').trim().slice(0, 80),
      sourceRef, currency, fxRate, cfg.baseCurrency, subtotal, discount, shipping,
      totalAmount, baseTotalAmount, paidAmount, basePaidAmount, paymentStatus,
      String(b.notes || '').trim().slice(0, 400), actor.id, t, t,
    ]
  );

  for (const it of preparedItems) {
    await db.run(
      `INSERT INTO purchase_items (
        id,purchase_id,product_id,qty,condition,unit_cost,line_total,
        base_unit_cost,base_line_total,imeis_json,notes,created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        uid(), id, it.product.id, it.qty, it.condition, it.unitCost, it.lineTotal,
        it.baseUnitCost, it.baseLineTotal, JSON.stringify(it.imeis), it.notes, t,
      ]
    );
  }

  if (autoPost) return postPurchaseInvoice(id, actor);
  return getPurchaseDetails(id);
}

async function postPurchaseInvoice(invoiceId, actor) {
  const inv = await db.get('SELECT * FROM purchase_invoices WHERE id=?', [invoiceId]);
  if (!inv) throw httpError(404, 'فاتورة الشراء غير موجودة');
  if (inv.status === 'posted') throw httpError(409, 'تم ترحيل فاتورة الشراء مسبقاً (منع ازدواج القيد)');
  if (inv.status !== 'draft') throw httpError(400, 'لا يمكن ترحيل فاتورة ملغاة');

  const items = await db.all(
    'SELECT pi.*, p.is_serialized, p.name AS product_name, p.warranty_days FROM purchase_items pi JOIN products p ON p.id=pi.product_id WHERE pi.purchase_id=?',
    [inv.id]
  );
  if (!items.length) throw httpError(400, 'فاتورة الشراء خالية من الأصناف');

  const registeredUnits = [];

  for (const it of items) {
    const qty = Number(it.qty) || 0;
    const isSer = Number(it.is_serialized) === 1;
    let imeis = [];
    try { imeis = JSON.parse(it.imeis_json || '[]'); } catch (e) { imeis = []; }

    if (isSer) {
      if (!Array.isArray(imeis) || imeis.length !== qty) {
        throw httpError(400, `يجب إدخال ${qty} رقم IMEI للصنف (${it.product_name}) قبل الترحيل`);
      }
      for (const u of imeis) {
        const unit = await registerImeiUnit({
          productId: it.product_id, branchId: inv.branch_id,
          imei1: u.imei1, imei2: u.imei2 || '', serialNo: u.serial_no || '',
          condition: u.condition || it.condition,
          batteryHealthPct: u.battery_health_pct !== undefined ? u.battery_health_pct : 100,
          cosmeticNotes: u.cosmetic_notes || '',
          costAmount: Number(it.unit_cost) || 0, costCurrency: inv.currency,
          fxRate: Number(inv.fx_rate_at_txn), baseCurrency: inv.base_currency,
          baseCostAmount: Number(it.base_unit_cost) || 0,
          supplierId: inv.supplier_id, purchaseId: inv.id,
          warrantyDays: Number(it.warranty_days) || 0,
          eventType: 'received_purchase', referenceType: 'purchase_invoice', referenceId: inv.id,
          note: `استلام شراء — فاتورة ${inv.invoice_no}`, actor,
        });
        registeredUnits.push(unit);

        await recordStockMovement({
          branchId: inv.branch_id, productId: it.product_id, imeiUnitId: unit.id,
          movementType: 'purchase_in', qtyDelta: 1,
          unitCost: Number(it.unit_cost) || 0, currency: inv.currency,
          fxRate: Number(inv.fx_rate_at_txn), baseCurrency: inv.base_currency,
          baseUnitCost: Number(it.base_unit_cost) || 0,
          sourceRef: `po:${inv.id}:item:${it.id}:imei:${unit.imei1}`,
          referenceType: 'purchase_invoice', referenceId: inv.id,
          notes: `استلام شراء ${inv.invoice_no} — IMEI ${unit.imei1}`, actor,
        });
      }
    } else {
      await recordStockMovement({
        branchId: inv.branch_id, productId: it.product_id,
        movementType: 'purchase_in', qtyDelta: qty,
        unitCost: Number(it.unit_cost) || 0, currency: inv.currency,
        fxRate: Number(inv.fx_rate_at_txn), baseCurrency: inv.base_currency,
        baseUnitCost: Number(it.base_unit_cost) || 0,
        sourceRef: `po:${inv.id}:item:${it.id}`,
        referenceType: 'purchase_invoice', referenceId: inv.id,
        notes: `استلام شراء ${inv.invoice_no}`, actor,
      });
    }
  }

  const t = nowIso();
  const dueBase = roundMoney((Number(inv.base_total_amount) || 0) - (Number(inv.base_paid_amount) || 0));
  if (dueBase !== 0) {
    const sup = await db.get('SELECT balance_base FROM suppliers WHERE id=?', [inv.supplier_id]);
    const nextBal = roundMoney((Number(sup && sup.balance_base) || 0) + dueBase);
    await db.run('UPDATE suppliers SET balance_base=?, updated_at=? WHERE id=?', [nextBal, t, inv.supplier_id]);
  }

  await db.run(
    "UPDATE purchase_invoices SET status='posted', posted_by=?, posted_at=?, updated_at=? WHERE id=?",
    [actor.id, t, t, inv.id]
  );

  const details = await getPurchaseDetails(inv.id);
  return { ...details, registered_imei_count: registeredUnits.length };
}

async function getPurchaseDetails(invoiceId) {
  const invoice = await db.get(
    `SELECT pi.*, s.name AS supplier_name, s.code AS supplier_code, b.name AS branch_name
     FROM purchase_invoices pi
     JOIN suppliers s ON s.id=pi.supplier_id
     JOIN branches b ON b.id=pi.branch_id
     WHERE pi.id=?`,
    [invoiceId]
  );
  if (!invoice) return null;
  const items = await db.all(
    'SELECT it.*, p.sku, p.barcode, p.name AS product_name, p.is_serialized FROM purchase_items it JOIN products p ON p.id=it.product_id WHERE it.purchase_id=?',
    [invoiceId]
  );
  return {
    invoice: {
      ...invoice,
      fx_rate_at_txn: Number(invoice.fx_rate_at_txn),
      subtotal: Number(invoice.subtotal),
      discount_amount: Number(invoice.discount_amount),
      shipping_cost: Number(invoice.shipping_cost),
      total_amount: Number(invoice.total_amount),
      base_total_amount: Number(invoice.base_total_amount),
      paid_amount: Number(invoice.paid_amount),
      base_paid_amount: Number(invoice.base_paid_amount),
    },
    items: items.map((it) => ({
      ...it,
      qty: Number(it.qty),
      unit_cost: Number(it.unit_cost),
      line_total: Number(it.line_total),
      base_unit_cost: Number(it.base_unit_cost),
      base_line_total: Number(it.base_line_total),
      is_serialized: Boolean(it.is_serialized),
      imeis: JSON.parse(it.imeis_json || '[]'),
    })),
  };
}

module.exports = { createPurchaseInvoice, postPurchaseInvoice, getPurchaseDetails };
