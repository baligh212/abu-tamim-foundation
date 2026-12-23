'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP_VERSION, EXTRA_PERM_KEYS, ROLE_PRESETS } = require('../../server/config/constants');
const { resolveUserPermissions, hasPermission } = require('../../server/middleware/rbac');

test('v6.9.3 version and finer permissions', () => {
  assert.equal(APP_VERSION, '6.10.5');
  for (const k of ['alerts:manage', 'notifications:bulk', 'reports:export']) assert.ok(EXTRA_PERM_KEYS.includes(k), k);
  const mgr = { role: 'branch_manager', permissions: resolveUserPermissions('branch_manager', null) };
  assert.ok(hasPermission(mgr, 'alerts:manage') && hasPermission(mgr, 'notifications:bulk'));
  const sales = { role: 'sales', permissions: resolveUserPermissions('sales', null) };
  assert.equal(hasPermission(sales, 'notifications:bulk'), false);
  const wh = { role: 'warehouse', permissions: resolveUserPermissions('warehouse', null) };
  assert.ok(hasPermission(wh, 'alerts:manage'));
});

test('v6.9.3 routes and UI are wired', () => {
  const root = path.resolve(__dirname, '../..');
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  assert.match(read('server/modules/backup/backup.routes.js'), /\/:id\/verify/);
  assert.match(read('server/modules/alerts/alerts.routes.js'), /\/dispatch/);
  assert.match(read('server/modules/reports/reports.routes.js'), /profits\/insights/);
  assert.match(read('server/modules/notifications/whatsapp.routes.js'), /whatsapp\/bulk/);
  assert.match(read('server/modules/sync/sync.service.js'), /table_counts/);
  assert.match(read('web/public/index.html'), /app-v693\.js\?v=6\.(?:9|10)\.[0-9]/);
  assert.match(read('web/public/app-scan-voice.js'), /data_matrix/);
  assert.match(read('android/app/build.gradle'), /versionCode 39/);
  assert.match(read('android-customers/app/build.gradle'), /versionCode 39/);
});
