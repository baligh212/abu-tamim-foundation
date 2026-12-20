'use strict';
const db = require('../../db/client');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { normImei } = require('../../shared/validators');
const { ensureBranchStock, adjustInTransit, recordStockMovement } = require('../inventory/stock.service');
const { appendImeiTimeline } = require('../imei/imei.service');

function generateTransferNo() {
  const day = adenDateStr().replace(/-/g, '');
  return `TR-${day}-${uid().slice(0, 4).toUpperCase()}`;
}

async function getTransferDetails(transferId) {
  const transfer = await db.get(
    `SELECT t.*, fb.name AS from_branch_name, tb.name AS to_branch_name
     FROM stock_transfers t
     JOIN branches fb ON fb.id=t.from_branch_id
     JOIN branches tb ON tb.id=t.to_branch_id
     WHERE t.id=?`,
    [transferId]
  );
  if (!transfer) return null;
  const items = await db.all(
    `SELECT ti.*, p.sku, p.barcode, p.name AS product_name, p.is_serialized, u.imei1, u.imei2, u.serial_no, u.condition
     FROM stock_transfer_items ti
     JOIN products p ON p.id=ti.product_id
     LEFT JOIN imei_units u ON u.id=ti.imei_unit_id
     WHERE ti.transfer_id=?
     ORDER BY ti.created_at ASC`,
    [transferId]
  );
  const scans = await db.all('SELECT * FROM stock_transfer_scans WHERE transfer_id=? ORDER BY scanned_at ASC', [transferId]);
  const totalExpected = items.reduce((a, it) => a + (Number(it.expected_qty) || 0), 0);
  const totalScanned = items.reduce((a, it) => a + (Number(it.scanned_qty) || 0), 0);
  return {
    transfer,
    items: items.map((it) => ({
      ...it,
      expected_qty: Number(it.expected_qty) || 0,
      scanned_qty: Number(it.scanned_qty) || 0,
      received_qty: Number(it.received_qty) || 0,
      unit_cost_base: Number(it.unit_cost_base) || 0,
      is_serialized: Boolean(it.is_serialized),
    })),
    scans,
    progress: {
      total_expected: totalExpected,
      total_scanned: totalScanned,
      remaining: Math.max(0, totalExpected - totalScanned),
      all_scanned: totalExpected > 0 && totalScanned >= totalExpected,
    },
  };
}

async function dispatchTransfer({ fromBranchId, toBranchId, itemsIn, notes, sourceRef, actor }) {
  if (!fromBranchId || !toBranchId) throw httpError(400, 'يرجى تحديد الفرع المرسل والفرع المستلم');
  if (fromBranchId === toBranchId) throw httpError(400, 'لا يمكن التحويل من فرع إلى نفس الفرع');
  const fromB = await db.get('SELECT id, name FROM branches WHERE id=? AND active=1', [fromBranchId]);
  const toB = await db.get('SELECT id, name FROM branches WHERE id=? AND active=1', [toBranchId]);
  if (!fromB || !toB) throw httpError(404, 'الفرع المرسل أو المستلم غير موجود أو غير نشط');
  if (!Array.isArray(itemsIn) || !itemsIn.length) throw httpError(400, 'يجب إضافة صنف واحد على الأقل للتحويل');

  const cleanRef = String(sourceRef || '').trim();
  if (cleanRef) {
    const dup = await db.get('SELECT id, transfer_no FROM stock_transfers WHERE source_ref=?', [cleanRef]);
    if (dup) throw httpError(409, `تم إنشاء التحويل بهذا المرجع مسبقاً (${dup.transfer_no})`);
  }

  const cfg = await getCurrencyConfig(db);
  const trId = uid();
  const transferNo = generateTransferNo();
  const t = nowIso();

  await db.run(
    `INSERT INTO stock_transfers (
      id,transfer_no,from_branch_id,to_branch_id,source_ref,status,notes,
      dispatched_by,dispatched_at,received_by,received_at,created_at,updated_at
    ) VALUES (?,?,?,?,?,'in_transit',?,?,?,'','',?,?)`,
    [trId, transferNo, fromBranchId, toBranchId, cleanRef, String(notes || '').trim().slice(0, 400), actor.id, t, t, t]
  );

  const seenUnits = new Set();

  for (const raw of itemsIn) {
    const product = await db.get('SELECT * FROM products WHERE id=? AND active=1', [String(raw.product_id || '').trim()]);
    if (!product) throw httpError(404, `المنتج غير موجود (${raw.product_id})`);

    if (Number(product.is_serialized) === 1) {
      const codes = Array.isArray(raw.imeis) ? raw.imeis : (Array.isArray(raw.imei_unit_ids) ? raw.imei_unit_ids : []);
      if (!codes.length) throw httpError(400, `الصنف (${product.name}) متتبَّع بالـ IMEI — حدد أرقام IMEI المطلوب تحويلها`);

      for (const c of codes) {
        const clean = normImei(c);
        const unit = await db.get(
          'SELECT * FROM imei_units WHERE (id=? OR imei1=? OR imei2=?) AND product_id=?',
          [String(c).trim(), clean, clean, product.id]
        );
        if (!unit) throw httpError(404, `جهاز IMEI (${c}) غير موجود لهذا الصنف`);
        if (unit.branch_id !== fromBranchId) throw httpError(400, `الجهاز (${unit.imei1}) ليس في الفرع المرسل (${fromBranchId})`);
        if (unit.status !== 'in_stock') throw httpError(400, `الجهاز (${unit.imei1}) غير متاح للتحويل — حالته الحالية: ${unit.status}`);
        if (seenUnits.has(unit.id)) throw httpError(409, `تكرار جهاز IMEI (${unit.imei1}) داخل نفس أمر التحويل`);
        seenUnits.add(unit.id);

        const itemId = uid();
        await db.run(
          'INSERT INTO stock_transfer_items (id,transfer_id,product_id,imei_unit_id,expected_qty,scanned_qty,received_qty,unit_cost_base,created_at) VALUES (?,?,?,?,1,0,0,?,?)',
          [itemId, trId, product.id, unit.id, Number(unit.base_cost_amount) || 0, t]
        );

        await db.run("UPDATE imei_units SET status='in_transit', updated_at=? WHERE id=?", [t, unit.id]);
        await appendImeiTimeline({
          imeiUnitId: unit.id, eventType: 'transfer_dispatched',
          fromBranchId, toBranchId, fromStatus: 'in_stock', toStatus: 'in_transit',
          referenceType: 'stock_transfer', referenceId: trId,
          note: `شحن تحويل ${transferNo} من ${fromB.name} إلى ${toB.name}`, actor,
        });

        await recordStockMovement({
          branchId: fromBranchId, productId: product.id, imeiUnitId: unit.id,
          movementType: 'transfer_out', qtyDelta: -1,
          unitCost: Number(unit.base_cost_amount) || 0,
          currency: unit.base_currency || cfg.baseCurrency, fxRate: 1,
          baseCurrency: unit.base_currency || cfg.baseCurrency,
          baseUnitCost: Number(unit.base_cost_amount) || 0,
          sourceRef: `tr_out:${trId}:imei:${unit.id}`,
          referenceType: 'stock_transfer', referenceId: trId,
          notes: `تحويل صادر ${transferNo} إلى ${toBranchId} — IMEI ${unit.imei1}`, actor,
        });
        await adjustInTransit(toBranchId, product.id, 1);
      }
    } else {
      const qty = Math.trunc(Number(raw.qty));
      if (!Number.isFinite(qty) || qty <= 0) throw httpError(400, `الكمية يجب أن تكون أكبر من صفر للصنف ${product.name}`);
      const stock = await ensureBranchStock(fromBranchId, product.id);
      const unitCostBase = Number(stock.avg_cost_base) || 0;
      const itemId = uid();
      await db.run(
        'INSERT INTO stock_transfer_items (id,transfer_id,product_id,imei_unit_id,expected_qty,scanned_qty,received_qty,unit_cost_base,created_at) VALUES (?,?,?,NULL,?,0,0,?,?)',
        [itemId, trId, product.id, qty, unitCostBase, t]
      );
      await recordStockMovement({
        branchId: fromBranchId, productId: product.id,
        movementType: 'transfer_out', qtyDelta: -qty,
        unitCost: unitCostBase, currency: stock.base_currency || cfg.baseCurrency, fxRate: 1,
        baseCurrency: stock.base_currency || cfg.baseCurrency, baseUnitCost: unitCostBase,
        sourceRef: `tr_out:${trId}:item:${itemId}`,
        referenceType: 'stock_transfer', referenceId: trId,
        notes: `تحويل صادر ${transferNo} إلى ${toBranchId}`, actor,
      });
      await adjustInTransit(toBranchId, product.id, qty);
    }
  }

  return getTransferDetails(trId);
}

async function scanTransferItem({ transferId, code, qty = 1, actor }) {
  const details = await getTransferDetails(transferId);
  if (!details) throw httpError(404, 'أمر التحويل غير موجود');
  if (details.transfer.status !== 'in_transit') throw httpError(400, 'لا يمكن المسح — أمر التحويل ليس قيد النقل');

  const rawCode = String(code || '').trim();
  if (!rawCode) throw httpError(400, 'أدخل الباركود أو رقم IMEI للمسح');
  const cleanImei = normImei(rawCode);
  const upperCode = rawCode.toUpperCase();

  const serItem = details.items.find((it) => it.imei_unit_id && (it.imei1 === cleanImei || it.imei2 === cleanImei || (it.serial_no && it.serial_no.toUpperCase() === upperCode)));
  if (serItem) {
    if (serItem.scanned_qty >= 1) throw httpError(409, `تم مسح الجهاز (${serItem.imei1}) مسبقاً في هذا التحويل`);
    const t = nowIso();
    await db.run('UPDATE stock_transfer_items SET scanned_qty=1 WHERE id=?', [serItem.id]);
    await db.run(
      'INSERT INTO stock_transfer_scans (id,transfer_id,transfer_item_id,scanned_code,qty,scanned_by,scanned_at) VALUES (?,?,?,?,1,?,?)',
      [uid(), transferId, serItem.id, serItem.imei1, actor.id, t]
    );
    await db.run('UPDATE stock_transfers SET updated_at=? WHERE id=?', [t, transferId]);
    return getTransferDetails(transferId);
  }

  const scanQty = Math.trunc(Number(qty) || 1);
  if (scanQty <= 0) throw httpError(400, 'كمية المسح يجب أن تكون موجبة');
  const nonSerItem = details.items.find((it) => !it.imei_unit_id && ((it.barcode && it.barcode === rawCode) || (it.sku && it.sku.toUpperCase() === upperCode)));
  if (!nonSerItem) {
    throw httpError(404, `الكود (${rawCode}) غير مطابق لأي بند في أمر التحويل ${details.transfer.transfer_no}`);
  }
  if (nonSerItem.scanned_qty + scanQty > nonSerItem.expected_qty) {
    throw httpError(400, `الكمية الممسوحة (${nonSerItem.scanned_qty + scanQty}) تتجاوز الكمية المرسلة (${nonSerItem.expected_qty}) للصنف ${nonSerItem.product_name}`);
  }
  const t = nowIso();
  await db.run('UPDATE stock_transfer_items SET scanned_qty=scanned_qty+? WHERE id=?', [scanQty, nonSerItem.id]);
  await db.run(
    'INSERT INTO stock_transfer_scans (id,transfer_id,transfer_item_id,scanned_code,qty,scanned_by,scanned_at) VALUES (?,?,?,?,?,?,?)',
    [uid(), transferId, nonSerItem.id, rawCode, scanQty, actor.id, t]
  );
  await db.run('UPDATE stock_transfers SET updated_at=? WHERE id=?', [t, transferId]);
  return getTransferDetails(transferId);
}

async function receiveTransfer({ transferId, allowDiscrepancy = false, note = '', actor }) {
  const details = await getTransferDetails(transferId);
  if (!details) throw httpError(404, 'أمر التحويل غير موجود');
  if (details.transfer.status !== 'in_transit') throw httpError(400, 'تم استلام أو إلغاء هذا التحويل مسبقاً');

  const { transfer, items, progress } = details;
  if (!progress.all_scanned && !allowDiscrepancy) {
    throw httpError(400, `يلزم مسح جميع البنود قبل تأكيد الاستلام — المتبقي: ${progress.remaining} من ${progress.total_expected}`);
  }

  const cfg = await getCurrencyConfig(db);
  const t = nowIso();

  for (const it of items) {
    await adjustInTransit(transfer.to_branch_id, it.product_id, -it.expected_qty);
    await db.run('UPDATE stock_transfer_items SET received_qty=? WHERE id=?', [it.scanned_qty, it.id]);

    if (it.imei_unit_id) {
      if (it.scanned_qty >= 1) {
        await db.run(
          "UPDATE imei_units SET branch_id=?, status='in_stock', updated_at=? WHERE id=?",
          [transfer.to_branch_id, t, it.imei_unit_id]
        );
        await appendImeiTimeline({
          imeiUnitId: it.imei_unit_id, eventType: 'transfer_received',
          fromBranchId: transfer.from_branch_id, toBranchId: transfer.to_branch_id,
          fromStatus: 'in_transit', toStatus: 'in_stock',
          referenceType: 'stock_transfer', referenceId: transfer.id,
          note: note || `تأكيد استلام التحويل ${transfer.transfer_no} بالمسح`, actor,
        });
        await recordStockMovement({
          branchId: transfer.to_branch_id, productId: it.product_id, imeiUnitId: it.imei_unit_id,
          movementType: 'transfer_in', qtyDelta: 1,
          unitCost: it.unit_cost_base, currency: cfg.baseCurrency, fxRate: 1,
          baseCurrency: cfg.baseCurrency, baseUnitCost: it.unit_cost_base,
          sourceRef: `tr_in:${transfer.id}:imei:${it.imei_unit_id}`,
          referenceType: 'stock_transfer', referenceId: transfer.id,
          notes: `استلام تحويل ${transfer.transfer_no} — IMEI ${it.imei1}`, actor,
        });
      } else {
        await db.run("UPDATE imei_units SET status='missing', updated_at=? WHERE id=?", [t, it.imei_unit_id]);
        await appendImeiTimeline({
          imeiUnitId: it.imei_unit_id, eventType: 'stocktake_missing',
          fromBranchId: transfer.from_branch_id, toBranchId: transfer.to_branch_id,
          fromStatus: 'in_transit', toStatus: 'missing',
          referenceType: 'stock_transfer', referenceId: transfer.id,
          note: note || `عجز تحويل ${transfer.transfer_no} — لم يُمسح الجهاز عند الاستلام`, actor,
        });
      }
    } else if (it.scanned_qty > 0) {
      await recordStockMovement({
        branchId: transfer.to_branch_id, productId: it.product_id,
        movementType: 'transfer_in', qtyDelta: it.scanned_qty,
        unitCost: it.unit_cost_base, currency: cfg.baseCurrency, fxRate: 1,
        baseCurrency: cfg.baseCurrency, baseUnitCost: it.unit_cost_base,
        sourceRef: `tr_in:${transfer.id}:item:${it.id}`,
        referenceType: 'stock_transfer', referenceId: transfer.id,
        notes: `استلام تحويل ${transfer.transfer_no} من ${transfer.from_branch_id}`, actor,
      });
    }
  }

  const finalStatus = progress.all_scanned ? 'received' : 'received_discrepancy';
  await db.run(
    'UPDATE stock_transfers SET status=?, received_by=?, received_at=?, updated_at=? WHERE id=?',
    [finalStatus, actor.id, t, t, transfer.id]
  );
  return getTransferDetails(transfer.id);
}

async function cancelTransfer({ transferId, reason = '', actor }) {
  const details = await getTransferDetails(transferId);
  if (!details) throw httpError(404, 'أمر التحويل غير موجود');
  if (details.transfer.status !== 'in_transit') throw httpError(400, 'لا يمكن إلغاء تحويل مستلَم أو ملغى مسبقاً');
  if (details.progress.total_scanned > 0) throw httpError(400, 'لا يمكن إلغاء التحويل بعد بدء المسح في الفرع المستلم');

  const cfg = await getCurrencyConfig(db);
  const t = nowIso();
  const { transfer, items } = details;

  for (const it of items) {
    await adjustInTransit(transfer.to_branch_id, it.product_id, -it.expected_qty);
    if (it.imei_unit_id) {
      await db.run("UPDATE imei_units SET status='in_stock', updated_at=? WHERE id=?", [t, it.imei_unit_id]);
      await appendImeiTimeline({
        imeiUnitId: it.imei_unit_id, eventType: 'transfer_cancelled',
        fromBranchId: transfer.from_branch_id, toBranchId: transfer.from_branch_id,
        fromStatus: 'in_transit', toStatus: 'in_stock',
        referenceType: 'stock_transfer', referenceId: transfer.id,
        note: reason || `إلغاء التحويل ${transfer.transfer_no} وإعادة الجهاز للفرع المرسل`, actor,
      });
    }
    await recordStockMovement({
      branchId: transfer.from_branch_id, productId: it.product_id, imeiUnitId: it.imei_unit_id || null,
      movementType: 'adjustment_in', qtyDelta: it.expected_qty,
      unitCost: it.unit_cost_base, currency: cfg.baseCurrency, fxRate: 1,
      baseCurrency: cfg.baseCurrency, baseUnitCost: it.unit_cost_base,
      sourceRef: `tr_cancel:${transfer.id}:item:${it.id}`,
      referenceType: 'stock_transfer_cancel', referenceId: transfer.id,
      notes: reason || `استرداد رصيد إلغاء التحويل ${transfer.transfer_no}`, actor,
    });
  }

  await db.run("UPDATE stock_transfers SET status='cancelled', updated_at=? WHERE id=?", [t, transfer.id]);
  return getTransferDetails(transfer.id);
}

module.exports = { getTransferDetails, dispatchTransfer, scanTransferItem, receiveTransfer, cancelTransfer };
