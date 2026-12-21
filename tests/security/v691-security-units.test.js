'use strict';
// Security unit coverage for v6.8–v6.9.1 primitives that had no direct tests:
// password hashing, JWT signing, TOTP, security headers/gzip, branch scope,
// cookie parsing and the EXTRA_PERMS defaults. Local only: a throwaway
// DATA_DIR and no DATABASE_URL, so nothing touches a real database.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-sec-'));
process.env.DATABASE_URL = '';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'security-test-secret-at-least-32-chars';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../../server/db/client');
const { hashSecret, verifySecret, signToken, verifyToken, generateTotpSecret, totpAt, verifyTotp } = require('../../server/shared/crypto');
const { securityHeaders, gzipMiddleware } = require('../../server/middleware/security');
const { enforceBranchScope, assertRecordBranch } = require('../../server/middleware/branch-scope');
const { readCookie, requireSuperAdmin } = require('../../server/middleware/auth');
const { resolveUserPermissions, hasPermission, requirePerm } = require('../../server/middleware/rbac');
const { isValidPin, isStrongPassword, isValidUsername } = require('../../server/shared/validators');

after(async () => { await db.close(); fs.rmSync(tmpDir, { recursive: true, force: true }); });

function mockRes() {
  return {
    headers: {}, statusCode: 200, body: undefined, headersSent: false,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    getHeader(k) { return this.headers[String(k).toLowerCase()]; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    send(payload) { this.body = payload; return this; },
  };
}

test('crypto: password/PIN hashing verifies only the correct secret', () => {
  const { salt, hash } = hashSecret('OwnerPassword123');
  assert.equal(verifySecret('OwnerPassword123', salt, hash), true);
  assert.equal(verifySecret('WrongPassword123', salt, hash), false);
  assert.equal(verifySecret('', salt, hash), false);
  assert.equal(verifySecret('OwnerPassword123', '', hash), false);
  // Same secret, different salt => different stored hash.
  assert.notEqual(hashSecret('OwnerPassword123').hash, hash);
});

test('crypto: JWT round-trips and tampered tokens are rejected', () => {
  const token = signToken({ sub: 'user-1', sid: 'sess-1' });
  const payload = verifyToken(token);
  assert.equal(payload.sub, 'user-1');
  assert.equal(payload.sid, 'sess-1');
  const tampered = token.slice(0, -2) + (token.endsWith('aa') ? 'bb' : 'aa');
  assert.throws(() => verifyToken(tampered));
  assert.throws(() => verifyToken('not-a-token'));
  assert.throws(() => verifyToken(''));
});

test('crypto: TOTP accepts the current code and rejects others', () => {
  const secret = generateTotpSecret();
  assert.match(secret, /^[A-Z2-7]+$/);
  const step = Math.floor(Date.now() / 30000);
  const code = totpAt(secret, step);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotp(secret, code), true);
  const wrong = code === '000000' ? '111111' : '000000';
  // Guard against the (rare) case where the wrong code is a neighbour step.
  if (![step - 1, step, step + 1].some((s) => totpAt(secret, s) === wrong)) {
    assert.equal(verifyTotp(secret, wrong), false);
  }
  assert.equal(verifyTotp(secret, '12345'), false);
  assert.equal(verifyTotp('', code), false);
});

test('security headers: CSP and hardening headers are always set', () => {
  const res = mockRes();
  let nextCalled = false;
  securityHeaders({ headers: {} }, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
  assert.match(res.headers['content-security-policy'], /default-src 'self'/);
  assert.match(res.headers['content-security-policy'], /object-src 'none'/);
  assert.match(res.headers['content-security-policy'], /frame-ancestors 'self'/);
});

test('gzip: large text responses compress, small/binary ones pass through', () => {
  const big = 'x'.repeat(4096);
  const res = mockRes();
  res.setHeader('Content-Type', 'application/json');
  gzipMiddleware({ headers: { 'accept-encoding': 'gzip' }, method: 'GET' }, res, () => {});
  res.send(big);
  assert.equal(res.headers['content-encoding'], 'gzip');
  assert.equal(zlib.gunzipSync(res.body).toString('utf8'), big);

  const small = mockRes();
  small.setHeader('Content-Type', 'application/json');
  gzipMiddleware({ headers: { 'accept-encoding': 'gzip' }, method: 'GET' }, small, () => {});
  small.send('{}');
  assert.equal(small.body, '{}');
  assert.equal(small.headers['content-encoding'], undefined);

  const png = mockRes();
  png.setHeader('Content-Type', 'image/png');
  gzipMiddleware({ headers: { 'accept-encoding': 'gzip' }, method: 'GET' }, png, () => {});
  const img = Buffer.alloc(4096, 1);
  png.send(img);
  assert.equal(png.body, img);
});

test('branch scope: own branch passes, cross-branch is blocked with 403', () => {
  const staff = { id: 'u1', name: 'بائع', role: 'sales', branch_id: 'abutamim', is_super_admin: false };
  let passed = false;
  enforceBranchScope(
    { user: staff, params: {}, query: { branch_id: 'abutamim' }, body: {}, method: 'GET', originalUrl: '/x' },
    mockRes(), () => { passed = true; },
  );
  assert.equal(passed, true);

  const blockedRes = mockRes();
  let blockedNext = false;
  enforceBranchScope(
    { user: staff, params: {}, query: { branch_id: 'galaxy' }, body: {}, method: 'GET', originalUrl: '/x', ip: '127.0.0.1' },
    blockedRes, () => { blockedNext = true; },
  );
  assert.equal(blockedNext, false);
  assert.equal(blockedRes.statusCode, 403);

  const anonRes = mockRes();
  enforceBranchScope({ params: {}, query: {}, body: {} }, anonRes, () => {});
  assert.equal(anonRes.statusCode, 401);

  assert.equal(assertRecordBranch({ user: staff }, 'abutamim'), true);
  assert.equal(assertRecordBranch({ user: staff }, 'galaxy'), false);
  assert.equal(assertRecordBranch({ user: { is_super_admin: true } }, 'galaxy'), true);
  assert.equal(assertRecordBranch({}, 'galaxy'), false);
});

test('auth helpers: cookie parsing and super-admin gate', () => {
  const req = { headers: { cookie: 'other=1; at_erp_sid=abc%20def; theme=dark' } };
  assert.equal(readCookie(req, 'at_erp_sid'), 'abc def');
  assert.equal(readCookie(req, 'missing'), '');
  assert.equal(readCookie({ headers: {} }, 'at_erp_sid'), '');
  assert.equal(readCookie(null, 'at_erp_sid'), '');

  let ok = false;
  requireSuperAdmin({ user: { is_super_admin: true } }, mockRes(), () => { ok = true; });
  assert.equal(ok, true);
  const denied = mockRes();
  requireSuperAdmin({ user: { is_super_admin: false, role: 'branch_manager' } }, denied, () => {});
  assert.equal(denied.statusCode, 403);
});

test('rbac: requirePerm gates by permission and EXTRA_PERMS defaults hold', () => {
  const sales = { role: 'sales', branch_id: 'abutamim', permissions: resolveUserPermissions('sales', '{}') };
  const anon = mockRes();
  requirePerm('pos', 'create')({}, anon, () => {});
  assert.equal(anon.statusCode, 401);

  let allowed = false;
  requirePerm('pos', 'create')({ user: sales }, mockRes(), () => { allowed = true; });
  assert.equal(allowed, true);

  const denied = mockRes();
  requirePerm('pos', 'delete')({ user: sales }, denied, () => {});
  assert.equal(denied.statusCode, 403);

  // Sensitive extras: backup/hr stay off for sales, on for branch manager (hr)
  // and only the super admin gets everything.
  assert.equal(hasPermission(sales, 'backup:manage'), false);
  assert.equal(hasPermission(sales, 'hr:manage'), false);
  const manager = { role: 'branch_manager', permissions: resolveUserPermissions('branch_manager', '{}') };
  assert.equal(hasPermission(manager, 'hr:manage'), true);
  assert.equal(hasPermission(manager, 'backup:manage'), false);
  assert.equal(hasPermission({ role: 'super_admin', is_super_admin: true }, 'backup:manage'), true);
  assert.equal(hasPermission(null, 'pos:create'), false);
});

test('validators: PIN, password and username rules', () => {
  assert.equal(isValidPin('2468'), true);
  assert.equal(isValidPin('246'), false);
  assert.equal(isValidPin('24a8'), false);
  assert.equal(isStrongPassword('1234567'), false);
  assert.equal(isStrongPassword('12345678'), true);
  assert.equal(isValidUsername('abu_sales-1'), true);
  assert.equal(isValidUsername('ab'), false);
  assert.equal(isValidUsername('has space'), false);
});
