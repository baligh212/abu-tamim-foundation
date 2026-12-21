'use strict';
const express = require('express');
const db = require('../../db/client');
const { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, SALE_TYPES } = require('../../config/constants');
const { uid, nowIso } = require('../../shared/crypto');
const { normCurrency } = require('../../shared/currency');
const { ah, txh, httpError } = require('../../shared/http');
const { normPhone, roundMoney } = require('../../shared/validators');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { genCode, getSaleDetails, checkoutSale } = require('./pos.service');
const { emitSaleEventNotifications } = require('../notifications/in-app-notif.service');

function createPosRouter() {
  const router = express.Router();

  router.get('/meta', requireAuth, ah(async (req, res) => {
    res.json({
      ok: true,
      sale_types: SALE_TYPES,
      payment_methods: PAYMENT_METHODS.map((k) => ({ key: k, label: PAYMENT_METHOD_LABELS[k] })),
    });
  }));

  // --- Customers (Branch-Isolated CRM Seed for POS Credit & Installments) ---
  router.get('/customers', requireAuth, enforceBranchScope, requirePerm('crm', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); }
    if (req.query.active !== 'all') conds.push('active=1');
    if (req.query.q) {
      const q = '%' + String(req.query.q).trim() + '%';
      conds.push('(LOWER(name) LIKE LOWER(?) OR phone LIKE ? OR LOWER(code) LIKE LOWER(?))');
      params.push(q, q, q);
    }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all('SELECT * FROM customers' + w + ' ORDER BY created_at DESC LIMIT 100', params);
    res.json({ ok: true, count: rows.length, customers: rows.map((c) => ({ ...c, credit_limit_base: Number(c.credit_limit_base), balance_base: Number(c.balance_base), active: Boolean(c.active) })) });
  }));

  router.post('/customers', requireAuth, enforceBranchScope, requirePerm('crm', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const name = String(b.name || '').trim().slice(0, 140);
    if (!name) throw httpError(400, 'أدخل اسم العميل');
    const code = String(b.code || genCode('CUS')).trim().toUpperCase();
    if (await db.get('SELECT id FROM customers WHERE LOWER(code)=LOWER(?)', [code])) {
      throw httpError(409, 'رمز العميل مستخدم مسبقاً');
    }
    const id = uid(), t = nowIso();
    await db.run(
      `INSERT INTO customers (
        id,branch_id,code,name,phone,whatsapp,national_id,address,credit_limit_base,balance_base,notes,active,created_by,created_at,updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,0,?,1,?,?,?)`,
      [
        id, branch.id, code, name, normPhone(b.phone), normPhone(b.whatsapp || b.phone),
        String(b.national_id || '').trim().slice(0, 40), String(b.address || '').trim().slice(0, 200),
        roundMoney(Math.max(0, Number(b.credit_limit_base) || 0)),
        String(b.notes || '').trim().slice(0, 300), req.user.id, t, t,
      ]
    );
    const created = await db.get('SELECT * FROM customers WHERE id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'customer', entityId: id, branchId: branch.id, summary: `إضافة عميل: ${name} (${code})`, after: created });
    res.status(201).json({ ok: true, customer: { ...created, credit_limit_base: Number(created.credit_limit_base), balance_base: 0, active: true } });
  }));

  // --- Held Carts (Park / Resume / Cancel) ---
  router.get('/held-carts', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); }
    conds.push('status=?');
    params.push(String(req.query.status || 'held').trim());
    const rows = await db.all('SELECT * FROM held_carts WHERE ' + conds.join(' AND ') + ' ORDER BY created_at DESC LIMIT 50', params);
    res.json({ ok: true, count: rows.length, carts: rows.map((c) => ({ ...c, discount_pct: Number(c.discount_pct), items: JSON.parse(c.items_json || '[]') })) });
  }));

  router.post('/held-carts', requireAuth, enforceBranchScope, requirePerm('pos', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) throw httpError(400, 'لا يمكن تعليق سلة فارغة');
    const id = uid(), holdNo = genCode('HLD'), t = nowIso();
    await db.run(
      `INSERT INTO held_carts (
        id,hold_no,branch_id,shift_id,customer_id,customer_name,currency,discount_pct,items_json,notes,status,held_by,held_by_name,resumed_sale_id,created_at,updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,'held',?,?,'',?,?)`,
      [
        id, holdNo, branch.id, b.shift_id || null, b.customer_id || null,
        String(b.customer_name || 'عميل نقدي').trim().slice(0, 120),
        normCurrency(b.currency, 'SAR'),
        roundMoney(Math.max(0, Math.min(100, Number(b.discount_pct) || 0))),
        JSON.stringify(items), String(b.notes || '').trim().slice(0, 300),
        req.user.id, req.user.name, t, t,
      ]
    );
    const cart = await db.get('SELECT * FROM held_carts WHERE id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'held_cart', entityId: id, branchId: branch.id, summary: `تعليق سلة مبيعات ${holdNo} (${items.length} بند)` });
    res.status(201).json({ ok: true, cart: { ...cart, items } });
  }));

  router.delete('/held-carts/:id', requireAuth, enforceBranchScope, requirePerm('pos', 'create'), txh(async (req, res) => {
    const cur = await db.get('SELECT * FROM held_carts WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'السلة المعلّقة غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'السلة المعلّقة تتبع فرعاً آخر');
    if (cur.status !== 'held') throw httpError(400, 'السلة غير معلّقة');
    await db.run("UPDATE held_carts SET status='cancelled', updated_at=? WHERE id=?", [nowIso(), cur.id]);
    res.json({ ok: true, status: 'cancelled' });
  }));

  // --- Sales Invoices (POS Checkout) ---
  router.get('/sales', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('si.branch_id=?'); params.push(req.branchScope); }
    if (req.query.shift_id) { conds.push('si.shift_id=?'); params.push(String(req.query.shift_id).trim()); }
    if (req.query.sale_type) { conds.push('si.sale_type=?'); params.push(String(req.query.sale_type).trim()); }
    if (req.query.status) { conds.push('si.status=?'); params.push(String(req.query.status).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 100));
    const rows = await db.all(
      `SELECT si.*, b.name AS branch_name FROM sales_invoices si JOIN branches b ON b.id=si.branch_id${w} ORDER BY si.created_at DESC LIMIT ${limit}`,
      params
    );
    res.json({ ok: true, count: rows.length, sales: rows });
  }));

  router.get('/sales/:id', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const details = await getSaleDetails(req.params.id);
    if (!details) throw httpError(404, 'فاتورة البيع غير موجودة');
    if (!assertRecordBranch(req, details.invoice.branch_id)) throw httpError(403, 'هذه الفاتورة تتبع فرعاً آخر');
    res.json({ ok: true, ...details });
  }));

  router.post('/sales', requireAuth, enforceBranchScope, requirePerm('pos', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const result = await checkoutSale({ branchId: branch.id, body: b, actor: req.user });
    await writeAudit(req, {
      action: 'create', entityType: 'sales_invoice', entityId: result.invoice.id, branchId: branch.id,
      summary: `فاتورة بيع ${result.invoice.invoice_no} (${result.invoice.sale_type}) — الإجمالي: ${result.invoice.base_total_amount} ${result.invoice.base_currency} — مدفوع: ${result.invoice.paid_base_amount}`,
      after: { invoice_no: result.invoice.invoice_no, base_total_amount: result.invoice.base_total_amount, warranties: result.warranties.length },
    });
    await emitSaleEventNotifications({ invoice: result.invoice, warranties: result.warranties, actor: req.user });
    res.status(201).json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createPosRouter };
