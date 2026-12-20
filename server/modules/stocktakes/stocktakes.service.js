'use strict';
const db = require('../../db/client');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { normImei, roundMoney } = require('../../shared/validators');
const { ensureBranchStock, recordStockMovement } = require('../inventory/stock.service');
const { appendImeiTimeline } = require('../imei/imei.service');

function generateSessionNo() {
  return `ST-${adenDateStr().replace(/-/g, '')}-${uid().slice(0, 4).toUpperCase()}`;
}

function parseJsonArr(raw) {
  try { const arr = JSON.parse(raw || '[]'); return Array.isArray(arr) ? arr : []; } catch (e) { return []; }
}

async function openStocktakeSession({ branchId, scope = 'full', categoryId = null, notes = '', actor }) {
  const existingOpen = await db.get("SELECT id, session_no FROM stocktake_sessions WHERE branch_id=? AND status='open'", [branchId]);
  if (existingOpen) {
    throw httpError(409, `توجد جلسة جرد مفتوحة بالفعل لهذا الفرع (${existingOpen.session_no}) — أغلقها أو اعتمدها أولاً`);
  }
  const cleanScope = scope === 'category' ? 'category' : 'full';
  if (cleanScope === 'category') {
    if (!categoryId || !(await db.get('SELECT id FROM categories WHERE id=?', [categoryId]))) {
      throw httpError(400, 'يرجى تحديد تصنيف صحيح لجرد التصنيف');
    }
  }

  const sessId = uid();
  const sessionNo = generateSessionNo();
  const t = nowIso();

  await db.run(
    `INSERT INTO stocktake_sessions (
      id,session_no,branch_id,scope,category_id,status,notes,opened_by,approved_by,approved_at,created_at,updated_at
    ) VALUES (?,?,?,?,?,'open',?,?,'','',?,?)`,
    [sessId, sessionNo, branchId, cleanScope, cleanScope === 'category' ? categoryId : null, String(notes || '').trim().slice(0, 400), actor.id, t, t]
  );

  const conds = ['bs.branch_id=?'];
  const params = [branchId];
  if (cleanScope === 'category') { conds.push('p.category_id=?'); params.push(categoryId); }

  const stockRows = await db.all(
    `SELECT bs.product_id, bs.qty_on_hand, bs.avg_cost_base, p.is_serialized
     FROM branch_stock bs
     JOIN products p ON p.id=bs.product_id
     WHERE ${conds.join(' AND ')} AND bs.qty_on_hand > 0`,
    params
  );

  for (const r of stockRows) {
    let expectedImeis = [];
    if (Number(r.is_serialized) === 1) {
      const units = await db.all(
        "SELECT imei1 FROM imei_units WHERE branch_id=? AND product_id=? AND status='in_stock' ORDER BY imei1 ASC",
        [branchId, r.product_id]
      );
      expectedImeis = units.map((u) => u.imei1);
    }
    const expectedQty = Number(r.is_serialized) === 1 ? expectedImeis.length : (Number(r.qty_on_hand) || 0);
    await db.run(
      `INSERT INTO stocktake_lines (
        id,session_id,product_id,expected_qty,counted_qty,expected_imeis_json,scanned_imeis_json,unit_cost_base,updated_at
      ) VALUES (?,?,?,?,0,?,'[]',?,?)`,
      [uid(), sessId, r.product_id, expectedQty, JSON.stringify(expectedImeis), Number(r.avg_cost_base) || 0, t]
    );
  }

  return getStocktakeReport(sessId);
}

async function scanStocktakeCode({ sessionId, code, qty = 1, actor }) {
  const session = await db.get('SELECT * FROM stocktake_sessions WHERE id=?', [sessionId]);
  if (!session) throw httpError(404, 'جلسة الجرد غير موجودة');
  if (session.status !== 'open') throw httpError(400, 'جلسة الجرد مغلقة ولا تقبل مسحاً جديداً');

  const rawCode = String(code || '').trim();
  if (!rawCode) throw httpError(400, 'أدخل الباركود أو رقم IMEI للمسح');
  const cleanImei = normImei(rawCode);
  const upperCode = rawCode.toUpperCase();
  const t = nowIso();

  const unit = await db.get('SELECT * FROM imei_units WHERE imei1=? OR imei2=? OR serial_no=?', [cleanImei, cleanImei, upperCode]);
  if (unit) {
    let line = await db.get('SELECT * FROM stocktake_lines WHERE session_id=? AND product_id=?', [session.id, unit.product_id]);
    if (!line) {
      const lineId = uid();
      await db.run(
        "INSERT INTO stocktake_lines (id,session_id,product_id,expected_qty,counted_qty,expected_imeis_json,scanned_imeis_json,unit_cost_base,updated_at) VALUES (?,?,?,0,0,'[]','[]',?,?)",
        [lineId, session.id, unit.product_id, Number(unit.base_cost_amount) || 0, t]
      );
      line = await db.get('SELECT * FROM stocktake_lines WHERE id=?', [lineId]);
    }

    const expectedImeis = parseJsonArr(line.expected_imeis_json);
    const scannedImeis = parseJsonArr(line.scanned_imeis_json);
    if (scannedImeis.includes(unit.imei1)) {
      await db.run(
        "INSERT INTO stocktake_scans (id,session_id,product_id,imei_unit_id,scanned_code,qty,match_status,scanned_by,scanned_at) VALUES (?,?,?,?,?,1,'duplicate',?,?)",
        [uid(), session.id, unit.product_id, unit.id, unit.imei1, actor.id, t]
      );
      throw httpError(409, `تم مسح الجهاز (${unit.imei1}) مسبقاً في هذه الجلسة`);
    }

    const isExpected = expectedImeis.includes(unit.imei1);
    scannedImeis.push(unit.imei1);
    await db.run(
      'UPDATE stocktake_lines SET scanned_imeis_json=?, counted_qty=?, updated_at=? WHERE id=?',
      [JSON.stringify(scannedImeis), scannedImeis.length, t, line.id]
    );
    await db.run(
      'INSERT INTO stocktake_scans (id,session_id,product_id,imei_unit_id,scanned_code,qty,match_status,scanned_by,scanned_at) VALUES (?,?,?,?,?,1,?,?,?)',
      [uid(), session.id, unit.product_id, unit.id, unit.imei1, isExpected ? 'matched' : 'unexpected', actor.id, t]
    );
    await db.run('UPDATE stocktake_sessions SET updated_at=? WHERE id=?', [t, session.id]);
    return { match_status: isExpected ? 'matched' : 'unexpected', scanned_type: 'imei', imei1: unit.imei1, report: await getStocktakeReport(session.id) };
  }

  const prod = await db.get('SELECT * FROM products WHERE barcode=? OR UPPER(sku)=?', [rawCode, upperCode]);
  if (!prod) throw httpError(404, `الباركود أو رقم IMEI (${rawCode}) غير مسجّل في النظام`);
  if (Number(prod.is_serialized) === 1) {
    throw httpError(400, `المنتج (${prod.name}) متتبَّع بالـ IMEI — يرجى مسح رقم IMEI لكل جهاز على حدة`);
  }

  const scanQty = Math.trunc(Number(qty) || 1);
  if (scanQty <= 0) throw httpError(400, 'كمية المسح يجب أن تكون أكبر من صفر');

  let line = await db.get('SELECT * FROM stocktake_lines WHERE session_id=? AND product_id=?', [session.id, prod.id]);
  if (!line) {
    const stock = await ensureBranchStock(session.branch_id, prod.id);
    const lineId = uid();
    await db.run(
      "INSERT INTO stocktake_lines (id,session_id,product_id,expected_qty,counted_qty,expected_imeis_json,scanned_imeis_json,unit_cost_base,updated_at) VALUES (?,?,?,0,0,'[]','[]',?,?)",
      [lineId, session.id, prod.id, Number(stock.avg_cost_base) || Number(prod.cost_price) || 0, t]
    );
    line = await db.get('SELECT * FROM stocktake_lines WHERE id=?', [lineId]);
  }

  const nextCount = (Number(line.counted_qty) || 0) + scanQty;
  const matchStatus = Number(line.expected_qty) > 0 ? 'matched' : 'unexpected';
  await db.run('UPDATE stocktake_lines SET counted_qty=?, updated_at=? WHERE id=?', [nextCount, t, line.id]);
  await db.run(
    'INSERT INTO stocktake_scans (id,session_id,product_id,imei_unit_id,scanned_code,qty,match_status,scanned_by,scanned_at) VALUES (?,?,?,NULL,?,?,?,?,?)',
    [uid(), session.id, prod.id, rawCode, scanQty, matchStatus, actor.id, t]
  );
  await db.run('UPDATE stocktake_sessions SET updated_at=? WHERE id=?', [t, session.id]);
  return { match_status: matchStatus, scanned_type: 'barcode', product_id: prod.id, counted_qty: nextCount, report: await getStocktakeReport(session.id) };
}

async function getStocktakeReport(sessionId) {
  const session = await db.get(
    'SELECT s.*, b.name AS branch_name FROM stocktake_sessions s JOIN branches b ON b.id=s.branch_id WHERE s.id=?',
    [sessionId]
  );
  if (!session) return null;

  const linesRaw = await db.all(
    `SELECT l.*, p.sku, p.barcode, p.name AS product_name, p.is_serialized
     FROM stocktake_lines l
     JOIN products p ON p.id=l.product_id
     WHERE l.session_id=?
     ORDER BY p.name ASC`,
    [sessionId]
  );

  let matchedLines = 0, shortageLines = 0, surplusLines = 0, netVarianceValueBase = 0;
  const lines = linesRaw.map((l) => {
    const expected = Number(l.expected_qty) || 0;
    const counted = Number(l.counted_qty) || 0;
    const varianceQty = counted - expected;
    const unitCostBase = Number(l.unit_cost_base) || 0;
    const varianceValueBase = roundMoney(varianceQty * unitCostBase);
    const expectedImeis = parseJsonArr(l.expected_imeis_json);
    const scannedImeis = parseJsonArr(l.scanned_imeis_json);
    const scannedSet = new Set(scannedImeis);
    const expectedSet = new Set(expectedImeis);
    const missingImeis = expectedImeis.filter((x) => !scannedSet.has(x));
    const unexpectedImeis = scannedImeis.filter((x) => !expectedSet.has(x));

    if (varianceQty === 0 && missingImeis.length === 0 && unexpectedImeis.length === 0) matchedLines++;
    else if (varianceQty < 0 || missingImeis.length > 0) shortageLines++;
    else surplusLines++;
    netVarianceValueBase = roundMoney(netVarianceValueBase + varianceValueBase);

    return {
      id: l.id, product_id: l.product_id, sku: l.sku, barcode: l.barcode,
      product_name: l.product_name, is_serialized: Boolean(l.is_serialized),
      expected_qty: expected, counted_qty: counted, variance_qty: varianceQty,
      unit_cost_base: unitCostBase, variance_value_base: varianceValueBase,
      expected_imeis: expectedImeis, scanned_imeis: scannedImeis,
      missing_imeis: missingImeis, unexpected_imeis: unexpectedImeis,
    };
  });

  const scansCount = await db.get('SELECT COUNT(*) AS c FROM stocktake_scans WHERE session_id=?', [sessionId]);
  return {
    session,
    lines,
    summary: {
      total_lines: lines.length, matched_lines: matchedLines,
      shortage_lines: shortageLines, surplus_lines: surplusLines,
      total_scans: Number(scansCount && scansCount.c) || 0,
      net_variance_value_base: netVarianceValueBase,
    },
  };
}

async function approveStocktakeSession({ sessionId, actor }) {
  const report = await getStocktakeReport(sessionId);
  if (!report) throw httpError(404, 'جلسة الجرد غير موجودة');
  if (report.session.status !== 'open') throw httpError(400, 'تم اعتماد أو إلغاء جلسة الجرد مسبقاً');

  const cfg = await getCurrencyConfig(db);
  const t = nowIso();
  const branchId = report.session.branch_id;
  let adjustmentsCount = 0;

  for (const line of report.lines) {
    if (line.is_serialized) {
      const missingSet = new Set(line.missing_imeis);
      for (const imei1 of line.expected_imeis) {
        const u = await db.get('SELECT * FROM imei_units WHERE imei1=?', [imei1]);
        if (!u) continue;
        if (missingSet.has(imei1)) {
          await db.run("UPDATE imei_units SET status='missing', updated_at=? WHERE id=?", [t, u.id]);
          await appendImeiTimeline({
            imeiUnitId: u.id, eventType: 'stocktake_missing',
            fromBranchId: branchId, toBranchId: branchId, fromStatus: u.status, toStatus: 'missing',
            referenceType: 'stocktake_session', referenceId: sessionId,
            note: `فقدان جهاز أثناء الجرد ${report.session.session_no}`, actor,
          });
          await recordStockMovement({
            branchId, productId: line.product_id, imeiUnitId: u.id,
            movementType: 'stocktake_loss', qtyDelta: -1,
            unitCost: Number(u.base_cost_amount) || line.unit_cost_base,
            currency: cfg.baseCurrency, fxRate: 1, baseCurrency: cfg.baseCurrency,
            baseUnitCost: Number(u.base_cost_amount) || line.unit_cost_base,
            sourceRef: `st_loss:${sessionId}:imei:${u.id}`,
            referenceType: 'stocktake_session', referenceId: sessionId,
            notes: `عجز جرد ${report.session.session_no} — IMEI ${imei1}`, actor,
          });
          adjustmentsCount++;
        } else {
          await appendImeiTimeline({
            imeiUnitId: u.id, eventType: 'stocktake_verified',
            fromBranchId: branchId, toBranchId: branchId, fromStatus: u.status, toStatus: u.status,
            referenceType: 'stocktake_session', referenceId: sessionId,
            note: `تم التحقق الفعلي من الجهاز في الجرد ${report.session.session_no}`, actor,
          });
        }
      }
    } else if (line.variance_qty !== 0) {
      const isGain = line.variance_qty > 0;
      await recordStockMovement({
        branchId, productId: line.product_id,
        movementType: isGain ? 'stocktake_gain' : 'stocktake_loss',
        qtyDelta: line.variance_qty, unitCost: line.unit_cost_base,
        currency: cfg.baseCurrency, fxRate: 1, baseCurrency: cfg.baseCurrency,
        baseUnitCost: line.unit_cost_base,
        sourceRef: `st_${isGain ? 'gain' : 'loss'}:${sessionId}:prod:${line.product_id}`,
        referenceType: 'stocktake_session', referenceId: sessionId,
        notes: `تسوية جرد ${report.session.session_no} (متوقع ${line.expected_qty} / معدود ${line.counted_qty})`, actor,
      });
      adjustmentsCount++;
    }
  }

  await db.run(
    "UPDATE stocktake_sessions SET status='approved', approved_by=?, approved_at=?, updated_at=? WHERE id=?",
    [actor.id, t, t, sessionId]
  );

  const finalReport = await getStocktakeReport(sessionId);
  return { ...finalReport, adjustments_count: adjustmentsCount };
}

module.exports = { openStocktakeSession, scanStocktakeCode, getStocktakeReport, approveStocktakeSession };
