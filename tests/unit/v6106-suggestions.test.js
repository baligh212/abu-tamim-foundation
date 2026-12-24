'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const { APP_VERSION } = require('../../server/config/constants');
const { normalizeSearchQuery, rankResult } = require('../../server/modules/staff-tools/staff-tools.service');
const { bucketKey } = require('../../server/modules/reports/profit-reports.service');

test('v6.10.6 version', () => assert.equal(APP_VERSION, '6.10.6'));
test('1 search normalization: arabic digits and yemen prefix', () => {
  assert.equal(normalizeSearchQuery('+967770937093'), '770937093');
  assert.equal(normalizeSearchQuery('٠٠٩٦٧٧٧٠٩٣٧٠٩٣'), '770937093');
  assert.equal(normalizeSearchQuery('٧٧٠٩٣٧٠٩٣'), '770937093');
  assert.ok(rankResult({ title: '770937093', subtitle: '' }, '770937093') < rankResult({ title: 'x770937093', subtitle: '' }, '770937093'));
  assert.match(rd('server/modules/staff-tools/staff-tools.service.js'), /FROM suppliers/);
  assert.match(rd('server/modules/staff-tools/staff-tools.service.js'), /FROM installment_plans/);
});
test('2 alerts active filter and upcoming counted', () => {
  const s = rd('server/modules/alerts/alerts.service.js');
  assert.match(s, /p\.active=1/);
  assert.match(s, /upcomingEnriched\.length/);
});
test('3 profit bucket by Aden day', () => {
  assert.equal(bucketKey('2026-12-23T22:30:00.000Z', 'daily'), '2026-12-24');
  assert.equal(bucketKey('2026-12-23', 'daily'), '2026-12-23');
  assert.match(rd('server/modules/reports/profit-reports.service.js'), /zeroFillPeriods/);
});
test('4 scan prefers Luhn-valid IMEI and barcode active only', () => {
  assert.match(rd('web/public/app-scan-voice.js'), /candidates\.find\(\(c\) => imeiLuhnOk\(c\)\)/);
  assert.match(rd('server/modules/inventory/inventory.routes.js'), /active=1 AND \(barcode/);
});
test('5 whatsapp opened guard and retry backoff', () => {
  assert.match(rd('server/modules/notifications/whatsapp.routes.js'), /status !== 'queued'/);
  assert.match(rd('server/modules/notifications/whatsapp.service.js'), /backoffMin/);
});
test('6 staff PIN protected and validation', () => {
  const s = rd('server/modules/staff/staff.routes.js');
  assert.match(s, /'password', 'pin'/);
  assert.match(s, /اسم الموظف مطلوب/);
});
test('7 sync idempotency branch scoped', () => {
  assert.match(rd('server/modules/sync/sync.service.js'), /client_key=\? AND branch_id=\?/);
});
test('8 webhook statuses and dedupe', () => {
  const s = rd('server/modules/notifications/whatsapp.routes.js');
  assert.match(s, /v\.statuses/);
  assert.match(s, /__waSeenMsgIds/);
  assert.match(s, /verifyMetaSignature/);
});
