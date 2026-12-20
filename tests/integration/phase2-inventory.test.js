'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-p2-'));
if (!process.env.DATABASE_URL) process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'phase2-test-secret-key-at-least-32-characters-long';

const db = require('../../server/db/client');
const { runMigrations } = require('../../server/db/migrator');
const { createApp } = require('../../server/app');
const { luhnCheckDigit } = require('../../server/shared/validators');

let server, baseUrl;
let adminTok, abuMgrTok, galMgrTok, trdWhTok, abuSalesTok;
let phoneProdId, accProdId, supplierId, transferId;

function makeImei(seq) {
  const base14 = '35824005' + String(seq).padStart(6, '0');
  return base14 + luhnCheckDigit(base14);
}
const IMEI_A = makeImei(100001);
const IMEI_B = makeImei(100002);
const IMEI_C = makeImei(100003);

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

  adminTok = (await req('POST', '/api/v1/auth/setup', { name: 'أبوتميم', username: 'owner', password: 'OwnerPassword123' })).data.token;
  await req('POST', '/api/v1/staff', { name: 'مشرف المنصورة', username: 'abu_mgr', password: 'Password123', branch_id: 'abutamim', role: 'branch_manager' }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'بائع المنصورة', username: 'abu_sales', password: 'Password123', branch_id: 'abutamim', role: 'sales' }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'مشرف البساتين', username: 'gal_mgr', password: 'Password123', branch_id: 'galaxy', role: 'branch_manager' }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'أمين مخزن دار سعد', username: 'trd_wh', password: 'Password123', branch_id: 'trading', role: 'warehouse' }, adminTok);

  abuMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_mgr', password: 'Password123' })).data.token;
  abuSalesTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_sales', password: 'Password123' })).data.token;
  galMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'gal_mgr', password: 'Password123' })).data.token;
  trdWhTok = (await req('POST', '/api/v1/auth/login', { username: 'trd_wh', password: 'Password123' })).data.token;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1) Catalog with 5 Phone Conditions, Specs & Barcode validation', async () => {
  const h = await req('GET', '/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.data.phase, 4);

  const meta = await req('GET', '/api/v1/inventory/meta', undefined, abuMgrTok);
  assert.equal(meta.status, 200);
  assert.equal(meta.data.phone_conditions.length, 5);

  const bad = await req('POST', '/api/v1/inventory/products', {
    category_id: 'phones', sku: 'BAD-01', name: 'Bad Phone', default_condition: 'invalid_state',
  }, abuMgrTok);
  assert.equal(bad.status, 400);

  const p1 = await req('POST', '/api/v1/inventory/products', {
    category_id: 'phones', sku: 'SAM-S24U-256-BLK', barcode: '8806095300011',
    name: 'Samsung Galaxy S24 Ultra 256GB', product_type: 'phone', is_serialized: true,
    brand: 'Samsung', model: 'S24 Ultra', storage: '256GB', ram: '12GB', color: 'Titanium Black',
    network_spec: '5G Dual SIM + eSIM', default_condition: 'new_sealed',
    price_currency: 'SAR', cost_price: 3750, retail_price: 4200, warranty_days: 365, min_stock_alert: 2,
  }, abuMgrTok);
  assert.equal(p1.status, 201);
  phoneProdId = p1.data.product.id;

  const p2 = await req('POST', '/api/v1/inventory/products', {
    category_id: 'chargers', sku: 'ANK-45W-GAN', barcode: '194644099881',
    name: 'Anker 45W GaN Fast Charger', product_type: 'accessory', is_serialized: false,
    brand: 'Anker', model: 'Nano 45W', price_currency: 'SAR', cost_price: 55, retail_price: 85, min_stock_alert: 5,
  }, abuMgrTok);
  assert.equal(p2.status, 201);
  accProdId = p2.data.product.id;

  assert.equal((await req('POST', '/api/v1/inventory/products', { category_id: 'chargers', sku: 'NO-PERM', name: 'X' }, abuSalesTok)).status, 403);
});

test('2) Multi-currency Purchase Invoice (USD -> SAR FX Snapshot), IMEI Auto-Registration & Idempotency', async () => {
  const sup = await req('POST', '/api/v1/purchases/suppliers', {
    code: 'SUP-DXB-01', name: 'مؤسسة الخليج للهواتف — دبي', city: 'دبي', default_currency: 'USD', payment_terms_days: 15,
  }, abuMgrTok);
  assert.equal(sup.status, 201);
  supplierId = sup.data.supplier.id;

  const po = await req('POST', '/api/v1/purchases/invoices', {
    supplier_id: supplierId, supplier_invoice_no: 'DXB-2026-88', source_ref: 'po-unique-ref-001',
    currency: 'USD', paid_amount: 1000, auto_post: true,
    items: [
      {
        product_id: phoneProdId, qty: 2, unit_cost: 1000, condition: 'new_sealed',
        imeis: [
          { imei1: IMEI_A, serial_no: 'SN-S24U-001', condition: 'new_sealed' },
          { imei1: IMEI_B, serial_no: 'SN-S24U-002', condition: 'used_excellent', battery_health_pct: 96 },
        ],
      },
      { product_id: accProdId, qty: 10, unit_cost: 12 },
    ],
  }, abuMgrTok);

  assert.equal(po.status, 201);
  assert.equal(po.data.invoice.status, 'posted');
  assert.equal(po.data.invoice.currency, 'USD');
  assert.equal(po.data.invoice.base_currency, 'SAR');
  assert.equal(po.data.invoice.fx_rate_at_txn, 3.75);
  assert.equal(po.data.invoice.total_amount, 2120);
  assert.equal(po.data.invoice.base_total_amount, 7950);
  assert.equal(po.data.registered_imei_count, 2);

  const dupPo = await req('POST', '/api/v1/purchases/invoices', {
    supplier_id: supplierId, source_ref: 'po-unique-ref-001', currency: 'USD',
    items: [{ product_id: accProdId, qty: 1, unit_cost: 12 }],
  }, abuMgrTok);
  assert.equal(dupPo.status, 409);

  assert.equal((await req('POST', '/api/v1/imei', { product_id: phoneProdId, imei1: IMEI_A }, abuMgrTok)).status, 409);

  const st = await req('GET', '/api/v1/inventory/stock', undefined, abuMgrTok);
  assert.equal(st.status, 200);
  const phStock = st.data.stock.find((x) => x.product_id === phoneProdId);
  const accStock = st.data.stock.find((x) => x.product_id === accProdId);
  assert.equal(phStock.qty_on_hand, 2);
  assert.equal(phStock.avg_cost_base, 3750);
  assert.equal(accStock.qty_on_hand, 10);
  assert.equal(accStock.avg_cost_base, 45);

  const lkOk = await req('GET', '/api/v1/imei/lookup/' + IMEI_A, undefined, abuMgrTok);
  assert.equal(lkOk.status, 200);
  assert.equal(lkOk.data.unit.branch_id, 'abutamim');
  assert.equal(lkOk.data.timeline.length, 1);
  assert.equal(lkOk.data.timeline[0].event_type, 'received_purchase');

  assert.equal((await req('GET', '/api/v1/imei/lookup/' + IMEI_A, undefined, galMgrTok)).status, 403);
});

test('3) Branch Transfer with Scan Confirmation & Strict Sender/Receiver/Third-Branch Isolation', async () => {
  const tr = await req('POST', '/api/v1/transfers', {
    to_branch_id: 'galaxy', notes: 'تغطية طلبات فرع البساتين',
    items: [
      { product_id: phoneProdId, imeis: [IMEI_A] },
      { product_id: accProdId, qty: 4 },
    ],
  }, abuMgrTok);
  assert.equal(tr.status, 201);
  transferId = tr.data.transfer.id;
  assert.equal(tr.data.transfer.status, 'in_transit');
  assert.equal(tr.data.progress.total_expected, 5);

  assert.equal((await req('GET', '/api/v1/transfers/' + transferId, undefined, trdWhTok)).status, 403);
  assert.equal((await req('POST', `/api/v1/transfers/${transferId}/scan`, { code: IMEI_A }, trdWhTok)).status, 403);
  assert.equal((await req('POST', `/api/v1/transfers/${transferId}/scan`, { code: IMEI_A }, abuMgrTok)).status, 403);
  assert.equal((await req('POST', `/api/v1/transfers/${transferId}/receive`, {}, abuMgrTok)).status, 403);
  assert.equal((await req('POST', `/api/v1/transfers/${transferId}/receive`, {}, galMgrTok)).status, 400);

  const sc1 = await req('POST', `/api/v1/transfers/${transferId}/scan`, { code: IMEI_A }, galMgrTok);
  assert.equal(sc1.status, 200);
  assert.equal(sc1.data.progress.total_scanned, 1);
  assert.equal((await req('POST', `/api/v1/transfers/${transferId}/scan`, { code: IMEI_A }, galMgrTok)).status, 409);

  const sc2 = await req('POST', `/api/v1/transfers/${transferId}/scan`, { code: '194644099881', qty: 4 }, galMgrTok);
  assert.equal(sc2.status, 200);
  assert.equal(sc2.data.progress.all_scanned, true);

  const rec = await req('POST', `/api/v1/transfers/${transferId}/receive`, { note: 'استلام كامل وسليم' }, galMgrTok);
  assert.equal(rec.status, 200);
  assert.equal(rec.data.transfer.status, 'received');

  const lkGal = await req('GET', '/api/v1/imei/lookup/' + IMEI_A, undefined, galMgrTok);
  assert.equal(lkGal.status, 200);
  assert.equal(lkGal.data.unit.branch_id, 'galaxy');
  assert.equal(lkGal.data.unit.status, 'in_stock');
  assert.deepEqual(lkGal.data.timeline.map((e) => e.event_type), ['received_purchase', 'transfer_dispatched', 'transfer_received']);

  const abuStock = (await req('GET', '/api/v1/inventory/stock', undefined, abuMgrTok)).data.stock;
  const galStock = (await req('GET', '/api/v1/inventory/stock', undefined, galMgrTok)).data.stock;
  assert.equal(abuStock.find((x) => x.product_id === phoneProdId).qty_on_hand, 1);
  assert.equal(abuStock.find((x) => x.product_id === accProdId).qty_on_hand, 6);
  assert.equal(galStock.find((x) => x.product_id === phoneProdId).qty_on_hand, 1);
  assert.equal(galStock.find((x) => x.product_id === accProdId).qty_on_hand, 4);
});

test('4) Barcode & IMEI Stocktake Session, Variance Detection & Approval Reconciliation', async () => {
  const addC = await req('POST', '/api/v1/imei', { product_id: phoneProdId, imei1: IMEI_C, condition: 'refurbished', cost_amount: 3000, cost_currency: 'SAR' }, abuMgrTok);
  assert.equal(addC.status, 201);

  const stOpen = await req('POST', '/api/v1/stocktakes', { scope: 'full', notes: 'جرد شهري فرع المنصورة' }, abuMgrTok);
  assert.equal(stOpen.status, 201);
  const sessId = stOpen.data.session.id;

  assert.equal((await req('POST', `/api/v1/stocktakes/${sessId}/scan`, { code: IMEI_B }, abuMgrTok)).status, 200);
  assert.equal((await req('POST', `/api/v1/stocktakes/${sessId}/scan`, { code: IMEI_B }, abuMgrTok)).status, 409);
  assert.equal((await req('POST', `/api/v1/stocktakes/${sessId}/scan`, { code: '8806095300011' }, abuMgrTok)).status, 400);
  assert.equal((await req('POST', `/api/v1/stocktakes/${sessId}/scan`, { code: '194644099881', qty: 5 }, abuMgrTok)).status, 200);

  const varRep = await req('GET', `/api/v1/stocktakes/${sessId}/variance`, undefined, abuMgrTok);
  assert.equal(varRep.status, 200);
  const phLine = varRep.data.lines.find((l) => l.product_id === phoneProdId);
  const accLine = varRep.data.lines.find((l) => l.product_id === accProdId);
  assert.deepEqual(phLine.missing_imeis, [IMEI_C]);
  assert.equal(accLine.variance_qty, -1);

  assert.equal((await req('POST', `/api/v1/stocktakes/${sessId}/approve`, {}, galMgrTok)).status, 403);
  assert.equal((await req('POST', `/api/v1/stocktakes/${sessId}/approve`, {}, abuSalesTok)).status, 403);

  const appRes = await req('POST', `/api/v1/stocktakes/${sessId}/approve`, {}, abuMgrTok);
  assert.equal(appRes.status, 200);
  assert.equal(appRes.data.session.status, 'approved');
  assert.equal(appRes.data.adjustments_count, 2);

  const lkC = await req('GET', '/api/v1/imei/lookup/' + IMEI_C, undefined, abuMgrTok);
  assert.equal(lkC.data.unit.status, 'missing');
  assert.ok(lkC.data.timeline.some((e) => e.event_type === 'stocktake_missing'));

  const lkB = await req('GET', '/api/v1/imei/lookup/' + IMEI_B, undefined, abuMgrTok);
  assert.equal(lkB.data.unit.status, 'in_stock');
  assert.ok(lkB.data.timeline.some((e) => e.event_type === 'stocktake_verified'));

  const afterSt = (await req('GET', '/api/v1/inventory/stock', undefined, abuMgrTok)).data.stock;
  assert.equal(afterSt.find((x) => x.product_id === phoneProdId).qty_on_hand, 1);
  assert.equal(afterSt.find((x) => x.product_id === accProdId).qty_on_hand, 5);

  if (!db.usePg && db.sqliteDb) {
    assert.deepEqual(db.sqliteDb.prepare('PRAGMA foreign_key_check').all(), []);
  }
});
