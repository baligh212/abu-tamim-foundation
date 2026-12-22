'use strict';
const { config } = require('./config/env');
const { APP_VERSION } = require('./config/constants');
const db = require('./db/client');
const { runMigrations } = require('./db/migrator');
const { createApp } = require('./app');
const { startAutoBackupScheduler } = require('./modules/backup/backup.service');
const { startWhatsAppScheduler } = require('./modules/notifications/whatsapp.service');

async function start() {
  await db.init();
  await runMigrations(db);
  const app = createApp();
  startAutoBackupScheduler();
  startWhatsAppScheduler(); // no-op unless WhatsApp Cloud API is configured; webhook untouched
  app.listen(config.port, '0.0.0.0', () => {
    console.log(`Abu Tamim Unified ERP v${APP_VERSION} (Base: ${config.defaultBaseCurrency}) listening on http://0.0.0.0:${config.port}`);
    console.log(`Public Storefront RTL available at /store | Admin ERP at /erp | Print Engine at /print`);
  });
}
if (require.main === module) start().catch((err) => { console.error('Failed to start server:', err); process.exit(1); });
module.exports = { start };
