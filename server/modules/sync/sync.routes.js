'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh, httpError } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { pullBranchDelta, pushOfflineBatch, resolveSyncConflict } = require('./sync.service');

function createSyncRouter() {
  const router = express.Router();

  router.get('/pull', requireAuth, enforceBranchScope, requirePerm('sync', 'read'), ah(async (req, res) => {
    const branch = await resolveActiveBranch(req, req.query.branch_id);
    const data = await pullBranchDelta({ branchId: branch.id, since: req.query.since || '', cursor: req.query.cursor || '', limit: req.query.limit || 800, actor: req.user, tables: req.query.tables ? String(req.query.tables).split(',').map((s) => s.trim()).filter(Boolean) : null, includeMeta: req.query.meta !== '0' });
    res.json({ ok: true, ...data });
  }));

  router.post('/push', requireAuth, enforceBranchScope, requirePerm('sync', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const result = await pushOfflineBatch({ branchId: branch.id, deviceId: b.device_id || '', operations: b.operations, actor: req.user });
    await writeAudit(req, {
      action: 'sync_push', entityType: 'offline_sync_batch', entityId: result.batch.id, branchId: branch.id,
      summary: `مزامنة دون اتصال ${result.batch.batch_no} — مطبّق: ${result.summary.applied}، مكرر: ${result.summary.duplicates}، تعارضات: ${result.summary.conflicts}`,
    });
    res.status(201).json({ ok: true, ...result });
  }));

  router.get('/conflicts', requireAuth, enforceBranchScope, requirePerm('sync', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); }
    if (req.query.status) { conds.push('status=?'); params.push(String(req.query.status).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all('SELECT * FROM sync_conflicts' + w + ' ORDER BY created_at DESC LIMIT 100', params);
    res.json({ ok: true, count: rows.length, conflicts: rows });
  }));

  router.post('/conflicts/:id/resolve', requireAuth, enforceBranchScope, requirePerm('sync', 'approve'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, conflict_no FROM sync_conflicts WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'التعارض غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا التعارض يتبع فرعاً آخر');
    const b = req.body || {};
    const resolved = await resolveSyncConflict({ conflictId: cur.id, strategy: b.strategy, note: b.note || '', actor: req.user });
    await writeAudit(req, { action: 'approve', entityType: 'sync_conflict', entityId: cur.id, branchId: cur.branch_id, summary: `حل تعارض المزامنة ${cur.conflict_no}: ${resolved.status}` });
    res.json({ ok: true, conflict: resolved });
  }));

  return router;
}

module.exports = { createSyncRouter };
