'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-p3-'));
if (!process.env.DATABASE_URL) process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'phase3-test-secret-key-at-least-32-characters-long';

const db = require('../../server/db/client');
const { runMigrations } = require('../../server/db/migrator');
const { createApp } = require('../../server/app');
const { luhnCheckDigit } = require('../../server/shared/validators');

let server, baseUrl;
let adminTok, abuMgrTok, abuCashTok, abuSalesTok, galMgrTok;
let phoneProdId, accProdId, customerId, shiftId, sale1Id, sale1PhoneItemId, instPlanId, warranty1No;

function makeImei(seq) {
  const base14 = '35912008' + String(seq).padStart(6, '0');
  return base14 + luhnCheckDigit(base14);
}
const IMEI_1 = makeImei(200001);
const IMEI_2 = makeImei(200002);
const IMEI_3 = makeImei(200003);

async function req(method, urlPath, body, token) {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
  const r = await fetch(baseUrl + urlPath, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const txt = await r.text();
  let data;
  try { data = JSON.parse(txt); } catch (e) { data = txt; }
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

  // Setup admin + branch staff with PINs & discount caps
  adminTok = (await req('POST', '/api/v1/auth/setup', { name: 'أبوتميم', username: 'owner', password: 'OwnerPassword123' })).data.token;
  await req('POST', '/api/v1/staff', { name: 'مشرف المنصورة', username: 'abu_mgr', password: 'Password123', branch_id: 'abutamim', role: 'branch_manager', pin: '9999', max_discount_pct: 25 }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'كاشير المنصورة', username: 'abu_cash', password: 'Password123', branch_id: 'abutamim', role: 'cashier', pin: '1111', max_discount_pct: 5 }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'بائع المنصورة', username: 'abu_sales', password: 'Password123', branch_id: 'abutamim', role: 'sales', pin: '2222', max_discount_pct: 5 }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'مشرف البساتين', username: 'gal_mgr', password: 'Password123', branch_id: 'galaxy', role: 'branch_manager', pin: '7777', max_discount_pct: 25 }, adminTok);

  abuMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_mgr', password: 'Password123' })).data.token;
  abuCashTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_cash', password: 'Password123' })).data.token;
  abuSalesTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_sales', password: 'Password123' })).data.token;
  galMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'gal_mgr', password: 'Password123' })).data.token;

  // Seed products & stock in abutamim
  phoneProdId = (await req('POST', '/api/v1/inventory/products', {
    category_id: 'phones', sku: 'IPH-15P-256', barcode: '195949038881',
    name: 'iPhone 15 Pro 256GB', product_type: 'phone', is_serialized: true,
    brand: 'Apple', model: '15 Pro', storage: '256GB', default_condition: 'new_sealed',
    price_currency: 'SAR', cost_price: 3600, retail_price: 4000, min_sell_price: 3800, warranty_days: 365,
  }, abuMgrTok)).data.product.id;

  accProdId = (await req('POST', '/api/v1/inventory/products', {
    category_id: 'accessories', sku: 'CASE-15P', barcode: '195949039991',
    name: 'MagSafe Silicone Case', product_type: 'accessory', is_serialized: false,
    price_currency: 'SAR', cost_price: 40, retail_price: 100, warranty_days: 30,
  }, abuMgrTok)).data.product.id;

  for (const imei of [IMEI_1, IMEI_2, IMEI_3]) {
    assert.equal((await req('POST', '/api/v1/imei', { product_id: phoneProdId, imei1: imei, cost_amount: 3600, cost_currency: 'SAR' }, abuMgrTok)).status, 201);
  }
  assert.equal((await req('POST', '/api/v1/inventory/adjustments', { product_id: accProdId, qty_delta: 20, unit_cost: 40, opening_balance: true }, abuMgrTok)).status, 201);
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1) Open Shift, Held Cart Park/Resume, Discount Cap Enforcement & Split Multi-Currency Payment (SAR + USD + YER)', async () => {
  const h = await req('GET', '/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.data.phase, 4);

  // Cannot checkout without an open shift
  assert.equal((await req('POST', '/api/v1/pos/sales', { items: [{ product_id: accProdId, qty: 1 }], payments: [{ payment_method: 'cash', currency: 'SAR', amount: 100 }] }, abuCashTok)).status, 400);

  // Open shift in abutamim with 500 SAR opening float
  const sh = await req('POST', '/api/v1/shifts/open', { opening_cash_sar: 500, notes: 'وردية الصباح' }, abuCashTok);
  assert.equal(sh.status, 201);
  shiftId = sh.data.shift.id;

  // Park (Hold) a cart with 1 phone (IMEI_1 = 4000 SAR) + 2 cases (200 SAR) = 4200 SAR
  const hc = await req('POST', '/api/v1/pos/held-carts', {
    customer_name: 'عميل المنصورة',
    currency: 'SAR',
    items: [
      { product_id: phoneProdId, qty: 1, imeis: [IMEI_1] },
      { product_id: accProdId, qty: 2 },
    ],
  }, abuSalesTok);
  assert.equal(hc.status, 201);
  const heldCartId = hc.data.cart.id;

  // Sales user has max_discount_pct = 5% -> 10% discount without approver_pin MUST be blocked (403)
  const badDisc = await req('POST', '/api/v1/pos/sales', {
    held_cart_id: heldCartId,
    discount_pct: 10,
    payments: [{ payment_method: 'cash', currency: 'SAR', amount: 4000 }],
  }, abuSalesTok);
  assert.equal(badDisc.status, 403);

  // Cross-branch supervisor PIN (galaxy 7777) MUST NOT approve abutamim discount (403)
  const crossPin = await req('POST', '/api/v1/pos/sales', {
    held_cart_id: heldCartId,
    discount_pct: 10,
    approver_pin: '7777',
    payments: [{ payment_method: 'cash', currency: 'SAR', amount: 4000 }],
  }, abuSalesTok);
  assert.equal(crossPin.status, 403);

  // Resume held cart with same-branch manager PIN (9999) + Split multi-currency payments:
  // Subtotal = 4200 SAR, 10% discount = 420 SAR -> Total = 3780 SAR
  // Paid: 500 USD (500 * 3.75 = 1875 SAR) + 53000 YER (53000 / 530 = 100 SAR) + 1850 SAR cash = 3825 SAR -> Change = 45 SAR
  const sale = await req('POST', '/api/v1/pos/sales', {
    held_cart_id: heldCartId,
    source_ref: 'pos-sale-001',
    discount_pct: 10,
    approver_pin: '9999',
    payments: [
      { payment_method: 'cash', currency: 'USD', amount: 500 },
      { payment_method: 'cash', currency: 'YER', amount: 53000 },
      { payment_method: 'cash', currency: 'SAR', amount: 1850 },
    ],
  }, abuSalesTok);

  assert.equal(sale.status, 201);
  sale1Id = sale.data.invoice.id;
  assert.equal(sale.data.invoice.base_total_amount, 3780);
  assert.equal(sale.data.invoice.paid_base_amount, 3780);
  assert.equal(sale.data.invoice.change_base_amount, 45);
  assert.equal(sale.data.payments.length, 3);
  assert.equal(sale.data.warranties.length, 2); // 1 for phone (365d) + 1 for case (30d)

  sale1PhoneItemId = sale.data.items.find((i) => i.imei1 === IMEI_1).id;
  warranty1No = sale.data.warranties.find((w) => w.imei1 === IMEI_1).warranty_no;

  // Duplicate source_ref blocked (409)
  assert.equal((await req('POST', '/api/v1/pos/sales', { source_ref: 'pos-sale-001', items: [{ product_id: accProdId, qty: 1 }], payments: [{ payment_method: 'cash', currency: 'SAR', amount: 100 }] }, abuCashTok)).status, 409);

  // Verify warranty lookup + branch isolation (galaxy blocked 403)
  const wOk = await req('GET', '/api/v1/warranties/verify/' + warranty1No, undefined, abuCashTok);
  assert.equal(wOk.status, 200);
  assert.equal(wOk.data.warranty.is_valid, true);
  assert.equal((await req('GET', '/api/v1/warranties/verify/' + warranty1No, undefined, galMgrTok)).status, 403);

  // Verify IMEI_1 status = sold + timeline event 'sold'
  const lk1 = await req('GET', '/api/v1/imei/lookup/' + IMEI_1, undefined, abuMgrTok);
  assert.equal(lk1.data.unit.status, 'sold');
  assert.ok(lk1.data.timeline.some((e) => e.event_type === 'sold'));
});

test('2) Credit & Installment Sale + Multi-Currency Installment Collection', async () => {
  const cust = await req('POST', '/api/v1/pos/customers', {
    name: 'سالم بن حفيظ', phone: '777123456', credit_limit_base: 5000,
  }, abuMgrTok);
  assert.equal(cust.status, 201);
  customerId = cust.data.customer.id;

  // Installment sale of IMEI_2 (4000 SAR): Down payment 1000 SAR via Kuraimi -> 3000 SAR over 3 installments
  const instSale = await req('POST', '/api/v1/pos/sales', {
    sale_type: 'installment',
    customer_id: customerId,
    items: [{ product_id: phoneProdId, qty: 1, imeis: [IMEI_2] }],
    payments: [{ payment_method: 'kuraimi', currency: 'SAR', amount: 1000, reference_no: 'KRM-7788' }],
    installment: { count: 3, interval_days: 30 },
  }, abuCashTok);

  assert.equal(instSale.status, 201);
  assert.equal(instSale.data.invoice.due_base_amount, 3000);
  assert.equal(instSale.data.invoice.payment_status, 'partial');
  assert.ok(instSale.data.installment_plan);
  instPlanId = instSale.data.installment_plan.id;
  assert.equal(instSale.data.installment_plan.schedules.length, 3);

  // Pay 1st installment in USD: 266.67 USD (~1000.01 SAR -> let's pay exact 200 USD = 750 SAR + 250 SAR)
  const pay1 = await req('POST', `/api/v1/installments/${instPlanId}/pay`, {
    source_ref: 'inst-pay-001', payment_method: 'cash', currency: 'USD', amount: 200,
  }, abuCashTok);
  assert.equal(pay1.status, 201);
  assert.equal(pay1.data.base_amount, 750);
  assert.equal(pay1.data.plan.remaining_base, 2250);
  assert.equal(pay1.data.schedules[0].status, 'partial');

  // Duplicate installment payment blocked (409)
  assert.equal((await req('POST', `/api/v1/installments/${instPlanId}/pay`, { source_ref: 'inst-pay-001', currency: 'SAR', amount: 100 }, abuCashTok)).status, 409);

  // Cross-branch installment payment blocked (403)
  assert.equal((await req('POST', `/api/v1/installments/${instPlanId}/pay`, { currency: 'SAR', amount: 100 }, galMgrTok)).status, 403);
});

test('3) Sales Exchange (Return IMEI_1 -> Issue IMEI_3 + Warranty Replacement + Net Settlement)', async () => {
  // Cashier without pos:approve cannot process return/exchange (403)
  assert.equal((await req('POST', '/api/v1/returns', {
    original_sale_id: sale1Id, return_type: 'return', items: [{ sale_item_id: sale1PhoneItemId, qty: 1 }],
  }, abuCashTok)).status, 403);

  // Manager approves exchange: return IMEI_1 (net value 4000 * 0.9 = 3600 SAR) for IMEI_3 (4000 SAR) + 400 SAR cash difference
  const ex = await req('POST', '/api/v1/returns', {
    original_sale_id: sale1Id,
    source_ref: 'ex-001',
    return_type: 'exchange',
    reason: 'رغبة العميل في تغيير اللون',
    items: [{ sale_item_id: sale1PhoneItemId, qty: 1, restock_status: 'in_stock' }],
    replacement_items: [{ product_id: phoneProdId, qty: 1, imeis: [IMEI_3] }],
    payments: [{ payment_method: 'cash', currency: 'SAR', amount: 400 }],
  }, abuMgrTok);

  assert.equal(ex.status, 201);
  assert.equal(ex.data.return_record.return_total_base, 3600);
  assert.equal(ex.data.return_record.replacement_total_base, 4000);
  assert.equal(ex.data.return_record.net_settlement_base, 400);
  assert.equal(ex.data.replacement_sale.warranties.length, 1);

  // Old IMEI_1 is back in_stock with 'returned' timeline event, old warranty is 'replaced', IMEI_3 is 'sold'
  const lk1 = await req('GET', '/api/v1/imei/lookup/' + IMEI_1, undefined, abuMgrTok);
  assert.equal(lk1.data.unit.status, 'in_stock');
  assert.ok(lk1.data.timeline.some((e) => e.event_type === 'returned'));

  const wOld = await req('GET', '/api/v1/warranties/verify/' + warranty1No, undefined, abuMgrTok);
  assert.equal(wOld.data.warranty.status, 'replaced');

  const lk3 = await req('GET', '/api/v1/imei/lookup/' + IMEI_3, undefined, abuMgrTok);
  assert.equal(lk3.data.unit.status, 'sold');
});

test('4) Shift Close with Dual-PIN Handover & Multi-Currency Cash Variance Math', async () => {
  // Missing handover_pin rejected (400)
  assert.equal((await req('POST', `/api/v1/shifts/${shiftId}/close`, { closer_pin: '1111' }, abuCashTok)).status, 400);

  // Same user PIN twice rejected (400)
  assert.equal((await req('POST', `/api/v1/shifts/${shiftId}/close`, { closer_pin: '1111', handover_pin: '1111' }, abuCashTok)).status, 400);

  // Cross-branch handover PIN (galaxy 7777) rejected (401)
  assert.equal((await req('POST', `/api/v1/shifts/${shiftId}/close`, { closer_pin: '1111', handover_pin: '7777' }, abuCashTok)).status, 401);

  // Expected cash drawer math in abutamim:
  // SAR: 500 (opening) + 1850 (sale1) - 45 (sale1 change) + 400 (exchange diff) = 2705 SAR
  // USD: 500 (sale1) + 200 (installment pay1) = 700 USD (2625 SAR)
  // YER: 53000 (sale1) = 53000 YER (100 SAR)
  // Total expected base = 2705 + 2625 + 100 = 5430 SAR
  const cl = await req('POST', `/api/v1/shifts/${shiftId}/close`, {
    closer_pin: '1111',
    handover_pin: '9999',
    closing_cash_sar: 2700, // -5 SAR shortage
    closing_cash_usd: 700,
    closing_cash_yer: 53000,
    notes: 'تسليم وردية الصباح للمشرف',
  }, abuCashTok);

  assert.equal(cl.status, 200);
  assert.equal(cl.data.shift.status, 'closed');
  assert.equal(cl.data.shift.dual_pin_verified, 1);
  assert.equal(cl.data.shift.expected_total_base, 5430);
  assert.equal(cl.data.shift.closing_total_base, 5425);
  assert.equal(cl.data.variance_base, -5);

  if (!db.usePg && db.sqliteDb) {
    assert.deepEqual(db.sqliteDb.prepare('PRAGMA foreign_key_check').all(), []);
  }
});
