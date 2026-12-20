'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth, requireSuperAdmin } = require('../../middleware/auth');
const { writeAudit } = require('../../middleware/audit');
const { runLegacyImport } = require('./migration.service');

function createMigrationRouter() {
  const router = express.Router();

  router.get('/jobs', requireAuth, requireSuperAdmin, ah(async (req, res) => {
    const rows = await db.all('SELECT * FROM data_migration_jobs ORDER BY created_at DESC LIMIT 50');
    res.json({ ok: true, count: rows.length, jobs: rows });
  }));

  router.get('/jobs/:id', requireAuth, requireSuperAdmin, ah(async (req, res) => {
    const row = await db.get('SELECT * FROM data_migration_jobs WHERE id=?', [req.params.id]);
    if (!row) throw httpError(404, 'مهمة ترحيل البيانات غير موجودة');
    res.json({ ok: true, job: row, report: JSON.parse(row.report_json || '{}') });
  }));

  router.post('/import', requireAuth, requireSuperAdmin, txh(async (req, res) => {
    const result = await runLegacyImport({ body: req.body, actor: req.user });
    await writeAudit(req, {
      action: 'data_migration', entityType: 'data_migration_job', entityId: result.job.id, branchId: result.job.branch_id,
      summary: `ترحيل بيانات (${result.job.mode}) ${result.job.job_no} — مستورد: ${result.report.imported}، متخطّى: ${result.report.skipped}، أخطاء: ${result.report.errors.length}`,
    });
    res.status(201).json({ ok: true, ...result });
  }));

  return router;
}

module.exports = { createMigrationRouter };
