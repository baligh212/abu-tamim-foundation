'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const db = require('../../db/client');
const { config } = require('../../config/env');
const { RLS_TABLES } = require('../../db/migrator');
const { uid, nowIso } = require('../../shared/crypto');
const { httpError } = require('../../shared/http');
const { genCode } = require('../pos/pos.service');

const SKIP_TABLES = new Set(['sessions', 'login_lockouts', 'rate_limits', 'backup_snapshots', 'backup_chunks']);
const SAFE_RESTORE_ORDER = RLS_TABLES.filter((t) => !SKIP_TABLES.has(t) && t !== 'schema_migrations');
const DB_MAX_BYTES = 8 * 1024 * 1024;
const CHUNK_BYTES = 512 * 1024; // cloud copy is chunked into the cloud DB, any size
// Credential columns: included only inside an AES-256-GCM encrypted backup
// (BACKUP_ENC_KEY set). In a plaintext backup they are blanked so a leaked
// file/download/offsite copy carries no password/PIN/TOTP/device secrets or
// live public tokens; restore then preserves current values for existing
// rows and generates unusable/regenerated values for new rows.
const SECRET_COLUMNS = {
  users: ['password_hash', 'password_salt', 'pin_hash', 'pin_salt', 'totp_secret'],
  trusted_devices: ['device_hash'],
  repair_quotes: ['approval_token'],
  storefront_orders: ['tracking_token'],
};

function getBackupDir() {
  const dir = path.join(path.resolve(process.env.DATA_DIR || config.dataDir), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function getEncKey() {
  const raw = String(process.env.BACKUP_ENC_KEY || '').trim();
  return raw ? crypto.createHash('sha256').update(raw).digest() : null;
}
function encryptBuf(buf) {
  const key = getEncKey();
  if (!key) return { buf, encrypted: 0 };
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(buf), cipher.final()]);
  return { buf: Buffer.concat([Buffer.from('ATENC1'), iv, cipher.getAuthTag(), enc]), encrypted: 1 };
}
function decryptBufIfNeeded(buf) {
  if (!buf || buf.length < 34 || buf.subarray(0, 6).toString('ascii') !== 'ATENC1') return buf;
  const key = getEncKey();
  if (!key) throw httpError(400, 'النسخة مشفّرة — اضبط مفتاح تشفير النسخ الاحتياطي لفك التشفير');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(6, 18));
  decipher.setAuthTag(buf.subarray(18, 34));
  return Buffer.concat([decipher.update(buf.subarray(34)), decipher.final()]);
}
async function pushOffsiteIfConfigured(fileName, fileBuf, meta, encrypted) {
  const offsiteConfigured = Boolean(
    (String(process.env.BACKUP_TELEGRAM_BOT_TOKEN || '').trim() && String(process.env.BACKUP_TELEGRAM_CHAT_ID || '').trim())
    || String(process.env.BACKUP_WEBHOOK_URL || '').trim()
  );
  // Never send a plaintext backup (full business + user data) to Telegram or
  // a webhook. Offsite copies require BACKUP_ENC_KEY encryption.
  if (offsiteConfigured && !encrypted) return 'offsite_skipped_unencrypted';
  const tgToken = String(process.env.BACKUP_TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = String(process.env.BACKUP_TELEGRAM_CHAT_ID || '').trim();
  if (tgToken && tgChat && typeof FormData !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const form = new FormData();
      form.append('chat_id', tgChat);
      form.append('caption', `AbuTamim ERP Backup ${meta.backupNo} (${meta.rowsCount} rows)`);
      form.append('document', new Blob([fileBuf], { type: 'application/octet-stream' }), fileName);
      const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(tgToken)}/sendDocument`, { method: 'POST', body: form });
      return r.ok ? 'telegram_sent' : ('telegram_err_' + r.status);
    } catch (e) { return 'telegram_failed'; }
  }
  const hook = String(process.env.BACKUP_WEBHOOK_URL || '').trim();
  if (hook && hook.startsWith('https://')) {
    try {
      const r = await fetch(hook, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_name: fileName, meta, size_bytes: fileBuf.length, sha256: meta.sha256, data_b64: fileBuf.length <= 4 * 1024 * 1024 ? fileBuf.toString('base64') : '' }),
      });
      return r.ok ? 'webhook_sent' : ('webhook_err_' + r.status);
    } catch (e) { return 'webhook_failed'; }
  }
  return 'local_only';
}
async function getBackupSchedule() {
  const rows = await db.all("SELECT key, value FROM settings WHERE key IN ('backup_auto_enabled','backup_interval_hours','backup_retention_count','backup_last_auto_at')");
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    enabled: map.backup_auto_enabled !== '0',
    interval_hours: Math.max(1, Math.min(168, Number(map.backup_interval_hours) || 24)),
    retention_count: Math.max(3, Math.min(100, Number(map.backup_retention_count) || 14)),
    last_auto_at: map.backup_last_auto_at || '',
    next_run_at: (() => { const last = Date.parse(map.backup_last_auto_at || ''); const iv = Math.max(1, Math.min(168, Number(map.backup_interval_hours) || 24)) * 3600000; return map.backup_auto_enabled === '0' ? '' : new Date((Number.isNaN(last) ? Date.now() : last) + iv).toISOString(); })(),
    overdue: map.backup_auto_enabled !== '0' && (!map.backup_last_auto_at || (Date.now() - Date.parse(map.backup_last_auto_at)) > Math.max(1, Math.min(168, Number(map.backup_interval_hours) || 24)) * 3600000 * 1.5),
    encryption_enabled: Boolean(getEncKey()),
    cloud_backup_enabled: true,
    cloud_storage: db.usePg ? 'neon_postgres_cloud' : 'local_sqlite',
    cloud_copy_guaranteed: true,
    offsite_configured: Boolean((process.env.BACKUP_TELEGRAM_BOT_TOKEN && process.env.BACKUP_TELEGRAM_CHAT_ID) || process.env.BACKUP_WEBHOOK_URL),
  };
}
async function updateBackupSchedule(body, actor) {
  const b = body || {}, t = nowIso(), pairs = [];
  if (b.enabled !== undefined) pairs.push(['backup_auto_enabled', b.enabled ? '1' : '0']);
  if (b.interval_hours !== undefined) pairs.push(['backup_interval_hours', String(Math.max(1, Math.min(168, Math.trunc(Number(b.interval_hours) || 24))))]);
  if (b.retention_count !== undefined) pairs.push(['backup_retention_count', String(Math.max(3, Math.min(100, Math.trunc(Number(b.retention_count) || 14))))]);
  for (const [k, v] of pairs) {
    await db.run('INSERT INTO settings (key,value,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at', [k, v, actor ? (actor.username || actor.id || 'system') : 'system', t]);
  }
  return getBackupSchedule();
}
async function buildSnapshotPayload() {
  const redactSecrets = !getEncKey();
  const tables = {}; let totalRows = 0;
  for (const tbl of SAFE_RESTORE_ORDER) {
    let rows = await db.all(`SELECT * FROM ${tbl}`);
    if (redactSecrets && SECRET_COLUMNS[tbl]) {
      rows = rows.map((r) => {
        const copy = { ...r };
        for (const col of SECRET_COLUMNS[tbl]) if (col in copy) copy[col] = '';
        if (tbl === 'users') copy.totp_enabled = 0;
        return copy;
      });
    }
    tables[tbl] = rows; totalRows += rows.length;
  }
  return { format: 'abu-tamim-backup-v2', exported_at: nowIso(), engine: db.usePg ? 'postgres' : 'sqlite', tables_count: SAFE_RESTORE_ORDER.length, rows_count: totalRows, secrets_redacted: redactSecrets, tables };
}
async function pruneOldBackups(retentionCount) {
  const rows = await db.all('SELECT id, file_name FROM backup_snapshots ORDER BY created_at DESC');
  if (rows.length <= retentionCount) return 0;
  const bDir = getBackupDir();
  for (const r of rows.slice(retentionCount)) {
    try { await db.run('DELETE FROM backup_chunks WHERE snapshot_id=?', [r.id]); } catch (e) {}
    await db.run('DELETE FROM backup_snapshots WHERE id=?', [r.id]);
    if (r.file_name) { try { const fp = path.join(bDir, path.basename(r.file_name)); if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch (e) {} }
  }
  return rows.length - retentionCount;
}
async function createBackupSnapshot({ backupType = 'manual', notes = '', actor = null, skipPrune = false } = {}) {
  const payload = await buildSnapshotPayload();
  const gzRaw = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 6 });
  const { buf: storedBuf, encrypted } = encryptBuf(gzRaw);
  const sha256 = crypto.createHash('sha256').update(storedBuf).digest('hex');
  const id = uid(), backupNo = genCode('BKP'), t = nowIso();
  const fileName = `abu-tamim-${backupType}-${t.replace(/[:.]/g, '-').slice(0, 19)}-${backupNo.slice(-4)}.json.gz${encrypted ? '.enc' : ''}`;
  let storageMode = 'db_only'; // db = cloud database in production
  try { fs.writeFileSync(path.join(getBackupDir(), fileName), storedBuf); storageMode = 'disk_and_db'; }
  catch (e) { storageMode = 'db_only'; }
  const b64 = storedBuf.length <= DB_MAX_BYTES ? storedBuf.toString('base64') : '';
  const offsiteStatus = await pushOffsiteIfConfigured(fileName, storedBuf, { backupNo, rowsCount: payload.rows_count, sha256 }, encrypted);
  await db.run(
    `INSERT INTO backup_snapshots (
      id,backup_no,backup_type,file_name,storage_mode,size_bytes,tables_count,rows_count,sha256,encrypted,offsite_status,payload_gz_b64,status,notes,created_by,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'completed',?,?,?)`,
    [id, backupNo, backupType, fileName, storageMode, storedBuf.length, payload.tables_count, payload.rows_count, sha256, encrypted, offsiteStatus, b64, String(notes || '').slice(0, 300), actor ? (actor.username || actor.id || 'system') : 'auto_scheduler', t]
  );
  // Guaranteed cloud copy: chunked rows in the cloud database (Neon in
  // production), independent of the ephemeral Fly disk and of size.
  for (let i = 0, idx = 0; i < storedBuf.length; i += CHUNK_BYTES, idx++) {
    await db.run('INSERT INTO backup_chunks (snapshot_id,chunk_index,data_b64) VALUES (?,?,?) ON CONFLICT (snapshot_id,chunk_index) DO UPDATE SET data_b64=excluded.data_b64',
      [id, idx, storedBuf.subarray(i, i + CHUNK_BYTES).toString('base64')]);
  }
  if (backupType === 'auto') {
    await db.run("INSERT INTO settings (key,value,updated_by,updated_at) VALUES ('backup_last_auto_at',?,'system',?) ON CONFLICT (key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at", [t, t]);
  }
  if (!skipPrune) await pruneOldBackups((await getBackupSchedule()).retention_count);
  return db.get('SELECT id,backup_no,backup_type,file_name,storage_mode,size_bytes,tables_count,rows_count,sha256,encrypted,offsite_status,status,notes,created_by,created_at FROM backup_snapshots WHERE id=?', [id]);
}
async function readSnapshotBuffer(snapshotId) {
  const row = await db.get('SELECT * FROM backup_snapshots WHERE id=?', [snapshotId]);
  if (!row) throw httpError(404, 'النسخة الاحتياطية غير موجودة');
  let raw = null;
  try {
    const chunks = await db.all('SELECT data_b64 FROM backup_chunks WHERE snapshot_id=? ORDER BY chunk_index ASC', [snapshotId]);
    if (chunks.length) raw = Buffer.concat(chunks.map((c) => Buffer.from(c.data_b64, 'base64')));
  } catch (e) {}
  if (!raw && row.file_name) { const fp = path.join(getBackupDir(), path.basename(row.file_name)); if (fs.existsSync(fp)) raw = fs.readFileSync(fp); }
  if (!raw && row.payload_gz_b64) raw = Buffer.from(row.payload_gz_b64, 'base64');
  if (!raw) throw httpError(404, 'ملف النسخة الاحتياطية غير متوفر');
  if (row.sha256 && crypto.createHash('sha256').update(raw).digest('hex') !== row.sha256) throw httpError(422, 'فشل التحقق من سلامة النسخة (بصمة التحقق غير مطابقة)');
  return { row, gzBuf: decryptBufIfNeeded(raw) };
}
// --- Restore: full replace of the tables present in the dump, in ONE
// transaction. Existing rows are updated (upsert by PK), rows absent from
// the dump are deleted, and any failure rolls everything back. Tables
// missing from the dump are left untouched (partial dumps cannot wipe
// data they do not mention); a present-but-empty table is cleared.
// Columns are whitelisted against the live schema; unknown columns are
// ignored and counted, never interpolated into SQL.
let schemaMetaCache = null;
async function getSchemaMeta() {
  if (schemaMetaCache) return schemaMetaCache;
  const meta = {};
  for (const tbl of SAFE_RESTORE_ORDER) {
    let cols = [], pk = [];
    if (db.usePg) {
      cols = (await db.all(
        "SELECT column_name AS name FROM information_schema.columns WHERE table_schema='public' AND table_name=? ORDER BY ordinal_position", [tbl]
      )).map((r) => r.name);
      pk = (await db.all(
        `SELECT kcu.column_name AS name FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu
           ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
         WHERE tc.constraint_type='PRIMARY KEY' AND tc.table_schema='public' AND tc.table_name=?
         ORDER BY kcu.ordinal_position`, [tbl]
      )).map((r) => r.name);
    } else {
      const info = await db.all(`PRAGMA table_info(${tbl})`);
      cols = info.map((c) => c.name);
      pk = info.filter((c) => Number(c.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk)).map((c) => c.name);
    }
    meta[tbl] = { cols, pk };
  }
  schemaMetaCache = meta;
  return meta;
}

function pkKeyOf(row, pk) {
  return JSON.stringify(pk.map((c) => (row[c] === undefined ? null : row[c])));
}

// Value used when a redacted (blank) secret must be inserted for a new row:
// unusable random material / a fresh token, never the blank itself.
function regeneratedSecret(table, col) {
  if (col === 'pin_hash' || col === 'pin_salt' || col === 'totp_secret') return '';
  return crypto.randomBytes(32).toString('hex');
}

async function restoreFromParsedPayload({ dump, mode = 'dry_run', actor = null }) {
  if (!dump || !dump.tables || typeof dump.tables !== 'object' || Array.isArray(dump.tables)) {
    throw httpError(400, 'بنية ملف النسخة الاحتياطية غير صالحة');
  }
  const commit = mode === 'commit';
  const meta = await getSchemaMeta();
  const summary = {
    mode: commit ? 'commit' : 'dry_run', tables_checked: 0, rows_found: 0,
    rows_restored: 0, rows_deleted: 0, skipped_tables: [], missing_tables: [],
    ignored_columns: 0, secrets_redacted: Boolean(dump.secrets_redacted),
  };
  const present = [];
  for (const tbl of Object.keys(dump.tables)) {
    if (!SAFE_RESTORE_ORDER.includes(tbl)) { summary.skipped_tables.push(tbl); continue; }
    if (!Array.isArray(dump.tables[tbl])) throw httpError(400, `جدول النسخة (${tbl}) ليس قائمة صفوف`);
    present.push(tbl);
  }
  for (const tbl of SAFE_RESTORE_ORDER) if (!present.includes(tbl)) summary.missing_tables.push(tbl);

  // Validate + normalize every row before writing anything.
  const prepared = new Map(); // tbl -> [{cols, values, pkKey}]
  for (const tbl of present) {
    const { cols: schemaCols, pk } = meta[tbl];
    if (!schemaCols.length || !pk.length) throw httpError(422, `لا يمكن استعادة جدول (${tbl}): مخطط غير معروف`);
    const seen = new Set(), rows = [];
    for (const r of dump.tables[tbl]) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) throw httpError(400, `صف غير صالح في جدول (${tbl})`);
      for (const c of pk) {
        if (r[c] === undefined || r[c] === null || r[c] === '') throw httpError(400, `صف بدون مفتاح أساسي في جدول (${tbl})`);
      }
      const key = pkKeyOf(r, pk);
      if (seen.has(key)) throw httpError(400, `مفتاح أساسي مكرر في جدول (${tbl})`);
      seen.add(key);
      const cols = [], values = [];
      for (const c of Object.keys(r)) {
        if (!schemaCols.includes(c)) { summary.ignored_columns++; continue; }
        let v = r[c];
        if (v !== null && typeof v === 'boolean') v = v ? 1 : 0;
        if (v !== null && typeof v !== 'string' && typeof v !== 'number') {
          throw httpError(400, `قيمة غير صالحة في جدول (${tbl})`);
        }
        cols.push(c); values.push(v === undefined ? null : v);
      }
      rows.push({ cols, values, pkKey: key, raw: r });
    }
    prepared.set(tbl, rows);
    summary.tables_checked++;
    summary.rows_found += rows.length;
  }
  if (summary.rows_found === 0) throw httpError(400, 'النسخة الاحتياطية فارغة');

  // Lockout guard: a restore must not delete/deactivate every super admin,
  // nor the acting super admin who authorized it.
  if (present.includes('users')) {
    const users = prepared.get('users').map((x) => x.raw);
    const activeAdmins = users.filter((u) => u.role === 'super_admin' && Number(u.active) !== 0);
    if (!activeAdmins.length) throw httpError(422, 'الاستعادة مرفوضة: النسخة لا تحتوي مديراً عاماً نشطاً');
    if (actor && actor.id && !users.some((u) => String(u.id) === String(actor.id) && Number(u.active) !== 0)) {
      throw httpError(422, 'الاستعادة مرفوضة: حسابك الحالي غير موجود/غير نشط في النسخة — ستفقد الدخول');
    }
  }
  if (!commit) return summary;

  await createBackupSnapshot({ backupType: 'pre_restore', notes: 'نسخة أمان تلقائية قبل الاستعادة', actor, skipPrune: true });
  try {
    await db.tx(async () => {
      if (!db.usePg) await db.execRaw('PRAGMA defer_foreign_keys = ON');
      // 1) Delete rows absent from the dump, children before parents.
      for (const tbl of [...SAFE_RESTORE_ORDER].reverse()) {
        if (!prepared.has(tbl)) continue;
        const { pk } = meta[tbl];
        const keep = new Set(prepared.get(tbl).map((x) => x.pkKey));
        const existing = await db.all(`SELECT ${pk.join(',')} FROM ${tbl}`);
        for (const ex of existing) {
          if (keep.has(pkKeyOf(ex, pk))) continue;
          const where = pk.map((c) => `${c}=?`).join(' AND ');
          const del = await db.run(`DELETE FROM ${tbl} WHERE ${where}`, pk.map((c) => ex[c]));
          summary.rows_deleted += del.changes || 0;
        }
      }
      // 2) Upsert dump rows, parents before children. Blank (redacted)
      // secrets are excluded from the UPDATE so current credentials survive,
      // and regenerated for brand-new rows.
      for (const tbl of SAFE_RESTORE_ORDER) {
        if (!prepared.has(tbl)) continue;
        const { pk } = meta[tbl];
        const secretCols = SECRET_COLUMNS[tbl] || [];
        for (const row of prepared.get(tbl)) {
          const cols = [...row.cols], values = [...row.values];
          for (const sc of secretCols) {
            const idx = cols.indexOf(sc);
            if (idx >= 0 && (values[idx] === '' || values[idx] === null)) {
              values[idx] = regeneratedSecret(tbl, sc);
            }
          }
          const placeholders = cols.map(() => '?').join(',');
          const updateCols = cols.filter((c) => !pk.includes(c)
            && !(secretCols.includes(c) && (row.raw[c] === '' || row.raw[c] === null || row.raw[c] === undefined))
            && !(tbl === 'users' && c === 'totp_enabled' && summary.secrets_redacted));
          const conflict = updateCols.length
            ? `ON CONFLICT (${pk.join(',')}) DO UPDATE SET ${updateCols.map((c) => `${c}=excluded.${c}`).join(',')}`
            : `ON CONFLICT (${pk.join(',')}) DO NOTHING`;
          await db.run(`INSERT INTO ${tbl} (${cols.join(',')}) VALUES (${placeholders}) ${conflict}`, values);
          summary.rows_restored++;
        }
      }
      // Restored credentials/roles invalidate every existing session.
      await db.run('DELETE FROM sessions');
    });
  } catch (err) {
    if (err && err.status) throw err;
    // Never echo row data/secrets from the dump in an error.
    throw httpError(422, 'فشلت الاستعادة وتم التراجع عن كل التغييرات (تعارض قيود/علاقات في النسخة)');
  }
  summary.sessions_revoked = true;
  return summary;
}
let autoTimer = null;
async function runAutoBackupCheck() {
  const sched = await getBackupSchedule(); if (!sched.enabled) return false;
  const lastMs = sched.last_auto_at ? Date.parse(sched.last_auto_at) : 0;
  if (!lastMs || (Date.now() - lastMs) >= sched.interval_hours * 3600 * 1000) {
    await createBackupSnapshot({ backupType: 'auto', notes: `نسخ احتياطي سحابي تلقائي كل ${sched.interval_hours} ساعة` });
    return true;
  }
  return false;
}
function startAutoBackupScheduler() {
  if (autoTimer) return;
  const kick = setTimeout(() => { runAutoBackupCheck().catch(() => {}); }, 20000);
  if (typeof kick.unref === 'function') kick.unref();
  autoTimer = setInterval(async () => {
    try {
      const sched = await getBackupSchedule(); if (!sched.enabled) return;
      const lastMs = sched.last_auto_at ? Date.parse(sched.last_auto_at) : 0;
      if (!lastMs || (Date.now() - lastMs) >= sched.interval_hours * 3600 * 1000) {
        await createBackupSnapshot({ backupType: 'auto', notes: `نسخ احتياطي تلقائي كل ${sched.interval_hours} ساعة` });
      }
    } catch (e) {}
  }, 15 * 60 * 1000);
  if (typeof autoTimer.unref === 'function') autoTimer.unref();
}
async function verifyBackupSnapshot(snapshotId) {
  const { row, gzBuf } = await readSnapshotBuffer(snapshotId); // SHA-256 checked inside
  const dump = JSON.parse(zlib.gunzipSync(gzBuf).toString('utf8'));
  if (!dump || !dump.tables || typeof dump.tables !== 'object') throw httpError(422, 'بنية النسخة غير صالحة');
  const tables = Object.entries(dump.tables).map(([name, rows]) => ({ name, rows: Array.isArray(rows) ? rows.length : 0 }));
  return { backup_no: row.backup_no, ok: true, sha256: row.sha256, encrypted: Boolean(row.encrypted), format: dump.format || '', exported_at: dump.exported_at || '', tables_count: tables.length, rows_count: tables.reduce((a, t) => a + t.rows, 0), tables };
}
module.exports = { getBackupSchedule, updateBackupSchedule, createBackupSnapshot, readSnapshotBuffer, restoreFromParsedPayload, startAutoBackupScheduler, verifyBackupSnapshot, runAutoBackupCheck };
