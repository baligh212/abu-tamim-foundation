'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-p6-'));
if (!process.env.DATABASE_URL) process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'phase6-test-secret-key-at-least-32-characters-long';

const db = require('../../server/db/client');
const { runMigrations } = require('../../server/db/migrator');
const { createApp } = require('../../server/app');
const { luhnCheckDigit } = require('../../server/shared/validators');

let server, baseUrl, adminTok, abuMgrTok, galMgrTok;
let prodId, orderId, trackToken, conflictId, syncCustId;

const makeImei = (s) => { const b = '35123456' + String(s).padStart(6, '0'); return b + luhnCheckDigit(b); };
const MIG_IMEI = makeImei(600001);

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
  await req('POST', '/api/v1/staff', { name: 'مشرف البساتين', username: 'gal_mgr', password: 'Password123', branch_id: 'galaxy', role: 'branch_manager', pin: '7777' }, adminTok);
  abuMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_mgr', password: 'Password123' })).data.token;
  galMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'gal_mgr', password: 'Password123' })).data.token;

  prodId = (await req('POST', '/api/v1/inventory/products', {
    category_id: 'chargers', sku: 'UGREEN-65W', barcode: '6957303865011',
    name: 'UGREEN 65W Nexode GaN Charger', product_type: 'accessory', is_serialized: false,
    price_currency: 'SAR', cost_price: 70, retail_price: 120, min_stock_alert: 5,
  }, abuMgrTok)).data.product.id;

  await req('POST', '/api/v1/inventory/adjustments', { product_id: prodId, qty_delta: 4, unit_cost: 70, opening_balance: true }, abuMgrTok);
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1) Public RTL Storefront Catalog, Multi-Currency Prices, Public Order & Branch Order Isolation', async () => {
  const h = await req('GET', '/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.data.phase, 6);

  // Publish product to storefront
  const pub = await req('POST', '/api/v1/storefront/listings', {
    product_id: prodId, public_title: 'شاحن UGREEN 65W أصلي', badge_text: 'الأكثر مبيعاً', featured: true, published: true,
  }, abuMgrTok);
  assert.equal(pub.status, 201);

  // Public catalog (no auth) returns SAR/YER/USD prices + abutamim availability
  const cat = await req('GET', '/api/v1/storefront/public/catalog');
  assert.equal(cat.status, 200);
  assert.equal(cat.data.count, 1);
  assert.equal(cat.data.items[0].prices.SAR, 120);
  assert.equal(cat.data.items[0].prices.YER, 63600);
  assert.equal(cat.data.items[0].in_stock, true);

  // Public customer places order in abutamim
  const ord = await req('POST', '/api/v1/storefront/public/orders', {
    branch_id: 'abutamim', source_ref: 'web-ord-001', currency: 'SAR',
    customer_name: 'أحمد باوزير', customer_phone: '777889900', delivery_type: 'pickup',
    items: [{ product_id: prodId, qty: 2 }],
  });
  assert.equal(ord.status, 201);
  orderId = ord.data.order.id;
  trackToken = ord.data.order.tracking_token;
  assert.equal(ord.data.order.base_total_amount, 240);
  assert.ok(ord.data.order.whatsapp_url.startsWith('https://wa.me/967770937093?text='));

  // Duplicate source_ref blocked (409)
  assert.equal((await req('POST', '/api/v1/storefront/public/orders', { branch_id: 'abutamim', source_ref: 'web-ord-001', customer_name: 'x', customer_phone: '777889900', items: [{ product_id: prodId, qty: 1 }] })).status, 409);

  // Public tracking works; galaxy manager CANNOT modify abutamim order (403); abutamim manager confirms it
  assert.equal((await req('GET', '/api/v1/storefront/public/orders/track/' + trackToken)).status, 200);
  assert.equal((await req('PATCH', `/api/v1/storefront/orders/${orderId}/status`, { status: 'confirmed' }, galMgrTok)).status, 403);
  assert.equal((await req('PATCH', `/api/v1/storefront/orders/${orderId}/status`, { status: 'confirmed' }, abuMgrTok)).data.order.status, 'confirmed');
});

test('2) Offline Sync Delta Pull, Idempotent Push, Version Conflict Detection & Resolution', async () => {
  // Push batch creating customer + expense
  const push1 = await req('POST', '/api/v1/sync/push', {
    device_id: 'android-pos-01',
    operations: [
      { client_key: 'ck-cust-1', op_type: 'create_customer', payload: { name: 'عميل أوفلاين', phone: '771112233' } },
      { client_key: 'ck-exp-1', op_type: 'create_expense', payload: { category: 'hospitality', currency: 'SAR', amount: 30, description: 'مياه أوفلاين' } },
    ],
  }, abuMgrTok);
  assert.equal(push1.status, 201);
  assert.equal(push1.data.summary.applied, 2);
  syncCustId = push1.data.results[0].entity_id;

  // Replay exact same client_key -> duplicate (no double insert!)
  const pushDup = await req('POST', '/api/v1/sync/push', {
    device_id: 'android-pos-01',
    operations: [{ client_key: 'ck-cust-1', op_type: 'create_customer', payload: { name: 'عميل أوفلاين' } }],
  }, abuMgrTok);
  assert.equal(pushDup.data.summary.duplicates, 1);
  assert.equal(pushDup.data.summary.applied, 0);

  // Trigger optimistic concurrency conflict with stale expected_updated_at
  const pushConf = await req('POST', '/api/v1/sync/push', {
    device_id: 'android-pos-02',
    operations: [{
      client_key: 'ck-cust-upd-stale',
      op_type: 'update_customer',
      entity_id: syncCustId,
      expected_updated_at: '2020-01-01T00:00:00.000Z',
      payload: { id: syncCustId, name: 'عميل محدّث أوفلاين', address: 'عدن — المنصورة' },
    }],
  }, abuMgrTok);
  assert.equal(pushConf.status, 201);
  assert.equal(pushConf.data.summary.conflicts, 1);
  conflictId = pushConf.data.results[0].conflict_id;

  // Galaxy manager blocked from resolving abutamim conflict (403)
  assert.equal((await req('POST', `/api/v1/sync/conflicts/${conflictId}/resolve`, { strategy: 'resolved_client' }, galMgrTok)).status, 403);

  // Abutamim manager resolves conflict in favor of client payload
  const resConf = await req('POST', `/api/v1/sync/conflicts/${conflictId}/resolve`, { strategy: 'resolved_client', note: 'اعتماد عنوان الجهاز' }, abuMgrTok);
  assert.equal(resConf.status, 200);
  assert.equal(resConf.data.conflict.status, 'resolved_client');

  // Delta pull succeeds for branch
  const pull = await req('GET', '/api/v1/sync/pull', undefined, abuMgrTok);
  assert.equal(pull.status, 200);
  assert.equal(pull.data.open_conflicts_count, 0);
  assert.ok(pull.data.delta.customers.some((c) => c.id === syncCustId && c.name === 'عميل محدّث أوفلاين'));
});

test('3) Smart AI Assistant, Official Android App Bridge & Legacy Data Migration (Dry-Run + Commit)', async () => {
  // AI Insights & natural-language Q&A scoped to branch
  const ins = await req('GET', '/api/v1/ai/insights', undefined, abuMgrTok);
  assert.equal(ins.status, 200);
  assert.ok(ins.data.recommendations.length >= 1);

  const ask = await req('POST', '/api/v1/ai/ask', { prompt: 'ما هي الأصناف التي فيها نقص مخزون وتحتاج إعادة طلب؟' }, abuMgrTok);
  assert.equal(ask.status, 201);
  assert.equal(ask.data.intent, 'low_stock_reorder');
  assert.ok(ask.data.answer.includes('UGREEN'));

  // Official Android App Version & Bootstrap
  const ver = await req('GET', '/api/v1/mobile/version?app_id=net.abutamim.foundation&version_code=11');
  assert.equal(ver.status, 200);
  assert.equal(ver.data.update_available, true);
  assert.equal(ver.data.force_update, true); // 11 < min_supported 24
  assert.equal(ver.data.latest.app_id, 'net.abutamim.foundation');
  assert.equal(ver.data.latest.version_code, 38);

  const boot = await req('GET', '/api/v1/mobile/bootstrap', undefined, abuMgrTok);
  assert.equal(boot.status, 200);
  assert.equal(boot.data.branches.length, 1);
  assert.equal(boot.data.currency.base_currency, 'SAR');

  // Legacy Data Migration (super_admin only -> branch_manager gets 403)
  const payload = {
    source_system: 'legacy_v33',
    branch_id: 'galaxy',
    data: {
      suppliers: [{ code: 'LEG-SUP-1', name: 'مورد النظام القديم' }],
      products: [{ sku: 'LEG-IPH-14', name: 'iPhone 14 128GB', product_type: 'phone', is_serialized: true, cost_price: 2000, retail_price: 2350 }],
      customers: [{ code: 'LEG-CUS-1', name: 'عميل قديم — البساتين', phone: '777555444' }],
      imei_units: [{ sku: 'LEG-IPH-14', imei1: MIG_IMEI, condition: 'used_excellent', cost_amount: 2000, cost_currency: 'SAR' }],
    },
  };
  assert.equal((await req('POST', '/api/v1/migration/import', { ...payload, mode: 'dry_run' }, abuMgrTok)).status, 403);

  const dry = await req('POST', '/api/v1/migration/import', { ...payload, mode: 'dry_run' }, adminTok);
  assert.equal(dry.status, 201);
  assert.equal(dry.data.report.imported, 4);
  assert.equal(dry.data.report.errors.length, 0);

  const commit = await req('POST', '/api/v1/migration/import', { ...payload, mode: 'commit' }, adminTok);
  assert.equal(commit.status, 201);
  assert.equal(commit.data.report.imported, 4);

  // Verify migrated IMEI exists in galaxy branch & passes lookup
  const lk = await req('GET', '/api/v1/imei/lookup/' + MIG_IMEI, undefined, galMgrTok);
  assert.equal(lk.status, 200);
  assert.equal(lk.data.unit.branch_id, 'galaxy');

  if (!db.usePg && db.sqliteDb) {
    assert.deepEqual(db.sqliteDb.prepare('PRAGMA foreign_key_check').all(), []);
  }
});

test('4) Public Warranty, Branded Print Templates (80mm/A4), Logo Assets & Full ERP Console UI (v6.9.0)', async () => {
  const sh = await req('POST', '/api/v1/shifts/open', { opening_cash_sar: 100 }, abuMgrTok);
  assert.equal(sh.status, 201);
  const sale = await req('POST', '/api/v1/pos/sales', {
    items: [{ product_id: prodId, qty: 1, warranty_days: 90 }],
    payments: [{ payment_method: 'cash', currency: 'SAR', amount: 120 }],
  }, abuMgrTok);
  assert.equal(sale.status, 201);
  const wNo = sale.data.warranties[0].warranty_no;

  const pubWr = await req('GET', '/api/v1/storefront/public/warranty/' + encodeURIComponent(wNo));
  assert.equal(pubWr.status, 200);
  assert.equal(pubWr.data.warranty.warranty_no, wNo);
  assert.equal(pubWr.data.warranty.is_valid, true);

  for (const p of ['/assets/logo.png', '/manifest.webmanifest', '/erp', '/app.js', '/app-ops.js', '/app-inv.js', '/app-flow.js', '/app-ext.js', '/app-db.js', '/app-offline.js', '/app-scan-voice.js', '/app-v68.js', '/app-v69.js', '/sw.js', '/quote', '/quote.js', '/print', '/print.css', '/print.js', '/qr-svg.js']) {
    const r = await fetch(baseUrl + p);
    assert.equal(r.status, 200, 'Expected 200 for ' + p);
  }
});

test('5) Full Offline-First Database Sync (15-table delta pull + create_repair/create_debt push) & Imported v3.3.0 Upgrades', async () => {
  const pullFull = await req('GET', '/api/v1/sync/pull', undefined, abuMgrTok);
  assert.equal(pullFull.status, 200);
  for (const tbl of ['branches', 'categories', 'products', 'branch_stock', 'imei_units', 'customers', 'suppliers', 'sales_invoices', 'warranties', 'repairs', 'expenses', 'debt_accounts']) {
    assert.ok(Array.isArray(pullFull.data.delta[tbl]), 'Expected delta table ' + tbl);
  }

  const pushRes = await req('POST', '/api/v1/sync/push', {
    device_id: 'DEV-OFFLINE-TEST',
    operations: [
      { client_key: 'OFF-REP-1', op_type: 'create_repair', payload: { customer_name: 'عميل أوفلاين', customer_phone: '770112233', service_type: 'hardware', device_model: 'Galaxy A55', reported_issue: 'تبديل بطارية' } },
      { client_key: 'OFF-DBT-1', op_type: 'create_debt', payload: { debt_type: 'receivable', party_name: 'عميل آجل أوفلاين', currency: 'SAR', original_amount: 150, notes: 'دين أوفلاين' } },
    ],
  }, abuMgrTok);
  assert.equal(pushRes.status, 201);
  assert.equal(pushRes.data.summary.applied, 2);

  // Replay same keys -> idempotent duplicates (0 double entries!)
  const replay = await req('POST', '/api/v1/sync/push', {
    device_id: 'DEV-OFFLINE-TEST',
    operations: [{ client_key: 'OFF-REP-1', op_type: 'create_repair', payload: { customer_name: 'عميل أوفلاين', service_type: 'hardware', reported_issue: 'تبديل بطارية' } }],
  }, abuMgrTok);
  assert.equal(replay.status, 201);
  assert.equal(replay.data.summary.duplicates, 1);

  const uni = await req('POST', '/api/v1/ai/universal', { prompt: 'ملخص الأرباح اليوم', channel: 'telegram' }, abuMgrTok);
  assert.equal(uni.status, 200);
  assert.ok(uni.data.answer);
  const sw = await fetch(baseUrl + '/sw.js');
  assert.equal(sw.status, 200);
});

test('6) v6.8.0 + v6.9.0 Upgrades: Backups, Alerts, Profits/Analytics/Statements, WhatsApp, HR, Media, Used Purchases, Per-App Releases & Cursor Sync', async () => {
  const bkp = await req('POST', '/api/v1/backups/run', { notes: 'اختبار آلي' }, adminTok);
  assert.equal(bkp.status, 201);
  assert.ok(bkp.data.backup.rows_count > 0);
  const dry = await req('POST', '/api/v1/backups/' + bkp.data.backup.id + '/restore', { mode: 'dry_run' }, adminTok);
  assert.equal(dry.status, 200);

  const al = await req('GET', '/api/v1/alerts/summary', undefined, abuMgrTok);
  assert.equal(al.status, 200);
  assert.ok(typeof al.data.total_count === 'number');

  const prD = await req('GET', '/api/v1/reports/profits?granularity=daily', undefined, abuMgrTok);
  assert.equal(prD.status, 200);
  const an = await req('GET', '/api/v1/reports/analytics?days=30', undefined, abuMgrTok);
  assert.equal(an.status, 200);
  assert.ok(Array.isArray(an.data.top_products));

  const wa = await req('POST', '/api/v1/notifications/whatsapp/send', {
    recipient_name: 'عميل اختبار', recipient_phone: '770937093', template_type: 'repair_ready',
    context: { ref_no: 'RP-100', device: 'S24', amount: 120, currency: 'SAR' }, auto_send: false,
  }, abuMgrTok);
  assert.equal(wa.status, 201);
  assert.ok(wa.data.notification.whatsapp_url.startsWith('https://wa.me/967770937093'));

  const rels = await req('GET', '/api/v1/mobile/releases', undefined, adminTok);
  assert.equal(rels.status, 200);
  assert.ok(rels.data.releases.some((r) => r.app_id === 'net.abutamim.foundation' && r.version_code === 38));
  assert.ok(rels.data.releases.some((r) => r.app_id === 'net.abutamim.foundation.customers' && r.version_code === 38));

  const au = await req('GET', '/api/v1/audit?action=create&limit=10', undefined, adminTok);
  assert.equal(au.status, 200);
  assert.ok(typeof au.data.total === 'number');

  const futurePull = await req('GET', '/api/v1/sync/pull?cursor=2099-01-01T00:00:00.000Z&limit=100', undefined, abuMgrTok);
  assert.equal(futurePull.status, 200);
  assert.equal(futurePull.data.has_changes, false);
  assert.equal(futurePull.data.has_more, false);
});
