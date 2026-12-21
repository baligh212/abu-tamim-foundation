'use strict';
const { ROLE_PRESETS, MODULES, ACTIONS } = require('../config/constants');
function resolveUserPermissions(role, rawJson) {
  const preset = ROLE_PRESETS[role] || ROLE_PRESETS.sales;
  const merged = { ...preset.perms };
  if (role === 'super_admin') return merged;
  if (rawJson) {
    try {
      const obj = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
      if (obj && typeof obj === 'object') {
        for (const m of MODULES) for (const a of ACTIONS) { const k = `${m}:${a}`; if (obj[k] !== undefined) merged[k] = Boolean(obj[k]); }
      }
    } catch (e) {}
  }
  return merged;
}
function hasPermission(user, permKey) {
  if (!user) return false;
  if (user.is_super_admin || user.role === 'super_admin') return true;
  return Boolean(user.permissions && user.permissions[permKey]);
}
function requirePerm(moduleName, action) {
  const permKey = `${moduleName}:${action}`;
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'يلزم تسجيل الدخول' });
    if (hasPermission(req.user, permKey)) return next();
    return res.status(403).json({ error: `ليس لديك صلاحية (${permKey}) — راجع المدير` });
  };
}

function canViewCostPrice(user) {
  if (!user) return false;
  if (user.is_super_admin || user.role === 'super_admin' || user.role === 'branch_manager' || user.role === 'warehouse') return true;
  if (user.permissions && (user.permissions['inventory:cost_view'] || user.permissions['purchases:create'] || user.permissions['accounting:approve'])) return true;
  return false;
}

module.exports = { resolveUserPermissions, hasPermission, requirePerm, canViewCostPrice };
