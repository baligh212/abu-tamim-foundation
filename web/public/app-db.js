(function () {
  'use strict';
  const DB_NAME = 'AbuTamimOfflineDB_v1';
  const DB_VERSION = 1;

  const STORES = [
    { name: 'meta', keyPath: 'key', indexes: [] },
    { name: 'branches', keyPath: 'id', indexes: ['code'] },
    { name: 'categories', keyPath: 'id', indexes: ['product_type'] },
    { name: 'products', keyPath: 'id', indexes: ['sku', 'barcode', 'category_id', 'updated_at'] },
    { name: 'branch_stock', keyPath: 'key', indexes: ['branch_id', 'product_id'] },
    { name: 'imei_units', keyPath: 'id', indexes: ['imei1', 'serial_no', 'branch_id', 'status'] },
    { name: 'customers', keyPath: 'id', indexes: ['branch_id', 'phone', 'code', 'updated_at'] },
    { name: 'suppliers', keyPath: 'id', indexes: ['code'] },
    { name: 'sales_invoices', keyPath: 'id', indexes: ['branch_id', 'invoice_no', 'created_at'] },
    { name: 'held_carts', keyPath: 'id', indexes: ['branch_id', 'status'] },
    { name: 'warranties', keyPath: 'id', indexes: ['warranty_no', 'verification_code', 'imei1'] },
    { name: 'installment_plans', keyPath: 'id', indexes: ['branch_id', 'customer_id', 'status'] },
    { name: 'repair_tickets', keyPath: 'id', indexes: ['branch_id', 'ticket_no', 'status', 'customer_phone'] },
    { name: 'expenses', keyPath: 'id', indexes: ['branch_id', 'status', 'created_at'] },
    { name: 'debt_accounts', keyPath: 'id', indexes: ['branch_id', 'debt_type', 'status'] },
    { name: 'outbox_queue', keyPath: 'client_key', indexes: ['status', 'created_at', 'op_type', 'scope'] },
    { name: 'api_snapshots', keyPath: 'cache_key', indexes: ['scope'] },
  ];

  const ENTITY_STORES = [
    'branches', 'categories', 'products', 'branch_stock', 'imei_units', 'customers',
    'suppliers', 'sales_invoices', 'held_carts', 'warranties', 'installment_plans',
    'repair_tickets', 'expenses', 'debt_accounts',
  ];

  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB غير مدعوم في هذا المتصفح'));
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (ev) => {
        const db = ev.target.result;
        for (const spec of STORES) {
          let os;
          if (!db.objectStoreNames.contains(spec.name)) {
            os = db.createObjectStore(spec.name, { keyPath: spec.keyPath });
          } else {
            os = req.transaction.objectStore(spec.name);
          }
          for (const idx of spec.indexes) {
            if (!os.indexNames.contains(idx)) os.createIndex(idx, idx, { unique: false });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error || new Error('تعذّر فتح قاعدة البيانات المحلية')); };
    });
    return dbPromise;
  }

  function runTx(storeNames, mode, fn) {
    return open().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, mode);
      let out;
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error || new Error('خطأ في معاملة قاعدة البيانات المحلية'));
      tx.onabort = () => reject(tx.error || new Error('تم إلغاء المعاملة المحلية'));
      try { out = fn(tx); } catch (e) { try { tx.abort(); } catch (_) {} reject(e); }
    }));
  }

  function reqP(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function get(storeName, key) {
    const db = await open();
    return reqP(db.transaction(storeName, 'readonly').objectStore(storeName).get(key));
  }

  async function getAll(storeName) {
    const db = await open();
    return reqP(db.transaction(storeName, 'readonly').objectStore(storeName).getAll());
  }

  async function put(storeName, record) {
    return runTx(storeName, 'readwrite', (tx) => { tx.objectStore(storeName).put(record); return record; });
  }

  async function putMany(storeName, records) {
    if (!Array.isArray(records) || !records.length) return 0;
    return runTx(storeName, 'readwrite', (tx) => {
      const os = tx.objectStore(storeName);
      for (const r of records) {
        if (storeName === 'branch_stock' && r && !r.key) r.key = (r.branch_id || '') + ':' + (r.product_id || '');
        os.put(r);
      }
      return records.length;
    });
  }

  async function del(storeName, key) {
    return runTx(storeName, 'readwrite', (tx) => { tx.objectStore(storeName).delete(key); });
  }

  async function clearStore(storeName) {
    return runTx(storeName, 'readwrite', (tx) => { tx.objectStore(storeName).clear(); });
  }

  async function setMeta(key, value) { return put('meta', { key, value, updated_at: new Date().toISOString() }); }
  async function getMeta(key) { const r = await get('meta', key); return r ? r.value : null; }

  async function applyDeltaBundle(bundle) {
    if (!bundle || !bundle.delta) return;
    const d = bundle.delta;
    const map = [
      ['branches', d.branches],
      ['categories', d.categories],
      ['products', d.products],
      ['branch_stock', d.branch_stock],
      ['imei_units', d.imei_units],
      ['customers', d.customers],
      ['suppliers', d.suppliers],
      ['sales_invoices', d.sales_invoices],
      ['held_carts', d.held_carts],
      ['warranties', d.warranties],
      ['installment_plans', d.installment_plans],
      ['repair_tickets', d.repairs],
      ['expenses', d.expenses],
      ['debt_accounts', d.debt_accounts],
    ];
    for (const [store, rows] of map) {
      if (Array.isArray(rows) && rows.length) await putMany(store, rows);
    }
    if (bundle.currency) await setMeta('currency_config', bundle.currency);
    if (bundle.active_shift !== undefined) await setMeta('active_shift', bundle.active_shift);
    if (bundle.server_time) await setMeta('last_sync_at', bundle.server_time);
    if (bundle.branch_id) await setMeta('sync_branch_id', bundle.branch_id);
  }

  async function lookupBarcodeOrImei(code) {
    const raw = String(code || '').trim(), low = raw.toLowerCase(), clean = raw.replace(/[\s-]+/g, '');
    const prods = await getAll('products');
    const prod = prods.find((p) => (p.barcode && p.barcode === raw) || (p.sku && p.sku.toLowerCase() === low));
    if (prod) {
      const stocks = (await getAll('branch_stock')).filter((s) => s.product_id === prod.id);
      return { ok: true, found: true, offline: true, match_type: 'product', product: prod, stock: stocks };
    }
    const imeis = await getAll('imei_units');
    const unit = imeis.find((u) => u.imei1 === clean || u.imei2 === clean || (u.serial_no && u.serial_no.toUpperCase() === raw.toUpperCase()));
    if (unit) {
      const p = prods.find((x) => x.id === unit.product_id);
      return { ok: true, found: true, offline: true, match_type: 'imei', unit: { ...unit, product_name: p ? p.name : '', retail_price: p ? p.retail_price : 0, price_currency: p ? p.price_currency : 'SAR' } };
    }
    return { ok: true, found: false, offline: true, code: raw };
  }

  async function verifyWarrantyOffline(code) {
    const raw = String(code || '').trim().toUpperCase(), clean = raw.replace(/[\s-]+/g, '');
    const list = await getAll('warranties');
    const w = list.find((x) => (x.warranty_no && x.warranty_no.toUpperCase() === raw) || (x.verification_code && x.verification_code.toUpperCase() === raw) || (x.imei1 && x.imei1 === clean));
    if (!w) return null;
    const today = new Date().toISOString().slice(0, 10);
    return { ...w, effective_status: (w.status === 'active' && w.end_date < today) ? 'expired' : w.status };
  }

  async function applyLocalOptimistic(opType, payload, branchId, clientKey) {
    const now = new Date().toISOString();
    const localId = 'LOC-' + clientKey.slice(-8);
    if (opType === 'create_sale') {
      const items = Array.isArray(payload.items) ? payload.items : [];
      const total = (payload.payments || []).reduce((a, p) => a + (Number(p.amount) || 0), 0);
      const inv = { id: localId, invoice_no: 'OFF-INV-' + clientKey.slice(-5), branch_id: branchId, sale_type: payload.sale_type || 'cash', status: 'offline_pending', customer_name: payload.customer_name || 'عميل نقدي', customer_phone: payload.customer_phone || '', currency: payload.currency || 'SAR', total_amount: total, base_currency: 'SAR', base_total_amount: total, paid_base_amount: total, due_base_amount: 0, created_at: now, updated_at: now };
      await put('sales_invoices', inv);
      for (const it of items) {
        const sk = branchId + ':' + it.product_id;
        const st = await get('branch_stock', sk);
        if (st) { st.qty_on_hand = Math.max(0, (Number(st.qty_on_hand) || 0) - (Number(it.qty) || 1)); st.updated_at = now; await put('branch_stock', st); }
        if (it.imei1) {
          const allU = await getAll('imei_units');
          const u = allU.find((x) => x.imei1 === String(it.imei1).replace(/[\s-]+/g, ''));
          if (u) { u.status = 'sold'; u.status_label = 'مُباع (أوفلاين)'; u.updated_at = now; await put('imei_units', u); }
        }
      }
      return { invoice: inv };
    }
    if (opType === 'create_repair') {
      const tk = { id: localId, ticket_no: 'OFF-RP-' + clientKey.slice(-5), branch_id: branchId, customer_name: payload.customer_name || '', customer_phone: payload.customer_phone || '', service_type: payload.service_type || 'hardware', status: 'received', status_label: 'تم الاستلام (أوفلاين)', device_model: payload.device_model || '', reported_issue: payload.reported_issue || '', base_currency: 'SAR', total_base: 0, paid_base: 0, due_base: 0, created_at: now, updated_at: now };
      await put('repair_tickets', tk);
      return { ticket: tk };
    }
    if (opType === 'create_expense') {
      const exp = { id: localId, expense_no: 'OFF-EXP-' + clientKey.slice(-5), branch_id: branchId, category: payload.category || 'other', currency: payload.currency || 'SAR', amount: Number(payload.amount) || 0, base_currency: 'SAR', base_amount: Number(payload.amount) || 0, description: payload.description || '', status: 'pending_sync', created_at: now, updated_at: now };
      await put('expenses', exp);
      return { expense: exp };
    }
    if (opType === 'create_customer') {
      const cust = { id: localId, branch_id: branchId, code: 'OFF-CUS-' + clientKey.slice(-4), name: payload.name || '', phone: payload.phone || '', whatsapp: payload.whatsapp || payload.phone || '', address: payload.address || '', credit_limit_base: Number(payload.credit_limit_base) || 0, balance_base: 0, active: 1, created_at: now, updated_at: now };
      await put('customers', cust);
      return { customer: cust };
    }
    if (opType === 'create_debt') {
      const d = { id: localId, debt_no: 'OFF-DBT-' + clientKey.slice(-5), branch_id: branchId, debt_type: payload.debt_type || 'receivable', party_name: payload.party_name || '', party_phone: payload.party_phone || '', currency: payload.currency || 'SAR', original_amount: Number(payload.original_amount) || 0, base_currency: 'SAR', remaining_base: Number(payload.original_amount) || 0, status: 'open', notes: payload.notes || '', created_at: now, updated_at: now };
      await put('debt_accounts', d);
      return { debt: d };
    }
    if (opType === 'create_held_cart') {
      const c = { id: localId, hold_no: 'OFF-HLD-' + clientKey.slice(-5), branch_id: branchId, customer_name: payload.customer_name || 'عميل نقدي', items: payload.items || [], status: 'held', created_at: now, updated_at: now };
      await put('held_carts', c);
      return { cart: c };
    }
    return {};
  }

  async function getStats() {
    const counts = {};
    let totalRows = 0;
    for (const s of ENTITY_STORES) {
      const rows = await getAll(s);
      counts[s] = rows.length;
      totalRows += rows.length;
    }
    const outbox = await getAll('outbox_queue');
    const lastSync = await getMeta('last_sync_at');
    const syncBranch = await getMeta('sync_branch_id');
    let usageMB = 0, quotaMB = 0;
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        usageMB = Math.round(((est.usage || 0) / (1024 * 1024)) * 100) / 100;
        quotaMB = Math.round(((est.quota || 0) / (1024 * 1024)) * 10) / 10;
      }
    } catch (e) {}
    return { counts, total_rows: totalRows, pending_outbox: outbox.length, outbox, last_sync_at: lastSync, sync_branch_id: syncBranch, usage_mb: usageMB, quota_mb: quotaMB };
  }

  async function exportBackupJson() {
    const data = { app: 'abu-tamim-foundation', schema_version: DB_VERSION, exported_at: new Date().toISOString(), tables: {} };
    for (const spec of STORES) {
      if (spec.name === 'api_snapshots') continue;
      data.tables[spec.name] = await getAll(spec.name);
    }
    return data;
  }

  async function importBackupJson(dump) {
    if (!dump || !dump.tables || typeof dump.tables !== 'object') throw new Error('ملف النسخة الاحتياطية غير صالح');
    let imported = 0;
    for (const spec of STORES) {
      const rows = dump.tables[spec.name];
      if (Array.isArray(rows) && rows.length) {
        imported += await putMany(spec.name, rows);
      }
    }
    return imported;
  }

  async function clearReadCacheOnly() {
    for (const s of ENTITY_STORES) await clearStore(s);
    await clearStore('api_snapshots');
    await del('meta', 'last_sync_at');
  }

  window.AtOfflineDB = {
    DB_NAME, STORES, ENTITY_STORES, open, get, getAll, put, putMany, del, clearStore,
    setMeta, getMeta, applyDeltaBundle, lookupBarcodeOrImei, verifyWarrantyOffline,
    applyLocalOptimistic, getStats, exportBackupJson, importBackupJson, clearReadCacheOnly,
  };
})();
