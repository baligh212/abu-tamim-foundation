'use strict';
const fs = require('node:fs');
const path = require('node:path');
const db = require('../server/db/client');
const { runMigrations, RLS_TABLES } = require('../server/db/migrator');
const { config } = require('../server/config/env');

async function main() {
  const cmd = String(process.argv[2] || 'verify').trim().toLowerCase();
  process.env.DATABASE_URL = ''; // Force local offline SQLite database
  await db.init();
  await runMigrations(db);

  const dbPath = path.join(path.resolve(process.env.DATA_DIR || config.dataDir), 'erp.db');
  if (cmd === 'init') {
    console.log('✓ Local Offline SQLite Database initialized & migrated:', dbPath);
    console.log('✓ Total tables ready:', RLS_TABLES.length);
  } else if (cmd === 'verify') {
    const qc = db.sqliteDb.prepare('PRAGMA quick_check').get();
    const fk = db.sqliteDb.prepare('PRAGMA foreign_key_check').all();
    const counts = {};
    for (const tbl of ['branches', 'users', 'products', 'branch_stock', 'imei_units', 'customers', 'sales_invoices', 'repair_tickets', 'expenses', 'debt_accounts', 'warranties']) {
      counts[tbl] = Number((await db.get(`SELECT COUNT(*) AS c FROM ${tbl}`)).c) || 0;
    }
    console.log(JSON.stringify({ ok: qc.quick_check === 'ok' && fk.length === 0, db_path: dbPath, quick_check: qc.quick_check, foreign_key_issues: fk.length, tables_total: RLS_TABLES.length, counts }, null, 2));
  } else if (cmd === 'backup') {
    const backupDir = path.join(path.dirname(dbPath), 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const sqliteDest = path.join(backupDir, `erp-offline-${stamp}.db`);
    const jsonDest = path.join(backupDir, `erp-offline-${stamp}.json`);
    try { db.sqliteDb.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch (e) {}
    fs.copyFileSync(dbPath, sqliteDest);
    const dump = { exported_at: new Date().toISOString(), engine: 'sqlite', tables: {} };
    for (const tbl of RLS_TABLES) {
      if (['sessions', 'login_lockouts', 'rate_limits'].includes(tbl)) continue;
      dump.tables[tbl] = await db.all(`SELECT * FROM ${tbl}`);
    }
    fs.writeFileSync(jsonDest, JSON.stringify(dump, null, 2), 'utf8');
    console.log('✓ Offline SQLite Backup:', sqliteDest);
    console.log('✓ Offline JSON Snapshot:', jsonDest);
  } else {
    console.log('Usage: node scripts/offline-db-tool.js [init|verify|backup]');
  }
  await db.close();
}

main().catch((err) => { console.error('Offline DB tool failed:', err); process.exit(1); });
