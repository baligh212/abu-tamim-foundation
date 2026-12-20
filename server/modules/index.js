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
const { createServiceDeskRouter } = require('./service-desk/service-desk.routes');
const { createShiftsRouter } = require('./shifts/shifts.routes');
const { createPosRouter } = require('./pos/pos.routes');
const { createInstallmentsRouter } = require('./installments/installments.routes');
const { createReturnsRouter } = require('./returns/returns.routes');
const { createWarrantiesRouter } = require('./warranties/warranties.routes');
const { createCustomersRouter } = require('./customers/customers.routes');
const { createAccountingRouter } = require('./accounting/accounting.routes');
const { createReportsRouter } = require('./reports/reports.routes');
const { createRepairsRouter } = require('./repairs/repairs.routes');
const { createCrmRouter } = require('./crm/crm.routes');
const { createStorefrontRouter } = require('./storefront/storefront.routes');
const { createSyncRouter } = require('./sync/sync.routes');
const { createAiRouter } = require('./ai/ai.routes');
const { createMobileRouter } = require('./mobile/mobile.routes');
const { createMigrationRouter } = require('./migration/migration.routes');

function registerModules(app) {
  app.use('/api/v1/auth', createAuthRouter());
  app.use('/api/v1/branches', createBranchesRouter());
  app.use('/api/v1/staff', createStaffRouter());
  app.use('/api/v1/settings', createSettingsRouter());
  app.use('/api/v1/audit', createAuditRouter());
  app.use('/api/v1/inventory', createInventoryRouter());
  app.use('/api/v1/imei', createImeiRouter());
  app.use('/api/v1/purchases', createPurchasesRouter());
  app.use('/api/v1/transfers', createTransfersRouter());
  app.use('/api/v1/stocktakes', createStocktakesRouter());
  app.use('/api/v1/service-desk', createServiceDeskRouter());
  // Phase 3 — POS, shifts, installments, returns, warranties
  app.use('/api/v1/shifts', createShiftsRouter());
  app.use('/api/v1/pos', createPosRouter());
  app.use('/api/v1/installments', createInstallmentsRouter());
  app.use('/api/v1/returns', createReturnsRouter());
  app.use('/api/v1/warranties', createWarrantiesRouter());
  // Phase 4 — Customer file 360
  app.use('/api/v1/customers', createCustomersRouter());
  // Phase 4 (imported) — Repairs tickets, WhatsApp quotes, CRM 360
  app.use('/api/v1/repairs', createRepairsRouter());
  app.use('/api/v1/crm', createCrmRouter());
  // Phase 5 — Accounting ledger, expenses, debts, payroll, reports
  app.use('/api/v1/accounting', createAccountingRouter());
  app.use('/api/v1/reports', createReportsRouter());
  // Phase 6 — Storefront, offline sync, AI, mobile bridge, legacy migration
  app.use('/api/v1/storefront', createStorefrontRouter());
  app.use('/api/v1/sync', createSyncRouter());
  app.use('/api/v1/ai', createAiRouter());
  app.use('/api/v1/mobile', createMobileRouter());
  app.use('/api/v1/migration', createMigrationRouter());
}

module.exports = { registerModules };
