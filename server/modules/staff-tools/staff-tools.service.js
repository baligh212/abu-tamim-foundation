'use strict';
const db = require('../../db/client');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { hasPermission } = require('../../middleware/rbac');
const { REPAIR_STATUS_LABELS } = require('../../config/constants');
const { httpError } = require('../../shared/http');
const { getCurrencyConfig, convert, normCurrency } = require('../../shared/currency');

const like = (q) => '%' + String(q || '').trim().replace(/[%_\\]/g, '\\$&') + '%';
const branchCond = (branchId, col) => (branchId ? ` AND ${col}=?` : '');
const branchArgs = (branchId) => (branchId ? [branchId] : []);
const num = (v) => Number(v) || 0;
// v6.10.6: normalize Arabic-Indic digits and Yemen phone prefixes for search.
function normalizeSearchQuery(raw) {
  let q = String(raw || '').trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  const digits = q.replace(/[\s-]/g, '');
  if (/^(\+967|00967|967)\d{9}$/.test(digits)) q = digits.replace(/^(\+967|00967|967)/, '');
  return q;
}
function rankResult(r, q) {
  const t = String(r.title || '').toLowerCase(), sub = String(r.subtitle || '').toLowerCase(), needle = q.toLowerCase();
  if (t === needle || sub.split(' · ').includes(needle)) return 0;
  if (t.startsWith(needle)) return 1;
  return 2;
}

async function unifiedSearch(user, branchId, rawQ) {
  const q = normalizeSearchQuery(rawQ);
  if (q.length < 2) throw httpError(400, 'أدخل حرفين على الأقل للبحث');
  const p = like(q); const results = [];
  const jobs = [];
  if (hasPermission(user, 'crm:read')) jobs.push(db.all(
    `SELECT id,branch_id,code,name,phone,whatsapp,balance_base FROM customers WHERE active=1${branchCond(branchId, 'branch_id')} AND (LOWER(name) LIKE LOWER(?) OR phone LIKE ? OR whatsapp LIKE ? OR LOWER(code) LIKE LOWER(?)) ORDER BY name LIMIT 10`,
    [...branchArgs(branchId), p, p, p, p]).then((rows) => rows.forEach((r) => results.push({ type: 'customer', type_label: 'عميل', id: r.id, title: r.name, subtitle: [r.code, r.phone || r.whatsapp, num(r.balance_base) ? 'رصيد ' + r.balance_base : ''].filter(Boolean).join(' · '), module: 'crm', subtab: 'crm-list', branch_id: r.branch_id, phone: r.whatsapp || r.phone || '' }))));
  if (hasPermission(user, 'pos:read')) jobs.push(db.all(
    `SELECT id,branch_id,invoice_no,customer_name,customer_phone,total_amount,currency,status,created_at FROM sales_invoices WHERE 1=1${branchCond(branchId, 'branch_id')} AND (LOWER(invoice_no) LIKE LOWER(?) OR LOWER(customer_name) LIKE LOWER(?) OR customer_phone LIKE ?) ORDER BY created_at DESC LIMIT 10`,
    [...branchArgs(branchId), p, p, p]).then((rows) => rows.forEach((r) => results.push({ type: 'sale', type_label: 'فاتورة بيع', id: r.id, title: r.invoice_no + ' — ' + r.customer_name, subtitle: r.total_amount + ' ' + r.currency + ' · ' + String(r.created_at).slice(0, 10), module: 'pos', subtab: 'pos-list', branch_id: r.branch_id, phone: r.customer_phone || '' }))));
  if (hasPermission(user, 'imei:read')) jobs.push(db.all(
    `SELECT u.id,u.branch_id,u.imei1,u.imei2,u.serial_no,u.status,p.name AS product_name,b.name AS branch_name FROM imei_units u JOIN products p ON p.id=u.product_id JOIN branches b ON b.id=u.branch_id WHERE 1=1${branchCond(branchId, 'u.branch_id')} AND (u.imei1 LIKE ? OR u.imei2 LIKE ? OR LOWER(u.serial_no) LIKE LOWER(?)) ORDER BY u.updated_at DESC LIMIT 10`,
    [...branchArgs(branchId), p, p, p]).then((rows) => rows.forEach((r) => results.push({ type: 'imei', type_label: 'جهاز IMEI', id: r.id, title: r.product_name + ' — ' + r.imei1, subtitle: r.branch_name + ' · ' + r.status, module: 'imei', subtab: 'im-find', branch_id: r.branch_id, imei: r.imei1 }))));
  if (hasPermission(user, 'repairs:read')) jobs.push(db.all(
    `SELECT id,branch_id,ticket_no,customer_name,customer_phone,customer_whatsapp,device_model,imei_or_serial,status,reported_issue FROM repair_tickets WHERE 1=1${branchCond(branchId, 'branch_id')} AND (LOWER(ticket_no) LIKE LOWER(?) OR LOWER(customer_name) LIKE LOWER(?) OR customer_phone LIKE ? OR customer_whatsapp LIKE ? OR imei_or_serial LIKE ?) ORDER BY created_at DESC LIMIT 10`,
    [...branchArgs(branchId), p, p, p, p, p]).then((rows) => rows.forEach((r) => results.push({ type: 'repair', type_label: 'بطاقة صيانة', id: r.id, title: r.ticket_no + ' — ' + r.customer_name, subtitle: [r.device_model, REPAIR_STATUS_LABELS[r.status] || r.status, r.reported_issue].filter(Boolean).join(' · '), module: 'repairs', subtab: 'rp-list', branch_id: r.branch_id, phone: r.customer_whatsapp || r.customer_phone || '' }))));
  if (hasPermission(user, 'pos:read')) jobs.push(db.all(
    `SELECT w.id,w.branch_id,w.warranty_no,w.verification_code,w.customer_name,w.customer_phone,w.imei1,w.end_date,w.status,p.name AS product_name FROM warranties w JOIN products p ON p.id=w.product_id WHERE 1=1${branchCond(branchId, 'w.branch_id')} AND (LOWER(w.warranty_no) LIKE LOWER(?) OR LOWER(w.verification_code) LIKE LOWER(?) OR w.imei1 LIKE ? OR LOWER(w.customer_name) LIKE LOWER(?) OR w.customer_phone LIKE ?) ORDER BY w.created_at DESC LIMIT 10`,
    [...branchArgs(branchId), p, p, p, p, p]).then((rows) => rows.forEach((r) => results.push({ type: 'warranty', type_label: 'ضمان', id: r.id, title: r.warranty_no + ' — ' + r.product_name, subtitle: [r.customer_name, 'حتى ' + r.end_date, r.status].filter(Boolean).join(' · '), module: 'pos', subtab: 'pos-wr', branch_id: r.branch_id, phone: r.customer_phone || '' }))));
  if (hasPermission(user, 'inventory:read')) jobs.push(db.all(
    `SELECT id,sku,barcode,name,retail_price,price_currency FROM products WHERE active=1 AND (LOWER(name) LIKE LOWER(?) OR LOWER(sku) LIKE LOWER(?) OR barcode LIKE ?) ORDER BY name LIMIT 10`,
    [p, p, p]).then((rows) => rows.forEach((r) => results.push({ type: 'product', type_label: 'صنف', id: r.id, title: r.name, subtitle: r.sku + ' · ' + r.retail_price + ' ' + r.price_currency, module: 'inventory', subtab: 'inv-cat', branch_id: branchId || '' }))));
  if (hasPermission(user, 'purchases:read')) jobs.push(db.all(
    `SELECT id,code,name,phone,whatsapp,balance_base FROM suppliers WHERE active=1 AND (LOWER(name) LIKE LOWER(?) OR phone LIKE ? OR whatsapp LIKE ? OR LOWER(code) LIKE LOWER(?)) ORDER BY name LIMIT 10`,
    [p, p, p, p]).then((rows) => rows.forEach((r) => results.push({ type: 'supplier', type_label: 'مورد', id: r.id, title: r.name, subtitle: [r.code, r.phone || r.whatsapp].filter(Boolean).join(' · '), module: 'inventory', subtab: 'inv-sup', branch_id: branchId || '', phone: r.whatsapp || r.phone || '' }))));
  if (hasPermission(user, 'pos:read')) jobs.push(db.all(
    `SELECT ip.id,ip.plan_no,ip.branch_id,ip.remaining_base,ip.base_currency,ip.status,ip.next_due_date,c.name AS customer_name,c.phone AS customer_phone FROM installment_plans ip JOIN customers c ON c.id=ip.customer_id WHERE 1=1${branchCond(branchId, 'ip.branch_id')} AND (LOWER(ip.plan_no) LIKE LOWER(?) OR LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ?) ORDER BY ip.created_at DESC LIMIT 10`,
    [...branchArgs(branchId), p, p, p]).then((rows) => rows.forEach((r) => results.push({ type: 'installment', type_label: 'خطة أقساط', id: r.id, title: r.plan_no + ' — ' + r.customer_name, subtitle: 'المتبقي ' + num(r.remaining_base) + ' ' + r.base_currency + (r.next_due_date ? ' · الاستحقاق ' + r.next_due_date : ''), module: 'pos', subtab: 'pos-wr', branch_id: r.branch_id, phone: r.customer_phone || '' }))));
  await Promise.all(jobs);
  results.sort((a, b) => rankResult(a, q) - rankResult(b, q) || String(a.type).localeCompare(String(b.type)) || String(a.title).localeCompare(String(b.title)));
  return { query: q, scope_branch_id: branchId || 'ALL', count: results.length, results };
}

async function myDay(user, branchId) {
  const today = adenDateStr(0); const sections = [];
  const add = (key, title, icon, module, subtab, items) => sections.push({ key, title, icon, module, subtab, count: items.length, items });
  if (hasPermission(user, 'repairs:read')) {
    const mine = ['technician', 'repair_technician', 'software_technician'].includes(user.role);
    const rows = await db.all(
      `SELECT id,branch_id,ticket_no,customer_name,customer_phone,customer_whatsapp,device_model,status,reported_issue,assigned_tech_name,estimated_ready_at FROM repair_tickets WHERE status IN ('ready','awaiting_quote_approval','diagnosing','in_progress','waiting_parts','quality_check')${branchCond(branchId, 'branch_id')}${mine ? ' AND (assigned_tech_id=? OR assigned_tech_id IS NULL)' : ''} ORDER BY CASE status WHEN 'ready' THEN 0 WHEN 'awaiting_quote_approval' THEN 1 ELSE 2 END, created_at ASC LIMIT 30`,
      [...branchArgs(branchId), ...(mine ? [user.id] : [])]);
    add('repairs', mine ? 'صيانتي اليوم' : 'الصيانة اليوم', '🔧', 'repairs', 'rp-list', rows.map((r) => ({ id: r.id, title: r.ticket_no + ' — ' + r.customer_name, subtitle: [r.device_model, REPAIR_STATUS_LABELS[r.status] || r.status, r.assigned_tech_name].filter(Boolean).join(' · '), phone: r.customer_whatsapp || r.customer_phone || '' })));
  }
  if (hasPermission(user, 'pos:read')) {
    const inst = await db.all(
      `SELECT s.id,ip.plan_no,ip.branch_id,c.name AS customer_name,c.phone AS customer_phone,s.installment_no,s.due_date,(s.due_amount_base-s.paid_amount_base) AS due_rem,ip.base_currency FROM installment_schedules s JOIN installment_plans ip ON ip.id=s.plan_id JOIN customers c ON c.id=ip.customer_id WHERE s.status IN ('pending','partial','overdue') AND s.due_date<=?${branchCond(branchId, 'ip.branch_id')} ORDER BY s.due_date ASC LIMIT 30`,
      [today, ...branchArgs(branchId)]);
    add('installments', 'أقساط اليوم والمتأخرة', '🗓️', 'pos', 'pos-wr', inst.map((r) => ({ id: r.id, title: r.customer_name + ' — ' + r.plan_no, subtitle: 'قسط ' + r.installment_no + ' · مستحق ' + r.due_date + ' · المتبقي ' + num(r.due_rem) + ' ' + r.base_currency, phone: r.customer_phone || '' })));
    const carts = await db.all(
      `SELECT id,hold_no,branch_id,customer_name,currency,items_json,held_by_name,created_at FROM held_carts WHERE status='held'${branchCond(branchId, 'branch_id')} ORDER BY created_at ASC LIMIT 20`, branchArgs(branchId));
    add('held_carts', 'سلات معلّقة', '🛒', 'pos', 'pos-list', carts.map((r) => { let n = 0; try { n = JSON.parse(r.items_json || '[]').length; } catch (e) {} return { id: r.id, title: r.hold_no + ' — ' + (r.customer_name || 'عميل نقدي'), subtitle: n + ' صنف · ' + (r.held_by_name || '') + ' · ' + String(r.created_at).slice(0, 16).replace('T', ' ') }; }));
  }
  if (hasPermission(user, 'inventory:read')) {
    const low = await db.all(
      `SELECT bs.branch_id,b.name AS branch_name,p.id AS product_id,p.sku,p.name AS product_name,bs.qty_on_hand,bs.reorder_level FROM branch_stock bs JOIN products p ON p.id=bs.product_id JOIN branches b ON b.id=bs.branch_id WHERE p.active=1 AND bs.qty_on_hand<=CASE WHEN bs.reorder_level>0 THEN bs.reorder_level ELSE p.min_stock_alert END${branchCond(branchId, 'bs.branch_id')} ORDER BY bs.qty_on_hand ASC LIMIT 30`, branchArgs(branchId));
    add('low_stock', 'مخزون منخفض أو نافد', '📦', 'inventory', 'inv-stock', low.map((r) => ({ id: r.product_id, title: r.product_name, subtitle: r.branch_name + ' · المتبقي ' + r.qty_on_hand + ' · حد التنبيه ' + r.reorder_level })));
  }
  return { date: today, role: user.role, user_name: user.name, scope_branch_id: branchId || 'ALL', total: sections.reduce((a, s) => a + s.count, 0), sections };
}

async function quickPrice(user, branchId, rawQ) {
  const q = String(rawQ || '').trim();
  if (q.length < 2) throw httpError(400, 'أدخل اسم الصنف أو الباركود أو IMEI');
  const p = like(q);
  const rows = await db.all(
    `SELECT DISTINCT pr.id,pr.sku,pr.barcode,pr.name,pr.brand,pr.model,pr.retail_price,pr.wholesale_price,pr.price_currency,pr.warranty_days,pr.is_serialized FROM products pr LEFT JOIN imei_units u ON u.product_id=pr.id WHERE pr.active=1 AND (LOWER(pr.name) LIKE LOWER(?) OR LOWER(pr.sku) LIKE LOWER(?) OR pr.barcode=? OR u.imei1=? OR u.imei2=? OR LOWER(u.serial_no)=LOWER(?)) ORDER BY pr.name LIMIT 12`,
    [p, p, q, q, q, q]);
  const items = [];
  for (const r of rows) {
    const stock = await db.all(
      `SELECT bs.branch_id,b.name AS branch_name,bs.qty_on_hand FROM branch_stock bs JOIN branches b ON b.id=bs.branch_id WHERE bs.product_id=?${branchCond(branchId, 'bs.branch_id')} ORDER BY b.name`, [r.id, ...branchArgs(branchId)]);
    const imeiCount = r.is_serialized ? await db.all(
      `SELECT branch_id,COUNT(*) AS c FROM imei_units WHERE product_id=? AND status='in_stock'${branchCond(branchId, 'branch_id')} GROUP BY branch_id`, [r.id, ...branchArgs(branchId)]) : [];
    const byBranch = {}; imeiCount.forEach((x) => { byBranch[x.branch_id] = num(x.c); });
    const branches = stock.map((s) => ({ branch_id: s.branch_id, branch_name: s.branch_name, qty: r.is_serialized ? (byBranch[s.branch_id] || 0) : num(s.qty_on_hand) }));
    const total = branches.reduce((a, b) => a + b.qty, 0);
    const cfg = await getCurrencyConfig(db);
    const explicit = await db.all('SELECT currency,retail_price FROM product_prices WHERE product_id=?', [r.id]).catch(() => []);
    const expMap = {}; explicit.forEach((x) => { expMap[x.currency] = num(x.retail_price); });
    const prices_all = ['SAR','YER','USD'].map((cur) => expMap[cur] > 0
      ? { currency: cur, amount: expMap[cur], explicit: true }
      : { currency: cur, amount: convert(r.retail_price, r.price_currency, cur, cfg.rates), explicit: false });
    const text = r.name + '\nالسعر: ' + r.retail_price + ' ' + r.price_currency + (r.warranty_days ? '\nالضمان: ' + r.warranty_days + ' يوم' : '') + '\nالتوفر: ' + (total > 0 ? 'متوفر' : 'غير متوفر حالياً') + '\nأبوتميم للهواتف الذكية — عدن';
    items.push({ id: r.id, sku: r.sku, barcode: r.barcode, name: r.name, retail_price: num(r.retail_price), price_currency: r.price_currency, warranty_days: num(r.warranty_days), branches, total_qty: total, prices_all, rates: cfg.rates, base_currency: cfg.baseCurrency, whatsapp_text: text, whatsapp_url: 'https://wa.me/?text=' + encodeURIComponent(text) });
  }
  return { query: q, scope_branch_id: branchId || 'ALL', count: items.length, items };
}

async function listRepairTemplates() {
  const rows = await db.all('SELECT * FROM repair_service_templates WHERE active=1 ORDER BY sort_order ASC, name ASC');
  return rows.map((r) => ({ ...r, default_price: num(r.default_price), estimated_hours: num(r.estimated_hours) }));
}
function cleanTemplate(body, cur = {}) {
  const b = body || {};
  const name = String(b.name !== undefined ? b.name : cur.name || '').trim();
  if (!name) throw httpError(400, 'اسم القالب مطلوب');
  const serviceType = ['hardware', 'software', 'both'].includes(b.service_type) ? b.service_type : (cur.service_type || 'hardware');
  return {
    name: name.slice(0, 120), service_type: serviceType,
    reported_issue: String(b.reported_issue !== undefined ? b.reported_issue : cur.reported_issue || '').trim().slice(0, 500),
    diagnosis_notes: String(b.diagnosis_notes !== undefined ? b.diagnosis_notes : cur.diagnosis_notes || '').trim().slice(0, 500),
    default_price: Math.max(0, num(b.default_price !== undefined ? b.default_price : cur.default_price)),
    currency: ['SAR', 'YER', 'USD'].includes(b.currency) ? b.currency : (cur.currency || 'SAR'),
    estimated_hours: Math.max(0, num(b.estimated_hours !== undefined ? b.estimated_hours : cur.estimated_hours)),
    sort_order: Math.trunc(num(b.sort_order !== undefined ? b.sort_order : cur.sort_order)),
  };
}
async function createRepairTemplate(body, actor) {
  const t = cleanTemplate(body); const id = uid(); const now = nowIso();
  await db.run('INSERT INTO repair_service_templates (id,name,service_type,reported_issue,diagnosis_notes,default_price,currency,estimated_hours,sort_order,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?,?,?)',
    [id, t.name, t.service_type, t.reported_issue, t.diagnosis_notes, t.default_price, t.currency, t.estimated_hours, t.sort_order, actor ? actor.username : '', now, now]);
  return db.get('SELECT * FROM repair_service_templates WHERE id=?', [id]);
}
async function updateRepairTemplate(id, body) {
  const cur = await db.get('SELECT * FROM repair_service_templates WHERE id=?', [id]);
  if (!cur) throw httpError(404, 'القالب غير موجود');
  const t = cleanTemplate(body, cur);
  await db.run('UPDATE repair_service_templates SET name=?,service_type=?,reported_issue=?,diagnosis_notes=?,default_price=?,currency=?,estimated_hours=?,sort_order=?,updated_at=? WHERE id=?',
    [t.name, t.service_type, t.reported_issue, t.diagnosis_notes, t.default_price, t.currency, t.estimated_hours, t.sort_order, nowIso(), id]);
  return db.get('SELECT * FROM repair_service_templates WHERE id=?', [id]);
}
async function deleteRepairTemplate(id) {
  const r = await db.run('UPDATE repair_service_templates SET active=0,updated_at=? WHERE id=? AND active=1', [nowIso(), id]);
  if (!r.changes) throw httpError(404, 'القالب غير موجود');
  return { deleted: true };
}

async function shiftHandover(user, branchId, shiftId) {
  let shift = null;
  if (shiftId) shift = await db.get(`SELECT s.*,b.name AS branch_name FROM pos_shifts s JOIN branches b ON b.id=s.branch_id WHERE s.id=?${branchCond(branchId, 's.branch_id')}`, [shiftId, ...branchArgs(branchId)]);
  if (!shift) shift = await db.get(`SELECT s.*,b.name AS branch_name FROM pos_shifts s JOIN branches b ON b.id=s.branch_id WHERE s.status='open'${branchCond(branchId, 's.branch_id')} ORDER BY s.opened_at DESC LIMIT 1`, branchArgs(branchId));
  if (!shift) shift = await db.get(`SELECT s.*,b.name AS branch_name FROM pos_shifts s JOIN branches b ON b.id=s.branch_id WHERE 1=1${branchCond(branchId, 's.branch_id')} ORDER BY s.opened_at DESC LIMIT 1`, branchArgs(branchId));
  const today = adenDateStr(0);
  const ready = hasPermission(user, 'repairs:read') ? await db.all(
    `SELECT id,ticket_no,customer_name,customer_phone,customer_whatsapp,device_model,due_base,base_currency FROM repair_tickets WHERE status='ready'${branchCond(branchId, 'branch_id')} ORDER BY ready_at ASC, created_at ASC LIMIT 30`, branchArgs(branchId)) : [];
  const dueInst = await db.all(
    `SELECT ip.plan_no,c.name AS customer_name,c.phone AS customer_phone,s.due_date,(s.due_amount_base-s.paid_amount_base) AS due_rem,ip.base_currency FROM installment_schedules s JOIN installment_plans ip ON ip.id=s.plan_id JOIN customers c ON c.id=ip.customer_id WHERE s.status IN ('pending','partial','overdue') AND s.due_date<=?${branchCond(branchId, 'ip.branch_id')} ORDER BY s.due_date ASC LIMIT 30`, [today, ...branchArgs(branchId)]);
  const debts = hasPermission(user, 'accounting:read') ? await db.all(
    `SELECT debt_no,party_name,party_phone,remaining_base,base_currency,due_date FROM debt_accounts WHERE debt_type='receivable' AND status IN ('open','partial') AND remaining_base>0${branchCond(branchId, 'branch_id')} ORDER BY due_date ASC LIMIT 20`, branchArgs(branchId)) : [];
  let sales = { count: 0, total_base: 0, due_base: 0 }; let payments = []; let salesByCurrency = [];
  if (shift) {
    sales = await db.get('SELECT COUNT(*) AS count,COALESCE(SUM(base_total_amount),0) AS total_base,COALESCE(SUM(due_base),0) AS due_base FROM sales_invoices WHERE shift_id=? AND status<>\'voided\'', [shift.id]) || sales;
    salesByCurrency = await db.all('SELECT currency,COUNT(*) AS count,COALESCE(SUM(total_amount),0) AS total,COALESCE(SUM(due_base_amount),0) AS due_base FROM sales_invoices WHERE shift_id=? AND status<>\'voided\' GROUP BY currency ORDER BY currency', [shift.id]);
    payments = await db.all('SELECT payment_method,currency,COALESCE(SUM(amount),0) AS amount,COALESCE(SUM(base_amount),0) AS base_amount,COUNT(*) AS count FROM sales_payments WHERE shift_id=? GROUP BY payment_method,currency ORDER BY payment_method,currency', [shift.id]);
  }
  const lines = [
    'ملخص تسليم وردية — ' + (shift ? shift.branch_name : 'لا وردية'),
    shift ? ('الوردية: ' + shift.shift_no + ' · فتحها ' + (shift.opened_by_name || '') + ' · الحالة: ' + (shift.status === 'open' ? 'مفتوحة' : 'مغلقة')) : 'لا توجد وردية مسجلة',
    'المبيعات: ' + num(sales.count) + ' فاتورة · الإجمالي ' + num(sales.total_base) + ' ' + (shift ? shift.base_currency : 'SAR') + ' · آجل متبقٍ ' + num(sales.due_base),
    ...salesByCurrency.map((x) => 'مبيعات ' + x.currency + ': ' + num(x.count) + ' فاتورة · ' + num(x.total) + ' ' + x.currency),
    'أجهزة جاهزة للتسليم: ' + ready.length,
    ...ready.slice(0, 10).map((r) => '- ' + r.ticket_no + ' ' + r.customer_name + (num(r.due_base) ? ' (متبقٍ ' + r.due_base + ' ' + r.base_currency + ')' : '')),
    'أقساط مستحقة/متأخرة: ' + dueInst.length,
    ...dueInst.slice(0, 10).map((r) => '- ' + r.customer_name + ' ' + num(r.due_rem) + ' ' + r.base_currency + ' (' + r.due_date + ')'),
    'ديون مفتوحة: ' + debts.length,
  ];
  return {
    date: today, shift: shift ? { id: shift.id, shift_no: shift.shift_no, branch_id: shift.branch_id, branch_name: shift.branch_name, status: shift.status, opened_by_name: shift.opened_by_name, opened_at: shift.opened_at, base_currency: shift.base_currency, expected_total_base: num(shift.expected_total_base), variance_base: num(shift.variance_base), notes: shift.notes || '' } : null,
    sales: { count: num(sales.count), total_base: num(sales.total_base), due_base: num(sales.due_base) },
    sales_by_currency: salesByCurrency.map((x) => ({ currency: x.currency, count: num(x.count), total: num(x.total), due_base: num(x.due_base) })),
    payments: payments.map((p) => ({ ...p, amount: num(p.amount), base_amount: num(p.base_amount), count: num(p.count) })),
    ready_repairs: ready, due_installments: dueInst, open_debts: debts,
    summary_text: lines.join('\n'),
  };
}

async function convertAmount(amount, from, to) {
  const cfg = await getCurrencyConfig(db);
  const f = normCurrency(from, cfg.baseCurrency), t = normCurrency(to, cfg.baseCurrency);
  const amt = Math.max(0, Number(amount) || 0);
  return { amount: amt, from: f, to: t, result: convert(amt, f, t, cfg.rates), rates: cfg.rates, base_currency: cfg.baseCurrency,
    all: ['SAR','YER','USD'].map((cur) => ({ currency: cur, amount: convert(amt, f, cur, cfg.rates) })) };
}
module.exports = { normalizeSearchQuery, rankResult, convertAmount, unifiedSearch, myDay, quickPrice, listRepairTemplates, createRepairTemplate, updateRepairTemplate, deleteRepairTemplate, shiftHandover, cleanTemplate };
