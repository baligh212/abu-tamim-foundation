'use strict';
const fs = require('node:fs');
const path = require('node:path');
const db = require('../server/db/client');
const { runMigrations } = require('../server/db/migrator');
const { runLegacyImport } = require('../server/modules/migration/migration.service');

async function main() {
  const args = process.argv.slice(2);
  const fileArg = args.find((a) => !a.startsWith('--'));
  const commit = args.includes('--commit');
  const branchFlag = args.find((a) => a.startsWith('--branch='));
  const branchId = branchFlag ? branchFlag.split('=')[1] : 'abutamim';

  if (!fileArg) {
    console.log('Usage: node scripts/migrate-legacy-data.js <legacy-dump.json> [--branch=abutamim] [--commit]');
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(path.resolve(fileArg), 'utf8'));
  await db.init();
  await runMigrations(db);
  const result = await db.tx(() => runLegacyImport({
    body: { mode: commit ? 'commit' : 'dry_run', source_system: 'legacy_v33', branch_id: branchId, data: raw },
    actor: { id: 'cli_migrator', name: 'CLI Migrator', role: 'super_admin' },
  }));
  console.log(JSON.stringify(result, null, 2));
  await db.close();
}

main().catch((err) => { console.error('Migration failed:', err); process.exit(1); });
