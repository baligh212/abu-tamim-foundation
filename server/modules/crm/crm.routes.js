'use strict';
const express = require('express');
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { ah, txh, httpError } = require('../../shared/http');
const { normPhone, roundMoney } = require('../../shared/validators');
const { requireAuth } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');
const { resolveActiveBranch } = require('../inventory/stock.service');
const { genCode } = require('../pos/pos.service');
const { buildCustomerProfile360 } = require('./crm.service');

const ALLOWED_NOTE_CHANNELS = ['note', 'whatsapp', 'phone_call', 'in_store', 'followup'];

function createCrmRouter() {
  const router = express.Router();

  router.get('/customers', requireAuth, enforceBranchScope, requirePerm('crm', 'read'), ah(async (req, res) => {
    const conds = [], params = [];
    if (req.branchScope) { conds.push('c.branch_id=?'); params.push(req.branchScope); }
    if (req.query.active !== 'all') conds.push('c.active=1');
    if (req.query.q) {
      const q = '%' + String(req.query.q).trim() + '%';
      conds.push('(LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ? OR c.whatsapp LIKE ? OR LOWER(c.code) LIKE LOWER(?))');
      params.push(q, q, q, q);
    }
    const w = conds.length ? (' WHERE ' + conds.join(' AND ')) : '';
    const rows = await db.all(`SELECT c.*, b.name AS branch_name FROM customers c JOIN branches b ON b.id=c.branch_id${w} ORDER BY c.created_at DESC LIMIT 100`, params);
    res.json({ ok: true, count: rows.length, customers: rows.map((c) => ({ ...c, credit_limit_base: Number(c.credit_limit_base), balance_base: Number(c.balance_base), active: Boolean(c.active) })) });
  }));

  router.post('/customers', requireAuth, enforceBranchScope, requirePerm('crm', 'create'), txh(async (req, res) => {
    const b = req.body || {};
    const branch = await resolveActiveBranch(req, b.branch_id);
    const name = String(b.name || '').trim().slice(0, 140);
    if (!name) throw httpError(400, 'أدخل اسم العميل');
    const code = String(b.code || genCode('CUS')).trim().toUpperCase();
    if (await db.get('SELECT id FROM customers WHERE LOWER(code)=LOWER(?)', [code])) throw httpError(409, 'رمز العميل مستخدم مسبقاً');
    const id = uid(), t = nowIso();
    const cfg = await getCurrencyConfig(db);
    const creditCur = normCurrency(b.credit_currency || cfg.baseCurrency, cfg.baseCurrency);
    const creditAmt = Math.max(0, Number(b.credit_limit !== undefined ? b.credit_limit : b.credit_limit_base) || 0);
    const creditBase = roundMoney(creditAmt * rateBetween(creditCur, cfg.baseCurrency, cfg.rates));
    await db.run(
      `INSERT INTO customers (
        id,branch_id,code,name,phone,whatsapp,national_id,address,credit_limit_base,balance_base,notes,active,created_by,created_at,updated_at
      ) VALUES (?,?,?,?,?,?,?,?,?,0,?,1,?,?,?)`,
      [
        id, branch.id, code, name, normPhone(b.phone), normPhone(b.whatsapp || b.phone),
        String(b.national_id || '').trim().slice(0, 40), String(b.address || '').trim().slice(0, 200),
        creditBase, String(b.notes || '').trim().slice(0, 300),
        req.user.id, t, t,
      ]
    );
    const created = await db.get('SELECT * FROM customers WHERE id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'customer', entityId: id, branchId: branch.id, summary: `إضافة عميل (CRM): ${name} (${code})`, after: created });
    res.status(201).json({ ok: true, customer: { ...created, credit_limit_base: Number(created.credit_limit_base), balance_base: 0, active: true } });
  }));

  router.patch('/customers/:id', requireAuth, enforceBranchScope, requirePerm('crm', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT * FROM customers WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'العميل غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا العميل يتبع فرعاً آخر');
    const b = req.body || {}, t = nowIso();
    const cfg2 = await getCurrencyConfig(db);
    const creditCur2 = normCurrency(b.credit_currency || cfg2.baseCurrency, cfg2.baseCurrency);
    const creditBase2 = (b.credit_limit !== undefined || b.credit_limit_base !== undefined)
      ? roundMoney(Math.max(0, Number(b.credit_limit !== undefined ? b.credit_limit : b.credit_limit_base) || 0) * rateBetween(creditCur2, cfg2.baseCurrency, cfg2.rates))
      : cur.credit_limit_base;
    await db.run(
      'UPDATE customers SET name=?, phone=?, whatsapp=?, national_id=?, address=?, credit_limit_base=?, notes=?, active=?, updated_at=? WHERE id=?',
      [
        b.name !== undefined ? String(b.name).trim().slice(0, 140) : cur.name,
        b.phone !== undefined ? normPhone(b.phone) : cur.phone,
        b.whatsapp !== undefined ? normPhone(b.whatsapp) : cur.whatsapp,
        b.national_id !== undefined ? String(b.national_id).trim().slice(0, 40) : cur.national_id,
        b.address !== undefined ? String(b.address).trim().slice(0, 200) : cur.address,
        creditBase2,
        b.notes !== undefined ? String(b.notes).trim().slice(0, 300) : cur.notes,
        b.active !== undefined ? (b.active ? 1 : 0) : cur.active,
        t, cur.id,
      ]
    );
    const updated = await db.get('SELECT * FROM customers WHERE id=?', [cur.id]);
    await writeAudit(req, { action: 'update', entityType: 'customer', entityId: cur.id, branchId: cur.branch_id, summary: 'تحديث ملف عميل: ' + updated.name, before: cur, after: updated });
    res.json({ ok: true, customer: { ...updated, credit_limit_base: Number(updated.credit_limit_base), balance_base: Number(updated.balance_base), active: Boolean(updated.active) } });
  }));

  router.get('/customers/:id/profile-360', requireAuth, enforceBranchScope, requirePerm('crm', 'read'), ah(async (req, res) => {
    const profile = await buildCustomerProfile360(req.params.id);
    if (!profile) throw httpError(404, 'العميل غير موجود');
    if (!assertRecordBranch(req, profile.customer.branch_id)) {
      await writeAudit(req, { action: 'cross_branch_blocked', entityType: 'customer', entityId: req.params.id, branchId: req.user.branch_id, summary: 'محاولة عرض ملف عميل 360 لفرع آخر' });
      throw httpError(403, 'هذا العميل يتبع فرعاً آخر');
    }
    res.json({ ok: true, ...profile });
  }));

  router.post('/customers/:id/notes', requireAuth, enforceBranchScope, requirePerm('crm', 'update'), txh(async (req, res) => {
    const cur = await db.get('SELECT id, branch_id, name FROM customers WHERE id=?', [req.params.id]);
    if (!cur) throw httpError(404, 'العميل غير موجود');
    if (!assertRecordBranch(req, cur.branch_id)) throw httpError(403, 'هذا العميل يتبع فرعاً آخر');
    const b = req.body || {};
    const noteText = String(b.note || '').trim().slice(0, 500);
    if (!noteText) throw httpError(400, 'أدخل نص الملاحظة أو المتابعة');
    const channel = ALLOWED_NOTE_CHANNELS.includes(String(b.channel || 'note')) ? String(b.channel || 'note') : 'note';
    const id = uid(), t = nowIso();
    await db.run(
      'INSERT INTO customer_notes (id,customer_id,branch_id,channel,note,followup_date,created_by,created_by_name,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [id, cur.id, cur.branch_id, channel, noteText, String(b.followup_date || '').trim().slice(0, 20), req.user.id, req.user.name, t]
    );
    const created = await db.get('SELECT * FROM customer_notes WHERE id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'customer_note', entityId: id, branchId: cur.branch_id, summary: `ملاحظة متابعة (${channel}) للعميل ${cur.name}` });
    res.status(201).json({ ok: true, note: created });
  }));

  return router;
}

module.exports = { createCrmRouter };
