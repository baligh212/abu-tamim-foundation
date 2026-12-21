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

const SKIP_TABLES = new Set(['sessions', 'login_lockouts', 'rate_limits', 'backup_snapshots']);
const SAFE_RESTORE_ORDER = RLS_TABLES.filter((t) => !SKIP_TABLES.has(t) && t !== 'schema_migrations');
const DB_MAX_BYTES = 8 * 1024 * 1024;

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
  if (!key) throw httpError(400, 'النسخة مشفّرة — اضبط متغير BACKUP_ENC_KEY لفك التشفير');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(6, 18));
  decipher.setAuthTag(buf.subarray(18, 34));
  return Buffer.concat([decipher.update(buf.subarray(34)), decipher.final()]);
}
async function pushOffsiteIfConfigured(fileName, fileBuf, meta) {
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
    encryption_enabled: Boolean(getEncKey()),
    offsite_configured: Boolean((process.env.BACKUP_TELEGRAM_BOT_TOKEN && process.env.BACKUP_TELEGRAM_CHAT_ID) || process.env.BACKUP_WEBHOOK_URL),
  };
}
async function updateBackupSchedule(body, actor) {
  const b = body || {}, t = nowIso(), pairs = [];
  if (b.enabled !== undefined) pairs.push(['backup_auto_enabled', b.enabled ? '1' : '0']);
  if (b.interval_hours !== undefined) pairs.push(['backup_interval_hours', String(Math.max(1, Math.min(168, Math.trunc(Number(b.interval_hours) || 24))))]);
  if (b.retention_count !== undefined) pairs.push(['backup_retention_count', String(Math.max(3, Math.min(100, Math.trunc(Number(b.retention_count) || 14))))]);
  for (const [k, v] of pairs) {
    await db.run('INSERT INTO settings (key,value,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT (key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at', [k, v, actor ? actor.username : 'system', t]);
  }
  return getBackupSchedule();
}
async function buildSnapshotPayload() {
  const tables = {}; let totalRows = 0;
  for (const tbl of SAFE_RESTORE_ORDER) {
    const rows = await db.all(`SELECT * FROM ${tbl}`);
    tables[tbl] = rows; totalRows += rows.length;
  }
  return { format: 'abu-tamim-backup-v2', exported_at: nowIso(), engine: db.usePg ? 'postgres' : 'sqlite', tables_count: SAFE_RESTORE_ORDER.length, rows_count: totalRows, tables };
}
async function pruneOldBackups(retentionCount) {
  const rows = await db.all('SELECT id, file_name FROM backup_snapshots ORDER BY created_at DESC');
  if (rows.length <= retentionCount) return 0;
  const bDir = getBackupDir();
  for (const r of rows.slice(retentionCount)) {
    await db.run('DELETE FROM backup_snapshots WHERE id=?', [r.id]);
    if (r.file_name) { try { const fp = path.join(bDir, path.basename(r.file_name)); if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch (e) {} }
  }
  return rows.length - retentionCount;
}
async function createBackupSnapshot({ backupType = 'manual', notes = '', actor = null } = {}) {
  const payload = await buildSnapshotPayload();
  const gzRaw = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 6 });
  const { buf: storedBuf, encrypted } = encryptBuf(gzRaw);
  const sha256 = crypto.createHash('sha256').update(storedBuf).digest('hex');
  const id = uid(), backupNo = genCode('BKP'), t = nowIso();
  const fileName = `abu-tamim-${backupType}-${t.replace(/[:.]/g, '-').slice(0, 19)}-${backupNo.slice(-4)}.json.gz${encrypted ? '.enc' : ''}`;
  let storageMode = 'db_only';
  try { fs.writeFileSync(path.join(getBackupDir(), fileName), storedBuf); storageMode = storedBuf.length <= DB_MAX_BYTES ? 'disk_and_db' : 'disk_only'; }
  catch (e) { storageMode = 'db_only'; }
  const b64 = (storageMode !== 'disk_only' && storedBuf.length <= DB_MAX_BYTES) ? storedBuf.toString('base64') : '';
  const offsiteStatus = await pushOffsiteIfConfigured(fileName, storedBuf, { backupNo, rowsCount: payload.rows_count, sha256 });
  await db.run(
    `INSERT INTO backup_snapshots (
      id,backup_no,backup_type,file_name,storage_mode,size_bytes,tables_count,rows_count,sha256,encrypted,offsite_status,payload_gz_b64,status,notes,created_by,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'completed',?,?,?)`,
    [id, backupNo, backupType, fileName, storageMode, storedBuf.length, payload.tables_count, payload.rows_count, sha256, encrypted, offsiteStatus, b64, String(notes || '').slice(0, 300), actor ? actor.username : 'auto_scheduler', t]
  );
  if (backupType === 'auto') {
    await db.run("INSERT INTO settings (key,value,updated_by,updated_at) VALUES ('backup_last_auto_at',?,'system',?) ON CONFLICT (key) DO UPDATE SET value=excluded.value, updated_by=excluded.updated_by, updated_at=excluded.updated_at", [t, t]);
  }
  await pruneOldBackups((await getBackupSchedule()).retention_count);
  return db.get('SELECT id,backup_no,backup_type,file_name,storage_mode,size_bytes,tables_count,rows_count,sha256,encrypted,offsite_status,status,notes,created_by,created_at FROM backup_snapshots WHERE id=?', [id]);
}
async function readSnapshotBuffer(snapshotId) {
  const row = await db.get('SELECT * FROM backup_snapshots WHERE id=?', [snapshotId]);
  if (!row) throw httpError(404, 'النسخة الاحتياطية غير موجودة');
  let raw = null;
  if (row.file_name) { const fp = path.join(getBackupDir(), path.basename(row.file_name)); if (fs.existsSync(fp)) raw = fs.readFileSync(fp); }
  if (!raw && row.payload_gz_b64) raw = Buffer.from(row.payload_gz_b64, 'base64');
  if (!raw) throw httpError(404, 'ملف النسخة الاحتياطية غير متوفر');
  if (row.sha256 && crypto.createHash('sha256').update(raw).digest('hex') !== row.sha256) throw httpError(422, 'فشل التحقق من سلامة النسخة (SHA-256 غير مطابق)');
  return { row, gzBuf: decryptBufIfNeeded(raw) };
}
async function restoreFromParsedPayload({ dump, mode = 'dry_run', actor = null }) {
  if (!dump || !dump.tables || typeof dump.tables !== 'object') throw httpError(400, 'بنية ملف النسخة الاحتياطية غير صالحة');
  const summary = { mode: mode === 'commit' ? 'commit' : 'dry_run', tables_checked: 0, rows_found: 0, rows_restored: 0, skipped_tables: [] };
  const validSet = new Set(SAFE_RESTORE_ORDER);
  for (const tbl of Object.keys(dump.tables)) {
    if (!validSet.has(tbl)) { summary.skipped_tables.push(tbl); continue; }
    if (!Array.isArray(dump.tables[tbl])) continue;
    summary.tables_checked++; summary.rows_found += dump.tables[tbl].length;
  }
  if (summary.rows_found === 0) throw httpError(400, 'النسخة الاحتياطية فارغة');
  if (summary.mode === 'dry_run') return summary;
  await createBackupSnapshot({ backupType: 'pre_restore', notes: 'نسخة أمان تلقائية قبل الاستعادة', actor });
  await db.tx(async () => {
    for (const tbl of SAFE_RESTORE_ORDER) {
      const rows = dump.tables[tbl]; if (!Array.isArray(rows) || !rows.length) continue;
      for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        const cols = Object.keys(r).filter((c) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(c));
        if (!cols.length) continue;
        await db.run(`INSERT INTO ${tbl} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT DO NOTHING`, cols.map((c) => (r[c] === undefined ? null : r[c])));
        summary.rows_restored++;
      }
    }
  });
  return summary;
}
let autoTimer = null;
function startAutoBackupScheduler() {
  if (autoTimer) return;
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
module.exports = { getBackupSchedule, updateBackupSchedule, createBackupSnapshot, readSnapshotBuffer, restoreFromParsedPayload, startAutoBackupScheduler };
