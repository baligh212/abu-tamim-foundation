'use strict';
const { config } = require('./config/env');
const db = require('./db/client');
const { runMigrations } = require('./db/migrator');
const { createApp } = require('./app');

async function start() {
  await db.init();
  await runMigrations(db);
  const app = createApp();
  app.listen(config.port, () => {
    console.log(`Abu Tamim Unified ERP (Phase 2 — Base: ${config.defaultBaseCurrency}) listening on http://localhost:${config.port}`);
  });
}
if (require.main === module) start().catch((err) => { console.error('Failed to start server:', err); process.exit(1); });
module.exports = { start };
