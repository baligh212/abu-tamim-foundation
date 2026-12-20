'use strict';
const express = require('express');
const db = require('../../db/client');
const { nowIso } = require('../../shared/crypto');
const { ah, txh } = require('../../shared/http');
const { isValidSlug } = require('../../shared/validators');
const { requireAuth, requireSuperAdmin } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');

function createBranchesRouter() {
  const router = express.Router();
  router.get('/', requireAuth, enforceBranchScope, requirePerm('branches', 'read'), ah(async (req, res) => {
    const rows = req.user.is_super_admin ? await db.all('SELECT * FROM branches ORDER BY code ASC') : await db.all('SELECT * FROM branches WHERE id=?', [req.user.branch_id]);
    res.json({ ok: true, branches: rows });
  }));
  router.get('/:branchId', requireAuth, enforceBranchScope, requirePerm('branches', 'read'), ah(async (req, res) => {
    const row = await db.get('SELECT * FROM branches WHERE id=?', [req.params.branchId]);
    if (!row) return res.status(404).json({ error: 'الفرع غير موجود' });
    res.json({ ok: true, branch: row });
  }));
  router.post('/', requireAuth, requireSuperAdmin, txh(async (req, res) => {
    const b = req.body || {}, id = String(b.id || '').trim().toLowerCase(), code = String(b.code || '').trim().toUpperCase(), name = String(b.name || '').trim().slice(0, 120);
    if (!isValidSlug(id)) return res.status(400).json({ error: 'معرّف الفرع (id) يجب أن يكون أحرفاً إنجليزية صغيرة وأرقاماً' });
    if (!code || !name) return res.status(400).json({ error: 'أدخل رمز الفرع واسمه' });
    if (await db.get('SELECT id FROM branches WHERE id=? OR code=?', [id, code])) return res.status(409).json({ error: 'معرّف أو رمز الفرع مستخدم مسبقاً' });
    const t = nowIso();
    await db.run('INSERT INTO branches (id,code,name,city,address,phones,whatsapp,hours,supports_repair,supports_wholesale,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)',
      [id, code, name, String(b.city || 'عدن').trim(), String(b.address || '').trim(), String(b.phones || '').trim(), String(b.whatsapp || '').trim(), String(b.hours || '').trim(), b.supports_repair ? 1 : 0, b.supports_wholesale ? 1 : 0, t, t]);
    const created = await db.get('SELECT * FROM branches WHERE id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'branch', entityId: id, branchId: id, summary: 'إنشاء فرع جديد: ' + name, after: created });
    res.status(201).json({ ok: true, branch: created });
  }));
  router.patch('/:branchId', requireAuth, requireSuperAdmin, txh(async (req, res) => {
    const cur = await db.get('SELECT * FROM branches WHERE id=?', [req.params.branchId]);
    if (!cur) return res.status(404).json({ error: 'الفرع غير موجود' });
    const b = req.body || {}, t = nowIso();
    const next = {
      name: b.name !== undefined ? String(b.name).trim().slice(0, 120) : cur.name,
      address: b.address !== undefined ? String(b.address).trim() : cur.address,
      phones: b.phones !== undefined ? String(b.phones).trim() : cur.phones,
      whatsapp: b.whatsapp !== undefined ? String(b.whatsapp).trim() : cur.whatsapp,
      hours: b.hours !== undefined ? String(b.hours).trim() : cur.hours,
      supports_repair: b.supports_repair !== undefined ? (b.supports_repair ? 1 : 0) : cur.supports_repair,
      supports_wholesale: b.supports_wholesale !== undefined ? (b.supports_wholesale ? 1 : 0) : cur.supports_wholesale,
      active: b.active !== undefined ? (b.active ? 1 : 0) : cur.active,
    };
    await db.run('UPDATE branches SET name=?, address=?, phones=?, whatsapp=?, hours=?, supports_repair=?, supports_wholesale=?, active=?, updated_at=? WHERE id=?',
      [next.name, next.address, next.phones, next.whatsapp, next.hours, next.supports_repair, next.supports_wholesale, next.active, t, cur.id]);
    const updated = await db.get('SELECT * FROM branches WHERE id=?', [cur.id]);
    await writeAudit(req, { action: 'update', entityType: 'branch', entityId: cur.id, branchId: cur.id, summary: 'تحديث بيانات الفرع: ' + next.name, before: cur, after: updated });
    res.json({ ok: true, branch: updated });
  }));
  return router;
}
module.exports = { createBranchesRouter };
