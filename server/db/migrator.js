'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { config } = require('../config/env');
const { DEFAULT_BRANCHES, DEFAULT_CATEGORIES, DEFAULT_ACCOUNTS } = require('../config/constants');

const RLS_TABLES = [
  'schema_migrations', 'branches', 'users', 'sessions', 'trusted_devices',
  'login_lockouts', 'rate_limits', 'settings', 'fx_rates', 'audit_logs', 'sync_idempotency',
  'categories', 'products', 'branch_stock', 'suppliers',
  'purchase_invoices', 'purchase_items', 'imei_units', 'imei_timeline',
  'stock_movements', 'stock_transfers', 'stock_transfer_items', 'stock_transfer_scans',
  'stocktake_sessions', 'stocktake_lines', 'stocktake_scans',
  'customers', 'pos_shifts', 'held_carts', 'sales_invoices', 'sales_items', 'sales_payments',
  'installment_plans', 'installment_schedules', 'installment_payments', 'warranties', 'sales_returns', 'sales_return_items',
  'repair_tickets', 'repair_status_logs', 'repair_quotes', 'repair_parts_used', 'repair_custody_items', 'repair_payments', 'repair_abandonment_notices', 'customer_notes',
  'accounts', 'journal_entries', 'journal_lines', 'expenses', 'debt_accounts', 'debt_payments', 'payroll_runs', 'payroll_items', 'branch_reconciliations',
  'storefront_listings', 'storefront_orders', 'storefront_order_items', 'offline_sync_batches', 'sync_conflicts', 'ai_conversations', 'android_app_releases', 'data_migration_jobs',
  'backup_snapshots', 'whatsapp_notifications', 'app_alert_rules',
];

function nowIso() { return new Date().toISOString(); }
function todayIso() { return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10); }

async function runMigrations(db) {
  await db.init();
  await db.execRaw('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);');

  const migDir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  const applied = new Set((await db.all('SELECT version FROM schema_migrations')).map((r) => r.version));

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
    await db.tx(async () => {
      await db.execRaw(sql);
      await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [file, nowIso()]);
    });
  }

  const t = nowIso();
  for (const b of DEFAULT_BRANCHES) {
    await db.run(
      'INSERT INTO branches (id,code,name,city,address,phones,whatsapp,hours,supports_repair,supports_wholesale,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING',
      [b.id, b.code, b.name, b.city, b.address, b.phones, b.whatsapp, b.hours, b.supports_repair, b.supports_wholesale, b.active, t, t]
    );
  }

  for (const c of DEFAULT_CATEGORIES) {
    await db.run(
      'INSERT INTO categories (id,code,name,product_type,sort_order,active,created_at,updated_at) VALUES (?,?,?,?,?,1,?,?) ON CONFLICT (id) DO NOTHING',
      [c.id, c.code, c.name, c.product_type, c.sort_order, t, t]
    );
  }

  for (const a of DEFAULT_ACCOUNTS) {
    await db.run(
      'INSERT INTO accounts (code,name,account_type,normal_side,is_system,active,created_at) VALUES (?,?,?,?,1,1,?) ON CONFLICT (code) DO NOTHING',
      [a.code, a.name, a.account_type, a.normal_side, t]
    );
  }

  const baseCur = ['SAR', 'YER', 'USD'].includes(config.defaultBaseCurrency) ? config.defaultBaseCurrency : 'SAR';
  for (const [k, v] of [
    ['base_currency', baseCur],
    ['fx_usd_to_sar', String(config.defaultFxUsdToSar)],
    ['fx_sar_to_yer', String(config.defaultFxSarToYer)],
    ['strict_branch_isolation', '1'],
    ['abandoned_device_days', '60'],
    ['expense_auto_approve_limit_base', '200'],
    ['company_name', 'محلات أبوتميم — جلاكسي فون (عدن)'],
    ['storefront_enabled', '1'],
    ['backup_auto_enabled', '1'],
    ['backup_interval_hours', '24'],
    ['backup_retention_count', '14'],
  ]) {
    await db.run('INSERT INTO settings (key,value,updated_by,updated_at) VALUES (?,?,?,?) ON CONFLICT (key) DO NOTHING', [k, v, 'system', t]);
  }

  const fxCount = await db.get('SELECT COUNT(*) AS c FROM fx_rates');
  if (Number(fxCount && fxCount.c) === 0) {
    const today = todayIso();
    for (const [fromC, toC, rate] of [['USD', 'SAR', config.defaultFxUsdToSar], ['SAR', 'YER', config.defaultFxSarToYer]]) {
      await db.run('INSERT INTO fx_rates (id,from_currency,to_currency,rate,effective_date,created_by,created_at) VALUES (?,?,?,?,?,?,?)', [crypto.randomUUID(), fromC, toC, rate, today, 'system', t]);
    }
  }

  const erpRel = await db.get("SELECT id FROM android_app_releases WHERE app_id='net.abutamim.foundation' AND version_code=?", [23]);
  if (!erpRel) {
    await db.run(
      "INSERT INTO android_app_releases (id,app_id,version_code,version_name,min_supported_version_code,force_update,download_url,sha256,release_notes,active,published_by,created_at) VALUES (?,'net.abutamim.foundation',?,?,?,0,'','','الإصدار الرسمي v6.8.0: النسخ الاحتياطي التلقائي + التنبيهات + الأرباح اليومية/الشهرية + التحديث داخل التطبيق + واتساب + صلاحيات دقيقة + مزامنة أسرع',1,'system',?) ON CONFLICT (version_code) DO NOTHING",
      [crypto.randomUUID(), 23, '6.8.0', 23, t]
    );
  }
  for (const b of DEFAULT_BRANCHES) {
    await db.run(
      'INSERT INTO app_alert_rules (branch_id,low_stock_threshold_default,installment_upcoming_days,abandoned_days,notify_on_shift_variance,updated_by,updated_at) VALUES (?,3,7,60,1,?,?) ON CONFLICT (branch_id) DO NOTHING',
      [b.id, 'system', t]
    );
  }

  if (db.usePg) {
    for (const tbl of RLS_TABLES) await db.execRaw(`ALTER TABLE IF EXISTS ${tbl} ENABLE ROW LEVEL SECURITY;`);
    await db.execRaw(`
      DO $$ DECLARE r text; t text; BEGIN
        FOREACH t IN ARRAY ARRAY[${RLS_TABLES.map((x) => `'${x}'`).join(',')}] LOOP
          FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
              EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
            END IF;
          END LOOP;
        END LOOP;
      END $$;
    `);
  }
}

module.exports = { runMigrations, RLS_TABLES };
