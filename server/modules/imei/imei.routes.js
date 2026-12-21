'use strict';
const express = require('express');
const db = require('../../db/client');
const { nowIso } = require('../../shared/crypto');
const { ah, txh, httpError } = require('../../shared/http');
const { normImei, isValidCondition } = require('../../shared/validators');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm, canViewCostPrice } = require('../../middleware/rbac');
function maskImeiCost(u, show) { return show ? u : { ...u, cost_amount: null, base_cost_amount: null, cost_hidden: true }; }
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch, recordStockMovement } = require('../inventory/stock.service');
const { formatImeiUnit, registerImeiUnit, appendImeiTimeline, getImeiWithTimeline, validateStatusTransition } = require('./imei.service');

function createImeiRouter() {
  const router = express.Router();

  router.get('/', requireAuth, enforceBranchScope, requirePerm('imei', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('u.branch_id=?'); params.push(req.branchScope); }
    if (req.query.product_id) { conds.push('u.product_id=?'); params.push(String(req.query.product_id).trim()); }
    if (req.query.status) { conds.push('u.status=?'); params.push(String(req.query.status).trim()); }
    if (req.query.condition) { conds.push('u.condition=?'); params.push(String(req.query.condition).trim()); }
    if (req.query.q) {
      const q = '%' + String(req.query.q).trim() + '%';
      conds.push('(u.imei1 LIKE ? OR u.imei2 LIKE ? OR LOWER(u.serial_no) LIKE LOWER(?) OR LOWER(p.name) LIKE LOWER(?))');
      params.push(q, q, q, q);
    }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 100));
    const rows = await db.all(
      `SELECT u.*, p.sku, p.name AS product_name, p.brand, p.model, p.storage, p.color, b.name AS branch_name
       FROM imei_units u
       JOIN products p ON p.id=u.product_id
       JOIN branches b ON b.id=u.branch_id${w}
       ORDER BY u.created_at DESC LIMIT ${limit}`,
      params
    );
    const show = canViewCostPrice(req.user);
    res.json({ ok: true, count: rows.length, can_view_cost: show, units: rows.map((r) => maskImeiCost(formatImeiUnit(r), show)) });
  }));

  router.get('/lookup/:code', requireAuth, enforceBranchScope, requirePerm('imei', 'read'), ah(async (req, res) => {
    const raw = String(req.params.code || '').trim();
    const cleanedImei = normImei(raw);
    const cleanedSerial = raw.toUpperCase();
    const found = await getImeiWithTimeline('(u.imei1=? OR u.imei2=? OR u.serial_no=?)', [cleanedImei, cleanedImei, cleanedSerial]);
    if (!found) throw httpError(404, 'لم يُعثر على جهاز بهذا الرقم التسلسلي أو IMEI');
    if (!assertRecordBranch(req, found.unit.branch_id)) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'imei_unit', entityId: found.unit.id, branchId: req.user.branch_id, summary: `محاولة استعلام عن جهاز IMEI (${found.unit.imei1}) يتبع فرعاً آخر (${found.unit.branch_id})` });
      throw httpError(403, 'هذا الجهاز مسجّل في فرع آخر خارج نطاقك');
    }
    const show = canViewCostPrice(req.user);
    res.json({ ok: true, can_view_cost: show, unit: maskImeiCost(found.unit, show), timeline: found.timeline });
  }));

  router.get('/:id/timeline', requireAuth, enforceBranchScope, requirePerm('imei', 'read'), ah(async (req, res) => {
    const found = await getImeiWithTimeline('u.id=?', [req.params.id]);
    if (!found) throw httpError(404, 'الجهاز غير موجود');
    if (!assertRecordBranch(req, found.unit.branch_id)) throw httpError(403, 'هذا الجهاز يتبع فرعاً آخر');
    const show = canViewCostPrice(req.user);
    res.json({ ok: true, can_view_cost: show, unit: maskImeiCost(found.unit, show), timeline: found.timeline });
  }));

  router.post('/', requireAuth, enforceBranchScope, requirePerm('imei', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const product = await db.get('SELECT * FROM products WHERE id=? AND active=1', [String(b.product_id || '').trim()]);
    if (!product) throw httpError(404, 'المنتج غير موجود في الكتالوج');
    if (Number(product.is_serialized) !== 1) throw httpError(400, 'هذا المنتج غير مفعّل للتتبع بالـ IMEI');

    const unit = await registerImeiUnit({
      productId: product.id,
      branchId: branch.id,
      imei1: b.imei1,
      imei2: b.imei2 || '',
      serialNo: b.serial_no || '',
      condition: b.condition || product.default_condition,
      batteryHealthPct: b.battery_health_pct !== undefined ? Number(b.battery_health_pct) : product.battery_health_pct,
      cosmeticNotes: b.cosmetic_notes || '',
      costAmount: b.cost_amount !== undefined ? Number(b.cost_amount) : Number(product.cost_price) || 0,
      costCurrency: b.cost_currency || product.price_currency || 'SAR',
      warrantyDays: b.warranty_days !== undefined ? Number(b.warranty_days) : Number(product.warranty_days) || 0,
      eventType: 'stock_in',
      referenceType: 'direct_imei_intake',
      referenceId: b.source_ref || '',
      note: b.notes || 'إدخال مباشر لجهاز بالـ IMEI',
      actor: req.user,
    });

    await recordStockMovement({
      branchId: branch.id,
      productId: product.id,
      imeiUnitId: unit.id,
      movementType: b.opening_balance ? 'opening_balance' : 'adjustment_in',
      qtyDelta: 1,
      unitCost: unit.cost_amount,
      currency: unit.cost_currency,
      fxRate: unit.fx_rate_at_txn,
      baseCurrency: unit.base_currency,
      baseUnitCost: unit.base_cost_amount,
      sourceRef: b.source_ref ? `imei_in:${b.source_ref}` : `imei_in:${unit.id}`,
      referenceType: 'imei_unit',
      referenceId: unit.id,
      notes: `إدخال جهاز IMEI ${unit.imei1}`,
      actor: req.user,
    });

    await writeAudit(req, { action: 'create', entityType: 'imei_unit', entityId: unit.id, branchId: branch.id, summary: `تسجيل جهاز IMEI ${unit.imei1} (${product.name})`, after: unit });
    res.status(201).json({ ok: true, unit });
  }));

  router.patch('/:id', requireAuth, enforceBranchScope, requirePerm('imei', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT * FROM imei_units WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'الجهاز غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا الجهاز يتبع فرعاً آخر');

    const b = req.body || {};
    const nextCondition = b.condition !== undefined ? String(b.condition).trim() : cur.condition;
    if (!isValidCondition(nextCondition)) throw httpError(400, 'حالة الهاتف غير صحيحة');
    const nextStatus = b.status !== undefined ? String(b.status).trim() : cur.status;
    if (nextStatus !== cur.status) validateStatusTransition(cur.status, nextStatus);

    const nextBattery = b.battery_health_pct !== undefined ? Math.max(0, Math.min(100, Number(b.battery_health_pct))) : cur.battery_health_pct;
    const nextNotes = b.cosmetic_notes !== undefined ? String(b.cosmetic_notes).trim().slice(0, 300) : cur.cosmetic_notes;
    const t = nowIso();

    const wasAvail = cur.status === 'in_stock';
    const isAvail = nextStatus === 'in_stock';
    if (wasAvail && !isAvail && ['damaged', 'written_off', 'missing'].includes(nextStatus)) {
      await recordStockMovement({
        branchId: cur.branch_id, productId: cur.product_id, imeiUnitId: cur.id,
        movementType: 'adjustment_out', qtyDelta: -1,
        unitCost: cur.cost_amount, currency: cur.cost_currency, fxRate: cur.fx_rate_at_txn,
        baseCurrency: cur.base_currency, baseUnitCost: cur.base_cost_amount,
        sourceRef: `imei_status_out:${cur.id}:${t}`, referenceType: 'imei_status_change', referenceId: cur.id,
        notes: b.note || `تغيير حالة الجهاز إلى ${nextStatus}`, actor: req.user,
      });
    } else if (!wasAvail && isAvail && ['damaged', 'missing', 'returned', 'in_repair'].includes(cur.status)) {
      await recordStockMovement({
        branchId: cur.branch_id, productId: cur.product_id, imeiUnitId: cur.id,
        movementType: 'adjustment_in', qtyDelta: 1,
        unitCost: cur.cost_amount, currency: cur.cost_currency, fxRate: cur.fx_rate_at_txn,
        baseCurrency: cur.base_currency, baseUnitCost: cur.base_cost_amount,
        sourceRef: `imei_status_in:${cur.id}:${t}`, referenceType: 'imei_status_change', referenceId: cur.id,
        notes: b.note || 'إعادة الجهاز إلى المخزن المتاح', actor: req.user,
      });
    }

    await db.run(
      'UPDATE imei_units SET condition=?, battery_health_pct=?, cosmetic_notes=?, status=?, updated_at=? WHERE id=?',
      [nextCondition, nextBattery, nextNotes, nextStatus, t, cur.id]
    );

    if (nextCondition !== cur.condition) {
      await appendImeiTimeline({
        imeiUnitId: cur.id, eventType: 'condition_changed', fromBranchId: cur.branch_id, toBranchId: cur.branch_id,
        fromStatus: cur.status, toStatus: nextStatus,
        note: b.note || `تغيير حالة الهاتف من ${cur.condition} إلى ${nextCondition}`, actor: req.user,
      });
    }
    if (nextStatus !== cur.status) {
      await appendImeiTimeline({
        imeiUnitId: cur.id, eventType: 'status_changed', fromBranchId: cur.branch_id, toBranchId: cur.branch_id,
        fromStatus: cur.status, toStatus: nextStatus,
        note: b.note || `تغيير الحالة التشغيلية من ${cur.status} إلى ${nextStatus}`, actor: req.user,
      });
    }

    const updated = await db.get('SELECT * FROM imei_units WHERE id=?', [cur.id]);
    await writeAudit(req, { action: 'update', entityType: 'imei_unit', entityId: cur.id, branchId: cur.branch_id, summary: `تحديث بيانات جهاز IMEI ${cur.imei1}`, before: cur, after: updated });
    res.json({ ok: true, unit: formatImeiUnit(updated) });
  }));

  return router;
}

module.exports = { createImeiRouter };
