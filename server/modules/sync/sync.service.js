'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { normPhone, roundMoney, isValidCondition, isValidProductType } = require('../../shared/validators');
const { hasPermission, canViewCostPrice } = require('../../middleware/rbac');
const { genCode, checkoutSale } = require('../pos/pos.service');
const { createRepairTicket, updateRepairTicket } = require('../repairs/repairs.service');
const { createExpense, createDebtAccount, payDebtAccount } = require('../accounting/expenses-debts.service');
const { payInstallment } = require('../installments/installments.service');
const { processReturnOrExchange } = require('../returns/returns.service');
const { scanStocktakeCode } = require('../stocktakes/stocktakes.service');

async function pullBranchDelta({ branchId, since = '', cursor = '', limit = 400, actor = null }) {
  const sinceIso = String(cursor || since || '').trim(), pageLim = Math.max(50, Math.min(800, parseInt(limit, 10) || 400));
  const dtCond = sinceIso ? 'AND updated_at > ?' : '', dtParam = sinceIso ? [sinceIso] : [], showCost = actor ? canViewCostPrice(actor) : true;
  const [cfg, branches, categories, productsRaw, stockRaw, imeisRaw, customers, suppliers, sales, heldCarts, warranties, installments, repairs, expenses, debts, activeShift, openConflicts] = await Promise.all([
    getCurrencyConfig(db),
    actor && actor.is_super_admin ? db.all('SELECT id,code,name,city,address,phones,whatsapp,hours,supports_repair,supports_wholesale,active,updated_at FROM branches WHERE active=1 ORDER BY code ASC') : db.all('SELECT id,code,name,city,address,phones,whatsapp,hours,supports_repair,supports_wholesale,active,updated_at FROM branches WHERE id=?', [branchId]),
    db.all('SELECT id,code,name,product_type,sort_order,active,updated_at FROM categories WHERE active=1 ORDER BY sort_order ASC'),
    db.all(`SELECT id,category_id,sku,barcode,name,product_type,is_serialized,brand,model,storage,ram,color,default_condition,price_currency,cost_price,retail_price,wholesale_price,warranty_days,active,updated_at FROM products WHERE active=1 ${dtCond} ORDER BY updated_at ASC LIMIT ${pageLim}`, dtParam),
    db.all(`SELECT branch_id,product_id,qty_on_hand,qty_reserved,qty_in_transit,reorder_level,avg_cost_base,base_currency,updated_at FROM branch_stock WHERE branch_id=? ${dtCond} ORDER BY updated_at ASC LIMIT ${pageLim}`, [branchId, ...dtParam]),
    db.all(`SELECT id,product_id,branch_id,imei1,imei2,serial_no,condition,battery_health_pct,status,cost_currency,cost_amount,base_currency,base_cost_amount,warranty_days,updated_at FROM imei_units WHERE branch_id=? ${dtCond} ORDER BY updated_at ASC LIMIT ${pageLim}`, [branchId, ...dtParam]),
    db.all(`SELECT id,branch_id,code,name,phone,whatsapp,address,credit_limit_base,balance_base,active,updated_at FROM customers WHERE branch_id=? ${dtCond} ORDER BY updated_at ASC LIMIT ${pageLim}`, [branchId, ...dtParam]),
    db.all('SELECT id,code,name,contact_person,phone,city,default_currency,balance_base,active,updated_at FROM suppliers WHERE active=1 LIMIT 300'),
    db.all(`SELECT id,invoice_no,branch_id,sale_type,status,customer_id,customer_name,customer_phone,currency,total_amount,base_currency,base_total_amount,paid_base_amount,due_base_amount,payment_status,created_at,updated_at FROM sales_invoices WHERE branch_id=? ${dtCond} ORDER BY updated_at ASC LIMIT ${pageLim}`, [branchId, ...dtParam]),
    db.all("SELECT id,hold_no,branch_id,customer_id,customer_name,currency,discount_pct,items_json,notes,status,created_at,updated_at FROM held_carts WHERE branch_id=? AND status='held' ORDER BY created_at DESC LIMIT 50", [branchId]),
    db.all(`SELECT w.id,w.warranty_no,w.verification_code,w.branch_id,w.sale_id,w.product_id,p.name AS product_name,w.customer_name,w.imei1,w.warranty_days,w.start_date,w.end_date,w.status,w.updated_at FROM warranties w JOIN products p ON p.id=w.product_id WHERE w.branch_id=? ${sinceIso ? 'AND w.updated_at > ?' : ''} ORDER BY w.updated_at ASC LIMIT ${pageLim}`, [branchId, ...dtParam]),
    db.all(`SELECT id,plan_no,sale_id,branch_id,customer_id,base_currency,principal_base,remaining_base,installment_count,status,next_due_date,updated_at FROM installment_plans WHERE branch_id=? ${dtCond} ORDER BY updated_at ASC LIMIT ${pageLim}`, [branchId, ...dtParam]),
    db.all(`SELECT id,ticket_no,branch_id,customer_id,customer_name,customer_phone,service_type,status,device_brand,device_model,reported_issue,base_currency,labor_fee_base,parts_total_base,total_base,paid_base,due_base,created_at,updated_at FROM repair_tickets WHERE branch_id=? ${dtCond} ORDER BY updated_at ASC LIMIT ${pageLim}`, [branchId, ...dtParam]),
    db.all(`SELECT id,expense_no,branch_id,category,currency,amount,base_currency,base_amount,description,status,created_at,updated_at FROM expenses WHERE branch_id=? ${dtCond} ORDER BY updated_at ASC LIMIT ${pageLim}`, [branchId, ...dtParam]),
    db.all(`SELECT id,debt_no,branch_id,debt_type,party_name,party_phone,currency,original_amount,base_currency,remaining_base,status,notes,created_at,updated_at FROM debt_accounts WHERE branch_id=? ${dtCond} ORDER BY updated_at ASC LIMIT ${pageLim}`, [branchId, ...dtParam]),
    db.get("SELECT id,shift_no,branch_id,status,opened_by_name,opening_total_base,base_currency,opened_at FROM pos_shifts WHERE branch_id=? AND status='open' ORDER BY opened_at DESC LIMIT 1", [branchId]),
    db.all("SELECT id,conflict_no,op_type,entity_type,entity_id,reason,status,created_at FROM sync_conflicts WHERE branch_id=? AND status='open' ORDER BY created_at DESC LIMIT 50", [branchId]),
  ]);
  const products = productsRaw.map((p) => ({ ...p, is_serialized: Boolean(p.is_serialized), cost_price: showCost ? (Number(p.cost_price) || 0) : null, retail_price: Number(p.retail_price) || 0 }));
  const branch_stock = stockRaw.map((s) => ({ ...s, key: `${s.branch_id}:${s.product_id}`, qty_on_hand: Number(s.qty_on_hand) || 0, avg_cost_base: showCost ? (Number(s.avg_cost_base) || 0) : null }));
  const imei_units = imeisRaw.map((u) => ({ ...u, cost_amount: showCost ? (Number(u.cost_amount) || 0) : null, base_cost_amount: showCost ? (Number(u.base_cost_amount) || 0) : null }));
  const changedSets = [products, branch_stock, imei_units, customers, sales, repairs, expenses, debts, warranties];
  const totalDeltaRows = changedSets.reduce((a, x) => a + x.length, 0);
  const hasMore = changedSets.some((arr) => arr.length >= pageLim);
  const allUpdated = changedSets.flatMap((a) => a.map((r) => r.updated_at || '')).filter(Boolean).sort();
  return {
    branch_id: branchId, server_time: nowIso(), since: sinceIso || null,
    has_changes: !sinceIso || totalDeltaRows > 0, total_delta_rows: totalDeltaRows, has_more: hasMore,
    next_cursor: allUpdated.length ? allUpdated[allUpdated.length - 1] : nowIso(),
    currency: { base_currency: cfg.baseCurrency, rates: cfg.rates }, active_shift: activeShift || null,
    delta: { branches, categories, products, branch_stock, imei_units, customers, suppliers, sales_invoices: sales, held_carts: heldCarts, warranties, installment_plans: installments, repairs, expenses, debt_accounts: debts },
    open_conflicts_count: openConflicts.length, open_conflicts: openConflicts,
  };
}
async function recordConflict({ batchId, branchId, clientKey, opType, entityType, entityId = '', clientVersion = '', serverVersion = '', clientPayload = {}, serverPayload = {}, reason = '' }) {
  const id = uid(), conflictNo = genCode('CNF'), t = nowIso();
  await db.run("INSERT INTO sync_conflicts (id,conflict_no,batch_id,branch_id,client_key,op_type,entity_type,entity_id,client_version,server_version,client_payload_json,server_payload_json,reason,status,resolution_note,resolved_by,resolved_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'open','','','',?)", [id, conflictNo, batchId, branchId, String(clientKey || ''), String(opType), String(entityType), String(entityId || ''), String(clientVersion || ''), String(serverVersion || ''), JSON.stringify(clientPayload || {}).slice(0, 4000), JSON.stringify(serverPayload || {}).slice(0, 4000), String(reason || 'تعارض مزامنة').slice(0, 400), t]);
  return { conflict_id: id, conflict_no: conflictNo, reason };
}
async function pushOfflineBatch({ branchId, deviceId = '', operations = [], actor }) {
  if (!Array.isArray(operations) || !operations.length) throw httpError(400, 'قائمة العمليات للمزامنة فارغة');
  if (operations.length > 100) throw httpError(400, 'الحد الأقصى للدفعة الواحدة 100 عملية');
  const batchId = uid(), batchNo = genCode('SYN'), t = nowIso();
  await db.run("INSERT INTO offline_sync_batches (id,batch_no,branch_id,user_id,device_id,ops_count,applied_count,duplicate_count,conflict_count,status,created_at) VALUES (?,?,?,?,?,?,0,0,0,'processed',?)", [batchId, batchNo, branchId, actor.id, String(deviceId || '').slice(0, 80), operations.length, t]);
  let applied = 0, duplicates = 0, conflicts = 0; const results = [];
  for (const op of operations) {
    const clientKey = String(op && op.client_key || '').trim(), opType = String(op && op.op_type || '').trim(), payload = (op && op.payload && typeof op.payload === 'object') ? op.payload : {};
    if (!clientKey || !opType) { conflicts++; results.push({ client_key: clientKey, status: 'conflict', ...(await recordConflict({ batchId, branchId, clientKey: clientKey || uid(), opType: opType || 'unknown', entityType: 'sync', clientPayload: op, reason: 'ينقص client_key أو op_type' })) }); continue; }
    const existingIdem = await db.get('SELECT * FROM sync_idempotency WHERE client_key=?', [clientKey]);
    if (existingIdem) { duplicates++; let cached = {}; try { cached = JSON.parse(existingIdem.response_json || '{}'); } catch (e) {} results.push({ client_key: clientKey, status: 'duplicate', entity_type: existingIdem.entity_type, entity_id: existingIdem.entity_id, result: cached }); continue; }
    try {
      let entityType = '', entityId = '', opResult = {};
      if (opType === 'create_sale') { entityType = 'sales_invoice'; const r = await checkoutSale({ branchId, body: { ...payload, source_ref: payload.source_ref || `sync:${clientKey}` }, actor }); entityId = r.invoice.id; opResult = { id: r.invoice.id, invoice_no: r.invoice.invoice_no, base_total_amount: r.invoice.base_total_amount }; }
      else if (opType === 'create_repair') { entityType = 'repair_ticket'; const r = await createRepairTicket({ branchId, body: { ...payload, source_ref: payload.source_ref || `sync:${clientKey}` }, actor }); entityId = r.ticket.id; opResult = { id: r.ticket.id, ticket_no: r.ticket.ticket_no, status: r.ticket.status }; }
      else if (opType === 'update_repair_status') { entityType = 'repair_ticket'; const tk = await db.get('SELECT id, branch_id FROM repair_tickets WHERE id=?', [String(payload.ticket_id || op.entity_id || '')]); if (!tk || tk.branch_id !== branchId) throw httpError(403, 'تذكرة غير موجودة في فرعك'); const r = await updateRepairTicket({ ticketId: tk.id, body: payload, actor, canApprove: hasPermission(actor, 'repairs:approve') }); entityId = tk.id; opResult = { id: tk.id, status: r.ticket.status }; }
      else if (opType === 'pay_installment') { entityType = 'installment_payment'; const pl = await db.get('SELECT id, branch_id FROM installment_plans WHERE id=?', [String(payload.plan_id || '')]); if (!pl || pl.branch_id !== branchId) throw httpError(403, 'خطة غير موجودة في فرعك'); const r = await payInstallment({ planId: pl.id, body: { ...payload, source_ref: payload.source_ref || `sync:${clientKey}` }, actor }); entityId = r.payment_id; opResult = { id: r.payment_id, remaining_base: r.plan.remaining_base }; }
      else if (opType === 'create_return') { entityType = 'sales_return'; if (!hasPermission(actor, 'pos:approve')) throw httpError(403, 'تحتاج صلاحية pos:approve'); const r = await processReturnOrExchange({ branchId, body: payload, actor }); entityId = r.return_record.id; opResult = { id: r.return_record.id, return_no: r.return_record.return_no }; }
      else if (opType === 'stocktake_scan') { entityType = 'stocktake_scan'; const ss = await db.get('SELECT id, branch_id FROM stocktake_sessions WHERE id=?', [String(payload.session_id || '')]); if (!ss || ss.branch_id !== branchId) throw httpError(403, 'جلسة جرد غير موجودة في فرعك'); const r = await scanStocktakeCode({ sessionId: ss.id, code: payload.code, qty: payload.qty, actor }); entityId = ss.id; opResult = r; }
      else if (opType === 'create_debt') { entityType = 'debt_account'; const r = await createDebtAccount({ branchId, body: { ...payload, source_ref: payload.source_ref || `sync:${clientKey}` }, actor }); entityId = r.debt.id; opResult = { id: r.debt.id, debt_no: r.debt.debt_no }; }
      else if (opType === 'pay_debt') { entityType = 'debt_payment'; const cd = await db.get('SELECT id, branch_id FROM debt_accounts WHERE id=?', [String(payload.debt_id || op.entity_id || '')]); if (!cd || cd.branch_id !== branchId) throw httpError(403, 'الدين غير موجود ضمن فرعك'); const r = await payDebtAccount({ debtId: cd.id, body: { ...payload, source_ref: payload.source_ref || `sync:${clientKey}` }, actor }); entityId = r.payment.id; opResult = { id: r.payment.id, remaining_base: r.debt.remaining_base }; }
      else if (opType === 'create_customer') { entityType = 'customer'; const name = String(payload.name || '').trim().slice(0, 140); if (!name) throw httpError(400, 'اسم العميل مطلوب'); const id = uid(), code = String(payload.code || genCode('CUS')).trim().toUpperCase(), now = nowIso(); await db.run('INSERT INTO customers (id,branch_id,code,name,phone,whatsapp,national_id,address,credit_limit_base,balance_base,notes,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,?,1,?,?,?)', [id, branchId, code, name, normPhone(payload.phone), normPhone(payload.whatsapp || payload.phone), String(payload.national_id || '').slice(0, 40), String(payload.address || '').slice(0, 200), roundMoney(Math.max(0, Number(payload.credit_limit_base) || 0)), String(payload.notes || '').slice(0, 300), actor.id, now, now]); entityId = id; opResult = { id, code, name, updated_at: now }; }
      else if (opType === 'update_customer') {
        entityType = 'customer'; const cur = await db.get('SELECT * FROM customers WHERE id=?', [String(payload.id || op.entity_id || '')]); if (!cur || cur.branch_id !== branchId) throw httpError(403, 'العميل غير موجود ضمن فرعك');
        const expVer = String(op.expected_updated_at || payload.expected_updated_at || '').trim();
        if (expVer && cur.updated_at && expVer !== cur.updated_at) { conflicts++; results.push({ client_key: clientKey, status: 'conflict', ...(await recordConflict({ batchId, branchId, clientKey, opType, entityType, entityId: cur.id, clientVersion: expVer, serverVersion: cur.updated_at, clientPayload: payload, serverPayload: cur, reason: 'تعارض إصدار بيانات العميل' })) }); continue; }
        const now = nowIso(); await db.run('UPDATE customers SET name=?, phone=?, whatsapp=?, address=?, notes=?, updated_at=? WHERE id=?', [payload.name !== undefined ? String(payload.name).trim().slice(0, 140) : cur.name, payload.phone !== undefined ? normPhone(payload.phone) : cur.phone, payload.whatsapp !== undefined ? normPhone(payload.whatsapp) : cur.whatsapp, payload.address !== undefined ? String(payload.address).trim().slice(0, 200) : cur.address, payload.notes !== undefined ? String(payload.notes).trim().slice(0, 300) : cur.notes, now, cur.id]); entityId = cur.id; opResult = { id: cur.id, updated_at: now };
      }
      else if (opType === 'create_expense') { entityType = 'expense'; const e = await createExpense({ branchId, body: { ...payload, source_ref: payload.source_ref || `sync:${clientKey}` }, actor, canApprove: hasPermission(actor, 'accounting:approve') }); entityId = e.id; opResult = { id: e.id, expense_no: e.expense_no, status: e.status }; }
      else if (opType === 'create_held_cart') { entityType = 'held_cart'; const items = Array.isArray(payload.items) ? payload.items : []; if (!items.length) throw httpError(400, 'السلة المعلّقة فارغة'); const id = uid(), hn = genCode('HLD'), now = nowIso(); await db.run("INSERT INTO held_carts (id,hold_no,branch_id,shift_id,customer_id,customer_name,currency,discount_pct,items_json,notes,status,held_by,held_by_name,resumed_sale_id,created_at,updated_at) VALUES (?,?,?,NULL,?,?,?,'0',?,?,'held',?,?,'',?,?)", [id, hn, branchId, payload.customer_id || null, String(payload.customer_name || 'عميل نقدي').slice(0, 120), String(payload.currency || 'SAR').toUpperCase(), JSON.stringify(items), String(payload.notes || 'مزامنة أوفلاين').slice(0, 300), actor.id, actor.name, now, now]); entityId = id; opResult = { id, hold_no: hn }; }
      else if (opType === 'create_customer_note') { entityType = 'customer_note'; const cust = await db.get('SELECT id, branch_id FROM customers WHERE id=?', [String(payload.customer_id || '')]); if (!cust || cust.branch_id !== branchId) throw httpError(403, 'العميل غير موجود ضمن فرعك'); const id = uid(), now = nowIso(); await db.run('INSERT INTO customer_notes (id,customer_id,branch_id,channel,note,followup_date,created_by,created_by_name,created_at) VALUES (?,?,?,?,?,?,?,?,?)', [id, cust.id, branchId, 'note', String(payload.note || '').slice(0, 500), String(payload.followup_date || '').slice(0, 20), actor.id, actor.name, now]); entityId = id; opResult = { id }; }
      else if (opType === 'create_product') { entityType = 'product'; if (!hasPermission(actor, 'inventory:create')) throw httpError(403, 'تحتاج صلاحية inventory:create'); const sku = String(payload.sku || '').trim().toUpperCase(), name = String(payload.name || '').trim().slice(0, 180); if (!sku || !name) throw httpError(400, 'ينقص SKU أو الاسم'); if (await db.get('SELECT id FROM products WHERE UPPER(sku)=?', [sku])) throw httpError(409, 'SKU مستخدم مسبقاً'); const id = uid(), now = nowIso(); await db.run("INSERT INTO products (id,category_id,sku,barcode,name,product_type,is_serialized,brand,model,storage,ram,color,network_spec,default_condition,battery_health_pct,specs_json,price_currency,cost_price,retail_price,wholesale_price,min_sell_price,warranty_days,min_stock_alert,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,100,'{}',?,?,?,?,?,?,?,1,?,?,?)", [id, String(payload.category_id || 'accessories'), sku, String(payload.barcode || ''), name, isValidProductType(payload.product_type) ? payload.product_type : 'accessory', payload.is_serialized ? 1 : 0, '', '', '', '', '', '', isValidCondition(payload.default_condition) ? payload.default_condition : 'new_sealed', 'SAR', roundMoney(Math.max(0, Number(payload.cost_price) || 0)), roundMoney(Math.max(0, Number(payload.retail_price) || 0)), 0, 0, Math.max(0, Math.trunc(Number(payload.warranty_days) || 0)), 2, actor.id, now, now]); entityId = id; opResult = { id, sku, name }; }
      else throw httpError(400, `نوع عملية المزامنة غير مدعوم (${opType})`);
      await db.run('INSERT INTO sync_idempotency (client_key,branch_id,entity_type,entity_id,response_json,created_at) VALUES (?,?,?,?,?,?)', [clientKey, branchId, entityType, entityId, JSON.stringify(opResult).slice(0, 4000), nowIso()]);
      applied++; results.push({ client_key: clientKey, status: 'applied', entity_type: entityType, entity_id: entityId, result: opResult });
    } catch (err) { conflicts++; results.push({ client_key: clientKey, status: 'conflict', ...(await recordConflict({ batchId, branchId, clientKey, opType, entityType: opType, entityId: String(payload.id || ''), clientPayload: payload, reason: err && err.message ? err.message : 'فشل العملية' })) }); }
  }
  await db.run('UPDATE offline_sync_batches SET applied_count=?, duplicate_count=?, conflict_count=?, status=? WHERE id=?', [applied, duplicates, conflicts, conflicts > 0 ? 'partial_conflicts' : 'processed', batchId]);
  return { batch: await db.get('SELECT * FROM offline_sync_batches WHERE id=?', [batchId]), summary: { total: operations.length, applied, duplicates, conflicts }, results };
}
async function resolveSyncConflict({ conflictId, strategy, note = '', actor }) {
  const c = await db.get('SELECT * FROM sync_conflicts WHERE id=?', [conflictId]); if (!c) throw httpError(404, 'التعارض غير موجود'); if (c.status !== 'open') throw httpError(400, 'تمت معالجة هذا التعارض مسبقاً');
  if (!['resolved_server', 'resolved_client', 'dismissed'].includes(String(strategy || ''))) throw httpError(400, 'استراتيجية غير صالحة');
  const t = nowIso();
  if (strategy === 'resolved_client' && c.op_type === 'update_customer' && c.entity_id) {
    let payload = {}; try { payload = JSON.parse(c.client_payload_json || '{}'); } catch (e) {}
    const cur = await db.get('SELECT * FROM customers WHERE id=? AND branch_id=?', [c.entity_id, c.branch_id]);
    if (cur) await db.run('UPDATE customers SET name=?, phone=?, whatsapp=?, address=?, notes=?, updated_at=? WHERE id=?', [payload.name !== undefined ? String(payload.name).trim().slice(0, 140) : cur.name, payload.phone !== undefined ? normPhone(payload.phone) : cur.phone, payload.whatsapp !== undefined ? normPhone(payload.whatsapp) : cur.whatsapp, payload.address !== undefined ? String(payload.address).trim().slice(0, 200) : cur.address, payload.notes !== undefined ? String(payload.notes).trim().slice(0, 300) : cur.notes, t, cur.id]);
  }
  await db.run('UPDATE sync_conflicts SET status=?, resolution_note=?, resolved_by=?, resolved_at=? WHERE id=?', [strategy, String(note || '').slice(0, 300), actor.id, t, c.id]);
  return db.get('SELECT * FROM sync_conflicts WHERE id=?', [c.id]);
}
module.exports = { pullBranchDelta, pushOfflineBatch, resolveSyncConflict };
