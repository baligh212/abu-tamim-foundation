'use strict';
const db = require('../db/client');
const { config } = require('../config/env');
const { nowIso } = require('../shared/crypto');
const { writeAudit } = require('./audit');

async function checkLockout(lockKey) {
  const row = await db.get('SELECT attempts, locked_until FROM login_lockouts WHERE lock_key=?', [lockKey]);
  if (row && Number(row.locked_until) > Date.now()) {
    return { locked: true, minutes: Math.max(1, Math.ceil((Number(row.locked_until) - Date.now()) / 60000)), attempts: Number(row.attempts) };
  }
  return { locked: false, attempts: row ? Number(row.attempts) : 0 };
}
async function recordFailure(lockKey, req, identifier) {
  const row = await db.get('SELECT attempts FROM login_lockouts WHERE lock_key=?', [lockKey]);
  const next = (row ? Number(row.attempts) : 0) + 1;
  const lockedUntil = next >= config.loginMaxAttempts ? (Date.now() + config.loginLockoutMinutes * 60 * 1000) : 0;
  await db.run('INSERT INTO login_lockouts (lock_key,attempts,locked_until,updated_at) VALUES (?,?,?,?) ON CONFLICT (lock_key) DO UPDATE SET attempts=excluded.attempts, locked_until=excluded.locked_until, updated_at=excluded.updated_at', [lockKey, next, lockedUntil, nowIso()]);
  if (lockedUntil > 0) await writeAudit(req, { action: 'account_locked', entityType: 'auth', entityId: lockKey, summary: `قفل مؤقت بعد ${next} محاولات دخول فاشلة (${identifier})`, after: { attempts: next, locked_until: lockedUntil } });
  return { attempts: next, locked: lockedUntil > 0 };
}
async function clearLockout(lockKey) { await db.run('DELETE FROM login_lockouts WHERE lock_key=?', [lockKey]); }
module.exports = { checkLockout, recordFailure, clearLockout };
