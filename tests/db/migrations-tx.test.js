'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-db-'));
process.env.DATA_DIR = tmpDir; process.env.DATABASE_URL = '';
const db = require('../../server/db/client');
const { runMigrations } = require('../../server/db/migrator');
const { getCurrencyConfig } = require('../../server/shared/currency');
after(async () => { await db.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); });
test('SQLite migration idempotency, SAR default base currency, integrity, rollback, concurrency & nested savepoints', async () => {
  await runMigrations(db); await runMigrations(db);
  assert.deepEqual((await db.all('SELECT id FROM branches ORDER BY id')).map((b) => b.id), ['abutamim', 'galaxy', 'trading']);
  const curCfg = await getCurrencyConfig(db);
  assert.equal(curCfg.baseCurrency, 'SAR');
  assert.equal(db.sqliteDb.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  assert.deepEqual(db.sqliteDb.prepare('PRAGMA foreign_key_check').all(), []);
  await db.execRaw('CREATE TABLE IF NOT EXISTS _tx_probe (id INTEGER PRIMARY KEY, val INTEGER NOT NULL)');
  await db.run('INSERT INTO _tx_probe (id, val) VALUES (1, 0)');
  await assert.rejects(db.tx(async () => { await db.run('UPDATE _tx_probe SET val = val + 1 WHERE id = 1'); throw new Error('rollback_test'); }), /rollback_test/);
  assert.equal((await db.get('SELECT val FROM _tx_probe WHERE id = 1')).val, 0);
  await Promise.all(Array.from({ length: 30 }, () => db.tx(async () => { await db.run('UPDATE _tx_probe SET val = val + 1 WHERE id = 1'); })));
  assert.equal((await db.get('SELECT val FROM _tx_probe WHERE id = 1')).val, 30);
  await db.tx(async () => {
    await db.run('UPDATE _tx_probe SET val = val + 10 WHERE id = 1');
    await assert.rejects(db.tx(async () => { await db.run('UPDATE _tx_probe SET val = val + 100 WHERE id = 1'); throw new Error('inner_abort'); }), /inner_abort/);
  });
  assert.equal((await db.get('SELECT val FROM _tx_probe WHERE id = 1')).val, 40);
});

test('v6.9.0 migration checksums recorded & per-app android_app_releases uniqueness', async () => {
  const rows = await db.all('SELECT version, checksum FROM schema_migrations');
  assert.ok(rows.length >= 8);
  for (const r of rows) assert.ok(r.checksum && r.checksum.length === 64, 'Missing SHA-256 for ' + r.version);
  const rels = await db.all('SELECT app_id, version_code FROM android_app_releases WHERE version_code=40');
  assert.equal(rels.length, 2);
});
