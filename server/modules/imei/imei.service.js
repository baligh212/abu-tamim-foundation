'use strict';
const db = require('../../db/client');
const { PHONE_CONDITION_LABELS, IMEI_STATUS_LABELS } = require('../../config/constants');
const { uid, nowIso } = require('../../shared/crypto');
const { snapshotAmount, normCurrency } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { isValidImei, normImei, isValidSerial, isValidCondition, isValidImeiStatus, roundMoney } = require('../../shared/validators');

function formatImeiUnit(u) {
  if (!u) return null;
  return {
    ...u,
    battery_health_pct: Number(u.battery_health_pct) || 100,
    cost_amount: Number(u.cost_amount) || 0,
    fx_rate_at_txn: Number(u.fx_rate_at_txn) || 1,
    base_cost_amount: Number(u.base_cost_amount) || 0,
    warranty_days: Number(u.warranty_days) || 0,
    condition_label: PHONE_CONDITION_LABELS[u.condition] || u.condition,
    status_label: IMEI_STATUS_LABELS[u.status] || u.status,
  };
}

async function appendImeiTimeline({
  imeiUnitId, eventType, fromBranchId = '', toBranchId = '',
  fromStatus = '', toStatus = '', referenceType = '', referenceId = '', note = '', actor = null,
}) {
  const id = uid();
  await db.run(
    `INSERT INTO imei_timeline (
      id,imei_unit_id,event_type,from_branch_id,to_branch_id,from_status,to_status,
      reference_type,reference_id,note,actor_id,actor_name,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id, imeiUnitId, eventType, String(fromBranchId || ''), String(toBranchId || ''),
      String(fromStatus || ''), String(toStatus || ''), String(referenceType || ''),
      String(referenceId || ''), String(note || '').slice(0, 400),
      actor ? actor.id : 'system', actor ? actor.name : 'system', nowIso(),
    ]
  );
  return db.get('SELECT * FROM imei_timeline WHERE id=?', [id]);
}

async function registerImeiUnit({
  productId, branchId, imei1, imei2 = '', serialNo = '', condition = 'new_sealed',
  batteryHealthPct = 100, cosmeticNotes = '', costAmount = 0, costCurrency = 'SAR',
  fxRate = null, baseCurrency = '', baseCostAmount = null, supplierId = null,
  purchaseId = null, warrantyDays = 0, eventType = 'stock_in', referenceType = '',
  referenceId = '', note = '', actor = null,
}) {
  const clean1 = normImei(imei1);
  const clean2 = normImei(imei2);
  const cleanSerial = String(serialNo || '').trim().toUpperCase();

  if (!isValidImei(clean1)) {
    throw httpError(400, `رقم IMEI غير صالح (${imei1}) — يجب أن يتكون من 15 رقماً ويطابق رقم التحقق Luhn`);
  }
  if (clean2) {
    if (!isValidImei(clean2)) throw httpError(400, `رقم IMEI2 غير صالح (${imei2})`);
    if (clean2 === clean1) throw httpError(400, 'لا يمكن تطابق IMEI1 و IMEI2 لنفس الجهاز');
  }
  if (cleanSerial && !isValidSerial(cleanSerial)) {
    throw httpError(400, 'صيغة الرقم التسلسلي (Serial) غير صحيحة');
  }
  if (!isValidCondition(condition)) {
    throw httpError(400, 'حالة الجهاز غير صحيحة (يجب اختيار إحدى الحالات الـ 5)');
  }

  const dup1 = await db.get('SELECT id, imei1 FROM imei_units WHERE imei1=? OR imei2=?', [clean1, clean1]);
  if (dup1) throw httpError(409, `رقم IMEI مسجّل مسبقاً في النظام (${clean1})`);
  if (clean2) {
    const dup2 = await db.get('SELECT id FROM imei_units WHERE imei1=? OR imei2=?', [clean2, clean2]);
    if (dup2) throw httpError(409, `رقم IMEI2 مسجّل مسبقاً في النظام (${clean2})`);
  }
  if (cleanSerial) {
    const dupS = await db.get('SELECT id FROM imei_units WHERE serial_no=?', [cleanSerial]);
    if (dupS) throw httpError(409, `الرقم التسلسلي مسجّل مسبقاً في النظام (${cleanSerial})`);
  }

  let cur, rate, baseCur, baseCost;
  if (fxRate && baseCurrency && baseCostAmount !== null && baseCostAmount !== undefined) {
    cur = normCurrency(costCurrency || baseCurrency, baseCurrency);
    rate = Number(fxRate);
    baseCur = normCurrency(baseCurrency, 'SAR');
    baseCost = roundMoney(baseCostAmount);
  } else {
    const snap = await snapshotAmount(db, Number(costAmount) || 0, costCurrency);
    cur = snap.currency;
    rate = snap.fx_rate_at_txn;
    baseCur = snap.base_currency;
    baseCost = snap.base_amount;
  }

  const id = uid(), t = nowIso();
  const battery = Math.max(0, Math.min(100, Number(batteryHealthPct) || 100));
  await db.run(
    `INSERT INTO imei_units (
      id,product_id,branch_id,imei1,imei2,serial_no,condition,battery_health_pct,cosmetic_notes,status,
      cost_currency,cost_amount,fx_rate_at_txn,base_currency,base_cost_amount,
      supplier_id,purchase_id,warranty_days,sold_at,created_by,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,'in_stock',?,?,?,?,?,?,?,?,'',?,?,?)`,
    [
      id, productId, branchId, clean1, clean2, cleanSerial, condition, battery,
      String(cosmeticNotes || '').trim().slice(0, 300),
      cur, roundMoney(costAmount), rate, baseCur, baseCost,
      supplierId || null, purchaseId || null, Math.max(0, Math.trunc(Number(warrantyDays) || 0)),
      actor ? actor.id : 'system', t, t,
    ]
  );

  await appendImeiTimeline({
    imeiUnitId: id, eventType, toBranchId: branchId, toStatus: 'in_stock',
    referenceType, referenceId,
    note: note || `تسجيل الجهاز (${PHONE_CONDITION_LABELS[condition] || condition})`,
    actor,
  });

  const created = await db.get('SELECT * FROM imei_units WHERE id=?', [id]);
  return formatImeiUnit(created);
}

async function getImeiWithTimeline(whereSql, params) {
  const unit = await db.get(
    `SELECT u.*, p.sku, p.barcode, p.name AS product_name, p.brand, p.model, p.storage, p.ram, p.color, b.name AS branch_name
     FROM imei_units u
     JOIN products p ON p.id=u.product_id
     JOIN branches b ON b.id=u.branch_id
     WHERE ${whereSql}`,
    params
  );
  if (!unit) return null;
  const timeline = await db.all('SELECT * FROM imei_timeline WHERE imei_unit_id=? ORDER BY created_at ASC', [unit.id]);
  return { unit: formatImeiUnit(unit), timeline };
}

function validateStatusTransition(curStatus, nextStatus) {
  if (!isValidImeiStatus(nextStatus)) throw httpError(400, 'حالة الجهاز التشغيلية غير صالحة');
  if (curStatus === 'in_transit' && nextStatus !== 'in_transit') {
    throw httpError(400, 'الجهاز قيد التحويل بين فرعين — يجب استلامه أو إلغاء التحويل من وحدة التحويلات');
  }
  if (curStatus === 'sold' && !['returned', 'in_repair'].includes(nextStatus)) {
    throw httpError(400, 'الجهاز مُباع بالفعل — يمكن نقله فقط إلى مرتجع أو صيانة');
  }
}

module.exports = { formatImeiUnit, appendImeiTimeline, registerImeiUnit, getImeiWithTimeline, validateStatusTransition };
