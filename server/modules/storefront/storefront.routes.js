'use strict';
const express = require('express');
const db = require('../../db/client');
const { STOREFRONT_ORDER_STATUSES, STOREFRONT_ORDER_LABELS } = require('../../config/constants');
const { ah, txh, httpError } = require('../../shared/http');
const { rateLimit } = require('../../middleware/security');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { getPublicBranches, getPublicCatalog, upsertListing, createPublicOrder, getPublicOrderTracking, verifyPublicWarranty, updateOrderStatus, lookupPublicRepairStatus, getPublicMaintenancePrices } = require('./storefront.service');

function createStorefrontRouter() {
  const router = express.Router();

  // --- Public RTL Storefront Endpoints (No Auth, Rate-Limited) ---
  router.get('/public/branches', rateLimit({ windowMs: 60000, max: 120, prefix: 'sf_br' }), ah(async (req, res) => {
    res.json({ ok: true, branches: await getPublicBranches() });
  }));

  router.get('/public/catalog', rateLimit({ windowMs: 60000, max: 120, prefix: 'sf_cat' }), ah(async (req, res) => {
    const data = await getPublicCatalog({
      branchId: String(req.query.branch_id || '').trim().toLowerCase(),
      categoryId: String(req.query.category_id || '').trim(),
      q: String(req.query.q || '').trim(),
      featuredOnly: req.query.featured === '1',
      limit: req.query.limit || 60,
    });
    res.json({ ok: true, ...data });
  }));

  router.post('/public/orders', rateLimit({ windowMs: 60000, max: 20, prefix: 'sf_ord' }), txh(async (req, res) => {
    const result = await createPublicOrder({ body: req.body });
    await writeAudit(req, { action: 'create', entityType: 'storefront_order', entityId: result.order.id, branchId: result.order.branch_id, summary: `طلب متجر إلكتروني ${result.order.order_no} (${result.order.base_total_amount} ${result.order.base_currency})` });
    res.status(201).json({ ok: true, ...result });
  }));

  router.get('/public/orders/track/:token', rateLimit({ windowMs: 60000, max: 60, prefix: 'sf_trk' }), ah(async (req, res) => {
    const data = await getPublicOrderTracking(req.params.token);
    if (!data) throw httpError(404, 'الطلب غير موجود — تأكد من رقم الطلب أو رابط التتبع');
    res.json({ ok: true, ...data });
  }));

  router.get('/public/warranty/:code', rateLimit({ windowMs: 60000, max: 60, prefix: 'sf_wr' }), ah(async (req, res) => {
    const data = await verifyPublicWarranty(req.params.code);
    if (!data) throw httpError(404, 'لم يُعثر على شهادة ضمان مطابقة');
    res.json({ ok: true, warranty: data });
  }));

  router.get('/public/repair-status', rateLimit({ windowMs: 60000, max: 30, prefix: 'sf_rep' }), ah(async (req, res) => {
    const out = await lookupPublicRepairStatus({ branchId: req.query.branch_id || '', code: req.query.code || '', phone: req.query.phone || '' });
    res.json({ ok: true, ...out });
  }));

  router.get('/public/maintenance-prices', rateLimit({ windowMs: 60000, max: 60, prefix: 'sf_mp' }), ah(async (req, res) => {
    res.json({ ok: true, ...(await getPublicMaintenancePrices()) });
  }));

  // --- Authenticated Staff Management Endpoints ---
  router.get('/listings', requireAuth, requirePerm('inventory', 'read'), ah(async (req, res) => {
    const rows = await db.all('SELECT sl.*, p.sku, p.name AS product_name, p.retail_price, p.price_currency FROM storefront_listings sl JOIN products p ON p.id=sl.product_id ORDER BY sl.featured DESC, sl.sort_order ASC LIMIT 200');
    res.json({ ok: true, count: rows.length, listings: rows });
  }));

  router.post('/listings', requireAuth, requirePerm('inventory', 'update'), txh(async (req, res) => {
    const listing = await upsertListing({ body: req.body, actor: req.user });
    await writeAudit(req, { action: 'update', entityType: 'storefront_listing', entityId: listing.id, summary: `نشر/تحديث منتج في المتجر العام: ${listing.public_title}` });
    res.status(201).json({ ok: true, listing });
  }));

  router.get('/orders', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('o.branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('o.status=?'); params.push(String(req.query.status).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(`SELECT o.*, b.name AS branch_name FROM storefront_orders o JOIN branches b ON b.id=o.branch_id${w} ORDER BY o.created_at DESC LIMIT 100`, params);
    res.json({ ok: true, count: rows.length, statuses: STOREFRONT_ORDER_STATUSES.map((k) => ({ key: k, label: STOREFRONT_ORDER_LABELS[k] })), orders: rows });
  }));

  router.patch('/orders/:id/status', requireAuth, enforceBranchScope, requirePerm('pos', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, order_no FROM storefront_orders WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'الطلب غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا الطلب يتبع فرعاً آخر');
    const b = req.body || {};
    const result = await updateOrderStatus({ orderId: cur.id, status: b.status, notes: b.notes, actor: req.user });
    await writeAudit(req, { action: 'update', entityType: 'storefront_order', entityId: cur.id, branchId: cur.branch_id, summary: `تحديث حالة الطلب ${cur.order_no} -> ${result.order.status}` });
    res.json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createStorefrontRouter };
