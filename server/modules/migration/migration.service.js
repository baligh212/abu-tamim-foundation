'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { normCurrency } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { isValidImei, normImei, normPhone, isValidCondition, isValidProductType, roundMoney } = require('../../shared/validators');
const { recordStockMovement } = require('../inventory/stock.service');
const { registerImeiUnit } = require('../imei/imei.service');
const { genCode } = require('../pos/pos.service');

async function runLegacyImport({ body, actor }) {
  const b = body || {};
  const mode = b.mode === 'commit' ? 'commit' : 'dry_run';
  const sourceSystem = ['legacy_v33', 'json_backup', 'csv_import'].includes(String(b.source_system || 'legacy_v33'))
    ? String(b.source_system || 'legacy_v33') : 'legacy_v33';
  const defaultBranchId = String(b.branch_id || 'abutamim').trim().toLowerCase();

  const validBranches = new Set((await db.all('SELECT id FROM branches WHERE active=1')).map((r) => r.id));
  if (!validBranches.has(defaultBranchId)) throw httpError(400, `الفرع الافتراضي غير موجود (${defaultBranchId})`);

  const data = (b.data && typeof b.data === 'object') ? b.data : b;
  const suppliersIn = Array.isArray(data.suppliers) ? data.suppliers : [];
  const productsIn = Array.isArray(data.products) ? data.products : [];
  const customersIn = Array.isArray(data.customers) ? data.customers : [];
  const stockIn = Array.isArray(data.opening_stock) ? data.opening_stock : [];
  const imeisIn = Array.isArray(data.imei_units) ? data.imei_units : [];

  const totalRecords = suppliersIn.length + productsIn.length + customersIn.length + stockIn.length + imeisIn.length;
  if (totalRecords === 0) throw httpError(400, 'لم تُمرَّر أي سجلات للاستيراد (suppliers / products / customers / opening_stock / imei_units)');

  const report = { mode, source_system: sourceSystem, imported: 0, skipped: 0, errors: [], details: { suppliers: 0, products: 0, customers: 0, opening_stock: 0, imei_units: 0 } };
  const skuToId = new Map((await db.all('SELECT id, sku FROM products')).map((p) => [p.sku.toUpperCase(), p.id]));
  const t = nowIso();

  // 1) Suppliers
  for (const s of suppliersIn) {
    const name = String(s.name || '').trim().slice(0, 140);
    const code = String(s.code || ('SUP-' + uid().slice(0, 5))).trim().toUpperCase();
    if (!name) { report.errors.push({ entity: 'supplier', reason: 'اسم المورد فارغ' }); continue; }
    if (await db.get('SELECT id FROM suppliers WHERE LOWER(code)=LOWER(?)', [code])) { report.skipped++; continue; }
    if (mode === 'commit') {
      await db.run(
        'INSERT INTO suppliers (id,code,name,contact_person,phone,whatsapp,email,city,address,default_currency,payment_terms_days,balance_base,notes,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,1,?,?,?)',
        [uid(), code, name, String(s.contact_person || '').trim(), normPhone(s.phone), normPhone(s.whatsapp || s.phone), '', String(s.city || 'عدن').trim(), String(s.address || '').trim(), normCurrency(s.default_currency, 'SAR'), Math.max(0, Math.trunc(Number(s.payment_terms_days) || 0)), String(s.notes || 'مستورد من النظام القديم').slice(0, 300), actor.id, t, t]
      );
    }
    report.imported++; report.details.suppliers++;
  }

  // 2) Products
  for (const p of productsIn) {
    const sku = String(p.sku || '').trim().toUpperCase();
    const name = String(p.name || '').trim().slice(0, 180);
    const catId = String(p.category_id || (p.product_type === 'accessory' ? 'accessories' : 'phones')).trim();
    const pType = isValidProductType(p.product_type) ? p.product_type : 'phone';
    const cond = isValidCondition(p.default_condition) ? p.default_condition : 'new_sealed';
    if (!sku || !name) { report.errors.push({ entity: 'product', sku, reason: 'ينقص SKU أو الاسم' }); continue; }
    if (skuToId.has(sku)) { report.skipped++; continue; }
    const id = uid();
    if (mode === 'commit') {
      await db.run(
        "INSERT INTO products (id,category_id,sku,barcode,name,product_type,is_serialized,brand,model,storage,ram,color,network_spec,default_condition,battery_health_pct,specs_json,price_currency,cost_price,retail_price,wholesale_price,min_sell_price,warranty_days,min_stock_alert,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,100,'{}',?,?,?,?,?,?,?,1,?,?,?)",
        [
          id, catId, sku, String(p.barcode || '').trim(), name, pType,
          p.is_serialized !== undefined ? (p.is_serialized ? 1 : 0) : (pType === 'phone' ? 1 : 0),
          String(p.brand || '').trim(), String(p.model || '').trim(), String(p.storage || '').trim(),
          String(p.ram || '').trim(), String(p.color || '').trim(), String(p.network_spec || '').trim(),
          cond, normCurrency(p.price_currency, 'SAR'),
          roundMoney(Math.max(0, Number(p.cost_price) || 0)), roundMoney(Math.max(0, Number(p.retail_price) || 0)),
          roundMoney(Math.max(0, Number(p.wholesale_price) || 0)), roundMoney(Math.max(0, Number(p.min_sell_price) || 0)),
          Math.max(0, Math.trunc(Number(p.warranty_days) || 0)), Math.max(0, Math.trunc(Number(p.min_stock_alert) || 2)),
          actor.id, t, t,
        ]
      );
    }
    skuToId.set(sku, id);
    report.imported++; report.details.products++;
  }

  // 3) Customers
  for (const c of customersIn) {
    const br = String(c.branch_id || defaultBranchId).trim().toLowerCase();
    const name = String(c.name || '').trim().slice(0, 140);
    const code = String(c.code || genCode('CUS')).trim().toUpperCase();
    if (!validBranches.has(br) || !name) { report.errors.push({ entity: 'customer', name, reason: 'الفرع أو اسم العميل غير صالح' }); continue; }
    if (await db.get('SELECT id FROM customers WHERE LOWER(code)=LOWER(?)', [code])) { report.skipped++; continue; }
    if (mode === 'commit') {
      await db.run(
        'INSERT INTO customers (id,branch_id,code,name,phone,whatsapp,national_id,address,credit_limit_base,balance_base,notes,active,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)',
        [uid(), br, code, name, normPhone(c.phone), normPhone(c.whatsapp || c.phone), String(c.national_id || '').slice(0, 40), String(c.address || '').slice(0, 200), roundMoney(Math.max(0, Number(c.credit_limit_base) || 0)), roundMoney(Number(c.balance_base) || 0), String(c.notes || 'مستورد من النظام القديم').slice(0, 300), actor.id, t, t]
      );
    }
    report.imported++; report.details.customers++;
  }

  // 4) Non-serialized Opening Stock
  for (const st of stockIn) {
    const br = String(st.branch_id || defaultBranchId).trim().toLowerCase();
    const sku = String(st.sku || '').trim().toUpperCase();
    const prodId = st.product_id || skuToId.get(sku);
    const qty = Math.trunc(Number(st.qty) || 0);
    if (!validBranches.has(br) || !prodId || qty <= 0) { report.errors.push({ entity: 'opening_stock', sku, reason: 'فرع أو منتج أو كمية غير صالحة' }); continue; }
    if (mode === 'commit') {
      await recordStockMovement({
        branchId: br, productId: prodId, movementType: 'opening_balance', qtyDelta: qty,
        unitCost: Number(st.unit_cost) || 0, currency: st.currency || 'SAR',
        sourceRef: `mig_stock:${br}:${prodId}:${uid().slice(0, 8)}`,
        referenceType: 'data_migration', notes: 'رصيد افتتاحي مرحّل من النظام القديم', actor,
      });
    }
    report.imported++; report.details.opening_stock++;
  }

  // 5) IMEI Units
  for (const u of imeisIn) {
    const br = String(u.branch_id || defaultBranchId).trim().toLowerCase();
    const sku = String(u.sku || '').trim().toUpperCase();
    const prodId = u.product_id || skuToId.get(sku);
    const clean1 = normImei(u.imei1);
    if (!validBranches.has(br) || !prodId || !isValidImei(clean1)) {
      report.errors.push({ entity: 'imei_unit', imei1: u.imei1, reason: 'رقم IMEI (Luhn) أو الفرع أو SKU غير صالح' });
      continue;
    }
    if (await db.get('SELECT id FROM imei_units WHERE imei1=?', [clean1])) { report.skipped++; continue; }
    if (mode === 'commit') {
      const unit = await registerImeiUnit({
        productId: prodId, branchId: br, imei1: clean1, serialNo: u.serial_no || '',
        condition: isValidCondition(u.condition) ? u.condition : 'new_sealed',
        costAmount: Number(u.cost_amount) || 0, costCurrency: u.cost_currency || 'SAR',
        eventType: 'stock_in', referenceType: 'data_migration', note: 'ترحيل جهاز IMEI من النظام القديم', actor,
      });
      await recordStockMovement({
        branchId: br, productId: prodId, imeiUnitId: unit.id, movementType: 'opening_balance', qtyDelta: 1,
        unitCost: unit.cost_amount, currency: unit.cost_currency, fxRate: unit.fx_rate_at_txn,
        baseCurrency: unit.base_currency, baseUnitCost: unit.base_cost_amount,
        sourceRef: `mig_imei:${unit.id}`, referenceType: 'data_migration', notes: `ترحيل IMEI ${clean1}`, actor,
      });
    }
    report.imported++; report.details.imei_units++;
  }

  const jobId = uid(), jobNo = genCode('MIG');
  await db.run(
    "INSERT INTO data_migration_jobs (id,job_no,branch_id,source_system,mode,entity_scope,total_records,imported_count,skipped_count,error_count,report_json,status,created_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'completed',?,?)",
    [jobId, jobNo, defaultBranchId, sourceSystem, mode, 'all', totalRecords, report.imported, report.skipped, report.errors.length, JSON.stringify(report).slice(0, 4000), actor.id, t]
  );

  return { job: await db.get('SELECT * FROM data_migration_jobs WHERE id=?', [jobId]), report };
}

module.exports = { runLegacyImport };
