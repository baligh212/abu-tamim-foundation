'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { config } = require('../config/env');

const txStore = new AsyncLocalStorage();
let usePg = false, pgPool = null, sqliteDb = null, initialized = false;
let sqliteTxChain = Promise.resolve();

function convertPlaceholders(sql) {
  let idx = 0, inSingle = false, out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && sql[i - 1] !== '\\') { inSingle = !inSingle; out += ch; continue; }
    if (!inSingle && ch === '?') { idx++; out += '$' + idx; continue; }
    out += ch;
  }
  return out;
}

async function init() {
  if (initialized) return;
  const dbUrl = String(process.env.DATABASE_URL || config.databaseUrl || '').trim();
  if (dbUrl) {
    const { Pool } = require('pg');
    pgPool = new Pool({
      connectionString: dbUrl,
      ssl: /localhost|127\.0\.0\.1/.test(dbUrl) ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
    });
    await pgPool.query('SELECT 1');
    usePg = true;
  } else {
    const { DatabaseSync } = require('node:sqlite');
    const dir = path.resolve(process.env.DATA_DIR || config.dataDir);
    fs.mkdirSync(dir, { recursive: true });
    sqliteDb = new DatabaseSync(path.join(dir, 'erp.db'));
    sqliteDb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    usePg = false;
  }
  initialized = true;
}

async function execRaw(sql) {
  if (!initialized) await init();
  if (usePg) {
    const store = txStore.getStore();
    return (store && store.client ? store.client : pgPool).query(sql);
  }
  sqliteDb.exec(sql);
}

async function all(sql, params = []) {
  if (!initialized) await init();
  if (usePg) {
    const store = txStore.getStore();
    const res = await (store && store.client ? store.client : pgPool).query(convertPlaceholders(sql), params);
    return res.rows;
  }
  return sqliteDb.prepare(sql).all(...params);
}

async function get(sql, params = []) {
  const rows = await all(sql, params);
  return rows[0] || null;
}

async function run(sql, params = []) {
  if (!initialized) await init();
  if (usePg) {
    const store = txStore.getStore();
    const res = await (store && store.client ? store.client : pgPool).query(convertPlaceholders(sql), params);
    return { changes: res.rowCount || 0 };
  }
  const info = sqliteDb.prepare(sql).run(...params);
  return { changes: Number(info.changes) || 0 };
}

async function tx(fn) {
  if (!initialized) await init();
  const existing = txStore.getStore();
  if (existing && existing.inTx) {
    const sp = 'sp_' + (++existing.depth);
    await execRaw('SAVEPOINT ' + sp);
    try {
      const val = await fn();
      await execRaw('RELEASE SAVEPOINT ' + sp);
      return val;
    } catch (err) {
      await execRaw('ROLLBACK TO SAVEPOINT ' + sp);
      throw err;
    }
  }
  if (usePg) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      const val = await txStore.run({ inTx: true, client, depth: 0 }, fn);
      await client.query('COMMIT');
      return val;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (e) {}
      throw err;
    } finally { client.release(); }
  }
  const prev = sqliteTxChain;
  let release;
  sqliteTxChain = new Promise((res) => { release = res; });
  await prev;
  try {
    sqliteDb.exec('BEGIN IMMEDIATE');
    const val = await txStore.run({ inTx: true, depth: 0 }, fn);
    sqliteDb.exec('COMMIT');
    return val;
  } catch (err) {
    try { sqliteDb.exec('ROLLBACK'); } catch (e) {}
    throw err;
  } finally { release(); }
}

async function close() {
  if (pgPool) { await pgPool.end(); pgPool = null; }
  if (sqliteDb) { sqliteDb.close(); sqliteDb = null; }
  initialized = false;
  usePg = false;
}

module.exports = {
  init, all, get, run, execRaw, tx, close,
  get usePg() { return usePg; },
  get sqliteDb() { return sqliteDb; },
};
