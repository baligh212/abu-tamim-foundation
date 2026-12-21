'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveUserPermissions, hasPermission, canViewCostPrice, canViewProfit } = require('../../server/middleware/rbac');

test('Action-level RBAC + EXTRA_PERMS enforce read/create/update/delete/approve & sensitive flags', () => {
  const salesPerms = resolveUserPermissions('sales', '{}');
  assert.equal(salesPerms['pos:create'], true);
  assert.equal(salesPerms['pos:delete'], false);
  assert.equal(salesPerms['pos:approve'], false);
  assert.equal(salesPerms['inventory:cost_view'], false);
  assert.equal(salesPerms['reports:profit_view'], false);
  assert.equal(salesPerms['whatsapp:send'], true);

  const customSales = resolveUserPermissions('sales', JSON.stringify({ 'pos:approve': true, 'inventory:cost_view': true, 'reports:profit_view': true }));
  assert.equal(customSales['pos:approve'], true);
  assert.equal(customSales['inventory:cost_view'], true);
  assert.equal(canViewCostPrice({ role: 'sales', permissions: customSales }), true);
  assert.equal(canViewProfit({ role: 'sales', permissions: customSales }), true);
  assert.equal(canViewCostPrice({ role: 'sales', permissions: salesPerms }), false);
  assert.equal(canViewProfit({ role: 'sales', permissions: salesPerms }), false);

  assert.equal(hasPermission({ is_super_admin: true, role: 'super_admin' }, 'settings:delete'), true);
  assert.equal(hasPermission({ is_super_admin: true, role: 'super_admin' }, 'backup:manage'), true);
});
