'use strict';
const db = require('../db/client');
const { uid, nowIso } = require('../shared/crypto');
const SENSITIVE_KEYS = new Set(['password', 'password_hash', 'password_salt', 'pin', 'pin_hash', 'pin_salt', 'totp_secret', 'token']);
function sanitizePayload(obj) {
  if (!obj || typeof obj !== 'object') return '';
  const clean = {};
  for (const [k, v] of Object.entries(obj)) clean[k] = SENSITIVE_KEYS.has(k) ? '[REDACTED]' : v;
  return JSON.stringify(clean).slice(0, 4000);
}
async function writeAudit(req, { action, entityType, entityId = '', branchId = '', summary = '', before = null, after = null }) {
  try {
    const actor = req && req.user ? req.user : null;
    await db.run(
      'INSERT INTO audit_logs (id,actor_id,actor_name,actor_role,branch_id,action,entity_type,entity_id,summary,before_json,after_json,ip,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [uid(), actor ? actor.id : 'system', actor ? actor.name : 'system', actor ? actor.role : 'system', String(branchId || (actor && actor.branch_id) || ''), String(action), String(entityType), String(entityId || ''), String(summary || '').slice(0, 300), sanitizePayload(before), sanitizePayload(after), String((req && req.ip) || '').slice(0, 64), nowIso()]
    );
  } catch (e) {}
}
module.exports = { writeAudit };
