'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-p5-'));
if (!process.env.DATABASE_URL) process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'phase5-test-secret-key-at-least-32-characters-long';

const db = require('../../server/db/client');
const { runMigrations } = require('../../server/db/migrator');
const { createApp } = require('../../server/app');

let server, baseUrl;
let adminTok, abuMgrTok, abuCashTok, galMgrTok;
let abuCashId, galMgrId, accProdId, debtId, payrollId;

async function req(method, urlPath, body, token) {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
  const r = await fetch(baseUrl + urlPath, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data; try { data = JSON.parse(txt); } catch (e) { data = txt; }
  return { status: r.status, data };
}

before(async () => {
  await runMigrations(db);
  await runMigrations(db);
  await new Promise((res) => {
    server = http.createServer(createApp()).listen(0, '127.0.0.1', () => {
      baseUrl = 'http://127.0.0.1:' + server.address().port;
      res();
    });
  });

  adminTok = (await req('POST', '/api/v1/auth/setup', { name: 'أبوتميم', username: 'owner', password: 'OwnerPassword123' })).data.token;
  await req('POST', '/api/v1/staff', { name: 'مشرف المنصورة', username: 'abu_mgr', password: 'Password123', branch_id: 'abutamim', role: 'branch_manager', pin: '9999' }, adminTok);
  abuCashId = (await req('POST', '/api/v1/staff', { name: 'كاشير المنصورة', username: 'abu_cash', password: 'Password123', branch_id: 'abutamim', role: 'cashier', pin: '1111' }, adminTok)).data.staff.id;
  galMgrId = (await req('POST', '/api/v1/staff', { name: 'مشرف البساتين', username: 'gal_mgr', password: 'Password123', branch_id: 'galaxy', role: 'branch_manager', pin: '7777' }, adminTok)).data.staff.id;

  abuMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_mgr', password: 'Password123' })).data.token;
  abuCashTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_cash', password: 'Password123' })).data.token;
  galMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'gal_mgr', password: 'Password123' })).data.token;

  // Seed product & one sale in abutamim (Revenue 1000 SAR, COGS 600 SAR -> Gross Profit 400 SAR)
  accProdId = (await req('POST', '/api/v1/inventory/products', {
    category_id: 'chargers', sku: 'PWR-BANK-20K', name: 'Anker PowerBank 20K',
    product_type: 'accessory', is_serialized: false, price_currency: 'SAR', cost_price: 60, retail_price: 100, min_stock_alert: 5,
  }, abuMgrTok)).data.product.id;

  await req('POST', '/api/v1/inventory/adjustments', { product_id: accProdId, qty_delta: 12, unit_cost: 60, opening_balance: true }, abuMgrTok);
  await req('POST', '/api/v1/shifts/open', { opening_cash_sar: 500 }, abuCashTok);
  const saleRes = await req('POST', '/api/v1/pos/sales', {
    items: [{ product_id: accProdId, qty: 10 }],
    payments: [{ payment_method: 'cash', currency: 'SAR', amount: 1000 }],
  }, abuCashTok);
  assert.equal(saleRes.status, 201);
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1) Unified Historical-FX Ledger (SAR), Double-Entry Balance & Idempotency', async () => {
  const h = await req('GET', '/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.data.phase, 6);

  const accs = await req('GET', '/api/v1/accounting/accounts', undefined, abuMgrTok);
  assert.equal(accs.status, 200);
  assert.ok(accs.data.accounts.length >= 14);

  // Unbalanced journal entry rejected (400)
  const badJe = await req('POST', '/api/v1/accounting/journal', {
    currency: 'SAR', description: 'Unbalanced',
    lines: [{ account_code: '1010', debit: 100 }, { account_code: '3010', credit: 80 }],
  }, abuMgrTok);
  assert.equal(badJe.status, 400);

  // Balanced USD capital injection (100 USD * 3.75 = 375 SAR)
  const je = await req('POST', '/api/v1/accounting/journal', {
    source_ref: 'je-cap-001', currency: 'USD', description: 'تمويل خزينة المنصورة',
    lines: [{ account_code: '1010', debit: 100 }, { account_code: '3010', credit: 100 }],
  }, abuMgrTok);
  assert.equal(je.status, 201);
  assert.equal(je.data.entry.base_currency, 'SAR');
  assert.equal(je.data.entry.total_debit_base, 375);

  // Duplicate source_ref blocked (409)
  assert.equal((await req('POST', '/api/v1/accounting/journal', {
    source_ref: 'je-cap-001', currency: 'USD', lines: [{ account_code: '1010', debit: 100 }, { account_code: '3010', credit: 100 }],
  }, abuMgrTok)).status, 409);

  // Cross-branch journal read blocked (403)
  assert.equal((await req('GET', '/api/v1/accounting/journal/' + je.data.entry.id, undefined, galMgrTok)).status, 403);
});

test('2) Expenses Approval Workflow (Auto vs Pending) & Multi-Currency Debts Ledger', async () => {
  // Cashier posts small cash expense (50 SAR <= 200 auto limit -> auto-approved & posted to ledger)
  const expSmall = await req('POST', '/api/v1/accounting/expenses', {
    source_ref: 'exp-001', category: 'hospitality', payment_method: 'cash', currency: 'SAR', amount: 50, description: 'ضيافة ومياه',
  }, abuCashTok);
  assert.equal(expSmall.status, 201);
  assert.equal(expSmall.data.expense.status, 'approved');
  assert.ok(expSmall.data.expense.journal_entry_id);

  // Cashier posts large expense (53000 YER = 100 SAR? No, let's do 200 USD = 750 SAR > 200 -> pending_approval)
  const expBig = await req('POST', '/api/v1/accounting/expenses', {
    source_ref: 'exp-002', category: 'rent', payment_method: 'kuraimi', currency: 'USD', amount: 200, description: 'إيجار شهري',
  }, abuCashTok);
  assert.equal(expBig.status, 201);
  assert.equal(expBig.data.expense.status, 'pending_approval');
  assert.equal(expBig.data.expense.base_amount, 750);

  // Cashier cannot approve (403); Manager approves -> journal entry posted
  assert.equal((await req('POST', `/api/v1/accounting/expenses/${expBig.data.expense.id}/decide`, { decision: 'approved' }, abuCashTok)).status, 403);
  const appExp = await req('POST', `/api/v1/accounting/expenses/${expBig.data.expense.id}/decide`, { decision: 'approved' }, abuMgrTok);
  assert.equal(appExp.status, 200);
  assert.equal(appExp.data.expense.status, 'approved');
  assert.ok(appExp.data.expense.journal_entry_id);

  // Register Receivable Debt (100 USD = 375 SAR) & collect partial payment (53000 YER = 100 SAR)
  const debt = await req('POST', '/api/v1/accounting/debts', {
    source_ref: 'debt-001', debt_type: 'receivable', party_type: 'external', party_name: 'مكتب الصرافة', currency: 'USD', original_amount: 100,
  }, abuMgrTok);
  assert.equal(debt.status, 201);
  debtId = debt.data.debt.id;
  assert.equal(debt.data.debt.original_base, 375);

  const dPay = await req('POST', `/api/v1/accounting/debts/${debtId}/pay`, {
    source_ref: 'dpay-001', payment_method: 'cash', currency: 'YER', amount: 53000,
  }, abuCashTok);
  assert.equal(dPay.status, 201);
  assert.equal(dPay.data.base_amount, 100);
  assert.equal(dPay.data.debt.remaining_base, 275);
  assert.equal(dPay.data.debt.status, 'partial');

  // Cross-branch debt payment blocked (403)
  assert.equal((await req('POST', `/api/v1/accounting/debts/${debtId}/pay`, { currency: 'SAR', amount: 50 }, galMgrTok)).status, 403);
});

test('3) Monthly Payroll Run (Branch Staff Isolation, Accrual & Payout Journal Entries)', async () => {
  // Cannot include staff from another branch (galaxy staff in abutamim payroll -> 403)
  assert.equal((await req('POST', '/api/v1/accounting/payroll', {
    period_month: '2026-12', items: [{ user_id: galMgrId, base_salary: 1000 }],
  }, abuMgrTok)).status, 403);

  // Create payroll run for abutamim cashier: 1200 SAR + 100 bonus - 50 deduction = 1250 SAR
  const pr = await req('POST', '/api/v1/accounting/payroll', {
    period_month: '2026-12',
    items: [{ user_id: abuCashId, currency: 'SAR', base_salary: 1200, bonuses_base: 100, deductions_base: 50, payment_method: 'kuraimi' }],
  }, abuMgrTok);
  assert.equal(pr.status, 201);
  payrollId = pr.data.run.id;
  assert.equal(pr.data.run.total_net_base, 1250);

  // Approve & Pay payroll -> double-entry accrual + payout
  assert.equal((await req('POST', `/api/v1/accounting/payroll/${payrollId}/approve`, {}, abuMgrTok)).data.run.status, 'approved');
  const paid = await req('POST', `/api/v1/accounting/payroll/${payrollId}/pay`, {}, abuMgrTok);
  assert.equal(paid.status, 200);
  assert.equal(paid.data.run.status, 'paid');

  // Trial balance MUST remain perfectly balanced (Debits === Credits)
  const tb = await req('GET', '/api/v1/accounting/trial-balance', undefined, abuMgrTok);
  assert.equal(tb.status, 200);
  assert.equal(tb.data.is_balanced, true);
  assert.equal(tb.data.total_debit_base, tb.data.total_credit_base);
});

test('4) Branch Reconciliation, Super-Admin Branches Comparison & Smart Dashboard', async () => {
  // Save reconciliation for abutamim:
  // Revenue 1000 - COGS 600 = Gross 400; Expenses = 50 + 750 = 800; Payroll = 1250 -> Net = 400 - 800 - 1250 = -1650 SAR
  const rec = await req('POST', '/api/v1/reports/reconciliation', { notes: 'مطابقة نهاية الشهر' }, abuMgrTok);
  assert.equal(rec.status, 201);
  assert.equal(rec.data.reconciliation.sales_revenue_base, 1000);
  assert.equal(rec.data.reconciliation.cogs_base, 600);
  assert.equal(rec.data.reconciliation.expenses_base, 800);
  assert.equal(rec.data.reconciliation.payroll_base, 1250);
  assert.equal(rec.data.reconciliation.net_profit_base, -1650);
  assert.equal(rec.data.reconciliation.inventory_value_base, 120); // 2 remaining units * 60 SAR
  assert.equal(rec.data.reconciliation.receivables_base, 275); // remaining debt

  // Branches comparison is Super Admin ONLY (branch_manager -> 403)
  assert.equal((await req('GET', '/api/v1/reports/branches-comparison', undefined, abuMgrTok)).status, 403);
  const cmp = await req('GET', '/api/v1/reports/branches-comparison', undefined, adminTok);
  assert.equal(cmp.status, 200);
  assert.equal(cmp.data.branches.length, 3);
  assert.equal(cmp.data.consolidated.sales_revenue_base, 1000);

  // Smart Dashboard returns low-stock alert (2 <= reorder_level 5) & top products
  const dash = await req('GET', '/api/v1/reports/dashboard', undefined, abuMgrTok);
  assert.equal(dash.status, 200);
  assert.equal(dash.data.scope_branch_id, 'abutamim');
  assert.ok(dash.data.low_stock.length >= 1);
  assert.ok(dash.data.alerts.some((a) => a.code === 'LOW_STOCK'));
  assert.ok(dash.data.top_products.length >= 1);

  if (!db.usePg && db.sqliteDb) {
    assert.deepEqual(db.sqliteDb.prepare('PRAGMA foreign_key_check').all(), []);
  }
});

test('5) Active Shift Cash Summary includes Cash Expenses (-) and Debt Collections (+)', async () => {
  const sh = await req('GET', '/api/v1/shifts/active', undefined, abuCashTok);
  assert.equal(sh.status, 200);
  assert.equal(sh.data.active, true);
  // SAR: 500 opening + 1000 sale - 50 cash expense = 1450 SAR
  assert.equal(sh.data.summary.expected_cash.SAR, 1450);
  // YER: +53000 cash receivable collection (= 100 SAR)
  assert.equal(sh.data.summary.expected_cash.YER, 53000);
  assert.equal(sh.data.summary.expected_total_base, 1550);
});
