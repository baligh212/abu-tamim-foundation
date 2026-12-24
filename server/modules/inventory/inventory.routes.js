'use strict';
const express = require('express');
const db = require('../../db/client');
const { PHONE_CONDITIONS, PHONE_CONDITION_LABELS, PRODUCT_TYPES } = require('../../config/constants');
const { uid, nowIso } = require('../../shared/crypto');
const { ah, txh, httpError } = require('../../shared/http');
const { normCurrency } = require('../../shared/currency');
const { isValidSlug, isValidBarcode, isValidCondition, isValidProductType, roundMoney } = require('../../shared/validators');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { requirePerm, canViewCostPrice } = require('../../middleware/rbac');
const { detectCategoryFromName } = require('../../shared/category-detect');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch, ensureBranchStock, recordStockMovement } = require('./stock.service');

function parseSpecs(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch (e) { return {}; }
}

function formatProduct(p, showCost = true) {
  return {
    ...p,
    is_serialized: Boolean(p.is_serialized),
    active: Boolean(p.active),
    cost_price: showCost ? (Number(p.cost_price) || 0) : null,
    cost_hidden: !showCost,
    retail_price: Number(p.retail_price) || 0,
    wholesale_price: Number(p.wholesale_price) || 0,
    min_sell_price: Number(p.min_sell_price) || 0,
    battery_health_pct: Number(p.battery_health_pct) || 100,
    warranty_days: Number(p.warranty_days) || 0,
    min_stock_alert: Number(p.min_stock_alert) || 0,
    condition_label: PHONE_CONDITION_LABELS[p.default_condition] || p.default_condition,
    specs: parseSpecs(p.specs_json),
  };
}

async function upsertProductPrices(productId, prices, actor) {
  if (!prices || typeof prices !== 'object') return;
  for (const cur of ['SAR','YER','USD']) {
    const v = prices[cur]; if (!v || typeof v !== 'object') continue;
    await db.run(`INSERT INTO product_prices (product_id,currency,retail_price,wholesale_price,cost_price,updated_by,updated_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT (product_id,currency) DO UPDATE SET retail_price=excluded.retail_price, wholesale_price=excluded.wholesale_price, cost_price=excluded.cost_price, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      [productId, cur, roundMoney(Math.max(0,Number(v.retail_price)||0)), roundMoney(Math.max(0,Number(v.wholesale_price)||0)), roundMoney(Math.max(0,Number(v.cost_price)||0)), actor?actor.username:'', nowIso()]);
  }
}
async function productPrices(productId, showCost=true) {
  const rows = await db.all('SELECT currency,retail_price,wholesale_price,cost_price FROM product_prices WHERE product_id=? ORDER BY currency', [productId]);
  const out = {};
  for (const r of rows) out[r.currency] = { retail_price:Number(r.retail_price)||0, wholesale_price:Number(r.wholesale_price)||0, cost_price: showCost ? (Number(r.cost_price)||0) : null };
  return out;
}

function createInventoryRouter() {
  const router = express.Router();

  router.get('/meta', requireAuth, ah(async (req, res) => {
    res.json({
      ok: true,
      product_types: PRODUCT_TYPES,
      phone_conditions: PHONE_CONDITIONS.map((k) => ({ key: k, label: PHONE_CONDITION_LABELS[k] })),
    });
  }));

  router.get('/categories', requireAuth, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const rows = await db.all('SELECT * FROM categories ORDER BY sort_order ASC, name ASC');
    res.json({ ok: true, categories: rows });
  }));

  router.post('/categories', requireAuth, requirePerm('inventory', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const id = String(b.id || '').trim().toLowerCase() || ('cat_' + uid().slice(0, 8));
    const code = String(b.code || '').trim().toUpperCase();
    const name = String(b.name || '').trim().slice(0, 120);
    const productType = String(b.product_type || 'phone').trim();
    if (!isValidSlug(id)) throw httpError(400, 'معرّف التصنيف يجب أن يكون أحرفاً إنجليزية صغيرة وأرقاماً');
    if (!code || !name) throw httpError(400, 'أدخل رمز التصنيف واسمه');
    if (!isValidProductType(productType)) throw httpError(400, 'نوع الصنف غير صحيح');
    if (await db.get('SELECT id FROM categories WHERE id=? OR code=?', [id, code])) {
      throw httpError(409, 'معرّف أو رمز التصنيف مستخدم مسبقاً');
    }
    const t = nowIso();
    await db.run(
      'INSERT INTO categories (id,code,name,product_type,sort_order,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?)',
      [id, code, name, productType, Number(b.sort_order) || 10, t, t]
    );
    const created = await db.get('SELECT * FROM categories WHERE id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'category', entityId: id, summary: 'إضافة تصنيف: ' + name, after: created });
    res.status(201).json({ ok: true, category: created });
  }));

  router.get('/products', requireAuth, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.query.category_id) { conds.push('p.category_id=?'); params.push(String(req.query.category_id).trim()); }
    if (req.query.product_type) { conds.push('p.product_type=?'); params.push(String(req.query.product_type).trim()); }
    if (req.query.condition) { conds.push('p.default_condition=?'); params.push(String(req.query.condition).trim()); }
    if (req.query.brand) { conds.push('LOWER(p.brand) LIKE LOWER(?)'); params.push('%' + String(req.query.brand).trim() + '%'); }
    if (req.query.active !== 'all') { conds.push('p.active=1'); }
    if (req.query.q) {
      const q = '%' + String(req.query.q).trim() + '%';
      conds.push('(LOWER(p.name) LIKE LOWER(?) OR LOWER(p.sku) LIKE LOWER(?) OR LOWER(p.barcode) LIKE LOWER(?) OR LOWER(p.model) LIKE LOWER(?))');
      params.push(q, q, q, q);
    }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 100));
    const rows = await db.all(
      `SELECT p.*, c.name AS category_name FROM products p JOIN categories c ON c.id=p.category_id${w} ORDER BY p.created_at DESC LIMIT ${limit}`,
      params
    );
    const showCost = canViewCostPrice(req.user);
    res.json({ ok: true, count: rows.length, can_view_cost: showCost, products: rows.map((r) => formatProduct(r, showCost)) });
  }));

  router.get('/products/:id', requireAuth, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const row = await db.get(
      'SELECT p.*, c.name AS category_name FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=?',
      [req.params.id]
    );
    if (!row) throw httpError(404, 'المنتج غير موجود');
    const showCost = canViewCostPrice(req.user);
    res.json({ ok: true, can_view_cost: showCost, product: { ...formatProduct(row, showCost), prices: await productPrices(row.id, showCost) } });
  }));

  router.post('/products', requireAuth, requirePerm('inventory', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const categoryId = String(b.category_id || '').trim();
    const sku = String(b.sku || '').trim().toUpperCase();
    const barcode = String(b.barcode || '').trim();
    const name = String(b.name || '').trim().slice(0, 180);
    const productType = String(b.product_type || 'phone').trim();
    const condition = String(b.default_condition || 'new_sealed').trim();
    const isSerialized = b.is_serialized !== undefined ? (b.is_serialized ? 1 : 0) : (productType === 'phone' ? 1 : 0);

    if (!categoryId || !sku || !name) throw httpError(400, 'أدخل التصنيف ورمز الصنف واسم المنتج');
    if (!(await db.get('SELECT id FROM categories WHERE id=? AND active=1', [categoryId]))) {
      throw httpError(400, 'التصنيف المختار غير موجود أو غير نشط');
    }
    if (!isValidProductType(productType)) throw httpError(400, 'نوع الصنف غير صحيح');
    if (!isValidCondition(condition)) throw httpError(400, 'حالة الهاتف غير صحيحة (يجب اختيار إحدى الحالات الـ 5 المعتمدة)');
    if (!isValidBarcode(barcode)) throw httpError(400, 'صيغة الباركود غير صالحة');
    if (await db.get('SELECT id FROM products WHERE LOWER(sku)=LOWER(?)', [sku])) {
      throw httpError(409, 'رمز الصنف مستخدم لمنتج آخر مسبقاً');
    }
    if (barcode && await db.get('SELECT id FROM products WHERE barcode=?', [barcode])) {
      throw httpError(409, 'الباركود مسجّل لمنتج آخر مسبقاً');
    }

    const battery = Math.max(0, Math.min(100, b.battery_health_pct !== undefined ? Number(b.battery_health_pct) : 100));
    const specsJson = JSON.stringify(parseSpecs(b.specs || b.specs_json));
    const priceCurrency = normCurrency(b.price_currency, 'SAR');
    const id = uid(), t = nowIso();

    await db.run(
      `INSERT INTO products (
        id,category_id,sku,barcode,name,product_type,is_serialized,brand,model,storage,ram,color,network_spec,
        default_condition,battery_health_pct,specs_json,price_currency,cost_price,retail_price,wholesale_price,
        min_sell_price,warranty_days,min_stock_alert,active,created_by,created_at,updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
      [
        id, categoryId, sku, barcode, name, productType, isSerialized,
        String(b.brand || '').trim(), String(b.model || '').trim(),
        String(b.storage || '').trim(), String(b.ram || '').trim(),
        String(b.color || '').trim(), String(b.network_spec || '').trim(),
        condition, battery, specsJson, priceCurrency,
        roundMoney(Math.max(0, Number(b.cost_price) || 0)),
        roundMoney(Math.max(0, Number(b.retail_price) || 0)),
        roundMoney(Math.max(0, Number(b.wholesale_price) || 0)),
        roundMoney(Math.max(0, Number(b.min_sell_price) || 0)),
        Math.max(0, Math.trunc(Number(b.warranty_days) || 0)),
        Math.max(0, Math.trunc(b.min_stock_alert !== undefined ? Number(b.min_stock_alert) : 2)),
        req.user.id, t, t,
      ]
    );
    await upsertProductPrices(id, { [priceCurrency]: { retail_price:b.retail_price, wholesale_price:b.wholesale_price, cost_price:b.cost_price }, ...(b.prices||{}) }, req.user);
    const created = await db.get('SELECT p.*, c.name AS category_name FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'product', entityId: id, summary: `إضافة منتج للكتالوج: ${name} (${sku})`, after: formatProduct(created) });
    const showCost = canViewCostPrice(req.user);
    res.status(201).json({ ok: true, product: { ...formatProduct(created, showCost), prices: await productPrices(id, showCost) } });
  }));

  router.patch('/products/:id', requireAuth, requirePerm('inventory', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT * FROM products WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'المنتج غير موجود');
    const b = req.body || {};
    const barcode = b.barcode !== undefined ? String(b.barcode).trim() : cur.barcode;
    if (!isValidBarcode(barcode)) throw httpError(400, 'صيغة الباركود غير صالحة');
    if (barcode && barcode !== cur.barcode && await db.get('SELECT id FROM products WHERE barcode=? AND id<>?', [barcode, cur.id])) {
      throw httpError(409, 'الباركود مسجّل لمنتج آخر مسبقاً');
    }
    const condition = b.default_condition !== undefined ? String(b.default_condition).trim() : cur.default_condition;
    if (!isValidCondition(condition)) throw httpError(400, 'حالة الهاتف غير صحيحة');

    const t = nowIso();
    await db.run(
      `UPDATE products SET name=?, barcode=?, brand=?, model=?, storage=?, ram=?, color=?, network_spec=?,
       default_condition=?, battery_health_pct=?, specs_json=?, price_currency=?, cost_price=?, retail_price=?,
       wholesale_price=?, min_sell_price=?, warranty_days=?, min_stock_alert=?, active=?, updated_at=? WHERE id=?`,
      [
        b.name !== undefined ? String(b.name).trim().slice(0, 180) : cur.name,
        barcode,
        b.brand !== undefined ? String(b.brand).trim() : cur.brand,
        b.model !== undefined ? String(b.model).trim() : cur.model,
        b.storage !== undefined ? String(b.storage).trim() : cur.storage,
        b.ram !== undefined ? String(b.ram).trim() : cur.ram,
        b.color !== undefined ? String(b.color).trim() : cur.color,
        b.network_spec !== undefined ? String(b.network_spec).trim() : cur.network_spec,
        condition,
        b.battery_health_pct !== undefined ? Math.max(0, Math.min(100, Number(b.battery_health_pct))) : cur.battery_health_pct,
        (b.specs !== undefined || b.specs_json !== undefined) ? JSON.stringify(parseSpecs(b.specs || b.specs_json)) : cur.specs_json,
        b.price_currency !== undefined ? normCurrency(b.price_currency, cur.price_currency) : cur.price_currency,
        b.cost_price !== undefined ? roundMoney(Math.max(0, Number(b.cost_price) || 0)) : cur.cost_price,
        b.retail_price !== undefined ? roundMoney(Math.max(0, Number(b.retail_price) || 0)) : cur.retail_price,
        b.wholesale_price !== undefined ? roundMoney(Math.max(0, Number(b.wholesale_price) || 0)) : cur.wholesale_price,
        b.min_sell_price !== undefined ? roundMoney(Math.max(0, Number(b.min_sell_price) || 0)) : cur.min_sell_price,
        b.warranty_days !== undefined ? Math.max(0, Math.trunc(Number(b.warranty_days) || 0)) : cur.warranty_days,
        b.min_stock_alert !== undefined ? Math.max(0, Math.trunc(Number(b.min_stock_alert) || 0)) : cur.min_stock_alert,
        b.active !== undefined ? (b.active ? 1 : 0) : cur.active,
        t, cur.id,
      ]
    );
    await upsertProductPrices(cur.id, b.prices, req.user);
    const updated = await db.get('SELECT p.*, c.name AS category_name FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=?', [cur.id]);
    await writeAudit(req, { action: 'update', entityType: 'product', entityId: cur.id, summary: 'تحديث منتج: ' + updated.name, before: cur, after: updated });
    const showCost = canViewCostPrice(req.user);
    res.json({ ok: true, product: { ...formatProduct(updated, showCost), prices: await productPrices(cur.id, showCost) } });
  }));

  router.put('/products/:id/prices', requireAuth, requirePerm('inventory', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id FROM products WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'المنتج غير موجود');
    await upsertProductPrices(cur.id, (req.body || {}).prices || req.body, req.user);
    res.json({ ok: true, prices: await productPrices(cur.id, canViewCostPrice(req.user)) });
  }));

  router.get('/stock', requireAuth, enforceBranchScope, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('bs.branch_id=?'); params.push(req.branchScope); }
    if (req.query.product_id) { conds.push('bs.product_id=?'); params.push(String(req.query.product_id).trim()); }
    if (req.query.low_stock === '1') { conds.push('bs.qty_on_hand <= bs.reorder_level'); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(
      `SELECT bs.*, b.name AS branch_name, p.sku, p.barcode, p.name AS product_name, p.brand, p.model, p.is_serialized, p.retail_price, p.price_currency
       FROM branch_stock bs
       JOIN branches b ON b.id=bs.branch_id
       JOIN products p ON p.id=bs.product_id${w}
       ORDER BY bs.branch_id ASC, p.name ASC`,
      params
    );
    const showCost = canViewCostPrice(req.user);
    const items = rows.map((r) => ({
      ...r,
      qty_on_hand: Number(r.qty_on_hand) || 0,
      qty_reserved: Number(r.qty_reserved) || 0,
      qty_in_transit: Number(r.qty_in_transit) || 0,
      reorder_level: Number(r.reorder_level) || 0,
      avg_cost_base: showCost ? (Number(r.avg_cost_base) || 0) : null,
      stock_value_base: showCost ? roundMoney((Number(r.qty_on_hand) || 0) * (Number(r.avg_cost_base) || 0)) : null,
      is_low_stock: (Number(r.qty_on_hand) || 0) <= (Number(r.reorder_level) || 0),
      is_serialized: Boolean(r.is_serialized),
    }));
    const totalValueBase = showCost ? roundMoney(items.reduce((acc, it) => acc + (it.stock_value_base || 0), 0)) : null;
    res.json({ ok: true, count: items.length, can_view_cost: showCost, total_value_base: totalValueBase, stock: items });
  }));

  router.get('/movements', requireAuth, enforceBranchScope, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('sm.branch_id=?'); params.push(req.branchScope); }
    if (req.query.product_id) { conds.push('sm.product_id=?'); params.push(String(req.query.product_id).trim()); }
    if (req.query.movement_type) { conds.push('sm.movement_type=?'); params.push(String(req.query.movement_type).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const limit = Math.max(1, Math.min(300, parseInt(req.query.limit, 10) || 100));
    const rows = await db.all(
      `SELECT sm.*, p.sku, p.name AS product_name, b.name AS branch_name
       FROM stock_movements sm
       JOIN products p ON p.id=sm.product_id
       JOIN branches b ON b.id=sm.branch_id${w}
       ORDER BY sm.created_at DESC LIMIT ${limit}`,
      params
    );
    res.json({ ok: true, count: rows.length, movements: rows });
  }));

  router.post('/adjustments', requireAuth, enforceBranchScope, requirePerm('inventory', 'approve'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const product = await db.get('SELECT * FROM products WHERE id=?', [String(b.product_id || '').trim()]);
    if (!product) throw httpError(404, 'المنتج غير موجود');
    if (Number(product.is_serialized) === 1) {
      throw httpError(400, 'الأصناف المسلسلة (IMEI) لا تُعدَّل بكمية مباشرة؛ استخدم وحدة IMEI أو المشتريات أو الجرد');
    }
    const delta = Math.trunc(Number(b.qty_delta));
    if (!Number.isFinite(delta) || delta === 0) throw httpError(400, 'أدخل كمية تعديل صحيحة (موجبة أو سالبة)');
    const movementType = b.opening_balance ? 'opening_balance' : (delta > 0 ? 'adjustment_in' : 'adjustment_out');
    await ensureBranchStock(branch.id, product.id);
    const result = await recordStockMovement({
      branchId: branch.id,
      productId: product.id,
      movementType,
      qtyDelta: delta,
      unitCost: b.unit_cost !== undefined ? Number(b.unit_cost) : Number(product.cost_price) || 0,
      currency: b.currency || product.price_currency || 'SAR',
      sourceRef: b.source_ref || '',
      referenceType: 'manual_adjustment',
      referenceId: uid(),
      notes: String(b.notes || 'تسوية مخزنية يدوية').trim(),
      actor: req.user,
    });
    await writeAudit(req, {
      action: 'update',
      entityType: 'branch_stock',
      entityId: `${branch.id}:${product.id}`,
      branchId: branch.id,
      summary: `تسوية مخزنية (${delta > 0 ? '+' : ''}${delta}) للمنتج ${product.name} — الرصيد: ${result.balance_after}`,
      after: result.movement,
    });
    res.status(201).json({ ok: true, ...result });
  }));


  router.get('/barcode/:code', requireAuth, enforceBranchScope, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const raw = String(req.params.code || '').trim();
    if (!raw) throw httpError(400, 'أدخل الباركود أو SKU أو IMEI');
    const showCost = canViewCostPrice(req.user);
    const prod = await db.get('SELECT * FROM products WHERE active=1 AND (barcode=? OR LOWER(sku)=LOWER(?)) LIMIT 1', [raw, raw]); // v6.10.6
    if (prod) {
      const stock = req.branchScope
        ? await db.get('SELECT * FROM branch_stock WHERE branch_id=? AND product_id=?', [req.branchScope, prod.id])
        : await db.all('SELECT * FROM branch_stock WHERE product_id=?', [prod.id]);
      return res.json({ ok: true, found: true, match_type: 'product', product: formatProduct(prod, showCost), stock });
    }
    const clean = raw.replace(/[\s-]+/g, '');
    const imei = await db.get('SELECT u.*, p.name AS product_name, p.sku, p.retail_price, p.price_currency FROM imei_units u JOIN products p ON p.id=u.product_id WHERE u.imei1=? OR u.imei2=? OR u.serial_no=? LIMIT 1', [clean, clean, raw.toUpperCase()]);
    if (imei && (!req.branchScope || imei.branch_id === req.branchScope)) {
      return res.json({ ok: true, found: true, match_type: 'imei', unit: showCost ? imei : { ...imei, cost_amount: null, base_cost_amount: null } });
    }
    res.json({ ok: true, found: false, code: raw, suggested: detectCategoryFromName(raw) });
  }));

  return router;
}

module.exports = { createInventoryRouter };
