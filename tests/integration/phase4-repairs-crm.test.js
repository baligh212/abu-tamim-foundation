'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-p4-'));
if (!process.env.DATABASE_URL) process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'phase4-test-secret-key-at-least-32-characters-long';

const db = require('../../server/db/client');
const { runMigrations } = require('../../server/db/migrator');
const { createApp } = require('../../server/app');
const { luhnCheckDigit } = require('../../server/shared/validators');

let server, baseUrl;
let adminTok, abuMgrTok, abuTechTok, galMgrTok, trdMgrTok;
let phoneProdId, screenPartId, customerId, ticketId, quoteToken, partUsageId;

function makeImei(seq) {
  const base14 = '35789104' + String(seq).padStart(6, '0');
  return base14 + luhnCheckDigit(base14);
}
const IMEI_SOLD = makeImei(400001);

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
  await req('POST', '/api/v1/staff', { name: 'مشرف المنصورة', username: 'abu_mgr', password: 'Password123', branch_id: 'abutamim', role: 'branch_manager', pin: '9999' }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'فني صيانة المنصورة', username: 'abu_tech', password: 'Password123', branch_id: 'abutamim', role: 'technician', pin: '3333' }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'مشرف البساتين', username: 'gal_mgr', password: 'Password123', branch_id: 'galaxy', role: 'branch_manager', pin: '7777' }, adminTok);
  await req('POST', '/api/v1/staff', { name: 'مشرف دار سعد', username: 'trd_mgr', password: 'Password123', branch_id: 'trading', role: 'branch_manager', pin: '6666' }, adminTok);

  abuMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_mgr', password: 'Password123' })).data.token;
  abuTechTok = (await req('POST', '/api/v1/auth/login', { username: 'abu_tech', password: 'Password123' })).data.token;
  galMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'gal_mgr', password: 'Password123' })).data.token;
  trdMgrTok = (await req('POST', '/api/v1/auth/login', { username: 'trd_mgr', password: 'Password123' })).data.token;

  // Seed phone + spare part in abutamim
  phoneProdId = (await req('POST', '/api/v1/inventory/products', {
    category_id: 'phones', sku: 'SAM-A55-256', name: 'Samsung Galaxy A55 256GB',
    product_type: 'phone', is_serialized: true, brand: 'Samsung', model: 'A55',
    price_currency: 'SAR', cost_price: 1200, retail_price: 1450, warranty_days: 365,
  }, abuMgrTok)).data.product.id;

  screenPartId = (await req('POST', '/api/v1/inventory/products', {
    category_id: 'spare_parts', sku: 'LCD-A55-ORIG', barcode: '880099112233',
    name: 'شاشة سامسونج A55 أصلية', product_type: 'spare_part', is_serialized: false,
    price_currency: 'SAR', cost_price: 180, retail_price: 260,
  }, abuMgrTok)).data.product.id;

  assert.equal((await req('POST', '/api/v1/imei', { product_id: phoneProdId, imei1: IMEI_SOLD, cost_amount: 1200, cost_currency: 'SAR' }, abuMgrTok)).status, 201);
  assert.equal((await req('POST', '/api/v1/inventory/adjustments', { product_id: screenPartId, qty_delta: 5, unit_cost: 180, opening_balance: true }, abuMgrTok)).status, 201);

  // Create customer via CRM & sell IMEI_SOLD in open shift to populate Customer 360 data
  customerId = (await req('POST', '/api/v1/crm/customers', {
    name: 'خالد العولقي', phone: '777456789', whatsapp: '777456789', address: 'عدن — المنصورة', credit_limit_base: 2000,
  }, abuMgrTok)).data.customer.id;

  assert.equal((await req('POST', '/api/v1/shifts/open', { opening_cash_sar: 200 }, abuMgrTok)).status, 201);
  assert.equal((await req('POST', '/api/v1/pos/sales', {
    customer_id: customerId,
    items: [{ product_id: phoneProdId, qty: 1, imeis: [IMEI_SOLD] }],
    payments: [{ payment_method: 'cash', currency: 'SAR', amount: 1450 }],
  }, abuMgrTok)).status, 201);
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1) Repair Ticket Intake, Branch Repair Support Check, Custody Items & IMEI Linkage', async () => {
  const h = await req('GET', '/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.data.phase, 6);

  // Trading branch (supports_repair = 0) MUST reject creating repair tickets (400)
  const trdTry = await req('POST', '/api/v1/repairs', {
    customer_name: 'عميل دار سعد', reported_issue: 'تغيير شاشة',
  }, trdMgrTok);
  assert.equal(trdTry.status, 400);

  // Open hardware+software ticket in abutamim with SIM + Case custody items + 50 SAR deposit
  const tk = await req('POST', '/api/v1/repairs', {
    customer_id: customerId,
    source_ref: 'rep-001',
    service_type: 'both', ownership_proof: true, customer_consent: true, backup_choice: 'backup', data_loss_ack: true,
    programming_service: 'تحديث نظام + نسخ احتياطي',
    device_brand: 'Samsung',
    device_model: 'Galaxy A55',
    imei_or_serial: IMEI_SOLD,
    reported_issue: 'كسر شاشة مع تعليق في النظام',
    custody_items: [
      { item_type: 'sim_card', description: 'شريحة يمن موبايل', qty: 1 },
      { item_type: 'case_cover', description: 'كفر أسود', qty: 1 },
    ],
    deposit: { amount: 50, currency: 'SAR', payment_method: 'cash' },
  }, abuTechTok);

  assert.equal(tk.status, 201);
  ticketId = tk.data.ticket.id;
  assert.equal(tk.data.ticket.status, 'received');
  assert.equal(tk.data.ticket.paid_base, 50);
  assert.equal(tk.data.custody_items.length, 2);
  assert.equal(tk.data.ticket.held_custody_count, 2);

  // Duplicate source_ref blocked (409)
  assert.equal((await req('POST', '/api/v1/repairs', { customer_id: customerId, source_ref: 'rep-001', reported_issue: 'dup' }, abuTechTok)).status, 409);

  // Cross-branch read blocked (galaxy cannot read abutamim ticket -> 403)
  assert.equal((await req('GET', '/api/v1/repairs/' + ticketId, undefined, galMgrTok)).status, 403);

  // Linked IMEI unit should be in_repair with 'repair_in' timeline event
  const lk = await req('GET', '/api/v1/imei/lookup/' + IMEI_SOLD, undefined, abuMgrTok);
  assert.equal(lk.data.unit.status, 'in_repair');
  assert.ok(lk.data.timeline.some((e) => e.event_type === 'repair_in'));
});

test('2) WhatsApp Quote Generation & Public Customer Approval + Spare Parts Issue/Return', async () => {
  // Generate WhatsApp quote (Labor 100 SAR + Parts Est 260 SAR = 360 SAR)
  const qt = await req('POST', `/api/v1/repairs/${ticketId}/quotes`, {
    currency: 'SAR', labor_fee: 100, parts_estimate: 260, summary_notes: 'تبديل شاشة أصلية + سوفتوير',
  }, abuTechTok);
  assert.equal(qt.status, 201);
  assert.equal(qt.data.ticket.status, 'awaiting_quote_approval');
  assert.ok(qt.data.quote.whatsapp_url.startsWith('https://wa.me/967777456789?text='));
  quoteToken = qt.data.quote.approval_token;

  // Customer opens public quote link (no auth token required)
  const pubGet = await req('GET', '/api/v1/repairs/public/quote/' + quoteToken);
  assert.equal(pubGet.status, 200);
  assert.equal(pubGet.data.quote.total_amount, 360);

  // Customer approves quote via WhatsApp link
  const pubRes = await req('POST', `/api/v1/repairs/public/quote/${quoteToken}/respond`, {
    decision: 'approved', customer_note: 'موافق ابدأوا بالعمل',
  });
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.data.quote_status, 'approved');
  assert.equal(pubRes.data.ticket_status, 'approved');

  // Re-submitting same quote blocked (400)
  assert.equal((await req('POST', `/api/v1/repairs/public/quote/${quoteToken}/respond`, { decision: 'rejected' })).status, 400);

  // Issue 2 screens (then return 1 unused back to stock) -> net 1 screen (260 SAR) + 100 SAR labor = 360 SAR
  const p1 = await req('POST', `/api/v1/repairs/${ticketId}/parts`, { product_id: screenPartId, qty: 1 }, abuTechTok);
  assert.equal(p1.status, 201);
  const p2 = await req('POST', `/api/v1/repairs/${ticketId}/parts`, { product_id: screenPartId, qty: 1 }, abuTechTok);
  assert.equal(p2.status, 201);
  partUsageId = p2.data.parts_used[1].id;

  // Stock should be 5 - 2 = 3
  let st = (await req('GET', '/api/v1/inventory/stock?product_id=' + screenPartId, undefined, abuMgrTok)).data.stock[0];
  assert.equal(st.qty_on_hand, 3);

  // Return unused 2nd screen -> stock back to 4, total = 100 + 260 = 360 SAR, paid = 50, due = 310
  const pr = await req('POST', `/api/v1/repairs/${ticketId}/parts/${partUsageId}/return`, {}, abuTechTok);
  assert.equal(pr.status, 200);
  assert.equal(pr.data.ticket.parts_total_base, 260);
  assert.equal(pr.data.ticket.total_base, 360);
  assert.equal(pr.data.ticket.due_base, 310);
  st = (await req('GET', '/api/v1/inventory/stock?product_id=' + screenPartId, undefined, abuMgrTok)).data.stock[0];
  assert.equal(st.qty_on_hand, 4);
});

test('3) Final Multi-Currency Payment, Delivery with Custody Return & Abandoned Device Flow', async () => {
  // Mark ready
  assert.equal((await req('PATCH', `/api/v1/repairs/${ticketId}`, { status: 'ready' }, abuTechTok)).status, 200);

  // Cannot deliver with 310 SAR still due without allow_credit_delivery
  assert.equal((await req('PATCH', `/api/v1/repairs/${ticketId}`, { status: 'delivered' }, abuTechTok)).status, 400);

  // Collect remaining 310 SAR split: 40 USD (150 SAR) + 160 SAR cash
  const pay1 = await req('POST', `/api/v1/repairs/${ticketId}/payments`, { source_ref: 'rp-1', currency: 'USD', amount: 40, payment_method: 'cash' }, abuTechTok);
  assert.equal(pay1.status, 201);
  assert.equal(pay1.data.base_amount, 150);
  const pay2 = await req('POST', `/api/v1/repairs/${ticketId}/payments`, { source_ref: 'rp-2', currency: 'SAR', amount: 160, payment_method: 'cash' }, abuTechTok);
  assert.equal(pay2.status, 201);
  assert.equal(pay2.data.ticket.due_base, 0);

  // Deliver device & auto-return all custody items
  const del = await req('PATCH', `/api/v1/repairs/${ticketId}`, { status: 'delivered', return_all_custody: true }, abuTechTok);
  assert.equal(del.status, 200);
  assert.equal(del.data.ticket.status, 'delivered');
  assert.equal(del.data.ticket.held_custody_count, 0);

  // IMEI restored to 'sold' with 'repair_out' timeline event
  const lk = await req('GET', '/api/v1/imei/lookup/' + IMEI_SOLD, undefined, abuMgrTok);
  assert.equal(lk.data.unit.status, 'sold');
  assert.ok(lk.data.timeline.some((e) => e.event_type === 'repair_out'));

  // Abandoned device workflow on a second software ticket
  const tk2 = (await req('POST', '/api/v1/repairs', {
    customer_id: customerId, service_type: 'software', programming_service: 'تخطي FRP',
    device_brand: 'Xiaomi', device_model: 'Redmi Note 13', reported_issue: 'نسيان حساب جوجل', ownership_proof: true, customer_consent: true, backup_choice: 'backup', data_loss_ack: true,
  }, abuTechTok)).data.ticket;
  assert.equal((await req('PATCH', `/api/v1/repairs/${tk2.id}`, { status: 'ready' }, abuTechTok)).status, 200);

  const cand = await req('GET', '/api/v1/repairs/abandoned/candidates?days=0', undefined, abuMgrTok);
  assert.equal(cand.status, 200);
  assert.ok(cand.data.candidates.some((c) => c.id === tk2.id));

  const n1 = await req('POST', `/api/v1/repairs/${tk2.id}/abandonment-notice`, { channel: 'whatsapp' }, abuTechTok);
  assert.equal(n1.status, 201);
  assert.equal(n1.data.ticket.reminder_count, 1);

  // Technician lacks repairs:approve -> blocked (403)
  assert.equal((await req('POST', `/api/v1/repairs/${tk2.id}/mark-abandoned`, { disposition: 'stored_archive' }, abuTechTok)).status, 403);
  // Manager approves abandonment
  const ab = await req('POST', `/api/v1/repairs/${tk2.id}/mark-abandoned`, { disposition: 'stored_archive', note: 'تجاوز المهلة بعد الإشعارات' }, abuMgrTok);
  assert.equal(ab.status, 200);
  assert.equal(ab.data.ticket.status, 'abandoned');
});

test('4) Customer 360° CRM Profile, Follow-up Notes & Cross-Branch Isolation', async () => {
  const noteRes = await req('POST', `/api/v1/crm/customers/${customerId}/notes`, {
    channel: 'whatsapp', note: 'عميل دائم — يفضل التواصل صباحاً', followup_date: '2026-12-25',
  }, abuMgrTok);
  assert.equal(noteRes.status, 201);

  const p360 = await req('GET', `/api/v1/crm/customers/${customerId}/profile-360`, undefined, abuMgrTok);
  assert.equal(p360.status, 200);
  assert.equal(p360.data.kpis.sales_count, 1);
  assert.equal(p360.data.kpis.sales_total_base, 1450);
  assert.equal(p360.data.kpis.repairs_count, 2);
  assert.equal(p360.data.kpis.repairs_total_base, 360);
  assert.equal(p360.data.kpis.lifetime_value_base, 1810);
  assert.equal(p360.data.kpis.active_warranties_count, 1);
  assert.equal(p360.data.notes.length, 1);

  // Cross-branch CRM 360 access blocked (galaxy -> 403)
  assert.equal((await req('GET', `/api/v1/crm/customers/${customerId}/profile-360`, undefined, galMgrTok)).status, 403);

  if (!db.usePg && db.sqliteDb) {
    assert.deepEqual(db.sqliteDb.prepare('PRAGMA foreign_key_check').all(), []);
  }
});

test('5) Programming/Software tickets require ownership proof, consent, backup choice & data-loss ack', async () => {
  const denied = await req('POST', '/api/v1/repairs', {
    customer_id: customerId, service_type: 'software', reported_issue: 'تخطي حساب وتحديث نظام',
  }, abuTechTok);
  assert.equal(denied.status, 400);

  const ok = await req('POST', '/api/v1/repairs', {
    customer_id: customerId, service_type: 'software', reported_issue: 'تحديث نظام رسمي',
    ownership_proof: true, customer_consent: true, backup_choice: 'no_backup', data_loss_ack: true,
  }, abuTechTok);
  assert.equal(ok.status, 201);
  assert.equal(ok.data.ticket.ownership_proof, true);
  assert.equal(ok.data.ticket.backup_choice, 'no_backup');

  const qc = await req('PATCH', `/api/v1/repairs/${ok.data.ticket.id}`, { status: 'quality_check' }, abuTechTok);
  assert.equal(qc.status, 200);
  assert.equal(qc.data.ticket.status, 'quality_check');
});
