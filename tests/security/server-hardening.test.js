'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-hardening-'));
if (!process.env.DATABASE_URL) process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'test-hardening-jwt-secret-0123456789abcdef';
delete process.env.WHATSAPP_TOKEN;
delete process.env.WHATSAPP_PHONE_ID;
delete process.env.BACKUP_ENC_KEY;
process.env.WHATSAPP_VERIFY_TOKEN = 'verify-token-test';
process.env.WHATSAPP_APP_SECRET = 'meta-app-secret-test';

const db = require('../../server/db/client');
const { runMigrations } = require('../../server/db/migrator');
const { createApp } = require('../../server/app');
const { recordStockMovement, adjustInTransit } = require('../../server/modules/inventory/stock.service');
const { createBackupSnapshot, readSnapshotBuffer, restoreFromParsedPayload } = require('../../server/modules/backup/backup.service');

let server, baseUrl, adminTok, adminId, mgrTok, salesTok, prodId;

async function req(method, urlPath, body, token, extraHeaders = {}) {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extraHeaders };
  const r = await fetch(baseUrl + urlPath, { method, headers, body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
  const txt = await r.text(); let data; try { data = JSON.parse(txt); } catch (e) { data = txt; }
  return { status: r.status, data };
}

before(async () => {
  await runMigrations(db);
  await new Promise((res) => {
    server = http.createServer(createApp()).listen(0, '127.0.0.1', () => {
      baseUrl = 'http://127.0.0.1:' + server.address().port;
      res();
    });
  });
  const setup = await req('POST', '/api/v1/auth/setup', { name: 'أبوتميم', username: 'owner', password: 'OwnerPassword123' });
  adminTok = setup.data.token;
  adminId = (await db.get("SELECT id FROM users WHERE username='owner'")).id;
  await req('POST', '/api/v1/staff', { name: 'مشرف', username: 'mgr', password: 'Password123', branch_id: 'abutamim', role: 'branch_manager', pin: '9999' }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'بائع', username: 'seller', password: 'Password123', branch_id: 'abutamim', role: 'sales', pin: '1111' }, adminTok);
  mgrTok = (await req('POST', '/api/v1/auth/login', { username: 'mgr', password: 'Password123' })).data.token;
  salesTok = (await req('POST', '/api/v1/auth/login', { username: 'seller', password: 'Password123' })).data.token;

  prodId = (await req('POST', '/api/v1/inventory/products', {
    category_id: 'chargers', sku: 'HARD-1', barcode: '1112223334445',
    name: 'منتج اختبار', product_type: 'accessory', is_serialized: false,
    price_currency: 'SAR', cost_price: 10, retail_price: 20, min_stock_alert: 1,
  }, mgrTok)).data.product.id;
  await req('POST', '/api/v1/inventory/adjustments', { product_id: prodId, qty_delta: 5, unit_cost: 10, opening_balance: true }, mgrTok);
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1) WhatsApp webhook requires a valid Meta signature (raw body)', async () => {
  const payload = JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from: '967770000000', text: { body: 'موافق' } }] } }] }] }, null, 2);
  const url = '/api/v1/notifications/whatsapp/webhook';
  assert.equal((await req('POST', url, payload)).status, 401, 'unsigned rejected');
  const badSig = 'sha256=' + crypto.createHmac('sha256', 'wrong-secret').update(payload).digest('hex');
  assert.equal((await req('POST', url, payload, null, { 'x-hub-signature-256': badSig })).status, 401, 'bad signature rejected');
  const goodSig = 'sha256=' + crypto.createHmac('sha256', 'meta-app-secret-test').update(payload).digest('hex');
  const ok = await req('POST', url, payload, null, { 'x-hub-signature-256': goodSig });
  assert.equal(ok.status, 200, 'valid signature over exact raw bytes accepted');
  // No app secret + WhatsApp configured (verify token set) => fail closed.
  delete process.env.WHATSAPP_APP_SECRET;
  assert.equal((await req('POST', url, payload)).status, 503, 'missing app secret fails closed');
  process.env.WHATSAPP_APP_SECRET = 'meta-app-secret-test';
  // GET verification handshake
  assert.equal((await req('GET', url + '?hub.mode=subscribe&hub.verify_token=verify-token-test&hub.challenge=CH1')).data, 'CH1');
  assert.equal((await req('GET', url + '?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=CH1')).status, 403);
});

test('2) Storefront tracking needs the secret token, never the order number', async () => {
  await req('POST', '/api/v1/storefront/listings', { product_id: prodId, public_title: 'منتج اختبار', published: true }, mgrTok);
  const ord = await req('POST', '/api/v1/storefront/public/orders', {
    branch_id: 'abutamim', source_ref: 'hard-ord-1', currency: 'SAR',
    customer_name: 'عميل', customer_phone: '777889900', delivery_type: 'pickup',
    items: [{ product_id: prodId, qty: 1 }],
  });
  assert.equal(ord.status, 201);
  const { order_no, tracking_token } = ord.data.order;
  assert.match(tracking_token, /^[0-9a-f]{64}$/, '256-bit tracking token');
  assert.match(order_no, /^WEB-\d{8}-[0-9A-F]{10}$/, 'stronger order code');
  assert.equal((await req('GET', '/api/v1/storefront/public/orders/track/' + tracking_token)).status, 200);
  assert.equal((await req('GET', '/api/v1/storefront/public/orders/track/' + order_no)).status, 404, 'order number alone rejected');
  assert.equal((await req('GET', '/api/v1/storefront/public/orders/track/' + order_no.toLowerCase())).status, 404);
});

test('3) Sync push enforces per-operation permissions; pull filters by read permission', async () => {
  const push = await req('POST', '/api/v1/sync/push', {
    device_id: 'dev-sales',
    operations: [
      { client_key: 'hard-exp-1', op_type: 'create_expense', payload: { category: 'hospitality', currency: 'SAR', amount: 10, description: 'x' } },
      { client_key: 'hard-rep-1', op_type: 'create_repair', payload: { customer_name: 'x', customer_phone: '770112233', device_model: 'A55', reported_issue: 'y' } },
      { client_key: 'hard-cust-1', op_type: 'create_customer', payload: { name: 'عميل بائع', phone: '771112233' } },
    ],
  }, salesTok);
  assert.equal(push.status, 201);
  assert.equal(push.data.summary.applied, 1, 'only crm:create op applied for sales');
  assert.equal(push.data.summary.conflicts, 2);
  assert.equal(await db.get("SELECT id FROM expenses WHERE description='x'"), null, 'expense not created');

  // Manager creates an expense; sales pull must not see accounting data.
  await req('POST', '/api/v1/sync/push', {
    device_id: 'dev-mgr',
    operations: [{ client_key: 'hard-exp-mgr', op_type: 'create_expense', payload: { category: 'hospitality', currency: 'SAR', amount: 15, description: 'مصروف مشرف' } }],
  }, mgrTok);
  const salesPull = await req('GET', '/api/v1/sync/pull', undefined, salesTok);
  assert.equal(salesPull.status, 200);
  assert.deepEqual(salesPull.data.delta.expenses, []);
  assert.deepEqual(salesPull.data.delta.debt_accounts, []);
  assert.deepEqual(salesPull.data.delta.suppliers, []);
  assert.deepEqual(salesPull.data.delta.repairs, []);
  const mgrPull = await req('GET', '/api/v1/sync/pull', undefined, mgrTok);
  assert.ok(mgrPull.data.delta.expenses.some((e) => e.description === 'مصروف مشرف'));
});

test('4) Sync cursor never skips truncated/tied rows', async () => {
  const t = new Date().toISOString();
  const ids = [];
  for (let i = 0; i < 60; i++) {
    const id = crypto.randomUUID(); ids.push(id);
    await db.run(
      "INSERT INTO customers (id,branch_id,code,name,phone,whatsapp,national_id,address,credit_limit_base,balance_base,notes,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,'',1,'test',?,?)",
      [id, 'abutamim', 'HARD-C' + i, 'عميل مؤشر ' + i, '', '', '', '', 0, t, t]
    );
  }
  const seen = new Set();
  let cursor = '', pages = 0, hasMore = true;
  while (hasMore && pages < 12) {
    const pull = await req('GET', '/api/v1/sync/pull?limit=50' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), undefined, mgrTok);
    assert.equal(pull.status, 200);
    for (const c of pull.data.delta.customers) seen.add(c.id);
    cursor = pull.data.next_cursor;
    hasMore = pull.data.has_more;
    pages++;
  }
  assert.equal(hasMore, false, 'paging terminates');
  for (const id of ids) assert.ok(seen.has(id), 'every tied/truncated customer delivered: ' + id);
  // Steady state: same cursor again => no changes, cursor stable (no jump to now).
  const again = await req('GET', '/api/v1/sync/pull?limit=50&cursor=' + encodeURIComponent(cursor), undefined, mgrTok);
  assert.equal(again.data.has_changes, false);
  assert.equal(again.data.next_cursor, cursor);
  assert.equal((await req('GET', '/api/v1/sync/pull?cursor=garbage!!', undefined, mgrTok)).status, 400);
});

test('5) Stock movements are atomic under concurrency (no oversell/lost update)', async () => {
  const before = await db.get('SELECT qty_on_hand FROM branch_stock WHERE branch_id=? AND product_id=?', ['abutamim', prodId]);
  assert.equal(Number(before.qty_on_hand), 5);
  const results = await Promise.allSettled([
    recordStockMovement({ branchId: 'abutamim', productId: prodId, movementType: 'adjustment_out', qtyDelta: -4, sourceRef: 'hard-stock-1', actor: { id: 'test', name: 'test' } }),
    recordStockMovement({ branchId: 'abutamim', productId: prodId, movementType: 'adjustment_out', qtyDelta: -4, sourceRef: 'hard-stock-2', actor: { id: 'test', name: 'test' } }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, 'exactly one deduction wins');
  const afterRow = await db.get('SELECT qty_on_hand FROM branch_stock WHERE branch_id=? AND product_id=?', ['abutamim', prodId]);
  assert.equal(Number(afterRow.qty_on_hand), 1);

  await adjustInTransit('abutamim', prodId, 5);
  const transit = await Promise.allSettled([
    adjustInTransit('abutamim', prodId, -4),
    adjustInTransit('abutamim', prodId, -4),
  ]);
  assert.equal(transit.filter((r) => r.status === 'fulfilled').length, 1);
  const tRow = await db.get('SELECT qty_in_transit FROM branch_stock WHERE branch_id=? AND product_id=?', ['abutamim', prodId]);
  assert.equal(Number(tRow.qty_in_transit), 1);
});

test('6) Backup restore updates + deletes extras in one tx, without leaking secrets', async () => {
  const custId = crypto.randomUUID(), t = new Date().toISOString();
  await db.run(
    "INSERT INTO customers (id,branch_id,code,name,phone,whatsapp,national_id,address,credit_limit_base,balance_base,notes,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,'',1,'test',?,?)",
    [custId, 'abutamim', 'HARD-RESTORE', 'الاسم الأصلي', '', '', '', '', 0, t, t]
  );
  const snap = await createBackupSnapshot({ backupType: 'manual', actor: { username: 'owner' } });
  const { gzBuf } = await readSnapshotBuffer(snap.id);
  const dump = JSON.parse(zlib.gunzipSync(gzBuf).toString('utf8'));
  assert.equal(dump.secrets_redacted, true, 'plaintext backup redacts secrets');
  assert.ok(dump.tables.users.every((u) => u.password_hash === '' && u.totp_secret === ''), 'no credential material in plaintext backup');
  assert.ok(dump.tables.storefront_orders.every((o) => o.tracking_token === ''), 'no live tracking tokens in plaintext backup');

  // Mutate after snapshot: rename + extra row.
  await db.run("UPDATE customers SET name='اسم معدّل' WHERE id=?", [custId]);
  const extraId = crypto.randomUUID();
  await db.run(
    "INSERT INTO customers (id,branch_id,code,name,phone,whatsapp,national_id,address,credit_limit_base,balance_base,notes,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,'',1,'test',?,?)",
    [extraId, 'abutamim', 'HARD-EXTRA', 'زائد', '', '', '', '', 0, t, t]
  );
  const dry = await restoreFromParsedPayload({ dump, mode: 'dry_run', actor: { id: adminId } });
  assert.equal(dry.mode, 'dry_run');
  assert.ok(dry.rows_found > 0);

  const report = await restoreFromParsedPayload({ dump, mode: 'commit', actor: { id: adminId } });
  assert.ok(report.rows_restored > 0);
  assert.ok(report.rows_deleted >= 1, 'extra row deleted');
  assert.equal((await db.get('SELECT name FROM customers WHERE id=?', [custId])).name, 'الاسم الأصلي', 'existing row updated back');
  assert.equal(await db.get('SELECT id FROM customers WHERE id=?', [extraId]), null, 'extra row gone');
  // Sessions revoked; admin password preserved (redacted secret not overwritten).
  assert.equal((await req('GET', '/api/v1/notifications/meta', undefined, adminTok)).status, 401, 'old session revoked');
  const relogin = await req('POST', '/api/v1/auth/login', { username: 'owner', password: 'OwnerPassword123' });
  assert.equal(relogin.status, 200, 'admin can still log in after redacted restore');
  adminTok = relogin.data.token;

  // Lockout guard: dump without the acting admin is refused.
  const badDump = JSON.parse(JSON.stringify(dump));
  badDump.tables.users = badDump.tables.users.filter((u) => u.id !== adminId);
  await assert.rejects(
    () => restoreFromParsedPayload({ dump: badDump, mode: 'commit', actor: { id: adminId } }),
    (e) => e.status === 422
  );

  // Plaintext backup is never sent offsite.
  process.env.BACKUP_TELEGRAM_BOT_TOKEN = 'fake-token';
  process.env.BACKUP_TELEGRAM_CHAT_ID = '123';
  const snap2 = await createBackupSnapshot({ backupType: 'manual', actor: { username: 'owner' } });
  assert.equal(snap2.offsite_status, 'offsite_skipped_unencrypted');
  delete process.env.BACKUP_TELEGRAM_BOT_TOKEN;
  delete process.env.BACKUP_TELEGRAM_CHAT_ID;
});
