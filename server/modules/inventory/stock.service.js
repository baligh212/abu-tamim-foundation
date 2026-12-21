'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { snapshotAmount, getCurrencyConfig, normCurrency } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { roundMoney } = require('../../shared/validators');

async function resolveActiveBranch(req, requestedBranchId) {
  const target = req.user.is_super_admin
    ? String(requestedBranchId || req.branchScope || '').trim().toLowerCase()
    : req.user.branch_id;
  if (!target) throw httpError(400, 'يرجى تحديد الفرع المستهدف للعملية');
  if (!req.user.is_super_admin && target !== req.user.branch_id) {
    throw httpError(403, 'غير مسموح بالوصول أو التعديل خارج نطاق فرعك');
  }
  const branch = await db.get('SELECT id, name, active FROM branches WHERE id=? AND active=1', [target]);
  if (!branch) throw httpError(404, 'الفرع المحدد غير موجود أو غير نشط');
  return branch;
}

async function ensureBranchStock(branchId, productId, defaultReorder) {
  const existing = await db.get('SELECT * FROM branch_stock WHERE branch_id=? AND product_id=?', [branchId, productId]);
  if (existing) return existing;
  const prod = await db.get('SELECT min_stock_alert FROM products WHERE id=?', [productId]);
  if (!prod) throw httpError(404, 'المنتج غير موجود في الكتالوج');
  const cfg = await getCurrencyConfig(db);
  const reorder = defaultReorder !== undefined ? Math.max(0, Number(defaultReorder) || 0) : (Number(prod.min_stock_alert) || 2);
  const t = nowIso();
  await db.run(
    'INSERT INTO branch_stock (branch_id,product_id,qty_on_hand,qty_reserved,qty_in_transit,reorder_level,avg_cost_base,base_currency,updated_at) VALUES (?,?,0,0,0,?,0,?,?) ON CONFLICT (branch_id, product_id) DO NOTHING',
    [branchId, productId, reorder, cfg.baseCurrency, t]
  );
  return db.get('SELECT * FROM branch_stock WHERE branch_id=? AND product_id=?', [branchId, productId]);
}

async function adjustInTransit(branchId, productId, delta) {
  const d = Math.trunc(Number(delta));
  if (!Number.isFinite(d) || d === 0) throw httpError(400, 'كمية التحويل يجب أن تكون عدداً صحيحاً غير صفري');
  await ensureBranchStock(branchId, productId);
  // Single atomic guarded update: no read-modify-write race, never negative.
  const row = await db.get(
    'UPDATE branch_stock SET qty_in_transit=qty_in_transit+?, updated_at=? WHERE branch_id=? AND product_id=? AND qty_in_transit+? >= 0 RETURNING qty_in_transit',
    [d, nowIso(), branchId, productId, d]
  );
  if (!row) throw httpError(400, 'كمية المخزون قيد التحويل لا يمكن أن تكون سالبة');
  return Number(row.qty_in_transit) || 0;
}

// Always run inside a transaction: SQLite serializes writers with
// BEGIN IMMEDIATE, PostgreSQL takes a row lock (SELECT ... FOR UPDATE)
// below, and the final UPDATE is atomic/guarded. Callers already inside a
// transaction join it via savepoint, keeping multi-item sales atomic.
async function recordStockMovement(args) {
  return db.tx(() => recordStockMovementTx(args));
}

async function recordStockMovementTx({
  branchId, productId, imeiUnitId = null, movementType, qtyDelta,
  unitCost = 0, currency = '', fxRate = null, baseCurrency = '', baseUnitCost = null,
  sourceRef = '', referenceType = '', referenceId = '', notes = '', actor = null,
}) {
  const delta = Math.trunc(Number(qtyDelta));
  if (!Number.isFinite(delta) || delta === 0) {
    throw httpError(400, 'كمية الحركة المخزنية يجب أن تكون عدداً صحيحاً غير صفري');
  }
  const cleanRef = String(sourceRef || '').trim();
  if (cleanRef) {
    const dup = await db.get('SELECT id FROM stock_movements WHERE source_ref=?', [cleanRef]);
    if (dup) throw httpError(409, 'تم تسجيل هذه الحركة المخزنية مسبقاً (منع ازدواج القيد)');
  }

  await ensureBranchStock(branchId, productId);
  const stock = db.usePg
    ? await db.get('SELECT * FROM branch_stock WHERE branch_id=? AND product_id=? FOR UPDATE', [branchId, productId])
    : await db.get('SELECT * FROM branch_stock WHERE branch_id=? AND product_id=?', [branchId, productId]);
  if (!stock) throw httpError(404, 'صف المخزون غير موجود');
  const curQty = Number(stock.qty_on_hand) || 0;
  const curAvg = Number(stock.avg_cost_base) || 0;
  const nextQty = curQty + delta;
  if (nextQty < 0) {
    throw httpError(400, `الرصيد المتاح (${curQty}) في فرع (${branchId}) غير كافٍ لخصم (${Math.abs(delta)})`);
  }

  let cur, rate, baseCur, bUnitCost;
  if (fxRate && baseCurrency && baseUnitCost !== null && baseUnitCost !== undefined) {
    cur = normCurrency(currency || baseCurrency, baseCurrency);
    rate = Number(fxRate);
    baseCur = normCurrency(baseCurrency, 'SAR');
    bUnitCost = roundMoney(baseUnitCost);
  } else {
    const snap = await snapshotAmount(db, Number(unitCost) || 0, currency);
    cur = snap.currency;
    rate = snap.fx_rate_at_txn;
    baseCur = snap.base_currency;
    bUnitCost = snap.base_amount;
  }

  if (delta < 0 && bUnitCost === 0 && curAvg > 0) bUnitCost = curAvg;

  let nextAvg = curAvg;
  if (delta > 0 && bUnitCost > 0) {
    const totalVal = (curQty * curAvg) + (delta * bUnitCost);
    nextAvg = nextQty > 0 ? roundMoney(totalVal / nextQty) : bUnitCost;
  } else if (curAvg === 0 && bUnitCost > 0) {
    nextAvg = bUnitCost;
  }

  const baseTotalCost = roundMoney(Math.abs(delta) * bUnitCost);
  const t = nowIso();

  const upd = await db.run(
    'UPDATE branch_stock SET qty_on_hand=qty_on_hand+?, avg_cost_base=?, base_currency=?, updated_at=? WHERE branch_id=? AND product_id=? AND qty_on_hand+? >= 0',
    [delta, nextAvg, baseCur, t, branchId, productId, delta]
  );
  if (!upd.changes) {
    throw httpError(409, `الرصيد المتاح في فرع (${branchId}) تغيّر أثناء العملية — أعد المحاولة`);
  }

  const id = uid();
  await db.run(
    `INSERT INTO stock_movements (
      id,branch_id,product_id,imei_unit_id,movement_type,qty_delta,balance_after,
      currency,unit_cost,fx_rate_at_txn,base_currency,base_unit_cost,base_total_cost,
      source_ref,reference_type,reference_id,notes,actor_id,actor_name,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id, branchId, productId, imeiUnitId || null, movementType, delta, nextQty,
      cur, roundMoney(unitCost), rate, baseCur, bUnitCost, baseTotalCost,
      cleanRef, String(referenceType || ''), String(referenceId || ''),
      String(notes || '').slice(0, 400),
      actor ? actor.id : 'system', actor ? actor.name : 'system', t,
    ]
  );

  const movement = await db.get('SELECT * FROM stock_movements WHERE id=?', [id]);
  return { movement, balance_after: nextQty, avg_cost_base: nextAvg };
}

module.exports = { resolveActiveBranch, ensureBranchStock, adjustInTransit, recordStockMovement };
