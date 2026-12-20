'use strict';
const { writeAudit } = require('./audit');

function enforceBranchScope(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'يلزم تسجيل الدخول' });
  if (req.user.is_super_admin) {
    req.branchScope = String((req.params && req.params.branchId) || (req.query && req.query.branch_id) || (req.body && req.body.branch_id) || '').trim() || null;
    return next();
  }
  const userBranch = req.user.branch_id;
  if (!userBranch) return res.status(403).json({ error: 'حسابك غير مرتبط بفرع محدد' });
  const attempted = [req.params && req.params.branchId, req.query && req.query.branch_id, req.body && req.body.branch_id].map((v) => String(v || '').trim()).filter(Boolean);
  for (const b of attempted) {
    if (b !== userBranch) {
      writeAudit(req, { action: 'cross_branch_blocked', entityType: 'security', entityId: b, branchId: userBranch, summary: `محاولة وصول مرفوضة من فرع (${userBranch}) إلى فرع (${b}) على ${req.method} ${req.originalUrl}` });
      return res.status(403).json({ error: 'غير مسموح بالوصول أو التعديل خارج نطاق فرعك' });
    }
  }
  req.branchScope = userBranch;
  next();
}
function assertRecordBranch(req, recordBranchId) {
  if (!req.user) return false;
  if (req.user.is_super_admin) return true;
  return Boolean(req.user.branch_id && req.user.branch_id === recordBranchId);
}
module.exports = { enforceBranchScope, assertRecordBranch };
