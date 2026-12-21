'use strict';
const db = require('../db/client');
const { verifyToken, nowIso } = require('../shared/crypto');
const { resolveUserPermissions } = require('./rbac');

function readCookie(req, name) {
  const hdr = String((req && req.headers && req.headers.cookie) || '');
  if (!hdr) return '';
  for (const part of hdr.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch (e) { return ''; }
    }
  }
  return '';
}

async function requireAuth(req, res, next) {
  const hdr = String(req.headers.authorization || '');
  const bearer = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
  const token = bearer || readCookie(req, 'at_erp_sid');
  if (!token) return res.status(401).json({ error: 'يلزم تسجيل الدخول أولاً' });
  let payload;
  try { payload = verifyToken(token); }
  catch (e) { return res.status(401).json({ error: 'الجلسة غير صالحة أو منتهية — سجّل الدخول مجدداً' }); }
  try {
    if (payload.sid) {
      const sess = await db.get('SELECT id, revoked, expires_at FROM sessions WHERE id=? AND user_id=?', [payload.sid, payload.sub]);
      if (!sess || Number(sess.revoked) === 1 || (sess.expires_at && sess.expires_at < nowIso())) {
        return res.status(401).json({ error: 'تم إنهاء هذه الجلسة — سجّل الدخول مجدداً' });
      }
      await db.run('UPDATE sessions SET last_seen_at=? WHERE id=?', [nowIso(), sess.id]);
    }
    const user = await db.get('SELECT id,branch_id,name,username,email,phone,role,permissions_json,max_discount_pct,active,password_changed_at,totp_enabled FROM users WHERE id=?', [payload.sub]);
    if (!user) return res.status(401).json({ error: 'الحساب غير موجود' });
    if (!Number(user.active)) return res.status(403).json({ error: 'الحساب موقوف — راجع الإدارة' });
    if (user.role !== 'super_admin' && !user.branch_id) return res.status(403).json({ error: 'حساب الموظف غير مرتبط بفرع — راجع المدير' });
    if (user.password_changed_at && payload.iat) {
      const changedSec = Math.floor(Date.parse(user.password_changed_at) / 1000);
      if (Number.isFinite(changedSec) && payload.iat < changedSec) return res.status(401).json({ error: 'تغيّرت كلمة المرور — سجّل الدخول مجدداً' });
    }
    req.user = {
      id: user.id, branch_id: user.role === 'super_admin' ? null : user.branch_id,
      name: user.name, username: user.username, email: user.email, phone: user.phone, role: user.role,
      is_super_admin: user.role === 'super_admin', max_discount_pct: Number(user.max_discount_pct) || 0,
      totp_enabled: Boolean(user.totp_enabled), permissions: resolveUserPermissions(user.role, user.permissions_json),
    };
    req.sessionId = payload.sid || '';
    next();
  } catch (err) { next(err); }
}

function requireSuperAdmin(req, res, next) {
  if (req.user && req.user.is_super_admin) return next();
  return res.status(403).json({ error: 'هذه الصلاحية للمدير العام فقط' });
}

module.exports = { requireAuth, requireSuperAdmin, readCookie };
