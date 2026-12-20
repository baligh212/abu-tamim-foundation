'use strict';
const express = require('express');
const db = require('../../db/client');
const { WARRANTY_STATUSES } = require('../../config/constants');
const { nowIso, adenDateStr } = require('../../shared/crypto');
const { ah, txh, httpError } = require('../../shared/http');
const { normImei } = require('../../shared/validators');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');

function enrichWarranty(w) {
  if (!w) return null;
  const today = adenDateStr(0);
  const isExpired = w.end_date < today;
  const effectiveStatus = (w.status === 'active' && isExpired) ? 'expired' : w.status;
  return { ...w, warranty_days: Number(w.warranty_days), effective_status: effectiveStatus, is_valid: effectiveStatus === 'active' };
}

function createWarrantiesRouter() {
  const router = express.Router();

  router.get('/', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('w.branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('w.status=?'); params.push(String(req.query.status).trim()); }
    if (req.query.q) {
      const q = '%' + String(req.query.q).trim() + '%';
      conds.push('(w.warranty_no LIKE ? OR w.verification_code LIKE ? OR w.imei1 LIKE ? OR LOWER(w.customer_name) LIKE LOWER(?))');
      params.push(q, q, q, q);
    }
    const where = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(
      `SELECT w.*, p.name AS product_name, p.sku, si.invoice_no, b.name AS branch_name
       FROM warranties w
       JOIN products p ON p.id=w.product_id
       JOIN sales_invoices si ON si.id=w.sale_id
       JOIN branches b ON b.id=w.branch_id${where}
       ORDER BY w.created_at DESC LIMIT 100`,
      params
    );
    res.json({ ok: true, count: rows.length, warranties: rows.map(enrichWarranty) });
  }));

  router.get('/verify/:code', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    const raw = String(req.params.code || '').trim();
    const upper = raw.toUpperCase();
    const cleanImei = normImei(raw);
    const row = await db.get(
      `SELECT w.*, p.name AS product_name, p.sku, si.invoice_no, b.name AS branch_name
       FROM warranties w
       JOIN products p ON p.id=w.product_id
       JOIN sales_invoices si ON si.id=w.sale_id
       JOIN branches b ON b.id=w.branch_id
       WHERE w.warranty_no=? OR w.verification_code=? OR w.imei1=?
       ORDER BY w.created_at DESC LIMIT 1`,
      [upper, upper, cleanImei]
    );
    if (!row) throw httpError(404, 'شهادة الضمان غير موجودة');
    if (!assertRecordBranch(req, row.branch_id)) throw httpError(403, 'شهادة الضمان تتبع فرعاً آخر');
    res.json({ ok: true, warranty: enrichWarranty(row) });
  }));

  router.patch('/:id', requireAuth, enforceBranchScope, requirePerm('pos', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT * FROM warranties WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'شهادة الضمان غير موجودة');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'شهادة الضمان تتبع فرعاً آخر');
    const b = req.body || {};
    const nextStatus = b.status !== undefined ? String(b.status).trim() : cur.status;
    if (!WARRANTY_STATUSES.includes(nextStatus)) throw httpError(400, 'حالة الضمان غير صالحة');
    const nextNotes = b.notes !== undefined ? String(b.notes).trim().slice(0, 300) : cur.notes;
    await db.run('UPDATE warranties SET status=?, notes=?, updated_at=? WHERE id=?', [nextStatus, nextNotes, nowIso(), cur.id]);
    const updated = await db.get('SELECT * FROM warranties WHERE id=?', [cur.id]);
    await writeAudit(req, { action: 'update', entityType: 'warranty', entityId: cur.id, branchId: cur.branch_id, summary: `تحديث حالة الضمان ${cur.warranty_no} إلى ${nextStatus}`, before: cur, after: updated });
    res.json({ ok: true, warranty: enrichWarranty(updated) });
  }));

  return router;
}

module.exports = { createWarrantiesRouter, enrichWarranty };
