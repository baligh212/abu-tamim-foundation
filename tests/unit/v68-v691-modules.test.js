'use strict';
// Unit coverage for the v6.8–v6.9.1 modules that previously had no tests:
// lazy/deduped logo assets, category detection, WhatsApp helpers and the
// profit-report CSV exporter. Pure/local only — no DB rows, no network.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-unit-'));
process.env.DATABASE_URL = '';
process.env.DATA_DIR = tmpDir;
process.env.JWT_SECRET = 'unit-test-secret-at-least-32-chars-long';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { logoRoutes, getLogoAsset } = require('../../server/logo-assets');
const { detectCategoryFromName, cleanMaintenancePrice, last9Phone } = require('../../server/shared/category-detect');
const { normalizeYemenPhone, buildWaLink, renderTemplate, VALID_TEMPLATES } = require('../../server/modules/notifications/whatsapp.service');
const { profitSeriesToCsv } = require('../../server/modules/reports/profit-reports.service');
const { roundMoney } = require('../../server/shared/validators');

after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

// SHA-256 of the official logo files as shipped in v6.9.1 (unchanged bytes).
const LOGO_SHA256 = {
  '/assets/logo.png': '7d44ca5afed3f3cfee210b16ed18e45077bc6e818b05de9523bf3a57e0e90dcc',
  '/assets/logo-og.jpg': '363876f2869673e6a9eeb41ca64552fcaddc15ab4d48f409505d20c0d3e61fd9',
  '/favicon.png': 'd19a9288435865d99e48b36e1a258f43de68851a5ab1d48f5e20925d2f99780a',
  '/apple-touch-icon.png': '8876fb403e477e7abddc097eb34a22bfcc863a565e2cd0d06b7ac5c4aeb29ca4',
  '/icon-192.png': 'ec183cf70ef65071ac4b59a110e1b50b2bc6eda7ae655afa81e21bf7832fa4f6',
  '/icon-512.png': '7d44ca5afed3f3cfee210b16ed18e45077bc6e818b05de9523bf3a57e0e90dcc',
};
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

test('logo assets: all six routes serve the exact official bytes', () => {
  assert.deepEqual([...logoRoutes].sort(), Object.keys(LOGO_SHA256).sort());
  for (const route of logoRoutes) {
    const asset = getLogoAsset(route);
    assert.ok(asset, route);
    assert.equal(sha256(asset.buf), LOGO_SHA256[route], route);
    assert.equal(asset.len, String(asset.buf.length), route);
    assert.match(asset.type, /^image\/(png|jpeg)$/, route);
  }
  assert.equal(getLogoAsset('/assets/unknown.png'), null);
  assert.equal(getLogoAsset(''), null);
});

test('logo assets: icon-512 is de-duplicated onto the logo buffer', () => {
  // Byte-identical images must share one cached Buffer, not two copies.
  assert.equal(getLogoAsset('/assets/logo.png').buf, getLogoAsset('/icon-512.png').buf);
});

test('logo assets: embedded payloads stay unloaded while disk files exist', () => {
  const payloadPath = path.resolve(__dirname, '..', '..', 'server', 'logo-payloads.js');
  assert.equal(Boolean(require.cache[payloadPath]), false);
});

test('logo assets: embedded fallback works when web/public binaries are missing', () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'at-erp-logo-'));
  try {
    const serverDir = path.join(sandbox, 'server');
    fs.mkdirSync(serverDir, { recursive: true });
    for (const f of ['logo-assets.js', 'logo-payloads.js']) {
      fs.copyFileSync(path.resolve(__dirname, '..', '..', 'server', f), path.join(serverDir, f));
    }
    // No web/ directory in the sandbox: every route must come from base64.
    const fallback = require(path.join(serverDir, 'logo-assets.js'));
    for (const route of fallback.logoRoutes) {
      assert.equal(sha256(fallback.getLogoAsset(route).buf), LOGO_SHA256[route], route);
    }
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test('category-detect: Arabic/English product names map to the right category', () => {
  assert.deepEqual(detectCategoryFromName('شاشة iPhone 13'), { category_id: 'spare_parts', product_type: 'spare_part', is_serialized: false });
  assert.equal(detectCategoryFromName('بطارية سامسونج').category_id, 'spare_parts');
  assert.equal(detectCategoryFromName('شاحن Anker 20W').category_id, 'chargers');
  assert.equal(detectCategoryFromName('سماعة AirPods').category_id, 'wearables');
  assert.equal(detectCategoryFromName('كفر حماية شفاف').category_id, 'accessories');
  assert.deepEqual(detectCategoryFromName('Samsung Galaxy S24'), { category_id: 'phones', product_type: 'phone', is_serialized: true });
  assert.equal(detectCategoryFromName('').category_id, 'phones');
  assert.equal(detectCategoryFromName('منتج غير معروف').category_id, 'accessories');
});

test('category-detect: maintenance price / phone cleanup helpers', () => {
  assert.equal(cleanMaintenancePrice('5000 ريال يمني'), '5000');
  assert.equal(cleanMaintenancePrice('  300   ريال سعودي '), '300');
  assert.equal(cleanMaintenancePrice(null), '');
  assert.equal(last9Phone('+967 770 937 093'), '770937093');
  assert.equal(last9Phone('770937093'), '770937093');
  assert.equal(last9Phone(''), '');
});

test('whatsapp: Yemen phone normalization and wa.me links', () => {
  assert.equal(normalizeYemenPhone('770937093'), '967770937093');
  assert.equal(normalizeYemenPhone('+967 770 937 093'), '967770937093');
  assert.equal(normalizeYemenPhone('00967770937093'), '967770937093');
  assert.equal(normalizeYemenPhone('0770937093'), '967770937093');
  assert.equal(normalizeYemenPhone(''), '');
  assert.equal(normalizeYemenPhone('123'), '');
  assert.equal(buildWaLink('770937093', 'مرحباً'), 'https://wa.me/967770937093?text=' + encodeURIComponent('مرحباً'));
  assert.equal(buildWaLink('', 'x'), '');
});

test('whatsapp: templates render refs/amounts and fall back to custom text', () => {
  assert.ok(VALID_TEMPLATES.includes('repair_ready'));
  const ready = renderTemplate('repair_ready', { customer_name: 'أحمد', device: 'Galaxy S24', ref_no: 'REP-1', amount: 250, currency: 'SAR' });
  assert.match(ready, /أحمد/);
  assert.match(ready, /Galaxy S24/);
  assert.match(ready, /REP-1/);
  assert.match(ready, /250 SAR/);
  assert.equal(renderTemplate('custom', { message: '  نص حر  ' }), 'نص حر');
  assert.equal(renderTemplate('unknown_type', { message: 'بديل' }), 'بديل');
});

test('profit-reports: CSV has BOM, header, quoted cells and a TOTAL row', () => {
  const row = {
    period: '2026-12-21', sales_count: 2, sales_revenue_base: 1000, returns_base: 50,
    repairs_revenue_base: 200, total_revenue_base: 1150, cogs_base: 700,
    gross_profit_base: 450, expenses_base: 100, payroll_base: 50,
    net_profit_base: 300, margin_pct: 26.09,
  };
  const csv = profitSeriesToCsv({ base_currency: 'SAR', rows: [row], totals: { ...row, period: 'TOTAL' } });
  assert.equal(csv.charCodeAt(0), 0xfeff);
  const lines = csv.slice(1).split('\n');
  assert.match(lines[0], /^period,sales_count,sales_revenue,/);
  assert.match(lines[1], /^"2026-12-21","2","1000"/);
  assert.match(lines[2], /^"TOTAL",/);
  assert.match(lines[2], /"SAR"$/);
});

test('validators: roundMoney keeps two decimals and tolerates junk input', () => {
  assert.equal(roundMoney(10.006), 10.01);
  assert.equal(roundMoney(10.004), 10);
  assert.equal(roundMoney('12.3'), 12.3);
  assert.equal(roundMoney(undefined), 0);
  assert.equal(roundMoney('abc'), 0);
});
