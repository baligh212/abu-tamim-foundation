'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveUserPermissions, hasPermission, canViewCostPrice, canViewProfit } = require('../../server/middleware/rbac');

test('Action-level RBAC + EXTRA_PERMS + separated service-desk roles', () => {
  const salesPerms = resolveUserPermissions('sales', '{}');
  assert.equal(salesPerms['pos:create'], true);
  assert.equal(salesPerms['pos:delete'], false);
  assert.equal(salesPerms['inventory:cost_view'], false);
  assert.equal(salesPerms['reports:profit_view'], false);
  assert.equal(salesPerms['whatsapp:send'], true);

  const customSales = resolveUserPermissions('sales', JSON.stringify({ 'pos:approve': true, 'inventory:cost_view': true, 'reports:profit_view': true }));
  assert.equal(customSales['pos:approve'], true);
  assert.equal(canViewCostPrice({ role: 'sales', permissions: customSales }), true);
  assert.equal(canViewProfit({ role: 'sales', permissions: customSales }), true);
  assert.equal(canViewCostPrice({ role: 'sales', permissions: salesPerms }), false);
  assert.equal(canViewProfit({ role: 'sales', permissions: salesPerms }), false);

  const advisor = resolveUserPermissions('service_advisor', '{}');
  assert.equal(advisor['repairs:create'], true);
  assert.equal(advisor['repairs:approve'], false);
  const hwTech = resolveUserPermissions('repair_technician', '{}');
  assert.equal(hwTech['repairs:create'], false);
  assert.equal(hwTech['repairs:update'], true);
  const swTech = resolveUserPermissions('software_technician', '{}');
  assert.equal(swTech['repairs:update'], true);

  assert.equal(hasPermission({ is_super_admin: true, role: 'super_admin' }, 'backup:manage'), true);
  assert.equal(hasPermission({ is_super_admin: true, role: 'super_admin' }, 'hr:manage'), true);
});
