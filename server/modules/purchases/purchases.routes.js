'use strict';
const express = require('express');
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { ah, txh, httpError } = require('../../shared/http');
const { normCurrency } = require('../../shared/currency');
const { isValidEmail, normPhone } = require('../../shared/validators');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm, hasPermission } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { createPurchaseInvoice, postPurchaseInvoice, getPurchaseDetails } = require('./purchases.service');

function createPurchasesRouter() {
  const router = express.Router();

  router.get('/suppliers', requireAuth, requirePerm('purchases', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.query.active !== 'all') conds.push('active=1');
    if (req.query.q) {
      const q = '%' + String(req.query.q).trim() + '%';
      conds.push('(LOWER(name) LIKE LOWER(?) OR LOWER(code) LIKE LOWER(?) OR phone LIKE ?)');
      params.push(q, q, q);
    }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all('SELECT * FROM suppliers' + w + ' ORDER BY created_at DESC', params);
    res.json({ ok: true, count: rows.length, suppliers: rows.map((s) => ({ ...s, balance_base: Number(s.balance_base) || 0, active: Boolean(s.active) })) });
  }));

  router.post('/suppliers', requireAuth, requirePerm('purchases', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 140);
    const code = String(b.code || ('SUP-' + uid().slice(0, 5))).trim().toUpperCase();
    if (!name) throw httpError(400, 'أدخل اسم المورد');
    if (!isValidEmail(b.email)) throw httpError(400, 'البريد الإلكتروني للمورد غير صحيح');
    if (await db.get('SELECT id FROM suppliers WHERE LOWER(code)=LOWER(?)', [code])) {
      throw httpError(409, 'رمز المورد مستخدم مسبقاً');
    }
    const id = uid(), t = nowIso();
    await db.run(
      `INSERT INTO suppliers (
        id,code,name,contact_person,phone,whatsapp,email,city,address,
        default_currency,payment_terms_days,balance_base,notes,active,created_by,created_at,updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,1,?,?,?)`,
      [
        id, code, name, String(b.contact_person || '').trim(), normPhone(b.phone), normPhone(b.whatsapp),
        String(b.email || '').trim(), String(b.city || 'عدن').trim(), String(b.address || '').trim(),
        normCurrency(b.default_currency, 'SAR'), Math.max(0, Math.trunc(Number(b.payment_terms_days) || 0)),
        String(b.notes || '').trim().slice(0, 400), req.user.id, t, t,
      ]
    );
    const created = await db.get('SELECT * FROM suppliers WHERE id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'supplier', entityId: id, summary: `إضافة مورد: ${name} (${code})`, after: created });
    res.status(201).json({ ok: true, supplier: { ...created, balance_base: Number(created.balance_base) || 0, active: true } });
  }));

  router.patch('/suppliers/:id', requireAuth, requirePerm('purchases', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT * FROM suppliers WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'المورد غير موجود');
    const b = req.body || {}, t = nowIso();
    if (b.email !== undefined && !isValidEmail(b.email)) throw httpError(400, 'البريد الإلكتروني غير صحيح');
    await db.run(
      `UPDATE suppliers SET name=?, contact_person=?, phone=?, whatsapp=?, email=?, city=?, address=?,
       default_currency=?, payment_terms_days=?, notes=?, active=?, updated_at=? WHERE id=?`,
      [
        b.name !== undefined ? String(b.name).trim().slice(0, 140) : cur.name,
        b.contact_person !== undefined ? String(b.contact_person).trim() : cur.contact_person,
        b.phone !== undefined ? normPhone(b.phone) : cur.phone,
        b.whatsapp !== undefined ? normPhone(b.whatsapp) : cur.whatsapp,
        b.email !== undefined ? String(b.email).trim() : cur.email,
        b.city !== undefined ? String(b.city).trim() : cur.city,
        b.address !== undefined ? String(b.address).trim() : cur.address,
        b.default_currency !== undefined ? normCurrency(b.default_currency, cur.default_currency) : cur.default_currency,
        b.payment_terms_days !== undefined ? Math.max(0, Math.trunc(Number(b.payment_terms_days) || 0)) : cur.payment_terms_days,
        b.notes !== undefined ? String(b.notes).trim().slice(0, 400) : cur.notes,
        b.active !== undefined ? (b.active ? 1 : 0) : cur.active,
        t, cur.id,
      ]
    );
    const updated = await db.get('SELECT * FROM suppliers WHERE id=?', [cur.id]);
    await writeAudit(req, { action: 'update', entityType: 'supplier', entityId: cur.id, summary: 'تحديث بيانات مورد: ' + updated.name, before: cur, after: updated });
    res.json({ ok: true, supplier: { ...updated, balance_base: Number(updated.balance_base) || 0, active: Boolean(updated.active) } });
  }));

  router.get('/invoices', requireAuth, enforceBranchScope, requirePerm('purchases', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('pi.branch_id=?'); params.push(req.branchScope); }
    if (req.query.supplier_id) { conds.push('pi.supplier_id=?'); params.push(String(req.query.supplier_id).trim()); }
    if (req.query.status) { conds.push('pi.status=?'); params.push(String(req.query.status).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 100));
    const rows = await db.all(
      `SELECT pi.*, s.name AS supplier_name, b.name AS branch_name
       FROM purchase_invoices pi
       JOIN suppliers s ON s.id=pi.supplier_id
       JOIN branches b ON b.id=pi.branch_id${w}
       ORDER BY pi.created_at DESC LIMIT ${limit}`,
      params
    );
    res.json({ ok: true, count: rows.length, invoices: rows });
  }));

  router.get('/invoices/:id', requireAuth, enforceBranchScope, requirePerm('purchases', 'read'), ah(async (req, res) => {
    const details = await getPurchaseDetails(req.params.id);
    if (!details) throw httpError(404, 'فاتورة الشراء غير موجودة');
    if (!assertRecordBranch(req, details.invoice.branch_id)) throw httpError(403, 'هذه الفاتورة تتبع فرعاً آخر');
    res.json({ ok: true, ...details });
  }));

  router.post('/invoices', requireAuth, enforceBranchScope, requirePerm('purchases', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const canApprove = hasPermission(req.user, 'purchases:approve');
    const result = await createPurchaseInvoice({
      branchId: branch.id, supplierId: b.supplier_id, body: b, actor: req.user, canApprove,
    });
    await writeAudit(req, {
      action: 'create', entityType: 'purchase_invoice', entityId: result.invoice.id, branchId: branch.id,
      summary: `إنشاء فاتورة شراء ${result.invoice.invoice_no} (${result.invoice.total_amount} ${result.invoice.currency} = ${result.invoice.base_total_amount} ${result.invoice.base_currency}) — الحالة: ${result.invoice.status}`,
      after: result.invoice,
    });
    res.status(201).json({ ok: true, ...result });
  }));

  router.post('/invoices/:id/post', requireAuth, enforceBranchScope, requirePerm('purchases', 'approve'), txh(async (req, res) => {
    const inv = await db.get('SELECT id, branch_id FROM purchase_invoices WHERE id=?', [req.params.id]);
    if (!inv) throw httpError(404, 'فاتورة الشراء غير موجودة');
    if (!assertRecordBranch(req, inv.branch_id)) throw httpError(403, 'هذه الفاتورة تتبع فرعاً آخر');
    const result = await postPurchaseInvoice(inv.id, req.user);
    await writeAudit(req, {
      action: 'approve', entityType: 'purchase_invoice', entityId: inv.id, branchId: inv.branch_id,
      summary: `ترحيل فاتورة شراء ${result.invoice.invoice_no} إلى المخزون (${result.invoice.base_total_amount} ${result.invoice.base_currency})`,
      after: result.invoice,
    });
    res.json({ ok: true, ...result });
  }));

  router.post('/invoices/:id/cancel', requireAuth, enforceBranchScope, requirePerm('purchases', 'update'), txh(async (req, res) => {
    const inv = await db.get('SELECT * FROM purchase_invoices WHERE id=?', [req.params.id]);
    if (!inv) throw httpError(404, 'فاتورة الشراء غير موجودة');
    if (!assertRecordBranch(req, inv.branch_id)) throw httpError(403, 'هذه الفاتورة تتبع فرعاً آخر');
    if (inv.status !== 'draft') throw httpError(400, 'لا يمكن إلغاء فاتورة مرحّلة أو ملغاة مسبقاً');
    await db.run("UPDATE purchase_invoices SET status='cancelled', updated_at=? WHERE id=?", [nowIso(), inv.id]);
    await writeAudit(req, { action: 'update', entityType: 'purchase_invoice', entityId: inv.id, branchId: inv.branch_id, summary: `إلغاء مسودة فاتورة شراء ${inv.invoice_no}` });
    res.json({ ok: true, status: 'cancelled' });
  }));

  return router;
}

module.exports = { createPurchasesRouter };
