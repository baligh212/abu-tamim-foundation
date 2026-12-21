'use strict';
const express = require('express');
const db = require('../../db/client');
const { ah, txh } = require('../../shared/http');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { generateInsights, askAssistant } = require('./ai.service');
const { handleUniversalAgent } = require('./universal-agent.service');

function createAiRouter() {
  const router = express.Router();

  router.get('/insights', requireAuth, enforceBranchScope, requirePerm('ai', 'read'), ah(async (req, res) => {
    res.json({ ok: true, ...(await generateInsights({ branchId: req.branchScope })) });
  }));

  router.post('/ask', requireAuth, enforceBranchScope, requirePerm('ai', 'create'), txh(async (req, res) => {
    const prompt = req.body && (req.body.prompt || req.body.question || req.body.message);
    const result = await askAssistant({ branchId: req.branchScope, prompt, actor: req.user });
    res.status(201).json({ ok: true, ...result });
  }));

  router.get('/history', requireAuth, enforceBranchScope, requirePerm('ai', 'read'), ah(async (req, res) => {
    const rows = await db.all('SELECT id, branch_id, intent, prompt_text, response_text, model_mode, created_at FROM ai_conversations WHERE user_id=? ORDER BY created_at DESC LIMIT 30', [req.user.id]);
    res.json({ ok: true, count: rows.length, conversations: rows });
  }));

  router.post('/universal', requireAuth, enforceBranchScope, requirePerm('ai', 'create'), txh(async (req, res) => {
    const out = await handleUniversalAgent({ body: req.body, branchId: req.branchScope, actor: req.user });
    res.json(out);
  }));

  return router;
}

module.exports = { createAiRouter };
