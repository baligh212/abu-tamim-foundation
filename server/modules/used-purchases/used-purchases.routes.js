'use strict';
const express = require('express');
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { snapshotAmount } = require('../../shared/currency');
const { ah, txh, httpError } = require('../../shared/http');
const { normPhone, normImei, isValidCondition, roundMoney } = require('../../shared/validators');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch, recordStockMovement } = require('../inventory/stock.service');
const { registerImeiUnit } = require('../imei/imei.service');
const { genCode } = require('../pos/pos.service');

function createUsedPurchasesRouter() {
  const router = express.Router();
  router.get('/', requireAuth, enforceBranchScope, requirePerm('imei', 'read'), ah(async (req, res) => {
    const conds = [], params = []; if (req.branchScope) { conds.push('up.branch_id=?'); params.push(req.branchScope); }
    const rows = await db.all(`SELECT up.*, p.name AS product_name, b.name AS branch_name FROM used_phone_purchases up JOIN products p ON p.id=up.product_id JOIN branches b ON b.id=up.branch_id${conds.length ? ' WHERE ' + conds.join(' AND ') : ''} ORDER BY up.created_at DESC LIMIT 80`, params);
    res.json({ ok: true, count: rows.length, vouchers: rows.map((r) => ({ ...r, inspection: JSON.parse(r.inspection_json || '{}') })) });
  }));
  router.get('/:id', requireAuth, enforceBranchScope, requirePerm('imei', 'read'), ah(async (req, res) => {
    const row = await db.get('SELECT up.*, p.name AS product_name, p.sku, b.name AS branch_name, b.address AS branch_address, b.phones AS branch_phones FROM used_phone_purchases up JOIN products p ON p.id=up.product_id JOIN branches b ON b.id=up.branch_id WHERE up.id=?', [req.params.id]);
    if (!row) throw httpError(404, 'سند شراء الجهاز المستعمل غير موجود');
    if (!assertRecordBranch(req, row.branch_id)) throw httpError(403, 'هذا السند يتبع فرعاً آخر');
    res.json({ ok: true, voucher: { ...row, inspection: JSON.parse(row.inspection_json || '{}') } });
  }));
  router.post('/', requireAuth, enforceBranchScope, requirePerm('imei', 'create'), txh(async (req, res) => {
    const b = req.body || {}, branch = await resolveActiveBranch(req, b.branch_id);
    const product = await db.get('SELECT * FROM products WHERE id=? AND active=1', [String(b.product_id || '').trim()]);
    if (!product) throw httpError(404, 'الصنف غير موجود في الكتالوج');
    const sellerName = String(b.seller_name || '').trim().slice(0, 120); if (!sellerName) throw httpError(400, 'أدخل اسم البائع / العميل');
    const cleanImei = normImei(b.imei1), cond = isValidCondition(b.device_condition) ? b.device_condition : 'used_good';
    const bat = Math.max(0, Math.min(100, Number(b.battery_health_pct) || 85)), amt = roundMoney(Number(b.amount) || 0);
    if (amt <= 0) throw httpError(400, 'أدخل مبلغ التقييم / الشراء الموجب');
    const insp = { screen_ok: b.screen_ok !== false, biometrics_ok: b.biometrics_ok !== false, camera_ok: b.camera_ok !== false, speakers_ok: b.speakers_ok !== false, icloud_frp_clear: b.icloud_frp_clear !== false, body_grade: String(b.body_grade || 'good').slice(0, 40) };
    if (!insp.icloud_frp_clear) throw httpError(400, 'لا يُقبل شراء أو استبدال جهاز مقفل بآي كلاود أو قفل الحماية');
    const snap = await snapshotAmount(db, amt, b.currency || 'SAR');
    const unit = await registerImeiUnit({ productId: product.id, branchId: branch.id, imei1: cleanImei, condition: cond, batteryHealthPct: bat, cosmeticNotes: b.notes || `شراء مستعمل من ${sellerName}`, costAmount: snap.amount, costCurrency: snap.currency, fxRate: snap.fx_rate_at_txn, baseCurrency: snap.base_currency, baseCostAmount: snap.base_amount, eventType: 'stock_in', referenceType: 'used_purchase', note: `سند شراء مستعمل من ${sellerName}`, actor: req.user });
    await recordStockMovement({ branchId: branch.id, productId: product.id, imeiUnitId: unit.id, movementType: 'adjustment_in', qtyDelta: 1, unitCost: snap.amount, currency: snap.currency, fxRate: snap.fx_rate_at_txn, baseCurrency: snap.base_currency, baseUnitCost: snap.base_amount, sourceRef: `used_purchase:${unit.id}`, referenceType: 'used_purchase', referenceId: unit.id, notes: `استلام هاتف مستعمل IMEI ${cleanImei}`, actor: req.user });
    const id = uid(), voucherNo = genCode('UPV'), t = nowIso();
    await db.run('INSERT INTO used_phone_purchases (id,voucher_no,branch_id,product_id,imei_unit_id,linked_sale_id,purchase_kind,seller_name,seller_phone,seller_national_id,imei1,device_condition,battery_health_pct,inspection_json,currency,amount,fx_rate_at_txn,base_currency,base_amount,payment_method,notes,created_by,created_by_name,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id, voucherNo, branch.id, product.id, unit.id, b.linked_sale_id || null, b.purchase_kind === 'trade_in' ? 'trade_in' : 'buy', sellerName, normPhone(b.seller_phone), String(b.seller_national_id || '').slice(0, 40), unit.imei1, cond, bat, JSON.stringify(insp), snap.currency, snap.amount, snap.fx_rate_at_txn, snap.base_currency, snap.base_amount, String(b.payment_method || 'cash').slice(0, 30), String(b.notes || '').slice(0, 300), req.user.id, req.user.name, t]);
    await writeAudit(req, { action: 'create', entityType: 'used_phone_purchase', entityId: id, branchId: branch.id, summary: `سند شراء/استبدال ${voucherNo} — IMEI ${unit.imei1} (${snap.base_amount} ${snap.base_currency})` });
    res.status(201).json({ ok: true, voucher: { ...(await db.get('SELECT * FROM used_phone_purchases WHERE id=?', [id])), inspection: insp }, unit });
  }));
  return router;
}
module.exports = { createUsedPurchasesRouter };
