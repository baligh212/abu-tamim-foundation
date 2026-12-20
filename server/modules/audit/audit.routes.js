'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');

function createAuditRouter() {
  const router = express.Router();
  router.get('/', requireAuth, enforceBranchScope, requirePerm('audit', 'read'), ah(async (req, res) => {
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 100));
    const conds = [], params = [];
    if (req.branchScope) { conds.push('branch_id=?'); params.push(req.branchScope); }
    if (req.query.entity_type) { conds.push('entity_type=?'); params.push(String(req.query.entity_type).trim()); }
    if (req.query.action) { conds.push('action=?'); params.push(String(req.query.action).trim()); }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all('SELECT * FROM audit_logs' + w + ' ORDER BY created_at DESC LIMIT ' + limit, params);
    res.json({ ok: true, count: rows.length, logs: rows });
  }));
  return router;
}
module.exports = { createAuditRouter };
