'use strict';
const express = require('express');
const { ah, txh } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { getAlertRules, updateAlertRules, getAlertsSummary, dispatchCriticalAlerts } = require('./alerts.service');
function createAlertsRouter() {
  const router = express.Router();
  router.get('/summary', requireAuth, enforceBranchScope, requirePerm('reports', 'read'), ah(async (req, res) => { res.json({ ok: true, ...(await getAlertsSummary({ branchId: req.branchScope })) }); }));
  router.get('/settings', requireAuth, enforceBranchScope, requirePerm('settings', 'read'), ah(async (req, res) => { const b = await resolveActiveBranch(req, req.query.branch_id); res.json({ ok: true, rules: await getAlertRules(b.id) }); }));
  router.put('/settings', requireAuth, enforceBranchScope, requirePerm('settings', 'update'), txh(async (req, res) => { const b = await resolveActiveBranch(req, req.body && req.body.branch_id); res.json({ ok: true, rules: await updateAlertRules(b.id, req.body, req.user) }); }));
  router.post('/dispatch', requireAuth, enforceBranchScope, requirePerm('alerts:manage'), ah(async (req, res) => { res.json({ ok: true, ...(await dispatchCriticalAlerts({ branchId: req.branchScope, actor: req.user })) }); }));
  return router;
}
module.exports = { createAlertsRouter };
