'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP_VERSION } = require('../../server/config/constants');
const wa = require('../../server/modules/notifications/whatsapp.service');

test('v6.9.6 version', () => assert.equal(APP_VERSION, '6.10.2'));

test('whatsapp personalize/schedule/catalog', () => {
  assert.equal(wa.personalize('مرحباً {name}', 'سالم'), 'مرحباً سالم');
  assert.equal(wa.parseScheduledAt(''), '');
  assert.match(wa.parseScheduledAt('2026-12-23T10:00:00Z'), /^2026-12-23T10:00:00/);
  assert.throws(() => wa.parseScheduledAt('nope'), /غير صالح/);
  assert.ok(wa.TEMPLATE_CATALOG.some((t) => t.id === 'repair_ready'));
  assert.equal(typeof wa.sendWhatsAppToCustomers, 'function');
  assert.equal(typeof wa.dispatchDueWhatsAppNotifications, 'function');
  assert.equal(typeof wa.retryWhatsAppNotification, 'function');
});

test('v6.9.6 scan + whatsapp wiring', () => {
  const root = path.resolve(__dirname, '../..');
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  assert.match(read('web/public/app-scan-voice.js'), /AbuTamimScanner/);
  assert.match(read('web/public/app-scan-voice.js'), /imeiLuhnOk/);
  assert.match(read('android/app/src/main/java/net/abutamim/foundation/MainActivity.java'), /GmsBarcodeScanning/);
  assert.match(read('android/app/build.gradle'), /play-services-code-scanner/);
  assert.match(read('server/modules/notifications/whatsapp.routes.js'), /whatsapp\/customers/);
  assert.match(read('server/modules/notifications/whatsapp.routes.js'), /dispatch-due/);
  assert.match(read('server/db/migrations/009_v694_scan_whatsapp.sql'), /whatsapp_opt_in/);
  assert.match(read('web/public/index.html'), /app-v694\.js\?v=6\.(?:9|10)\.[0-9]/);
  assert.match(read('android/app/build.gradle'), /versionCode 36/);
  assert.match(read('android-customers/app/build.gradle'), /versionCode 36/);
  // webhook stays fail-closed / untouched by this update
  assert.match(read('server/modules/notifications/whatsapp.routes.js'), /WHATSAPP_APP_SECRET is not configured/);
});
