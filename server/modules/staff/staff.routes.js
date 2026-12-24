'use strict';
const express = require('express');
const db = require('../../db/client');
const { ROLE_PRESETS, MODULES, ACTIONS, MODULE_LABELS, ACTION_LABELS, EXTRA_PERMS } = require('../../config/constants');
const { uid, nowIso, hashSecret } = require('../../shared/crypto');
const { ah, txh } = require('../../shared/http');
const { isValidUsername, isStrongPassword, isValidEmail, isValidPin, normPhone } = require('../../shared/validators');
const { requireAuth, requireSuperAdmin } = require('../../middleware/auth');
const { enforceBranchScope, assertRecordBranch } = require('../../middleware/branch-scope');
const { requirePerm, resolveUserPermissions } = require('../../middleware/rbac');
const { writeAudit } = require('../../middleware/audit');

function publicUser(u) {
  return { id: u.id, branch_id: u.branch_id, name: u.name, username: u.username, email: u.email, phone: u.phone, role: u.role, max_discount_pct: Number(u.max_discount_pct) || 0, has_pin: Boolean(u.pin_hash), totp_enabled: Boolean(u.totp_enabled), active: Boolean(u.active), permissions: resolveUserPermissions(u.role, u.permissions_json), created_at: u.created_at, updated_at: u.updated_at };
}
function createStaffRouter() {
  const router = express.Router();
  router.get('/roles-catalog', requireAuth, ah(async (req, res) => { res.json({ ok: true, modules: MODULES, actions: ACTIONS, module_labels: MODULE_LABELS, action_labels: ACTION_LABELS, extra_perms: EXTRA_PERMS, presets: ROLE_PRESETS }); }));
  router.get('/', requireAuth, enforceBranchScope, requirePerm('staff', 'read'), ah(async (req, res) => {
    const rows = req.branchScope ? await db.all("SELECT * FROM users WHERE role<>'super_admin' AND branch_id=? ORDER BY created_at DESC", [req.branchScope]) : await db.all("SELECT * FROM users WHERE role<>'super_admin' ORDER BY branch_id ASC, created_at DESC");
    res.json({ ok: true, staff: rows.map(publicUser) });
  }));
  router.post('/', requireAuth, requireSuperAdmin, txh(async (req, res) => {
    const b = req.body || {}, name = String(b.name || '').trim().slice(0, 100), username = String(b.username || '').trim().toLowerCase(), password = String(b.password || ''), branchId = String(b.branch_id || '').trim().toLowerCase(), role = String(b.role || 'sales').trim();
    if (!name) return res.status(400).json({ error: 'أدخل اسم الموظف' });
    if (!isValidUsername(username)) return res.status(400).json({ error: 'اسم المستخدم غير صحيح (3–32 حرفاً/رقماً)' });
    if (!isStrongPassword(password)) return res.status(400).json({ error: 'كلمة المرور 8 أحرف على الأقل' });
    if (!ROLE_PRESETS[role] || role === 'super_admin') return res.status(400).json({ error: 'اختر دوراً وظيفياً صحيحاً' });
    if (!branchId || branchId === 'all' || branchId === 'both') return res.status(400).json({ error: 'يجب تعيين فرع واحد محدد لكل موظف (العزل الصارم للفروع مفعّل)' });
    if (!(await db.get('SELECT id FROM branches WHERE id=? AND active=1', [branchId]))) return res.status(400).json({ error: 'الفرع المختار غير موجود أو غير نشط' });
    if (!isValidEmail(b.email)) return res.status(400).json({ error: 'البريد الإلكتروني غير صحيح' });
    if (await db.get('SELECT id FROM users WHERE LOWER(username)=?', [username])) return res.status(409).json({ error: 'اسم المستخدم مسجّل مسبقاً' });
    const { salt, hash } = hashSecret(password);
    let pinSalt = '', pinHash = '';
    if (b.pin !== undefined && String(b.pin).trim() !== '') {
      if (!isValidPin(b.pin)) return res.status(400).json({ error: 'الرقم السري يجب أن يكون 4–6 أرقام' });
      const hp = hashSecret(String(b.pin).trim()); pinSalt = hp.salt; pinHash = hp.hash;
    }
    const maxDisc = b.max_discount_pct !== undefined ? Math.max(0, Math.min(100, Number(b.max_discount_pct) || 0)) : 10;
    const permsJson = b.permissions && typeof b.permissions === 'object' ? JSON.stringify(b.permissions) : '{}';
    const id = uid(), t = nowIso();
    await db.run('INSERT INTO users (id,branch_id,name,username,email,phone,role,permissions_json,max_discount_pct,password_hash,password_salt,pin_hash,pin_salt,active,password_changed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
      [id, branchId, name, username, String(b.email || '').trim(), normPhone(b.phone), role, permsJson, maxDisc, hash, salt, pinHash, pinSalt, t, t, t]);
    const created = await db.get('SELECT * FROM users WHERE id=?', [id]);
    await writeAudit(req, { action: 'create', entityType: 'staff', entityId: id, branchId, summary: `إضافة موظف: ${name} (${role}) في فرع ${branchId}`, after: publicUser(created) });
    res.status(201).json({ ok: true, staff: publicUser(created) });
  }));
  router.patch('/:id', requireAuth, enforceBranchScope, requirePerm('staff', 'update'), txh(async (req, res) => {
    const cur = await db.get("SELECT * FROM users WHERE id=? AND role<>'super_admin'", [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'الموظف غير موجود' });
    if (!assertRecordBranch(req, cur.branch_id)) return res.status(403).json({ error: 'هذا الموظف يتبع فرعاً آخر' });
    const b = req.body || {}, t = nowIso();
    if (!req.user.is_super_admin) {
      for (const k of ['branch_id', 'role', 'permissions', 'max_discount_pct', 'active', 'password', 'pin']) if (b[k] !== undefined) return res.status(403).json({ error: 'تعديل الفرع أو الصلاحيات أو سقف الخصم أو الحالة للمدير العام فقط' });
    }
    let branchId = cur.branch_id;
    if (b.branch_id !== undefined) {
      const nb = String(b.branch_id).trim().toLowerCase();
      if (!nb || nb === 'all' || nb === 'both') return res.status(400).json({ error: 'يجب تعيين فرع واحد محدد للموظف' });
      if (!(await db.get('SELECT id FROM branches WHERE id=? AND active=1', [nb]))) return res.status(400).json({ error: 'الفرع غير موجود' });
      branchId = nb;
    }
    const role = b.role !== undefined ? String(b.role).trim() : cur.role;
    if (!ROLE_PRESETS[role] || role === 'super_admin') return res.status(400).json({ error: 'دور وظيفي غير صحيح' });
    const name = b.name !== undefined ? String(b.name).trim().slice(0, 100) : cur.name, email = b.email !== undefined ? String(b.email).trim() : cur.email, phone = b.phone !== undefined ? normPhone(b.phone) : cur.phone;
    if (!name) return res.status(400).json({ error: 'اسم الموظف مطلوب' });
    if (email && !isValidEmail(email)) return res.status(400).json({ error: 'البريد الإلكتروني غير صحيح' });
    const maxDisc = b.max_discount_pct !== undefined ? Math.max(0, Math.min(100, Number(b.max_discount_pct) || 0)) : cur.max_discount_pct, active = b.active !== undefined ? (b.active ? 1 : 0) : cur.active;
    const permsJson = b.permissions && typeof b.permissions === 'object' ? JSON.stringify(b.permissions) : cur.permissions_json;
    let passHash = cur.password_hash, passSalt = cur.password_salt, passChangedAt = cur.password_changed_at, pinHash = cur.pin_hash, pinSalt = cur.pin_salt;
    if (b.password) { if (!isStrongPassword(b.password)) return res.status(400).json({ error: 'كلمة المرور 8 أحرف على الأقل' }); const hp = hashSecret(b.password); passHash = hp.hash; passSalt = hp.salt; passChangedAt = t; }
    if (b.pin !== undefined && String(b.pin).trim() !== '') { if (!isValidPin(b.pin)) return res.status(400).json({ error: 'الرقم السري يجب أن يكون 4–6 أرقام' }); const hp = hashSecret(String(b.pin).trim()); pinHash = hp.hash; pinSalt = hp.salt; }
    await db.run('UPDATE users SET branch_id=?, name=?, email=?, phone=?, role=?, permissions_json=?, max_discount_pct=?, password_hash=?, password_salt=?, pin_hash=?, pin_salt=?, active=?, password_changed_at=?, updated_at=? WHERE id=?',
      [branchId, name, email, phone, role, permsJson, maxDisc, passHash, passSalt, pinHash, pinSalt, active, passChangedAt, t, cur.id]);
    if (!active) await db.run('UPDATE sessions SET revoked=1 WHERE user_id=?', [cur.id]);
    const updated = await db.get('SELECT * FROM users WHERE id=?', [cur.id]);
    await writeAudit(req, { action: 'update', entityType: 'staff', entityId: cur.id, branchId, summary: 'تحديث بيانات الموظف: ' + name, before: publicUser(cur), after: publicUser(updated) });
    res.json({ ok: true, staff: publicUser(updated) });
  }));
  return router;
}
module.exports = { createStaffRouter };
