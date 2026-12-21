'use strict';
const express = require('express');
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { writeAudit } = require('../../middleware/audit');

const ALLOWED_TYPES = new Set(['product', 'repair_ticket', 'used_purchase']);
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMG_BYTES = 1024 * 1024;

function createMediaRouter() {
  const router = express.Router();
  router.get('/:id/raw', ah(async (req, res) => {
    const row = await db.get('SELECT entity_type, mime_type, data_b64 FROM media_attachments WHERE id=?', [req.params.id]);
    if (!row) return res.status(404).end();
    const buf = Buffer.from(row.data_b64, 'base64');
    res.setHeader('Content-Type', ALLOWED_MIME.has(row.mime_type) ? row.mime_type : 'image/jpeg');
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', row.entity_type === 'product' ? 'public, max-age=86400' : 'private, max-age=3600');
    res.send(buf);
  }));
  router.get('/', requireAuth, enforceBranchScope, ah(async (req, res) => {
    const eType = String(req.query.entity_type || '').trim(), eId = String(req.query.entity_id || '').trim();
    if (!ALLOWED_TYPES.has(eType) || !eId) throw httpError(400, 'مرّر entity_type وentity_id صحيحين');
    const rows = await db.all('SELECT id,branch_id,entity_type,entity_id,mime_type,file_name,size_bytes,caption,uploaded_by,created_at FROM media_attachments WHERE entity_type=? AND entity_id=? ORDER BY created_at DESC LIMIT 20', [eType, eId]);
    res.json({ ok: true, count: rows.length, items: rows.map((r) => ({ ...r, url: `/api/v1/media/${r.id}/raw` })) });
  }));
  router.post('/', requireAuth, enforceBranchScope, txh(async (req, res) => {
    const b = req.body || {}, eType = String(b.entity_type || '').trim(), eId = String(b.entity_id || '').trim();
    if (!ALLOWED_TYPES.has(eType) || !eId) throw httpError(400, 'نوع المرفق أو معرّفه غير صالح');
    let dataUri = String(b.data_url || b.data_b64 || '').trim(), mime = String(b.mime_type || 'image/jpeg').trim().toLowerCase();
    const m = dataUri.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i);
    if (m) { mime = m[1].toLowerCase(); dataUri = m[2]; }
    if (!ALLOWED_MIME.has(mime)) throw httpError(400, 'يُسمح فقط بصور JPEG أو PNG أو WebP');
    const buf = Buffer.from(dataUri, 'base64');
    if (!buf.length || buf.length > MAX_IMG_BYTES) throw httpError(400, 'حجم الصورة يجب أن يكون أقل من 1 ميجابايت');
    const id = uid(), t = nowIso(), branchId = req.user.is_super_admin ? String(b.branch_id || '').trim() : (req.user.branch_id || '');
    await db.run('INSERT INTO media_attachments (id,branch_id,entity_type,entity_id,mime_type,file_name,size_bytes,data_b64,caption,uploaded_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [id, branchId, eType, eId, mime, String(b.file_name || 'photo.jpg').slice(0, 120), buf.length, buf.toString('base64'), String(b.caption || '').slice(0, 200), req.user.id, t]);
    await writeAudit(req, { action: 'create', entityType: 'media_attachment', entityId: id, branchId, summary: `رفع صورة لـ ${eType}:${eId}` });
    res.status(201).json({ ok: true, media: { id, entity_type: eType, entity_id: eId, mime_type: mime, size_bytes: buf.length, caption: String(b.caption || '').slice(0, 200), url: `/api/v1/media/${id}/raw` } });
  }));
  router.delete('/:id', requireAuth, enforceBranchScope, txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id FROM media_attachments WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'المرفق غير موجود');
    if (!req.user.is_super_admin && cur.branch_id && cur.branch_id !== req.user.branch_id) throw httpError(403, 'يتبع فرعاً آخر');
    await db.run('DELETE FROM media_attachments WHERE id=?', [cur.id]);
    res.json({ ok: true });
  }));
  return router;
}
module.exports = { createMediaRouter };
