'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveUserPermissions, hasPermission } = require('../../server/middleware/rbac');
test('Action-level RBAC enforces read/create/update/delete/approve per module', () => {
  const salesPerms = resolveUserPermissions('sales', '{}');
  assert.equal(salesPerms['pos:create'], true);
  assert.equal(salesPerms['pos:delete'], false);
  assert.equal(salesPerms['pos:approve'], false);
  const customSales = resolveUserPermissions('sales', JSON.stringify({ 'pos:approve': true }));
  assert.equal(customSales['pos:approve'], true);
  assert.equal(hasPermission({ is_super_admin: true, role: 'super_admin' }, 'settings:delete'), true);
});
