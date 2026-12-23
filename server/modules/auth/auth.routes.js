'use strict';
const express = require('express');
const db = require('../../db/client');
const { config } = require('../../config/env');
const { uid, nowIso, hashSecret, verifySecret, signToken, generateTotpSecret, verifyTotp } = require('../../shared/crypto');
const { ah, txh } = require('../../shared/http');
const { isValidUsername, isStrongPassword, isValidPin } = require('../../shared/validators');
const { rateLimit } = require('../../middleware/security');
const { requireAuth } = require('../../middleware/auth');
const { resolveUserPermissions } = require('../../middleware/rbac');
const { checkLockout, recordFailure, clearLockout } = require('../../middleware/lockout');
const { writeAudit } = require('../../middleware/audit');

function createAuthRouter() {
  const router = express.Router();
  function setSessionCookie(res, token) {
    const secure = config.isProd ? '; Secure' : '';
    res.setHeader('Set-Cookie', `at_erp_sid=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${config.sessionTtlDays * 86400}${secure}`);
  }
  function clearSessionCookie(res) {
    res.setHeader('Set-Cookie', 'at_erp_sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
  }
  async function issueSession(user, req, res) {
    const sid = uid(), t = nowIso(), expiresAt = new Date(Date.now() + config.sessionTtlDays * 86400000).toISOString();
    await db.run('INSERT INTO sessions (id,user_id,branch_id,device_hash,user_agent,ip,revoked,expires_at,last_seen_at,created_at) VALUES (?,?,?,?,?,?,0,?,?,?)',
      [sid, user.id, user.branch_id || '', String((req.body && req.body.device_id) || '').slice(0, 80), String(req.headers['user-agent'] || '').slice(0, 200), String(req.ip || '').slice(0, 64), expiresAt, t, t]);
    const token = signToken({ sub: user.id, sid, role: user.role, branch_id: user.branch_id || null });
    return {
      token, session_id: sid, expires_at: expiresAt,
      user: { id: user.id, name: user.name, username: user.username, role: user.role, branch_id: user.role === 'super_admin' ? null : user.branch_id, is_super_admin: user.role === 'super_admin', max_discount_pct: Number(user.max_discount_pct) || 0, totp_enabled: Boolean(user.totp_enabled), permissions: resolveUserPermissions(user.role, user.permissions_json) },
    };
  }
  router.get('/state', ah(async (req, res) => {
    const row = await db.get("SELECT COUNT(*) AS c FROM users WHERE role='super_admin'");
    res.json({ ok: true, initialized: Number(row && row.c) > 0 });
  }));
  router.post('/setup', rateLimit({ windowMs: 60000, max: 5, prefix: 'setup' }), txh(async (req, res) => {
    if (await db.get("SELECT id FROM users WHERE role='super_admin' LIMIT 1")) return res.status(409).json({ error: 'تم إعداد حساب المدير العام مسبقاً' });
    const b = req.body || {}, name = String(b.name || 'المدير العام').trim().slice(0, 80), username = String(b.username || 'admin').trim().toLowerCase(), password = String(b.password || '');
    if (!isValidUsername(username)) return res.status(400).json({ error: 'اسم المستخدم يجب أن يكون 3–32 حرفاً إنجليزياً/أرقاماً' });
    if (!isStrongPassword(password)) return res.status(400).json({ error: 'كلمة المرور 8 أحرف على الأقل' });
    const { salt, hash } = hashSecret(password), id = uid(), t = nowIso();
    await db.run("INSERT INTO users (id,branch_id,name,username,email,phone,role,permissions_json,max_discount_pct,password_hash,password_salt,active,password_changed_at,created_at,updated_at) VALUES (?,NULL,?,?,?,?,'super_admin','{}',100,?,?,1,?,?,?)",
      [id, name, username, String(b.email || '').trim(), String(b.phone || '').trim(), hash, salt, t, t, t]);
    const user = await db.get('SELECT * FROM users WHERE id=?', [id]);
    req.user = { id: user.id, name: user.name, role: user.role, branch_id: null };
    await writeAudit(req, { action: 'setup_admin', entityType: 'user', entityId: id, summary: 'تهيئة حساب المدير العام للنظام' });
    res.status(201).json({ ok: true, ...(await issueSession(user, req, res)) });
  }));
  router.post('/login', rateLimit({ windowMs: 60000, max: 15, prefix: 'login' }), ah(async (req, res) => {
    const b = req.body || {}, username = String(b.username || b.identifier || '').trim().toLowerCase(), password = String(b.password || '');
    if (!username || !password) return res.status(400).json({ error: 'أدخل اسم المستخدم وكلمة المرور' });
    const lockKey = 'user:' + username, lk = await checkLockout(lockKey);
    if (lk.locked) return res.status(429).json({ error: `تم قفل الحساب مؤقتاً بعد محاولات فاشلة متكررة — حاول بعد ${lk.minutes} دقيقة` });
    const user = await db.get('SELECT * FROM users WHERE LOWER(username)=?', [username]);
    if (!user || !verifySecret(password, user.password_salt, user.password_hash)) {
      await recordFailure(lockKey, req, username);
      return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    }
    if (!Number(user.active)) return res.status(403).json({ error: 'الحساب موقوف — راجع الإدارة' });
    if (Number(user.totp_enabled) === 1 && user.totp_secret) {
      const code = String(b.totp_code || '').trim();
      if (!code) return res.json({ ok: false, requires_2fa: true, message: 'أدخل رمز التحقق الثنائي (6 أرقام)' });
      if (!verifyTotp(user.totp_secret, code)) { await recordFailure(lockKey, req, username + ':2fa'); return res.status(401).json({ error: 'رمز التحقق الثنائي غير صحيح' }); }
    }
    await clearLockout(lockKey);
    const out = await issueSession(user, req, res);
    req.user = out.user;
    await writeAudit(req, { action: 'login', entityType: 'session', entityId: out.session_id, branchId: user.branch_id || '', summary: 'تسجيل دخول: ' + user.username });
    res.json({ ok: true, ...out });
  }));
  router.post('/pin-switch', requireAuth, rateLimit({ windowMs: 60000, max: 12, prefix: 'pin' }), ah(async (req, res) => {
    const b = req.body || {}, pin = String(b.pin || '').trim();
    if (!isValidPin(pin)) return res.status(400).json({ error: 'أدخل الرقم السري من 4 إلى 6 أرقام' });
    const branchId = req.user.is_super_admin ? String(b.branch_id || '').trim() : req.user.branch_id;
    if (!branchId) return res.status(400).json({ error: 'حدد الفرع أولاً للتبديل السريع' });
    const candidates = await db.all("SELECT * FROM users WHERE active=1 AND role<>'super_admin' AND branch_id=? AND pin_hash<>''", [branchId]);
    let matched = null;
    for (const c of candidates) if (verifySecret(pin, c.pin_salt, c.pin_hash)) { matched = c; break; }
    if (!matched) return res.status(401).json({ error: 'الرقم السري غير صحيح داخل هذا الفرع' });
    const out = await issueSession(matched, req, res);
    await writeAudit(req, { action: 'pin_switch', entityType: 'session', entityId: out.session_id, branchId, summary: `تبديل سريع بالرقم السري إلى ${matched.username}` });
    res.json({ ok: true, ...out });
  }));
  router.get('/me', requireAuth, ah(async (req, res) => { res.json({ ok: true, user: req.user, session_id: req.sessionId }); }));
  router.post('/change-password', requireAuth, txh(async (req, res) => {
    const b = req.body || {}, cur = String(b.current_password || ''), nextPass = String(b.new_password || '');
    if (!isStrongPassword(nextPass)) return res.status(400).json({ error: 'كلمة المرور الجديدة 8 أحرف على الأقل' });
    const u = await db.get('SELECT * FROM users WHERE id=?', [req.user.id]);
    if (!u || !verifySecret(cur, u.password_salt, u.password_hash)) return res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
    const { salt, hash } = hashSecret(nextPass), t = nowIso();
    await db.run('UPDATE users SET password_hash=?, password_salt=?, password_changed_at=?, updated_at=? WHERE id=?', [hash, salt, t, t, u.id]);
    await db.run('UPDATE sessions SET revoked=1 WHERE user_id=? AND id<>?', [u.id, req.sessionId || '']);
    await writeAudit(req, { action: 'change_password', entityType: 'user', entityId: u.id, summary: 'تغيير كلمة المرور وإلغاء الجلسات القديمة' });
    res.json({ ok: true, message: 'تم تحديث كلمة المرور بنجاح' });
  }));
  router.post('/2fa/setup', requireAuth, ah(async (req, res) => {
    const secret = generateTotpSecret();
    await db.run('UPDATE users SET totp_secret=?, totp_enabled=0, updated_at=? WHERE id=?', [secret, nowIso(), req.user.id]);
    res.json({ ok: true, secret, otpauth_uri: `otpauth://totp/AbuTamimERP:${encodeURIComponent(req.user.username)}?secret=${secret}&issuer=AbuTamimERP` });
  }));
  router.post('/2fa/verify', requireAuth, ah(async (req, res) => {
    const code = String((req.body && req.body.code) || '').trim(), u = await db.get('SELECT totp_secret FROM users WHERE id=?', [req.user.id]);
    if (!u || !u.totp_secret || !verifyTotp(u.totp_secret, code)) return res.status(400).json({ error: 'رمز التحقق الثنائي غير صحيح' });
    await db.run('UPDATE users SET totp_enabled=1, updated_at=? WHERE id=?', [nowIso(), req.user.id]);
    await writeAudit(req, { action: 'enable_2fa', entityType: 'user', entityId: req.user.id, summary: 'تفعيل التحقق الثنائي 2FA' });
    res.json({ ok: true, totp_enabled: true });
  }));
  router.get('/sessions', requireAuth, ah(async (req, res) => {
    const rows = await db.all('SELECT id,branch_id,device_hash,user_agent,ip,revoked,expires_at,last_seen_at,created_at FROM sessions WHERE user_id=? ORDER BY created_at DESC LIMIT 30', [req.user.id]);
    res.json({ ok: true, current_session_id: req.sessionId, sessions: rows });
  }));
  router.post('/logout', requireAuth, ah(async (req, res) => {
    if (req.sessionId) await db.run('UPDATE sessions SET revoked=1 WHERE id=? AND user_id=?', [req.sessionId, req.user.id]);
    clearSessionCookie(res); res.json({ ok: true });
  }));
  router.post('/logout-all', requireAuth, ah(async (req, res) => {
    await db.run('UPDATE sessions SET revoked=1 WHERE user_id=?', [req.user.id]);
    await writeAudit(req, { action: 'logout_all', entityType: 'session', entityId: req.user.id, summary: 'تسجيل الخروج من جميع الأجهزة' });
    res.json({ ok: true });
  }));
  return router;
}
module.exports = { createAuthRouter };
