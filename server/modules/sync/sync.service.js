'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { httpError } = require('../../shared/http');
const { normPhone, roundMoney } = require('../../shared/validators');
const { hasPermission } = require('../../middleware/rbac');
const { genCode } = require('../pos/pos.service');
const { createExpense } = require('../accounting/expenses-debts.service');

async function pullBranchDelta({ branchId, since = '' }) {
  const sinceIso = String(since || '').trim();
  const dtCond = sinceIso ? 'AND updated_at > ?' : '';
  const dtParam = sinceIso ? [sinceIso] : [];

  const [products, stock, customers, activeShift, repairs, openConflicts] = await Promise.all([
    db.all(`SELECT id,category_id,sku,barcode,name,product_type,is_serialized,brand,model,storage,color,default_condition,price_currency,retail_price,warranty_days,active,updated_at FROM products WHERE active=1 ${dtCond} ORDER BY updated_at ASC LIMIT 500`, dtParam),
    db.all(`SELECT branch_id,product_id,qty_on_hand,qty_reserved,qty_in_transit,reorder_level,avg_cost_base,base_currency,updated_at FROM branch_stock WHERE branch_id=? ${dtCond} LIMIT 500`, [branchId, ...dtParam]),
    db.all(`SELECT id,code,name,phone,whatsapp,address,credit_limit_base,balance_base,active,updated_at FROM customers WHERE branch_id=? ${dtCond} LIMIT 500`, [branchId, ...dtParam]),
    db.get("SELECT id,shift_no,status,opened_by_name,opening_total_base,base_currency,opened_at FROM pos_shifts WHERE branch_id=? AND status='open' ORDER BY opened_at DESC LIMIT 1", [branchId]),
    db.all(`SELECT id,ticket_no,customer_name,service_type,status,device_brand,device_model,total_base,due_base,updated_at FROM repair_tickets WHERE branch_id=? ${dtCond} LIMIT 300`, [branchId, ...dtParam]),
    db.all("SELECT id,conflict_no,op_type,entity_type,entity_id,reason,status,created_at FROM sync_conflicts WHERE branch_id=? AND status='open' ORDER BY created_at DESC LIMIT 50", [branchId]),
  ]);

  return {
    branch_id: branchId,
    server_time: nowIso(),
    since: sinceIso || null,
    active_shift: activeShift || null,
    delta: { products, branch_stock: stock, customers, repairs },
    open_conflicts_count: openConflicts.length,
    open_conflicts: openConflicts,
  };
}

async function recordConflict({ batchId, branchId, clientKey, opType, entityType, entityId = '', clientVersion = '', serverVersion = '', clientPayload = {}, serverPayload = {}, reason = '' }) {
  const id = uid(), conflictNo = genCode('CNF'), t = nowIso();
  await db.run(
    "INSERT INTO sync_conflicts (id,conflict_no,batch_id,branch_id,client_key,op_type,entity_type,entity_id,client_version,server_version,client_payload_json,server_payload_json,reason,status,resolution_note,resolved_by,resolved_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'open','','','',?)",
    [
      id, conflictNo, batchId, branchId, String(clientKey || ''), String(opType), String(entityType),
      String(entityId || ''), String(clientVersion || ''), String(serverVersion || ''),
      JSON.stringify(clientPayload || {}).slice(0, 4000), JSON.stringify(serverPayload || {}).slice(0, 4000),
      String(reason || 'تعارض مزامنة').slice(0, 400), t,
    ]
  );
  return { conflict_id: id, conflict_no: conflictNo, reason };
}

async function pushOfflineBatch({ branchId, deviceId = '', operations = [], actor }) {
  if (!Array.isArray(operations) || !operations.length) throw httpError(400, 'قائمة العمليات للمزامنة فارغة');
  if (operations.length > 100) throw httpError(400, 'الحد الأقصى للدفعة الواحدة 100 عملية');

  const batchId = uid(), batchNo = genCode('SYN'), t = nowIso();
  await db.run(
    "INSERT INTO offline_sync_batches (id,batch_no,branch_id,user_id,device_id,ops_count,applied_count,duplicate_count,conflict_count,status,created_at) VALUES (?,?,?,?,?,?,0,0,0,'processed',?)",
    [batchId, batchNo, branchId, actor.id, String(deviceId || '').trim().slice(0, 80), operations.length, t]
  );

  let applied = 0, duplicates = 0, conflicts = 0;
  const results = [];

  for (const op of operations) {
    const clientKey = String(op && op.client_key || '').trim();
    const opType = String(op && op.op_type || '').trim();
    const payload = (op && op.payload && typeof op.payload === 'object') ? op.payload : {};

    if (!clientKey || !opType) {
      conflicts++;
      const c = await recordConflict({ batchId, branchId, clientKey: clientKey || uid(), opType: opType || 'unknown', entityType: 'sync', clientPayload: op, reason: 'ينقص client_key أو op_type في العملية' });
      results.push({ client_key: clientKey, status: 'conflict', ...c });
      continue;
    }

    // 1) Idempotency check
    const existingIdem = await db.get('SELECT * FROM sync_idempotency WHERE client_key=?', [clientKey]);
    if (existingIdem) {
      duplicates++;
      let cached = {};
      try { cached = JSON.parse(existingIdem.response_json || '{}'); } catch (e) {}
      results.push({ client_key: clientKey, status: 'duplicate', entity_type: existingIdem.entity_type, entity_id: existingIdem.entity_id, result: cached });
      continue;
    }

    // 2) Execute supported offline mutation with optimistic concurrency & branch isolation checks
    try {
      let entityType = '', entityId = '', opResult = {};

      if (opType === 'create_customer') {
        entityType = 'customer';
        const name = String(payload.name || '').trim().slice(0, 140);
        if (!name) throw httpError(400, 'اسم العميل مطلوب');
        const id = uid(), code = String(payload.code || genCode('CUS')).trim().toUpperCase(), now = nowIso();
        await db.run(
          'INSERT INTO customers (id,branch_id,code,name,phone,whatsapp,national_id,address,credit_limit_base,balance_base,notes,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,?,1,?,?,?)',
          [id, branchId, code, name, normPhone(payload.phone), normPhone(payload.whatsapp || payload.phone), String(payload.national_id || '').trim().slice(0, 40), String(payload.address || '').trim().slice(0, 200), roundMoney(Math.max(0, Number(payload.credit_limit_base) || 0)), String(payload.notes || '').trim().slice(0, 300), actor.id, now, now]
        );
        entityId = id;
        opResult = { id, code, name, updated_at: now };

      } else if (opType === 'update_customer') {
        entityType = 'customer';
        const custId = String(payload.id || op.entity_id || '').trim();
        const cur = await db.get('SELECT * FROM customers WHERE id=?', [custId]);
        if (!cur) throw httpError(404, 'العميل غير موجود على الخادم');
        if (cur.branch_id !== branchId) throw httpError(403, 'تعارض عزل: العميل يتبع فرعاً آخر');

        const expectedUpdatedAt = String(op.expected_updated_at || payload.expected_updated_at || '').trim();
        if (expectedUpdatedAt && cur.updated_at && expectedUpdatedAt !== cur.updated_at) {
          conflicts++;
          const c = await recordConflict({
            batchId, branchId, clientKey, opType, entityType, entityId: cur.id,
            clientVersion: expectedUpdatedAt, serverVersion: cur.updated_at,
            clientPayload: payload, serverPayload: cur,
            reason: `تعارض إصدار البيانات: تم تعديل العميل على الخادم في (${cur.updated_at}) بعد نسخة الجهاز (${expectedUpdatedAt})`,
          });
          results.push({ client_key: clientKey, status: 'conflict', ...c });
          continue;
        }

        const now = nowIso();
        await db.run(
          'UPDATE customers SET name=?, phone=?, whatsapp=?, address=?, notes=?, updated_at=? WHERE id=?',
          [
            payload.name !== undefined ? String(payload.name).trim().slice(0, 140) : cur.name,
            payload.phone !== undefined ? normPhone(payload.phone) : cur.phone,
            payload.whatsapp !== undefined ? normPhone(payload.whatsapp) : cur.whatsapp,
            payload.address !== undefined ? String(payload.address).trim().slice(0, 200) : cur.address,
            payload.notes !== undefined ? String(payload.notes).trim().slice(0, 300) : cur.notes,
            now, cur.id,
          ]
        );
        entityId = cur.id;
        opResult = { id: cur.id, updated_at: now };

      } else if (opType === 'create_expense') {
        entityType = 'expense';
        const exp = await createExpense({ branchId, body: { ...payload, source_ref: payload.source_ref || `sync:${clientKey}` }, actor, canApprove: hasPermission(actor, 'accounting:approve') });
        entityId = exp.id;
        opResult = { id: exp.id, expense_no: exp.expense_no, status: exp.status, base_amount: exp.base_amount };

      } else if (opType === 'create_held_cart') {
        entityType = 'held_cart';
        const items = Array.isArray(payload.items) ? payload.items : [];
        if (!items.length) throw httpError(400, 'السلة المعلّقة فارغة');
        const id = uid(), holdNo = genCode('HLD'), now = nowIso();
        await db.run(
          "INSERT INTO held_carts (id,hold_no,branch_id,shift_id,customer_id,customer_name,currency,discount_pct,items_json,notes,status,held_by,held_by_name,resumed_sale_id,created_at,updated_at) VALUES (?,?,?,NULL,?,?,?,'0',?,?,'held',?,?,'',?,?)",
          [id, holdNo, branchId, payload.customer_id || null, String(payload.customer_name || 'عميل نقدي').slice(0, 120), String(payload.currency || 'SAR').toUpperCase(), JSON.stringify(items), String(payload.notes || 'مزامنة أوفلاين').slice(0, 300), actor.id, actor.name, now, now]
        );
        entityId = id;
        opResult = { id, hold_no: holdNo };

      } else if (opType === 'create_customer_note') {
        entityType = 'customer_note';
        const cust = await db.get('SELECT id, branch_id FROM customers WHERE id=?', [String(payload.customer_id || '').trim()]);
        if (!cust || cust.branch_id !== branchId) throw httpError(403, 'العميل غير موجود ضمن فرعك');
        const id = uid(), now = nowIso();
        await db.run(
          'INSERT INTO customer_notes (id,customer_id,branch_id,channel,note,followup_date,created_by,created_by_name,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
          [id, cust.id, branchId, 'note', String(payload.note || '').trim().slice(0, 500), String(payload.followup_date || '').slice(0, 20), actor.id, actor.name, now]
        );
        entityId = id;
        opResult = { id };

      } else {
        throw httpError(400, `نوع عملية المزامنة غير مدعوم (${opType})`);
      }

      await db.run(
        'INSERT INTO sync_idempotency (client_key,branch_id,entity_type,entity_id,response_json,created_at) VALUES (?,?,?,?,?,?)',
        [clientKey, branchId, entityType, entityId, JSON.stringify(opResult).slice(0, 4000), nowIso()]
      );
      applied++;
      results.push({ client_key: clientKey, status: 'applied', entity_type: entityType, entity_id: entityId, result: opResult });
    } catch (err) {
      conflicts++;
      const c = await recordConflict({
        batchId, branchId, clientKey, opType, entityType: opType, entityId: String(payload.id || ''),
        clientPayload: payload, reason: err && err.message ? err.message : 'فشل تطبيق عملية المزامنة',
      });
      results.push({ client_key: clientKey, status: 'conflict', ...c });
    }
  }

  const batchStatus = conflicts > 0 ? 'partial_conflicts' : 'processed';
  await db.run(
    'UPDATE offline_sync_batches SET applied_count=?, duplicate_count=?, conflict_count=?, status=? WHERE id=?',
    [applied, duplicates, conflicts, batchStatus, batchId]
  );

  return {
    batch: await db.get('SELECT * FROM offline_sync_batches WHERE id=?', [batchId]),
    summary: { total: operations.length, applied, duplicates, conflicts },
    results,
  };
}

async function resolveSyncConflict({ conflictId, strategy, note = '', actor }) {
  const c = await db.get('SELECT * FROM sync_conflicts WHERE id=?', [conflictId]);
  if (!c) throw httpError(404, 'تعارض المزامنة غير موجود');
  if (c.status !== 'open') throw httpError(400, 'تمت معالجة هذا التعارض مسبقاً');
  const clean = String(strategy || '').trim();
  if (!['resolved_server', 'resolved_client', 'dismissed'].includes(clean)) {
    throw httpError(400, 'استراتيجية الحل يجب أن تكون resolved_server أو resolved_client أو dismissed');
  }

  const t = nowIso();
  if (clean === 'resolved_client' && c.op_type === 'update_customer' && c.entity_id) {
    let payload = {};
    try { payload = JSON.parse(c.client_payload_json || '{}'); } catch (e) {}
    const cur = await db.get('SELECT * FROM customers WHERE id=? AND branch_id=?', [c.entity_id, c.branch_id]);
    if (cur) {
      await db.run(
        'UPDATE customers SET name=?, phone=?, whatsapp=?, address=?, notes=?, updated_at=? WHERE id=?',
        [
          payload.name !== undefined ? String(payload.name).trim().slice(0, 140) : cur.name,
          payload.phone !== undefined ? normPhone(payload.phone) : cur.phone,
          payload.whatsapp !== undefined ? normPhone(payload.whatsapp) : cur.whatsapp,
          payload.address !== undefined ? String(payload.address).trim().slice(0, 200) : cur.address,
          payload.notes !== undefined ? String(payload.notes).trim().slice(0, 300) : cur.notes,
          t, cur.id,
        ]
      );
    }
  }

  await db.run(
    'UPDATE sync_conflicts SET status=?, resolution_note=?, resolved_by=?, resolved_at=? WHERE id=?',
    [clean, String(note || '').trim().slice(0, 300), actor.id, t, c.id]
  );
  return db.get('SELECT * FROM sync_conflicts WHERE id=?', [c.id]);
}

module.exports = { pullBranchDelta, pushOfflineBatch, resolveSyncConflict };
