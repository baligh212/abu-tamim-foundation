'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP_VERSION } = require('../../server/config/constants');
const svc = require('../../server/modules/staff-tools/staff-tools.service');
const root = path.resolve(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('v6.10.0 version + code34 both apps', () => {
  assert.equal(APP_VERSION, '6.10.0');
  assert.match(read('android/app/build.gradle'), /versionCode 34/);
  assert.match(read('android-customers/app/build.gradle'), /versionCode 34/);
});

test('staff tools: all seven features wired', () => {
  const routes = read('server/modules/staff-tools/staff-tools.routes.js');
  for (const r of ['/search', '/my-day', '/quick-price', '/repair-templates', '/shift-handover']) assert.match(routes, new RegExp(r.replace('/', '\\/')));
  assert.match(read('server/modules/index.js'), /staff-tools/);
  const html = read('web/public/index.html');
  assert.match(html, /data-open="stafftools"/);
  assert.match(html, /id="fav-strip"/);
  assert.match(html, /app-v610\.js\?v=6\.10\.0/);
  const js = read('web/public/app-v610.js');
  assert.match(js, /at_fav_/); // favorites
  assert.match(js, /at_recent_/); // recent
  assert.match(js, /at_draft_/); // drafts
  assert.match(js, /form-pos-sale/); assert.match(js, /form-repair/); assert.match(js, /form-purchase/);
  assert.match(read('server/db/migrations/010_v610_staff_tools.sql'), /repair_service_templates/);
});

test('repair template cleaning: no invented price, validates type', () => {
  const t = svc.cleanTemplate({ name: 'شاشة' });
  assert.equal(t.default_price, 0);
  assert.equal(t.service_type, 'hardware');
  assert.throws(() => svc.cleanTemplate({ name: '' }), /مطلوب/);
  assert.equal(svc.cleanTemplate({ name: 'x', service_type: 'bogus', default_price: -5 }).default_price, 0);
});

test('multi-currency YER/SAR/USD: price book, conversion, per-operation currency', () => {
  assert.match(read('server/db/migrations/011_v610_multicurrency.sql'), /product_prices/);
  assert.match(read('server/modules/inventory/inventory.routes.js'), /upsertProductPrices/);
  assert.match(read('server/modules/pos/pos.service.js'), /product_prices WHERE product_id/);
  const html = read('web/public/index.html');
  for (const id of ['pr-cur','pr-retail-yer','pr-retail-usd','pos-cur','rp-cur','rp-labor','cu-cur','st-conv-from']) assert.match(html, new RegExp('id="' + id + '"'));
  assert.match(read('server/modules/staff-tools/staff-tools.routes.js'), /\/convert/);
  assert.match(read('server/modules/crm/crm.routes.js'), /credit_currency/);
});
