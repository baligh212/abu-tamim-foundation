'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');

function buildAuditFilter(req) {
  const conds = [], params = [];
  if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); }
  if (req.query.entity_type) { conds.push('entity_type=?'); params.push(String(req.query.entity_type).trim()); }
  if (req.query.action) { conds.push('action=?'); params.push(String(req.query.action).trim()); }
  if (req.query.actor) { conds.push('(LOWER(actor_name) LIKE LOWER(?) OR LOWER(actor_id) LIKE LOWER(?))'); const a = '%' + String(req.query.actor).trim() + '%'; params.push(a, a); }
  if (req.query.from) { conds.push('created_at>=?'); params.push(String(req.query.from).slice(0, 10) + 'T00:00:00.000Z'); }
  if (req.query.to) { conds.push('created_at<=?'); params.push(String(req.query.to).slice(0, 10) + 'T23:59:59.999Z'); }
  if (req.query.q) {
    const q = '%' + String(req.query.q).trim() + '%';
    conds.push('(LOWER(summary) LIKE LOWER(?) OR LOWER(entity_id) LIKE LOWER(?) OR LOWER(actor_name) LIKE LOWER(?))');
    params.push(q, q, q);
  }
  return { where: conds.length ? (' WHERE ' + conds.join(' AND ')) : '', params };
}

function csvCell(v) {
  return `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
}

function createAuditRouter() {
  const router = express.Router();

  router.get('/', requireAuth, enforceBranchScope, requirePerm('audit', 'read'), ah(async (req, res) => {
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 100));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const { where, params } = buildAuditFilter(req);
    const totalRow = await db.get('SELECT COUNT(*) AS c FROM audit_logs' + where, params);
    const rows = await db.all('SELECT * FROM audit_logs' + where + ` ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`, params);
    res.json({ ok: true, total: Number(totalRow && totalRow.c) || 0, count: rows.length, offset, limit, logs: rows });
  }));

  router.get('/export', requireAuth, enforceBranchScope, requirePerm('audit:export'), ah(async (req, res) => {
    const { where, params } = buildAuditFilter(req);
    const rows = await db.all('SELECT created_at,branch_id,actor_name,actor_role,action,entity_type,entity_id,summary,ip FROM audit_logs' + where + ' ORDER BY created_at DESC LIMIT 2000', params);
    const header = ['created_at', 'branch_id', 'actor_name', 'actor_role', 'action', 'entity_type', 'entity_id', 'summary', 'ip'].join(',');
    const lines = rows.map((r) => [r.created_at, r.branch_id, r.actor_name, r.actor_role, r.action, r.entity_type, r.entity_id, r.summary, r.ip].map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="audit-log.csv"');
    res.send('\uFEFF' + header + '\n' + lines.join('\n'));
  }));

  return router;
}

module.exports = { createAuditRouter };
