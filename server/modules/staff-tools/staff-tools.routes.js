'use strict';
const express = require('express');
const { ah, txh } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const svc = require('./staff-tools.service');

function createStaffToolsRouter() {
  const router = express.Router();
  router.get('/search', requireAuth, enforceBranchScope, ah(async (req, res) => {
    res.json({ ok: true, ...(await svc.unifiedSearch(req.user, req.branchScope, req.query.q)) });
  }));
  router.get('/my-day', requireAuth, enforceBranchScope, ah(async (req, res) => {
    res.json({ ok: true, ...(await svc.myDay(req.user, req.branchScope)) });
  }));
  router.get('/quick-price', requireAuth, enforceBranchScope, requirePerm('inventory', 'read'), ah(async (req, res) => {
    res.json({ ok: true, ...(await svc.quickPrice(req.user, req.branchScope, req.query.q)) });
  }));
  router.get('/convert', requireAuth, ah(async (req, res) => {
    res.json({ ok: true, ...(await svc.convertAmount(req.query.amount, req.query.from, req.query.to)) });
  }));
  router.get('/repair-templates', requireAuth, requirePerm('repairs', 'read'), ah(async (req, res) => {
    res.json({ ok: true, templates: await svc.listRepairTemplates() });
  }));
  router.post('/repair-templates', requireAuth, requirePerm('repairs', 'approve'), txh(async (req, res) => {
    res.status(201).json({ ok: true, template: await svc.createRepairTemplate(req.body, req.user) });
  }));
  router.patch('/repair-templates/:id', requireAuth, requirePerm('repairs', 'approve'), txh(async (req, res) => {
    res.json({ ok: true, template: await svc.updateRepairTemplate(req.params.id, req.body) });
  }));
  router.delete('/repair-templates/:id', requireAuth, requirePerm('repairs', 'approve'), txh(async (req, res) => {
    res.json({ ok: true, ...(await svc.deleteRepairTemplate(req.params.id)) });
  }));
  router.get('/shift-handover', requireAuth, enforceBranchScope, requirePerm('pos', 'read'), ah(async (req, res) => {
    res.json({ ok: true, ...(await svc.shiftHandover(req.user, req.branchScope, req.query.shift_id)) });
  }));
  return router;
}
module.exports = { createStaffToolsRouter };
