'use strict';
const zlib = require('node:zlib');
const express = require('express');
const db = require('../../db/client');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth, requireSuperAdmin } = require('../../middleware/auth');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const {
  getBackupSchedule, updateBackupSchedule, createBackupSnapshot, readSnapshotBuffer, restoreFromParsedPayload,
} = require('./backup.service');

function createBackupRouter() {
  const router = express.Router();

  router.get('/', requireAuth, requirePerm('backup:manage'), ah(async (req, res) => {
    const [schedule, rows] = await Promise.all([
      getBackupSchedule(),
      db.all('SELECT id,backup_no,backup_type,file_name,storage_mode,size_bytes,tables_count,rows_count,sha256,status,notes,created_by,created_at FROM backup_snapshots ORDER BY created_at DESC LIMIT 50'),
    ]);
    res.json({ ok: true, schedule, count: rows.length, backups: rows });
  }));

  router.put('/schedule', requireAuth, requireSuperAdmin, txh(async (req, res) => {
    const schedule = await updateBackupSchedule(req.body, req.user);
    await writeAudit(req, { action: 'update', entityType: 'backup_schedule', entityId: 'default', summary: `تحديث جدولة النسخ الاحتياطي التلقائي (${schedule.enabled ? 'مفعّل' : 'موقوف'} كل ${schedule.interval_hours}س)` });
    res.json({ ok: true, schedule });
  }));

  router.post('/run', requireAuth, requirePerm('backup:manage'), ah(async (req, res) => {
    const notes = (req.body && req.body.notes) || 'نسخة احتياطية يدوية';
    const snapshot = await createBackupSnapshot({ backupType: 'manual', notes, actor: req.user });
    await writeAudit(req, { action: 'create', entityType: 'backup_snapshot', entityId: snapshot.id, summary: `إنشاء نسخة احتياطية ${snapshot.backup_no} (${snapshot.rows_count} سجل، ${snapshot.size_bytes} بايت)` });
    res.status(201).json({ ok: true, backup: snapshot });
  }));

  router.get('/:id/download', requireAuth, requirePerm('backup:manage'), ah(async (req, res) => {
    const { row, gzBuf } = await readSnapshotBuffer(req.params.id);
    const format = String(req.query.format || 'gz').toLowerCase();
    if (format === 'json') {
      const jsonBuf = zlib.gunzipSync(gzBuf);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${row.file_name.replace(/\.gz$/, '')}"`);
      return res.send(jsonBuf);
    }
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${row.file_name}"`);
    res.send(gzBuf);
  }));

  router.post('/:id/restore', requireAuth, requireSuperAdmin, ah(async (req, res) => {
    const mode = (req.body && req.body.mode) === 'commit' ? 'commit' : 'dry_run';
    const { row, gzBuf } = await readSnapshotBuffer(req.params.id);
    const dump = JSON.parse(zlib.gunzipSync(gzBuf).toString('utf8'));
    const report = await restoreFromParsedPayload({ dump, mode, actor: req.user });
    if (mode === 'commit') {
      await db.run("UPDATE backup_snapshots SET status='restored' WHERE id=?", [row.id]);
      await writeAudit(req, { action: 'approve', entityType: 'backup_snapshot', entityId: row.id, summary: `استعادة نسخة احتياطية ${row.backup_no} (${report.rows_restored} سجل)` });
    }
    res.json({ ok: true, backup_no: row.backup_no, report });
  }));

  router.post('/upload-restore', requireAuth, requireSuperAdmin, ah(async (req, res) => {
    const b = req.body || {};
    const mode = b.mode === 'commit' ? 'commit' : 'dry_run';
    const dump = b.dump || b.data;
    if (!dump || typeof dump !== 'object') throw httpError(400, 'أرسل محتوى النسخة الاحتياطية (JSON)');
    const report = await restoreFromParsedPayload({ dump, mode, actor: req.user });
    if (mode === 'commit') {
      await writeAudit(req, { action: 'approve', entityType: 'backup_upload_restore', entityId: 'upload', summary: `استعادة نسخة احتياطية مرفوعة (${report.rows_restored} سجل)` });
    }
    res.json({ ok: true, report });
  }));

  return router;
}

module.exports = { createBackupRouter };
