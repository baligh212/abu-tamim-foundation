'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-api-'));
if (!process.env.DATABASE_URL) process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'phase1-test-secret-key-at-least-32-characters-long';
const db = require('../../server/db/client');
const { runMigrations } = require('../../server/db/migrator');
const { createApp } = require('../../server/app');
let server, baseUrl, adminTok, galStaffTok, abuStaffId;
async function req(method, urlPath, body, token) {
  const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
  const r = await fetch(baseUrl + urlPath, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data; try { data = JSON.parse(txt); } catch (e) { data = txt; }
  return { status: r.status, data };
}
before(async () => {
  await runMigrations(db);
  await new Promise((res) => { server = http.createServer(createApp()).listen(0, '127.0.0.1', () => { baseUrl = 'http://127.0.0.1:' + server.address().port; res(); }); });
});
after(async () => { if (server) await new Promise((r) => server.close(r)); await db.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); });
test('1) Health returns SAR + initial super_admin setup', async () => {
  const h = await req('GET', '/api/health'); assert.equal(h.status, 200); assert.equal(h.data.base_currency, 'SAR');
  const su = await req('POST', '/api/v1/auth/setup', { name: 'أبوتميم', username: 'owner', password: 'OwnerPassword123' });
  assert.equal(su.status, 201); adminTok = su.data.token;
  assert.equal((await req('POST', '/api/v1/auth/setup', { name: 'x', username: 'owner2', password: 'OwnerPassword123' })).status, 409);
});
test('2) Strict Branch Isolation & PIN branch scope', async () => {
  assert.equal((await req('POST', '/api/v1/staff', { name: 'موظف عام', username: 'allstaff', password: 'Password123', branch_id: 'all', role: 'sales' }, adminTok)).status, 400);
  assert.equal((await req('POST', '/api/v1/staff', { name: 'مشرف البساتين', username: 'gal_mgr', password: 'Password123', branch_id: 'galaxy', role: 'branch_manager', pin: '2468', max_discount_pct: 12 }, adminTok)).status, 201);
  const s2 = await req('POST', '/api/v1/staff', { name: 'بائع المنصورة', username: 'abu_sales', password: 'Password123', branch_id: 'abutamim', role: 'sales', pin: '1357' }, adminTok);
  abuStaffId = s2.data.staff.id;
  galStaffTok = (await req('POST', '/api/v1/auth/login', { username: 'gal_mgr', password: 'Password123' })).data.token;
  assert.deepEqual((await req('GET', '/api/v1/branches', undefined, galStaffTok)).data.branches.map((b) => b.id), ['galaxy']);
  assert.equal((await req('GET', '/api/v1/branches/abutamim', undefined, galStaffTok)).status, 403);
  assert.equal((await req('GET', '/api/v1/staff?branch_id=abutamim', undefined, galStaffTok)).status, 403);
  assert.equal((await req('PATCH', '/api/v1/staff/' + abuStaffId, { name: 'hacked' }, galStaffTok)).status, 403);
  assert.equal((await req('POST', '/api/v1/auth/pin-switch', { pin: '1357' }, galStaffTok)).status, 401);
  assert.equal((await req('POST', '/api/v1/auth/pin-switch', { pin: '2468' }, galStaffTok)).status, 200);
});
test('3) Lockout after 5 failed logins, SAR currency config & Audit Log', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await req('POST', '/api/v1/auth/login', { username: 'abu_sales', password: 'WrongPassword!' })).status, 401);
  assert.equal((await req('POST', '/api/v1/auth/login', { username: 'abu_sales', password: 'Password123' })).status, 429);
  await req('DELETE', '/api/v1/settings/security/lockouts/' + encodeURIComponent('user:abu_sales'), undefined, adminTok);
  assert.equal((await req('POST', '/api/v1/auth/login', { username: 'abu_sales', password: 'Password123' })).status, 200);
  const fx = await req('PUT', '/api/v1/settings/currency', { base_currency: 'SAR', usd_to_sar: 3.76, sar_to_yer: 535 }, adminTok);
  assert.equal(fx.status, 200); assert.equal(fx.data.base_currency, 'SAR');
  const audit = await req('GET', '/api/v1/audit?limit=30', undefined, adminTok);
  assert.ok(audit.data.logs.some((l) => l.action === 'cross_branch_blocked'));
  assert.ok(audit.data.logs.some((l) => l.action === 'account_locked'));
});
