'use strict';
const { createAuthRouter } = require('./auth/auth.routes');
const { createBranchesRouter } = require('./branches/branches.routes');
const { createStaffRouter } = require('./staff/staff.routes');
const { createSettingsRouter } = require('./settings/settings.routes');
const { createAuditRouter } = require('./audit/audit.routes');
const { createInventoryRouter } = require('./inventory/inventory.routes');
const { createImeiRouter } = require('./imei/imei.routes');
const { createPurchasesRouter } = require('./purchases/purchases.routes');
const { createTransfersRouter } = require('./transfers/transfers.routes');
const { createStocktakesRouter } = require('./stocktakes/stocktakes.routes');
const { createShiftsRouter } = require('./shifts/shifts.routes');
const { createPosRouter } = require('./pos/pos.routes');
const { createInstallmentsRouter } = require('./installments/installments.routes');
const { createReturnsRouter } = require('./returns/returns.routes');
const { createWarrantiesRouter } = require('./warranties/warranties.routes');
const { createRepairsRouter } = require('./repairs/repairs.routes');
const { createCrmRouter } = require('./crm/crm.routes');
const { createAccountingRouter } = require('./accounting/accounting.routes');
const { createReportsRouter } = require('./reports/reports.routes');
const { createStorefrontRouter } = require('./storefront/storefront.routes');
const { createSyncRouter } = require('./sync/sync.routes');
const { createAiRouter } = require('./ai/ai.routes');
const { createMobileRouter } = require('./mobile/mobile.routes');
const { createMigrationRouter } = require('./migration/migration.routes');
const { createBackupRouter } = require('./backup/backup.routes');
const { createAlertsRouter } = require('./alerts/alerts.routes');
const { createNotificationsRouter } = require('./notifications/whatsapp.routes');
const { createUsedPurchasesRouter } = require('./used-purchases/used-purchases.routes');
const { createMediaRouter } = require('./media/media.routes');
const { createHrRouter } = require('./hr/hr.routes');
const { createStaffToolsRouter } = require('./staff-tools/staff-tools.routes');

function registerModules(app) {
  // Phase 1 — Core Foundation
  app.use('/api/v1/auth', createAuthRouter());
  app.use('/api/v1/branches', createBranchesRouter());
  app.use('/api/v1/staff', createStaffRouter());
  app.use('/api/v1/settings', createSettingsRouter());
  app.use('/api/v1/audit', createAuditRouter());
  // Phase 2 — Inventory, IMEI, Purchases, Transfers, Stocktakes
  app.use('/api/v1/inventory', createInventoryRouter());
  app.use('/api/v1/imei', createImeiRouter());
  app.use('/api/v1/purchases', createPurchasesRouter());
  app.use('/api/v1/transfers', createTransfersRouter());
  app.use('/api/v1/stocktakes', createStocktakesRouter());
  // Phase 3 — POS, Dual-PIN Shifts, Held Carts, Installments, Returns & Exchanges, Warranties
  app.use('/api/v1/shifts', createShiftsRouter());
  app.use('/api/v1/pos', createPosRouter());
  app.use('/api/v1/installments', createInstallmentsRouter());
  app.use('/api/v1/returns', createReturnsRouter());
  app.use('/api/v1/warranties', createWarrantiesRouter());
  // Phase 4 — Unified Repairs & Programming (with Ownership/Backup Consent Gate), WhatsApp Quotes, CRM 360
  app.use('/api/v1/repairs', createRepairsRouter());
  app.use('/api/v1/crm', createCrmRouter());
  // Phase 5 — Unified Accounting Ledger (SAR), Expenses, Debts, Payroll, Reconciliation & Smart Dashboard
  app.use('/api/v1/accounting', createAccountingRouter());
  app.use('/api/v1/reports', createReportsRouter());
  // Phase 6 — Public RTL Storefront, Offline Sync, AI Assistant, Official Android Bridge & Legacy Data Migration
  app.use('/api/v1/storefront', createStorefrontRouter());
  app.use('/api/v1/sync', createSyncRouter());
  app.use('/api/v1/ai', createAiRouter());
  app.use('/api/agent', createAiRouter());
  app.use('/api/v1/mobile', createMobileRouter());
  app.use('/api/v1/migration', createMigrationRouter());
  app.use('/api/v1/backups', createBackupRouter());
  app.use('/api/v1/alerts', createAlertsRouter());
  app.use('/api/v1/notifications', createNotificationsRouter());
  app.use('/api/v1/used-purchases', createUsedPurchasesRouter());
  app.use('/api/v1/media', createMediaRouter());
  app.use('/api/v1/hr', createHrRouter());
  app.use('/api/v1/staff-tools', createStaffToolsRouter());
}

module.exports = { registerModules };
