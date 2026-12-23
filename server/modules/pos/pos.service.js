'use strict';
const db = require('../../db/client');
const { PAYMENT_METHODS, SALE_TYPES } = require('../../config/constants');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { normImei, roundMoney } = require('../../shared/validators');
const { hasPermission } = require('../../middleware/rbac');
const { ensureBranchStock, recordStockMovement } = require('../inventory/stock.service');
const { appendImeiTimeline } = require('../imei/imei.service');
const { getActiveShift, verifyBranchPin } = require('../shifts/shifts.service');

function genCode(prefix) {
  return `${prefix}-${adenDateStr().replace(/-/g, '')}-${uid().slice(0, 4).toUpperCase()}`;
}

async function resolveShiftForSale(branchId, requestedShiftId) {
  let shift = null;
  if (requestedShiftId) {
    shift = await db.get('SELECT * FROM pos_shifts WHERE id=?', [String(requestedShiftId).trim()]);
    if (!shift) throw httpError(404, 'الوردية المحددة غير موجودة');
    if (shift.branch_id !== branchId) throw httpError(403, 'الوردية المحددة تتبع فرعاً آخر');
    if (shift.status !== 'open') throw httpError(400, 'الوردية المحددة مغلقة — افتح وردية جديدة أولاً');
  } else {
    shift = await getActiveShift(branchId);
    if (!shift) throw httpError(400, 'لا توجد وردية مفتوحة حالياً لهذا الفرع — يرجى فتح وردية أولاً');
  }
  return shift;
}

async function getSaleDetails(saleId) {
  const invoice = await db.get(
    `SELECT si.*, b.name AS branch_name, s.shift_no
     FROM sales_invoices si
     JOIN branches b ON b.id=si.branch_id
     JOIN pos_shifts s ON s.id=si.shift_id
     WHERE si.id=?`,
    [saleId]
  );
  if (!invoice) return null;
  const items = await db.all(
    `SELECT it.*, p.sku, p.barcode, p.name AS product_name, p.brand, p.model, p.is_serialized
     FROM sales_items it JOIN products p ON p.id=it.product_id WHERE it.sale_id=? ORDER BY it.created_at ASC`,
    [saleId]
  );
  const payments = await db.all('SELECT * FROM sales_payments WHERE sale_id=? ORDER BY created_at ASC', [saleId]);
  const warranties = await db.all('SELECT * FROM warranties WHERE sale_id=? ORDER BY created_at ASC', [saleId]);
  const installmentPlan = await db.get('SELECT * FROM installment_plans WHERE sale_id=?', [saleId]);
  let installmentSchedules = [];
  if (installmentPlan) {
    installmentSchedules = await db.all('SELECT * FROM installment_schedules WHERE plan_id=? ORDER BY installment_no ASC', [installmentPlan.id]);
  }
  return {
    invoice: {
      ...invoice,
      fx_rate_at_txn: Number(invoice.fx_rate_at_txn),
      subtotal: Number(invoice.subtotal),
      discount_pct: Number(invoice.discount_pct),
      discount_amount: Number(invoice.discount_amount),
      total_amount: Number(invoice.total_amount),
      base_total_amount: Number(invoice.base_total_amount),
      paid_base_amount: Number(invoice.paid_base_amount),
      change_base_amount: Number(invoice.change_base_amount),
      due_base_amount: Number(invoice.due_base_amount),
    },
    items: items.map((it) => ({
      ...it,
      qty: Number(it.qty),
      returned_qty: Number(it.returned_qty),
      unit_price: Number(it.unit_price),
      discount_amount: Number(it.discount_amount),
      line_total: Number(it.line_total),
      base_unit_price: Number(it.base_unit_price),
      base_line_total: Number(it.base_line_total),
      unit_cost_base: Number(it.unit_cost_base),
      is_serialized: Boolean(it.is_serialized),
    })),
    payments: payments.map((p) => ({
      ...p,
      amount: Number(p.amount),
      fx_rate_at_txn: Number(p.fx_rate_at_txn),
      base_amount: Number(p.base_amount),
    })),
    warranties,
    installment_plan: installmentPlan ? { ...installmentPlan, schedules: installmentSchedules } : null,
  };
}

async function createInstallmentSchedule({ saleId, branchId, customerId, baseCurrency, principalBase, downPaymentBase, dueBase, count, intervalDays, notes, actor }) {
  const planId = uid();
  const planNo = genCode('INS');
  const t = nowIso();
  const n = Math.max(1, Math.min(60, Math.trunc(Number(count) || 1)));
  const stepDays = Math.max(1, Math.min(365, Math.trunc(Number(intervalDays) || 30)));
  const firstDueDate = adenDateStr(stepDays);

  await db.run(
    `INSERT INTO installment_plans (
      id,plan_no,sale_id,branch_id,customer_id,base_currency,principal_base,down_payment_base,
      remaining_base,installment_count,interval_days,status,next_due_date,notes,created_by,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,'active',?,?,?,?,?)`,
    [
      planId, planNo, saleId, branchId, customerId, baseCurrency,
      roundMoney(principalBase), roundMoney(downPaymentBase), roundMoney(dueBase),
      n, stepDays, firstDueDate, String(notes || '').slice(0, 300), actor.id, t, t,
    ]
  );

  const perInst = Math.floor((dueBase / n) * 100) / 100;
  let allocated = 0;
  for (let i = 1; i <= n; i++) {
    const dueAmt = i === n ? roundMoney(dueBase - allocated) : perInst;
    allocated = roundMoney(allocated + dueAmt);
    const dueDate = adenDateStr(i * stepDays);
    await db.run(
      "INSERT INTO installment_schedules (id,plan_id,installment_no,due_date,due_amount_base,paid_amount_base,status,paid_at,created_at) VALUES (?,?,?,?,?,0,'pending','',?)",
      [uid(), planId, i, dueDate, dueAmt, t]
    );
  }
  return planId;
}

async function checkoutSale({ branchId, body, actor, forceSaleType = '' }) {
  const b = body || {};
  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef) {
    const dup = await db.get('SELECT id, invoice_no FROM sales_invoices WHERE source_ref=?', [sourceRef]);
    if (dup) throw httpError(409, `تم تسجيل فاتورة البيع بهذا المرجع مسبقاً (${dup.invoice_no})`);
  }

  // Optional held cart resume
  let heldCart = null;
  if (b.held_cart_id) {
    heldCart = await db.get('SELECT * FROM held_carts WHERE id=?', [String(b.held_cart_id).trim()]);
    if (!heldCart) throw httpError(404, 'السلة المعلّقة غير موجودة');
    if (heldCart.branch_id !== branchId) throw httpError(403, 'السلة المعلّقة تتبع فرعاً آخر');
    if (heldCart.status !== 'held') throw httpError(400, 'تم استئناف أو إلغاء هذه السلة المعلّقة مسبقاً');
  }

  const shift = await resolveShiftForSale(branchId, b.shift_id);
  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || (heldCart && heldCart.currency) || cfg.baseCurrency, cfg.baseCurrency);
  const fxRate = rateBetween(currency, cfg.baseCurrency, cfg.rates);

  const saleType = forceSaleType || String(b.sale_type || 'cash').trim();
  if (!SALE_TYPES.includes(saleType)) throw httpError(400, 'نوع الفاتورة غير صالح');

  // Customer resolution (required for credit/installment)
  let customer = null;
  const custId = String(b.customer_id || (heldCart && heldCart.customer_id) || '').trim();
  if (custId) {
    customer = await db.get('SELECT * FROM customers WHERE id=? AND active=1', [custId]);
    if (!customer) throw httpError(404, 'العميل غير موجود أو غير نشط');
    if (customer.branch_id !== branchId) throw httpError(403, 'هذا العميل مسجّل في فرع آخر خارج نطاقك');
  } else if (saleType === 'credit' || saleType === 'installment') {
    throw httpError(400, 'البيع الآجل أو بالتقسيط يتطلب اختيار عميل مسجّل في نفس الفرع');
  }

  let itemsIn = Array.isArray(b.items) ? b.items : [];
  if (!itemsIn.length && heldCart) {
    try { itemsIn = JSON.parse(heldCart.items_json || '[]'); } catch (e) { itemsIn = []; }
  }
  if (!itemsIn.length) throw httpError(400, 'السلة فارغة — أضف صنفاً واحداً على الأقل');

  // Discount cap enforcement (per-employee max_discount_pct + manager/PIN override)
  const discountPct = roundMoney(Math.max(0, Math.min(100, b.discount_pct !== undefined ? Number(b.discount_pct) : (heldCart ? Number(heldCart.discount_pct) : 0))));
  let discountApprovedBy = '';
  const actorMaxDisc = actor.is_super_admin ? 100 : (Number(actor.max_discount_pct) || 0);
  if (discountPct > actorMaxDisc) {
    if (hasPermission(actor, 'pos:approve')) {
      discountApprovedBy = actor.id;
    } else if (b.approver_pin) {
      const approver = await verifyBranchPin(branchId, b.approver_pin, '', b.approver_username || '');
      if (!approver || (!approver.is_super_admin && !approver.permissions['pos:approve'])) {
        throw httpError(403, 'رمز موافقة الخصم (approver_pin) غير صحيح أو لا يملك صلاحية (pos:approve) في هذا الفرع');
      }
      discountApprovedBy = approver.id;
    } else {
      throw httpError(403, `نسبة الخصم (${discountPct}%) تتجاوز سقف الخصم المسموح لك (${actorMaxDisc}%) — يلزم موافقة المشرف`);
    }
  }

  const preparedLines = [];
  const seenUnits = new Set();
  let subtotal = 0;

  for (const raw of itemsIn) {
    const prod = await db.get('SELECT * FROM products WHERE id=? AND active=1', [String(raw.product_id || '').trim()]);
    if (!prod) throw httpError(404, `المنتج غير موجود (${raw.product_id})`);

    const qty = Math.trunc(Number(raw.qty) || 1);
    if (!Number.isFinite(qty) || qty <= 0) throw httpError(400, `الكمية غير صحيحة للصنف ${prod.name}`);

    const explicitPrice = await db.get('SELECT retail_price FROM product_prices WHERE product_id=? AND currency=?', [prod.id, currency]).catch(() => null);
    const defaultPriceInSaleCur = explicitPrice && Number(explicitPrice.retail_price) > 0
      ? Number(explicitPrice.retail_price)
      : prod.price_currency === currency
        ? Number(prod.retail_price) || 0
        : roundMoney((Number(prod.retail_price) || 0) * rateBetween(prod.price_currency, currency, cfg.rates));
    const unitPrice = roundMoney(raw.unit_price !== undefined ? Number(raw.unit_price) : defaultPriceInSaleCur);
    if (unitPrice < 0) throw httpError(400, 'سعر البيع لا يمكن أن يكون سالباً');

    const lineDisc = roundMoney(Math.max(0, Number(raw.discount_amount) || 0));
    const baseUnitPrice = roundMoney(unitPrice * fxRate);
    const minSellBase = Number(prod.min_sell_price) > 0
      ? roundMoney(Number(prod.min_sell_price) * rateBetween(prod.price_currency, cfg.baseCurrency, cfg.rates))
      : 0;
    if (minSellBase > 0 && baseUnitPrice < minSellBase && !discountApprovedBy && !hasPermission(actor, 'pos:approve')) {
      throw httpError(403, `سعر البيع للصنف (${prod.name}) أقل من الحد الأدنى المعتمد — يلزم صلاحية (pos:approve)`);
    }

    const warrantyDays = raw.warranty_days !== undefined ? Math.max(0, Math.trunc(Number(raw.warranty_days))) : (Number(prod.warranty_days) || 0);

    if (Number(prod.is_serialized) === 1) {
      const codes = Array.isArray(raw.imeis) ? raw.imeis : (raw.imei ? [raw.imei] : (raw.imei1 ? [raw.imei1] : []));
      if (codes.length !== qty) {
        throw httpError(400, `الصنف (${prod.name}) متتبَّع بالـ IMEI — يلزم تحديد ${qty} رقم IMEI`);
      }
      for (const code of codes) {
        const clean = normImei(code);
        const unit = await db.get('SELECT * FROM imei_units WHERE (id=? OR imei1=? OR imei2=?) AND product_id=?', [String(code).trim(), clean, clean, prod.id]);
        if (!unit) throw httpError(404, `جهاز IMEI (${code}) غير موجود لهذا الصنف`);
        if (unit.branch_id !== branchId) throw httpError(403, `الجهاز (${unit.imei1}) يتبع فرعاً آخر (${unit.branch_id}) ولا يمكن بيعه من هنا`);
        if (unit.status !== 'in_stock') throw httpError(400, `الجهاز (${unit.imei1}) غير متاح للبيع — حالته الحالية: ${unit.status}`);
        if (seenUnits.has(unit.id)) throw httpError(409, `تكرار الجهاز (${unit.imei1}) داخل نفس الفاتورة`);
        seenUnits.add(unit.id);

        const perLineDisc = roundMoney(lineDisc / qty);
        const lineTotal = roundMoney(Math.max(0, unitPrice - perLineDisc));
        const baseLineTotal = roundMoney(lineTotal * fxRate);
        subtotal = roundMoney(subtotal + lineTotal);
        preparedLines.push({
          product: prod, unit, qty: 1, unitPrice, lineDisc: perLineDisc, lineTotal,
          baseUnitPrice, baseLineTotal, unitCostBase: Number(unit.base_cost_amount) || 0, warrantyDays,
        });
      }
    } else {
      const stock = await ensureBranchStock(branchId, prod.id);
      if (Number(stock.qty_on_hand) < qty) {
        throw httpError(400, `الرصيد المتاح للصنف (${prod.name}) هو ${stock.qty_on_hand} فقط — المطلوب ${qty}`);
      }
      const lineTotal = roundMoney(Math.max(0, (unitPrice * qty) - lineDisc));
      const baseLineTotal = roundMoney(lineTotal * fxRate);
      subtotal = roundMoney(subtotal + lineTotal);
      preparedLines.push({
        product: prod, unit: null, qty, unitPrice, lineDisc, lineTotal,
        baseUnitPrice, baseLineTotal, unitCostBase: Number(stock.avg_cost_base) || 0, warrantyDays,
      });
    }
  }

  const discountAmount = roundMoney(subtotal * (discountPct / 100));
  const totalAmount = roundMoney(Math.max(0, subtotal - discountAmount));
  const baseTotalAmount = roundMoney(totalAmount * fxRate);

  // Validate split / multi-currency payments
  const rawPayments = Array.isArray(b.payments) ? b.payments : [];
  const preparedPayments = [];
  let paidBaseTotal = 0;

  if (saleType === 'exchange' && Number(b.exchange_credit_base) > 0) {
    const appliedCredit = roundMoney(Math.min(Number(b.exchange_credit_base), baseTotalAmount));
    if (appliedCredit > 0) {
      paidBaseTotal = roundMoney(paidBaseTotal + appliedCredit);
      preparedPayments.push({
        payment_method: 'credit_note',
        currency: cfg.baseCurrency,
        amount: appliedCredit,
        fx_rate_at_txn: 1,
        base_currency: cfg.baseCurrency,
        base_amount: appliedCredit,
        reference_no: String(b.exchange_ref || '').slice(0, 80),
      });
    }
  }

  for (const p of rawPayments) {
    const method = String(p.payment_method || 'cash').trim();
    if (!PAYMENT_METHODS.includes(method)) throw httpError(400, `وسيلة الدفع غير صالحة (${method})`);
    const pCur = normCurrency(p.currency || cfg.baseCurrency, cfg.baseCurrency);
    const pAmt = roundMoney(Number(p.amount));
    if (!Number.isFinite(pAmt) || pAmt <= 0) throw httpError(400, 'مبلغ الدفعة يجب أن يكون موجباً');
    const pRate = rateBetween(pCur, cfg.baseCurrency, cfg.rates);
    const pBase = roundMoney(pAmt * pRate);
    paidBaseTotal = roundMoney(paidBaseTotal + pBase);
    preparedPayments.push({
      payment_method: method, currency: pCur, amount: pAmt,
      fx_rate_at_txn: pRate, base_currency: cfg.baseCurrency, base_amount: pBase,
      reference_no: String(p.reference_no || '').trim().slice(0, 80),
    });
  }

  if ((saleType === 'cash' || saleType === 'exchange') && paidBaseTotal + 0.01 < baseTotalAmount) {
    throw httpError(400, `المبلغ المدفوع (${paidBaseTotal} ${cfg.baseCurrency}) أقل من إجمالي الفاتورة (${baseTotalAmount} ${cfg.baseCurrency})`);
  }

  const changeBase = paidBaseTotal > baseTotalAmount ? roundMoney(paidBaseTotal - baseTotalAmount) : 0;
  const appliedPaidBase = roundMoney(Math.min(paidBaseTotal, baseTotalAmount));
  const dueBase = roundMoney(Math.max(0, baseTotalAmount - appliedPaidBase));

  if ((saleType === 'credit' || saleType === 'installment') && dueBase <= 0) {
    throw httpError(400, 'الفاتورة مدفوعة بالكامل — استخدم نوع البيع النقدي (cash)');
  }

  if (customer && dueBase > 0 && Number(customer.credit_limit_base) > 0) {
    const projectedBal = roundMoney((Number(customer.balance_base) || 0) + dueBase);
    if (projectedBal > Number(customer.credit_limit_base) && !hasPermission(actor, 'pos:approve')) {
      throw httpError(403, `الرصيد المتوقع للعميل (${projectedBal} ${cfg.baseCurrency}) يتجاوز سقف الائتمان (${customer.credit_limit_base} ${cfg.baseCurrency})`);
    }
  }

  const paymentStatus = dueBase <= 0 ? 'paid' : (appliedPaidBase > 0 ? 'partial' : 'unpaid');
  const saleId = uid();
  const invoiceNo = genCode('INV');
  const t = nowIso();
  const today = adenDateStr(0);

  await db.run(
    `INSERT INTO sales_invoices (
      id,invoice_no,branch_id,shift_id,customer_id,customer_name,customer_phone,source_ref,
      sale_type,status,currency,fx_rate_at_txn,base_currency,subtotal,discount_pct,discount_amount,
      total_amount,base_total_amount,paid_base_amount,change_base_amount,due_base_amount,
      payment_status,discount_approved_by,notes,sold_by,sold_by_name,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,'completed',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      saleId, invoiceNo, branchId, shift.id, customer ? customer.id : null,
      String(b.customer_name || (customer && customer.name) || 'عميل نقدي').trim().slice(0, 120),
      String(b.customer_phone || (customer && customer.phone) || '').trim().slice(0, 30),
      sourceRef, saleType, currency, fxRate, cfg.baseCurrency,
      subtotal, discountPct, discountAmount, totalAmount, baseTotalAmount,
      appliedPaidBase, changeBase, dueBase, paymentStatus, discountApprovedBy,
      String(b.notes || '').trim().slice(0, 400), actor.id, actor.name, t, t,
    ]
  );

  for (const ln of preparedLines) {
    const itemId = uid();
    await db.run(
      `INSERT INTO sales_items (
        id,sale_id,product_id,imei_unit_id,imei1,qty,returned_qty,unit_price,discount_amount,
        line_total,base_unit_price,base_line_total,unit_cost_base,warranty_days,created_at
      ) VALUES (?,?,?,?,?,?,0,?,?,?,?,?,?,?,?)`,
      [
        itemId, saleId, ln.product.id, ln.unit ? ln.unit.id : null, ln.unit ? ln.unit.imei1 : '',
        ln.qty, ln.unitPrice, ln.lineDisc, ln.lineTotal, ln.baseUnitPrice, ln.baseLineTotal,
        ln.unitCostBase, ln.warrantyDays, t,
      ]
    );

    if (ln.unit) {
      await db.run("UPDATE imei_units SET status='sold', sold_at=?, updated_at=? WHERE id=?", [t, t, ln.unit.id]);
      await appendImeiTimeline({
        imeiUnitId: ln.unit.id, eventType: 'sold', fromBranchId: branchId, toBranchId: branchId,
        fromStatus: 'in_stock', toStatus: 'sold', referenceType: 'sales_invoice', referenceId: saleId,
        note: `بيع فاتورة ${invoiceNo}`, actor,
      });
    }

    await recordStockMovement({
      branchId, productId: ln.product.id, imeiUnitId: ln.unit ? ln.unit.id : null,
      movementType: 'sale_out', qtyDelta: -ln.qty,
      unitCost: ln.unitCostBase, currency: cfg.baseCurrency, fxRate: 1,
      baseCurrency: cfg.baseCurrency, baseUnitCost: ln.unitCostBase,
      sourceRef: `sale:${saleId}:item:${itemId}`,
      referenceType: 'sales_invoice', referenceId: saleId,
      notes: `مبيعات فاتورة ${invoiceNo}` + (ln.unit ? ` — IMEI ${ln.unit.imei1}` : ''), actor,
    });

    // Auto-generate warranty certificate if warranty_days > 0
    if (ln.warrantyDays > 0) {
      const endDate = adenDateStr(ln.warrantyDays);
      await db.run(
        `INSERT INTO warranties (
          id,warranty_no,verification_code,branch_id,sale_id,sale_item_id,product_id,imei_unit_id,imei1,
          customer_id,customer_name,customer_phone,warranty_days,start_date,end_date,status,notes,created_at,updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active','',?,?)`,
        [
          uid(), genCode('WR'), uid().replace(/-/g, '').slice(0, 12).toUpperCase(),
          branchId, saleId, itemId, ln.product.id, ln.unit ? ln.unit.id : null, ln.unit ? ln.unit.imei1 : '',
          customer ? customer.id : null,
          String(b.customer_name || (customer && customer.name) || 'عميل نقدي').trim().slice(0, 120),
          String(b.customer_phone || (customer && customer.phone) || '').trim().slice(0, 30),
          ln.warrantyDays, today, endDate, t, t,
        ]
      );
    }
  }

  for (const p of preparedPayments) {
    await db.run(
      `INSERT INTO sales_payments (
        id,sale_id,branch_id,shift_id,payment_method,currency,amount,fx_rate_at_txn,
        base_currency,base_amount,reference_no,received_by,created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        uid(), saleId, branchId, shift.id, p.payment_method, p.currency, p.amount,
        p.fx_rate_at_txn, p.base_currency, p.base_amount, p.reference_no, actor.id, t,
      ]
    );
  }

  if (customer && dueBase > 0) {
    const nextBal = roundMoney((Number(customer.balance_base) || 0) + dueBase);
    await db.run('UPDATE customers SET balance_base=?, updated_at=? WHERE id=?', [nextBal, t, customer.id]);
  }

  if (saleType === 'installment' && customer && dueBase > 0) {
    const inst = b.installment || {};
    await createInstallmentSchedule({
      saleId, branchId, customerId: customer.id, baseCurrency: cfg.baseCurrency,
      principalBase: baseTotalAmount, downPaymentBase: appliedPaidBase, dueBase,
      count: inst.count || b.installment_count || 3,
      intervalDays: inst.interval_days || b.installment_interval_days || 30,
      notes: inst.notes || '', actor,
    });
  }

  if (heldCart) {
    await db.run("UPDATE held_carts SET status='resumed', resumed_sale_id=?, updated_at=? WHERE id=?", [saleId, t, heldCart.id]);
  }

  return getSaleDetails(saleId);
}

module.exports = { genCode, resolveShiftForSale, getSaleDetails, checkoutSale };
