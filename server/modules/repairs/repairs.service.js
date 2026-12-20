'use strict';
const db = require('../../db/client');
const {
  REPAIR_SERVICE_TYPES, REPAIR_SERVICE_LABELS, REPAIR_STATUSES, REPAIR_STATUS_LABELS,
  CUSTODY_ITEM_TYPES, CUSTODY_ITEM_LABELS,
} = require('../../config/constants');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { normPhone, normImei, roundMoney } = require('../../shared/validators');
const { ensureBranchStock, recordStockMovement } = require('../inventory/stock.service');
const { appendImeiTimeline } = require('../imei/imei.service');
const { getActiveShift } = require('../shifts/shifts.service');
const { genCode } = require('../pos/pos.service');

const ALLOWED_REPAIR_PAY_METHODS = ['cash', 'kuraimi', 'bank_transfer', 'card', 'wallet'];
const CLOSED_STATUSES = new Set(['delivered', 'abandoned', 'cancelled']);

async function logRepairStatus({ ticketId, fromStatus = '', toStatus, note = '', actor = null }) {
  await db.run(
    'INSERT INTO repair_status_logs (id,ticket_id,from_status,to_status,note,actor_id,actor_name,created_at) VALUES (?,?,?,?,?,?,?,?)',
    [uid(), ticketId, fromStatus, toStatus, String(note || '').slice(0, 400), actor ? actor.id : 'system', actor ? actor.name : 'system', nowIso()]
  );
}

async function recalcTicketTotals(ticketId) {
  const tk = await db.get('SELECT * FROM repair_tickets WHERE id=?', [ticketId]);
  if (!tk) return null;
  const partsRow = await db.get("SELECT COALESCE(SUM(line_total_base), 0) AS s FROM repair_parts_used WHERE ticket_id=? AND status='used'", [ticketId]);
  const payRow = await db.get('SELECT COALESCE(SUM(base_amount), 0) AS s FROM repair_payments WHERE ticket_id=?', [ticketId]);

  const partsTotal = roundMoney(Number(partsRow && partsRow.s) || 0);
  const labor = roundMoney(Number(tk.labor_fee_base) || 0);
  const discount = roundMoney(Math.min(labor + partsTotal, Number(tk.discount_base) || 0));
  const totalBase = roundMoney(Math.max(0, labor + partsTotal - discount));
  const paidBase = roundMoney(Number(payRow && payRow.s) || 0);
  const dueBase = roundMoney(Math.max(0, totalBase - paidBase));

  await db.run(
    'UPDATE repair_tickets SET parts_total_base=?, total_base=?, paid_base=?, due_base=?, updated_at=? WHERE id=?',
    [partsTotal, totalBase, paidBase, dueBase, nowIso(), ticketId]
  );
  return { parts_total_base: partsTotal, total_base: totalBase, paid_base: paidBase, due_base: dueBase };
}

async function getTicketDetails(ticketId) {
  const ticket = await db.get(
    'SELECT rt.*, b.name AS branch_name, b.whatsapp AS branch_whatsapp FROM repair_tickets rt JOIN branches b ON b.id=rt.branch_id WHERE rt.id=?',
    [ticketId]
  );
  if (!ticket) return null;

  const [statusLogs, quotes, partsUsed, custodyItems, payments, abandonmentNotices] = await Promise.all([
    db.all('SELECT * FROM repair_status_logs WHERE ticket_id=? ORDER BY created_at ASC', [ticketId]),
    db.all('SELECT * FROM repair_quotes WHERE ticket_id=? ORDER BY created_at DESC', [ticketId]),
    db.all('SELECT rp.*, p.sku, p.name AS product_name FROM repair_parts_used rp JOIN products p ON p.id=rp.product_id WHERE rp.ticket_id=? ORDER BY rp.created_at ASC', [ticketId]),
    db.all('SELECT * FROM repair_custody_items WHERE ticket_id=? ORDER BY created_at ASC', [ticketId]),
    db.all('SELECT * FROM repair_payments WHERE ticket_id=? ORDER BY created_at ASC', [ticketId]),
    db.all('SELECT * FROM repair_abandonment_notices WHERE ticket_id=? ORDER BY sent_at ASC', [ticketId]),
  ]);

  const heldCustodyCount = custodyItems.filter((c) => c.status === 'held').length;
  return {
    ticket: {
      ...ticket,
      fx_rate_at_txn: Number(ticket.fx_rate_at_txn),
      labor_fee_base: Number(ticket.labor_fee_base),
      parts_total_base: Number(ticket.parts_total_base),
      discount_base: Number(ticket.discount_base),
      total_base: Number(ticket.total_base),
      paid_base: Number(ticket.paid_base),
      due_base: Number(ticket.due_base),
      service_type_label: REPAIR_SERVICE_LABELS[ticket.service_type] || ticket.service_type,
      status_label: REPAIR_STATUS_LABELS[ticket.status] || ticket.status,
      ownership_proof: Boolean(ticket.ownership_proof),
      customer_consent: Boolean(ticket.customer_consent),
      data_loss_ack: Boolean(ticket.data_loss_ack),
      held_custody_count: heldCustodyCount,
    },
    status_logs: statusLogs,
    quotes: quotes.map((q) => ({
      ...q, labor_fee: Number(q.labor_fee), parts_estimate: Number(q.parts_estimate),
      total_amount: Number(q.total_amount), base_total_amount: Number(q.base_total_amount),
      fx_rate_at_txn: Number(q.fx_rate_at_txn),
    })),
    parts_used: partsUsed.map((p) => ({
      ...p, qty: Number(p.qty), unit_cost_base: Number(p.unit_cost_base),
      unit_price_base: Number(p.unit_price_base), line_total_base: Number(p.line_total_base),
    })),
    custody_items: custodyItems.map((c) => ({ ...c, qty: Number(c.qty), item_type_label: CUSTODY_ITEM_LABELS[c.item_type] || c.item_type })),
    payments: payments.map((p) => ({ ...p, amount: Number(p.amount), fx_rate_at_txn: Number(p.fx_rate_at_txn), base_amount: Number(p.base_amount) })),
    abandonment_notices: abandonmentNotices,
  };
}

async function createRepairTicket({ branchId, body, actor }) {
  const b = body || {};
  const branch = await db.get('SELECT * FROM branches WHERE id=? AND active=1', [branchId]);
  if (!branch) throw httpError(404, 'الفرع غير موجود أو غير نشط');
  if (Number(branch.supports_repair) !== 1) {
    throw httpError(400, `فرع (${branch.name}) مخصص للتجارة ولا يدعم استقبال تذاكر الصيانة والبرمجة`);
  }

  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef) {
    const dup = await db.get('SELECT id, ticket_no FROM repair_tickets WHERE source_ref=?', [sourceRef]);
    if (dup) throw httpError(409, `تم إنشاء تذكرة الصيانة بهذا المرجع مسبقاً (${dup.ticket_no})`);
  }

  const serviceType = String(b.service_type || 'hardware').trim();
  if (!REPAIR_SERVICE_TYPES.includes(serviceType)) throw httpError(400, 'نوع الخدمة يجب أن يكون hardware أو software أو both');

  const reportedIssue = String(b.reported_issue || '').trim().slice(0, 500);
  if (!reportedIssue) throw httpError(400, 'أدخل وصف العطل أو خدمة البرمجة المطلوبة');
  const ownershipProof = b.ownership_proof ? 1 : 0;
  const customerConsent = b.customer_consent ? 1 : 0;
  const backupChoice = ['backup', 'no_backup'].includes(String(b.backup_choice || '').trim()) ? String(b.backup_choice).trim() : '';
  const dataLossAck = b.data_loss_ack ? 1 : 0;
  if ((serviceType === 'software' || serviceType === 'both') && !(ownershipProof && customerConsent && backupChoice && dataLossAck)) {
    throw httpError(400, 'خدمات البرمجة والسوفتوير تتطلب إثبات ملكية وموافقة العميل وخيار النسخ الاحتياطي وإقرار مخاطر فقد البيانات');
  }

  let customer = null;
  if (b.customer_id) {
    customer = await db.get('SELECT * FROM customers WHERE id=? AND active=1', [String(b.customer_id).trim()]);
    if (!customer) throw httpError(404, 'العميل غير موجود');
    if (customer.branch_id !== branchId) throw httpError(403, 'هذا العميل يتبع فرعاً آخر خارج نطاقك');
  }

  const customerName = String(b.customer_name || (customer && customer.name) || '').trim().slice(0, 120);
  if (!customerName) throw httpError(400, 'أدخل اسم العميل أو اختر عميلاً مسجلاً');
  const customerPhone = normPhone(b.customer_phone || (customer && customer.phone) || '');
  const customerWhatsapp = normPhone(b.customer_whatsapp || b.customer_phone || (customer && (customer.whatsapp || customer.phone)) || '');

  // Optional technician assignment (must belong to same branch or super_admin)
  let techId = null, techName = '';
  if (b.assigned_tech_id) {
    const tech = await db.get('SELECT id, name, branch_id, role FROM users WHERE id=? AND active=1', [String(b.assigned_tech_id).trim()]);
    if (!tech) throw httpError(404, 'الفني المختار غير موجود');
    if (tech.role !== 'super_admin' && tech.branch_id !== branchId) throw httpError(403, 'الفني المختار يتبع فرعاً آخر');
    techId = tech.id;
    techName = tech.name;
  } else if (actor.role === 'technician') {
    techId = actor.id;
    techName = actor.name;
  }

  // Optional store IMEI & warranty linkage
  const rawImei = String(b.imei_or_serial || '').trim();
  let imeiUnit = null;
  if (b.imei_unit_id || rawImei) {
    const clean = normImei(rawImei);
    imeiUnit = b.imei_unit_id
      ? await db.get('SELECT * FROM imei_units WHERE id=?', [String(b.imei_unit_id).trim()])
      : await db.get('SELECT * FROM imei_units WHERE imei1=? OR imei2=? OR serial_no=?', [clean, clean, rawImei.toUpperCase()]);
    if (imeiUnit && imeiUnit.branch_id !== branchId) imeiUnit = null; // Customer external device or different branch
  }

  let warrantyId = null;
  if (b.warranty_id) {
    const w = await db.get('SELECT id, branch_id FROM warranties WHERE id=?', [String(b.warranty_id).trim()]);
    if (!w) throw httpError(404, 'شهادة الضمان غير موجودة');
    if (w.branch_id !== branchId) throw httpError(403, 'شهادة الضمان تتبع فرعاً آخر');
    warrantyId = w.id;
  }

  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || cfg.baseCurrency, cfg.baseCurrency);
  const fxRate = rateBetween(currency, cfg.baseCurrency, cfg.rates);
  const laborBase = roundMoney(Math.max(0, Number(b.labor_fee) || 0) * fxRate);
  const priority = b.priority === 'urgent' ? 'urgent' : 'normal';

  const id = uid(), ticketNo = genCode(serviceType === 'software' ? 'PRG' : 'REP'), t = nowIso();
  await db.run(
    `INSERT INTO repair_tickets (
      id,ticket_no,branch_id,customer_id,customer_name,customer_phone,customer_whatsapp,source_ref,
      service_type,programming_service,priority,status,device_brand,device_model,device_color,
      imei_or_serial,imei_unit_id,warranty_id,passcode_or_pattern,ownership_proof,customer_consent,backup_choice,data_loss_ack,intake_condition_notes,
      reported_issue,diagnosis_notes,assigned_tech_id,assigned_tech_name,
      currency,fx_rate_at_txn,base_currency,labor_fee_base,parts_total_base,discount_base,
      total_base,paid_base,due_base,repair_warranty_days,estimated_ready_at,ready_at,delivered_at,
      abandoned_at,abandonment_disposition,reminder_count,last_reminder_at,received_by,received_by_name,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,'received',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,?,0,?,?,?,'','','','',0,'',?,?,?,?)`,
    [
      id, ticketNo, branchId, customer ? customer.id : null, customerName, customerPhone, customerWhatsapp, sourceRef,
      serviceType, String(b.programming_service || '').trim().slice(0, 120), priority,
      String(b.device_brand || '').trim().slice(0, 80), String(b.device_model || '').trim().slice(0, 100),
      String(b.device_color || '').trim().slice(0, 60), rawImei.slice(0, 64),
      imeiUnit ? imeiUnit.id : null, warrantyId,
      String(b.passcode_or_pattern || '').trim().slice(0, 80),
      ownershipProof, customerConsent, backupChoice, dataLossAck,
      String(b.intake_condition_notes || '').trim().slice(0, 400),
      reportedIssue, String(b.diagnosis_notes || '').trim().slice(0, 500),
      techId, techName, currency, fxRate, cfg.baseCurrency, laborBase, laborBase, laborBase,
      Math.max(0, Math.trunc(Number(b.repair_warranty_days) || 0)),
      String(b.estimated_ready_at || '').trim().slice(0, 40),
      actor.id, actor.name, t, t,
    ]
  );

  await logRepairStatus({ ticketId: id, toStatus: 'received', note: `استلام جهاز (${REPAIR_SERVICE_LABELS[serviceType]}) — ${reportedIssue}`, actor });

  if (imeiUnit) {
    const prevSt = imeiUnit.status;
    await db.run("UPDATE imei_units SET status='in_repair', updated_at=? WHERE id=?", [t, imeiUnit.id]);
    await appendImeiTimeline({
      imeiUnitId: imeiUnit.id, eventType: 'repair_in', fromBranchId: branchId, toBranchId: branchId,
      fromStatus: prevSt, toStatus: 'in_repair', referenceType: 'repair_ticket', referenceId: id,
      note: `دخول صيانة/برمجة — تذكرة ${ticketNo}`, actor,
    });
  }

  // Register custody items left with the device (SIM, SD, Case, Charger...)
  const custodyIn = Array.isArray(b.custody_items) ? b.custody_items : [];
  for (const c of custodyIn) {
    await addCustodyItem({ ticketId: id, branchId, body: c, actor });
  }

  // Optional initial deposit
  if (b.deposit && Number(b.deposit.amount) > 0) {
    await collectRepairPayment({ ticketId: id, body: { ...b.deposit, payment_kind: 'deposit' }, actor });
  }

  await recalcTicketTotals(id);
  return getTicketDetails(id);
}

async function addCustodyItem({ ticketId, branchId, body, actor }) {
  const c = body || {};
  const itemType = String(c.item_type || 'other').trim();
  if (!CUSTODY_ITEM_TYPES.includes(itemType)) throw httpError(400, `نوع الأمانة غير صالح (${itemType})`);
  const qty = Math.max(1, Math.trunc(Number(c.qty) || 1));
  const id = uid(), t = nowIso();
  await db.run(
    "INSERT INTO repair_custody_items (id,ticket_id,branch_id,item_type,description,qty,condition_notes,status,received_by,returned_by,returned_at,created_at) VALUES (?,?,?,?,?,?,?,'held',?,'','',?)",
    [id, ticketId, branchId, itemType, String(c.description || CUSTODY_ITEM_LABELS[itemType] || '').trim().slice(0, 200), qty, String(c.condition_notes || '').trim().slice(0, 200), actor.id, t]
  );
  return db.get('SELECT * FROM repair_custody_items WHERE id=?', [id]);
}

async function updateCustodyItemStatus({ ticketId, custodyId, status, actor }) {
  const cur = await db.get('SELECT * FROM repair_custody_items WHERE id=? AND ticket_id=?', [custodyId, ticketId]);
  if (!cur) throw httpError(404, 'الأمانة غير موجودة في هذه التذكرة');
  if (!['held', 'returned', 'lost'].includes(status)) throw httpError(400, 'حالة الأمانة يجب أن تكون held أو returned أو lost');
  const t = nowIso();
  await db.run(
    'UPDATE repair_custody_items SET status=?, returned_by=?, returned_at=? WHERE id=?',
    [status, status === 'returned' ? actor.id : cur.returned_by, status === 'returned' ? t : cur.returned_at, cur.id]
  );
  return db.get('SELECT * FROM repair_custody_items WHERE id=?', [cur.id]);
}

async function issueSparePart({ ticketId, body, actor }) {
  const tk = await db.get('SELECT * FROM repair_tickets WHERE id=?', [ticketId]);
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');
  if (CLOSED_STATUSES.has(tk.status)) throw httpError(400, 'لا يمكن صرف قطع غيار لتذكرة مغلقة');

  const b = body || {};
  const prod = await db.get('SELECT * FROM products WHERE id=? AND active=1', [String(b.product_id || '').trim()]);
  if (!prod) throw httpError(404, 'قطعة الغيار غير موجودة في الكتالوج');
  if (Number(prod.is_serialized) === 1) throw httpError(400, 'قطع الغيار المصروفة للصيانة يجب أن تكون أصنافاً غير مسلسلة بالـ IMEI');

  const qty = Math.trunc(Number(b.qty) || 1);
  if (!Number.isFinite(qty) || qty <= 0) throw httpError(400, 'الكمية يجب أن تكون موجبة');

  const stock = await ensureBranchStock(tk.branch_id, prod.id);
  if (Number(stock.qty_on_hand) < qty) {
    throw httpError(400, `الرصيد المتاح لقطعة الغيار (${prod.name}) هو ${stock.qty_on_hand} فقط — المطلوب ${qty}`);
  }

  const cfg = await getCurrencyConfig(db);
  const unitCostBase = Number(stock.avg_cost_base) || roundMoney((Number(prod.cost_price) || 0) * rateBetween(prod.price_currency, cfg.baseCurrency, cfg.rates));
  const defaultPriceBase = roundMoney((Number(prod.retail_price) || 0) * rateBetween(prod.price_currency, cfg.baseCurrency, cfg.rates));
  const unitPriceBase = b.unit_price !== undefined
    ? roundMoney(Math.max(0, Number(b.unit_price)) * rateBetween(normCurrency(b.currency || tk.base_currency, tk.base_currency), tk.base_currency, cfg.rates))
    : defaultPriceBase;
  const lineTotalBase = roundMoney(unitPriceBase * qty);

  const partUsageId = uid(), t = nowIso();
  await recordStockMovement({
    branchId: tk.branch_id, productId: prod.id, movementType: 'adjustment_out', qtyDelta: -qty,
    unitCost: unitCostBase, currency: cfg.baseCurrency, fxRate: 1, baseCurrency: cfg.baseCurrency, baseUnitCost: unitCostBase,
    sourceRef: `repair_part_out:${partUsageId}`, referenceType: 'repair_ticket', referenceId: tk.id,
    notes: `صرف قطعة غيار (${prod.name}) لتذكرة الصيانة ${tk.ticket_no}`, actor,
  });

  await db.run(
    "INSERT INTO repair_parts_used (id,ticket_id,branch_id,product_id,qty,unit_cost_base,unit_price_base,line_total_base,status,notes,issued_by,returned_by,returned_at,created_at) VALUES (?,?,?,?,?,?,?,?,'used',?,?,'','',?)",
    [partUsageId, tk.id, tk.branch_id, prod.id, qty, unitCostBase, unitPriceBase, lineTotalBase, String(b.notes || '').trim().slice(0, 300), actor.id, t]
  );

  await recalcTicketTotals(tk.id);
  return getTicketDetails(tk.id);
}

async function returnSparePart({ ticketId, partUsageId, actor }) {
  const tk = await db.get('SELECT * FROM repair_tickets WHERE id=?', [ticketId]);
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');
  const pu = await db.get('SELECT * FROM repair_parts_used WHERE id=? AND ticket_id=?', [partUsageId, ticketId]);
  if (!pu) throw httpError(404, 'سجل قطعة الغيار غير موجود');
  if (pu.status !== 'used') throw httpError(400, 'تمت إعادة هذه القطعة للمخزن مسبقاً');

  const cfg = await getCurrencyConfig(db);
  const t = nowIso();
  await recordStockMovement({
    branchId: tk.branch_id, productId: pu.product_id, movementType: 'adjustment_in', qtyDelta: Number(pu.qty),
    unitCost: Number(pu.unit_cost_base) || 0, currency: cfg.baseCurrency, fxRate: 1, baseCurrency: cfg.baseCurrency, baseUnitCost: Number(pu.unit_cost_base) || 0,
    sourceRef: `repair_part_ret:${pu.id}`, referenceType: 'repair_ticket', referenceId: tk.id,
    notes: `إعادة قطعة غيار غير مستخدمة من تذكرة ${tk.ticket_no}`, actor,
  });

  await db.run("UPDATE repair_parts_used SET status='returned', returned_by=?, returned_at=? WHERE id=?", [actor.id, t, pu.id]);
  await recalcTicketTotals(tk.id);
  return getTicketDetails(tk.id);
}

async function collectRepairPayment({ ticketId, body, actor }) {
  const tk = await db.get('SELECT * FROM repair_tickets WHERE id=?', [ticketId]);
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');

  const b = body || {};
  const sourceRef = String(b.source_ref || '').trim();
  if (sourceRef && await db.get('SELECT id FROM repair_payments WHERE source_ref=?', [sourceRef])) {
    throw httpError(409, 'تم تسجيل دفعة الصيانة بهذا المرجع مسبقاً (منع ازدواج القيد)');
  }

  const method = String(b.payment_method || 'cash').trim();
  if (!ALLOWED_REPAIR_PAY_METHODS.includes(method)) throw httpError(400, 'وسيلة الدفع غير صالحة');

  const kind = ['deposit', 'partial', 'final'].includes(String(b.payment_kind || 'final')) ? String(b.payment_kind || 'final') : 'final';
  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || tk.base_currency || cfg.baseCurrency, cfg.baseCurrency);
  const amount = roundMoney(Number(b.amount));
  if (!Number.isFinite(amount) || amount <= 0) throw httpError(400, 'مبلغ الدفعة يجب أن يكون موجباً');

  const fxRate = rateBetween(currency, tk.base_currency, cfg.rates);
  const baseAmount = roundMoney(amount * fxRate);

  let shiftId = b.shift_id || null;
  if (!shiftId) {
    const activeShift = await getActiveShift(tk.branch_id);
    if (activeShift) shiftId = activeShift.id;
  }

  const payId = uid(), t = nowIso();
  await db.run(
    `INSERT INTO repair_payments (
      id,ticket_id,branch_id,shift_id,source_ref,payment_kind,payment_method,
      currency,amount,fx_rate_at_txn,base_currency,base_amount,reference_no,notes,received_by,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      payId, tk.id, tk.branch_id, shiftId, sourceRef, kind, method,
      currency, amount, fxRate, tk.base_currency, baseAmount,
      String(b.reference_no || '').trim().slice(0, 80), String(b.notes || '').trim().slice(0, 300),
      actor.id, t,
    ]
  );

  await recalcTicketTotals(tk.id);
  return { payment_id: payId, base_amount: baseAmount, ...(await getTicketDetails(tk.id)) };
}

async function updateRepairTicket({ ticketId, body, actor, canApprove }) {
  const cur = await db.get('SELECT * FROM repair_tickets WHERE id=?', [ticketId]);
  if (!cur) throw httpError(404, 'تذكرة الصيانة غير موجودة');

  const b = body || {};
  const nextStatus = b.status !== undefined ? String(b.status).trim() : cur.status;
  if (!REPAIR_STATUSES.includes(nextStatus)) throw httpError(400, 'حالة التذكرة غير صالحة');
  if (nextStatus === 'abandoned' && !canApprove) throw httpError(403, 'تحويل جهاز إلى مهجور يتطلب صلاحية (repairs:approve)');

  const cfg = await getCurrencyConfig(db);
  let laborBase = Number(cur.labor_fee_base) || 0;
  if (b.labor_fee !== undefined) {
    const c = normCurrency(b.currency || cur.base_currency, cur.base_currency);
    laborBase = roundMoney(Math.max(0, Number(b.labor_fee) || 0) * rateBetween(c, cur.base_currency, cfg.rates));
  }
  let discountBase = Number(cur.discount_base) || 0;
  if (b.discount_base !== undefined) discountBase = roundMoney(Math.max(0, Number(b.discount_base) || 0));

  let techId = cur.assigned_tech_id, techName = cur.assigned_tech_name;
  if (b.assigned_tech_id !== undefined) {
    if (!b.assigned_tech_id) { techId = null; techName = ''; }
    else {
      const tech = await db.get('SELECT id, name, branch_id, role FROM users WHERE id=? AND active=1', [String(b.assigned_tech_id).trim()]);
      if (!tech) throw httpError(404, 'الفني غير موجود');
      if (tech.role !== 'super_admin' && tech.branch_id !== cur.branch_id) throw httpError(403, 'الفني يتبع فرعاً آخر');
      techId = tech.id; techName = tech.name;
    }
  }

  const t = nowIso();
  const readyAt = (nextStatus === 'ready' && !cur.ready_at) ? t : (b.ready_at !== undefined ? String(b.ready_at) : cur.ready_at);
  let deliveredAt = cur.delivered_at;

  // Save updated labor/discount first so recalc reflects accurate due_base
  await db.run(
    `UPDATE repair_tickets SET
      diagnosis_notes=?, programming_service=?, assigned_tech_id=?, assigned_tech_name=?,
      labor_fee_base=?, discount_base=?, repair_warranty_days=?, estimated_ready_at=?, ready_at=?, updated_at=?
     WHERE id=?`,
    [
      b.diagnosis_notes !== undefined ? String(b.diagnosis_notes).trim().slice(0, 500) : cur.diagnosis_notes,
      b.programming_service !== undefined ? String(b.programming_service).trim().slice(0, 120) : cur.programming_service,
      techId, techName, laborBase, discountBase,
      b.repair_warranty_days !== undefined ? Math.max(0, Math.trunc(Number(b.repair_warranty_days) || 0)) : cur.repair_warranty_days,
      b.estimated_ready_at !== undefined ? String(b.estimated_ready_at).trim().slice(0, 40) : cur.estimated_ready_at,
      readyAt, t, cur.id,
    ]
  );

  const totals = await recalcTicketTotals(cur.id);

  if (nextStatus === 'delivered' && cur.status !== 'delivered') {
    if (totals.due_base > 0.01) {
      if (!b.allow_credit_delivery) {
        throw httpError(400, `لا يمكن تسليم الجهاز قبل سداد المتبقي (${totals.due_base} ${cur.base_currency}) — أو تمرير allow_credit_delivery بموافقة المشرف`);
      }
      if (!canApprove) throw httpError(403, 'التسليم بالآجل يتطلب صلاحية (repairs:approve)');
      if (cur.customer_id) {
        const cust = await db.get('SELECT balance_base FROM customers WHERE id=?', [cur.customer_id]);
        if (cust) await db.run('UPDATE customers SET balance_base=?, updated_at=? WHERE id=?', [roundMoney((Number(cust.balance_base) || 0) + totals.due_base), t, cur.customer_id]);
      }
    }
    if (b.return_all_custody) {
      await db.run("UPDATE repair_custody_items SET status='returned', returned_by=?, returned_at=? WHERE ticket_id=? AND status='held'", [actor.id, t, cur.id]);
    }
    deliveredAt = t;

    if (cur.imei_unit_id) {
      const unit = await db.get('SELECT * FROM imei_units WHERE id=?', [cur.imei_unit_id]);
      if (unit && unit.status === 'in_repair') {
        const restoreStatus = unit.sold_at ? 'sold' : 'in_stock';
        await db.run('UPDATE imei_units SET status=?, updated_at=? WHERE id=?', [restoreStatus, t, unit.id]);
        await appendImeiTimeline({
          imeiUnitId: unit.id, eventType: 'repair_out', fromBranchId: cur.branch_id, toBranchId: cur.branch_id,
          fromStatus: 'in_repair', toStatus: restoreStatus, referenceType: 'repair_ticket', referenceId: cur.id,
          note: `خروج وتسليم من الصيانة — تذكرة ${cur.ticket_no}`, actor,
        });
      }
    }
  }

  await db.run('UPDATE repair_tickets SET status=?, delivered_at=?, updated_at=? WHERE id=?', [nextStatus, deliveredAt, t, cur.id]);

  if (nextStatus !== cur.status) {
    await logRepairStatus({
      ticketId: cur.id, fromStatus: cur.status, toStatus: nextStatus,
      note: b.status_note || `تغيير الحالة إلى ${REPAIR_STATUS_LABELS[nextStatus] || nextStatus}`, actor,
    });
  }

  return getTicketDetails(cur.id);
}

module.exports = {
  logRepairStatus, recalcTicketTotals, getTicketDetails, createRepairTicket,
  addCustodyItem, updateCustodyItemStatus, issueSparePart, returnSparePart,
  collectRepairPayment, updateRepairTicket,
};
