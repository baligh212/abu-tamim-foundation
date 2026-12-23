(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const DEVICE_KEY = 'at_offline_device_id';
  let deviceId = localStorage.getItem(DEVICE_KEY);
  if (!deviceId) {
    deviceId = 'DEV-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    try { localStorage.setItem(DEVICE_KEY, deviceId); } catch (e) {}
  }

  let scopeKey = 'anon';
  let activeBranchId = 'abutamim';
  let syncing = false;

  // Register Service Worker for full Offline App-Shell loading
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((reg) => { reg.addEventListener('updatefound', () => { const nw = reg.installing; if (!nw) return; nw.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) { const b = document.getElementById('update-banner'); if (b) b.classList.remove('hidden'); } }); }); }).catch(() => {});
    });
  }

  function db() { return window.AtOfflineDB; }

  function mapPostToOp(url) {
    const clean = url.split('?')[0];
    if (clean === '/api/v1/pos/sales') return 'create_sale';
    if (clean === '/api/v1/repairs') return 'create_repair';
    if (clean === '/api/v1/accounting/expenses') return 'create_expense';
    if (clean === '/api/v1/crm/customers') return 'create_customer';
    if (clean === '/api/v1/accounting/debts') return 'create_debt';
    if (clean === '/api/v1/pos/held-carts') return 'create_held_cart';
    if (clean === '/api/v1/inventory/products') return 'create_product';
    return null;
  }

  async function setScope(user, defaultBranch) {
    scopeKey = user ? ((user.id || user.username || 'u') + ':' + (user.branch_id || 'all')) : 'anon';
    activeBranchId = (user && user.branch_id) ? user.branch_id : (defaultBranch || 'abutamim');
    if (user && db()) {
      try { await db().setMeta('user_profile', user); } catch (e) {}
    }
    await updateIndicator();
    if (user && navigator.onLine !== false) {
      setTimeout(() => { syncPush(null, null).then(() => syncPull(false)).catch(() => {}); }, 1500);
    }
  }

  async function getOfflineUser() {
    if (!db()) return null;
    try { return await db().getMeta('user_profile'); } catch (e) { return null; }
  }

  async function saveApiSnapshot(url, data) {
    if (!db()) return;
    try { await db().put('api_snapshots', { cache_key: scopeKey + ':' + url, scope: scopeKey, url, data, updated_at: new Date().toISOString() }); } catch (e) {}
  }

  async function readOfflineGet(url) {
    if (!db()) return null;
    const clean = url.split('?')[0];
    try {
      // Live relational reads directly from IndexedDB stores (always includes local optimistic offline writes!)
      if (clean === '/api/v1/auth/me') { const u = await db().getMeta('user_profile'); return u ? { ok: true, offline: true, user: u } : null; }
      if (clean === '/api/v1/branches') { const rows = await db().getAll('branches'); if (rows.length) return { ok: true, offline: true, branches: rows }; }
      if (clean === '/api/v1/settings/currency') { const cur = await db().getMeta('currency_config'); if (cur) return { ok: true, offline: true, base_currency: cur.base_currency, rates: cur.rates }; }
      if (clean === '/api/v1/inventory/categories') { const rows = await db().getAll('categories'); if (rows.length) return { ok: true, offline: true, categories: rows }; }
      if (clean === '/api/v1/inventory/products') { const rows = await db().getAll('products'); if (rows.length) return { ok: true, offline: true, products: rows }; }
      if (clean === '/api/v1/inventory/stock') {
        const [st, prods] = await Promise.all([db().getAll('branch_stock'), db().getAll('products')]);
        const pMap = new Map(prods.map((p) => [p.id, p]));
        return { ok: true, offline: true, stock: st.map((s) => ({ ...s, product_name: (pMap.get(s.product_id) && pMap.get(s.product_id).name) || s.product_id })) };
      }
      if (clean === '/api/v1/imei') {
        const [units, prods] = await Promise.all([db().getAll('imei_units'), db().getAll('products')]);
        const pMap = new Map(prods.map((p) => [p.id, p]));
        return { ok: true, offline: true, units: units.map((u) => ({ ...u, product_name: u.product_name || (pMap.get(u.product_id) && pMap.get(u.product_id).name) || '', status_label: u.status_label || u.status })) };
      }
      if (clean.startsWith('/api/v1/inventory/barcode/')) {
        return await db().lookupBarcodeOrImei(decodeURIComponent(clean.slice('/api/v1/inventory/barcode/'.length)));
      }
      if (clean.startsWith('/api/v1/warranties/verify/')) {
        const w = await db().verifyWarrantyOffline(decodeURIComponent(clean.slice('/api/v1/warranties/verify/'.length)));
        if (w) return { ok: true, offline: true, warranty: w };
      }
      if (clean === '/api/v1/pos/sales') { const rows = await db().getAll('sales_invoices'); return { ok: true, offline: true, sales: rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))) }; }
      if (clean === '/api/v1/pos/held-carts') { return { ok: true, offline: true, carts: (await db().getAll('held_carts')).filter((c) => c.status === 'held') }; }
      if (clean === '/api/v1/installments') { return { ok: true, offline: true, plans: await db().getAll('installment_plans') }; }
      if (clean === '/api/v1/repairs') { const rows = await db().getAll('repair_tickets'); return { ok: true, offline: true, tickets: rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))) }; }
      if (clean === '/api/v1/crm/customers') { return { ok: true, offline: true, customers: await db().getAll('customers') }; }
      if (clean === '/api/v1/accounting/expenses') { const rows = await db().getAll('expenses'); return { ok: true, offline: true, expenses: rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))) }; }
      if (clean === '/api/v1/accounting/debts') { return { ok: true, offline: true, debts: await db().getAll('debt_accounts') }; }
      if (clean === '/api/v1/reports/profits') { return await db().computeOfflineProfitSummary(url.includes('monthly') ? 'monthly' : 'daily'); }
      if (clean === '/api/v1/purchases/suppliers') { return { ok: true, offline: true, suppliers: await db().getAll('suppliers') }; }
      // Fallback to IndexedDB api_snapshots
      const snap = await db().get('api_snapshots', scopeKey + ':' + url);
      return snap ? snap.data : null;
    } catch (e) { return null; }
  }

  async function enqueueOfflineWrite(url, opts) {
    const opType = mapPostToOp(url);
    if (!opType || !db()) return null;
    let payload = {};
    try { payload = JSON.parse((opts && opts.body) || '{}'); } catch (e) {}
    const branchId = payload.branch_id || activeBranchId || 'abutamim';
    const clientKey = 'CK-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase();
    const record = { client_key: clientKey, scope: scopeKey, branch_id: branchId, op_type: opType, url, payload, status: 'pending', created_at: new Date().toISOString() };
    await db().put('outbox_queue', record);
    const optimistic = await db().applyLocalOptimistic(opType, payload, branchId, clientKey);
    await updateIndicator();
    await renderOfflinePanel();
    return { ok: true, offline_queued: true, client_key: clientKey, ...optimistic, message: 'تم الحفظ في قاعدة البيانات المحلية بدون إنترنت وستتم المزامنة تلقائياً ✓' };
  }

  async function syncPull(fullReset) {
    if (!window.AtErp || !db() || navigator.onLine === false) return null;
    const since = fullReset ? '' : ((await db().getMeta('last_sync_at')) || '');
    const qs = new URLSearchParams();
    if (activeBranchId) qs.set('branch_id', activeBranchId);
    if (since) qs.set('since', since);
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    let cursor = since, page = 0, lastBundle = null;
    do {
      const pqs = new URLSearchParams();
      if (activeBranchId) pqs.set('branch_id', activeBranchId);
      if (cursor) pqs.set('cursor', cursor);
      pqs.set('limit', '800'); if (page > 0) pqs.set('meta', '0');
      lastBundle = await window.AtErp.api('/api/v1/sync/pull?' + pqs.toString(), { _raw: true });
      if (lastBundle.has_changes === false) {
        await db().setMeta('last_sync_at', lastBundle.server_time);
        await db().setMeta('last_sync_duration_ms', Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0));
        break;
      }
      await db().applyDeltaBundle(lastBundle, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
      cursor = lastBundle.next_cursor || '';
      page++;
    } while (lastBundle && lastBundle.has_more && page < 10 && cursor);
    await updateIndicator();
    await renderOfflinePanel();
    return lastBundle;
  }

  async function syncPush(toastFn, reloadFn) {
    if (!window.AtErp || !db() || syncing) return;
    if (navigator.onLine === false) return toastFn && toastFn('أنت غير متصل بالإنترنت حالياً — البيانات محفوظة بأمان في الجهاز', true);
    syncing = true;
    try {
      const all = await db().getAll('outbox_queue');
      const mine = all.filter((x) => x.scope === scopeKey && x.status === 'pending').sort((a, b) => a.created_at.localeCompare(b.created_at));
      if (!mine.length) {
        await updateIndicator();
        return;
      }
      // Group operations by branch_id for strict branch isolation
      const byBranch = {};
      for (const item of mine) {
        const br = item.branch_id || activeBranchId || 'abutamim';
        if (!byBranch[br]) byBranch[br] = [];
        byBranch[br].push(item);
      }
      let totalApplied = 0, totalConflicts = 0;
      for (const [brId, ops] of Object.entries(byBranch)) {
        const res = await window.AtErp.api('/api/v1/sync/push', {
          method: 'POST', _skipQueue: true,
          body: JSON.stringify({
            branch_id: brId, device_id: deviceId,
            operations: ops.map((o) => ({ client_key: o.client_key, op_type: o.op_type, payload: o.payload })),
          }),
        });
        for (const r of (res.results || [])) {
          if (r.status === 'applied' || r.status === 'duplicate') {
            await db().del('outbox_queue', r.client_key);
            totalApplied++;
          } else {
            const orig = ops.find((x) => x.client_key === r.client_key);
            if (orig) { orig.status = 'conflict'; orig.reason = r.reason || 'تعارض'; await db().put('outbox_queue', orig); }
            totalConflicts++;
          }
        }
      }
      await syncPull(false);
      if (toastFn) {
        if (totalConflicts) toastFn('تمت مزامنة ' + totalApplied + ' عملية، ويوجد ' + totalConflicts + ' تعارض للمراجعة', true);
        else if (totalApplied) toastFn('تمت مزامنة ' + totalApplied + ' عملية بنجاح مع الخادم ✓');
      }
      if (reloadFn) await reloadFn();
    } finally {
      syncing = false;
      await updateIndicator();
      await renderOfflinePanel();
    }
  }

  async function updateIndicator() {
    const pill = $('net-pill'); if (!pill) return;
    let pending = 0;
    try { if (db()) pending = (await db().getAll('outbox_queue')).filter((x) => x.scope === scopeKey).length; } catch (e) {}
    const online = navigator.onLine !== false;
    pill.classList.remove('hidden');
    pill.classList.toggle('offline', !online || pending > 0);
    if (!online) pill.textContent = '● دون اتصال' + (pending ? ' · ' + pending : '');
    else if (pending) pill.textContent = '↻ مزامنة (' + pending + ')';
    else pill.textContent = '● متصل ✓';
  }

  async function renderOfflinePanel() {
    const box = $('offline-db-stats'), qBox = $('offline-outbox-list');
    if (!box || !db()) return;
    try {
      const st = await db().getStats();
      const c = st.counts || {};
      box.innerHTML =
        '<div class="row-item"><b>المزامنة السحابية:</b> <span class="pill ok">مفعّلة</span> · <b>الحالة:</b> ' + (navigator.onLine !== false ? '<span class="pill ok">متصل بالسحابة</span>' : '<span class="pill err">وضع عدم الاتصال نشط</span>') +
        ' · <b>المساحة:</b> ' + st.usage_mb + ' MB / ' + (st.quota_mb || '∞') + ' ميجابايت · <b>آخر مزامنة:</b> ' + (st.last_sync_at ? st.last_sync_at.slice(0, 19).replace('T', ' ') : 'لم تُسحب بعد') + '</div>' +
        '<div class="row-item">إجمالي السجلات المحلية: <b>' + st.total_rows + '</b> · طابور الإرسال المعلّق: <b>' + st.pending_outbox + '</b>' +
        '<div class="muted">المنتجات: ' + (c.products || 0) + ' · أرصدة الفروع: ' + (c.branch_stock || 0) + ' · IMEI: ' + (c.imei_units || 0) + ' · العملاء: ' + (c.customers || 0) + ' · المبيعات: ' + (c.sales_invoices || 0) + ' · الصيانة: ' + (c.repair_tickets || 0) + ' · الضمانات: ' + (c.warranties || 0) + ' · المصروفات: ' + (c.expenses || 0) + ' · الديون: ' + (c.debt_accounts || 0) + '</div></div>';
      if (qBox) {
        const mine = (st.outbox || []).filter((x) => x.scope === scopeKey);
        qBox.innerHTML = mine.map((o) => '<div class="row-item"><b>' + o.op_type + '</b> (' + esc((window.AtBranchLabel||((v)=>v))(o.branch_id)) + ') <span class="pill' + (o.status === 'conflict' ? ' err' : ' warn') + '">' + o.status + '</span><div class="muted">' + o.client_key + ' · ' + String(o.created_at || '').slice(0, 19).replace('T', ' ') + (o.reason ? (' — ' + o.reason) : '') + '</div></div>').join('') || '<p class="muted">لا توجد عمليات معلّقة في طابور الإرسال — كل البيانات متزامنة ✓</p>';
      }
    } catch (e) {}
  }

  function bindPanelActions() {
    if ($('btn-off-pull')) $('btn-off-pull').addEventListener('click', async () => {
      try { await syncPull(true); if (window.AtErp) window.AtErp.toast('تم سحب نسخة كاملة لقاعدة البيانات المحلية ✓'); } catch (e) { if (window.AtErp) window.AtErp.toast(e.message, true); }
    });
    if ($('btn-off-push')) $('btn-off-push').addEventListener('click', () => {
      if (window.AtErp) syncPush(window.AtErp.toast, window.AtErp.reloadConsole).catch((e) => window.AtErp.toast(e.message, true));
    });
    if ($('btn-off-export')) $('btn-off-export').addEventListener('click', async () => {
      try {
        const dump = await db().exportBackupJson();
        const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'abu-tamim-offline-db-' + new Date().toISOString().slice(0, 10) + '.json';
        a.click();
        if (window.AtErp) window.AtErp.toast('تم تصدير النسخة الاحتياطية لقاعدة البيانات المحلية ✓');
      } catch (e) { if (window.AtErp) window.AtErp.toast(e.message, true); }
    });
    if ($('off-import-file')) $('off-import-file').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = async () => {
        try {
          const n = await db().importBackupJson(JSON.parse(String(rd.result || '{}')));
          await renderOfflinePanel();
          if (window.AtErp) { window.AtErp.toast('تم استيراد ' + n + ' سجل إلى قاعدة البيانات المحلية ✓'); await window.AtErp.reloadConsole(); }
        } catch (e) { if (window.AtErp) window.AtErp.toast(e.message, true); }
      };
      rd.readAsText(f, 'utf-8');
    });
    if ($('btn-off-clear')) $('btn-off-clear').addEventListener('click', async () => {
      try {
        await db().clearReadCacheOnly();
        await renderOfflinePanel();
        if (window.AtErp) window.AtErp.toast('تم مسح الكاش المحلي مع الحفاظ على العمليات المعلّقة ✓');
      } catch (e) { if (window.AtErp) window.AtErp.toast(e.message, true); }
    });
  }

  window.addEventListener('DOMContentLoaded', bindPanelActions);
  window.addEventListener('online', () => {
    updateIndicator();
    if (window.AtErp) syncPush(window.AtErp.toast, window.AtErp.reloadConsole).catch(() => {});
  });
  window.addEventListener('offline', () => { updateIndicator(); renderOfflinePanel(); });

  setInterval(() => { if (navigator.onLine !== false && document.visibilityState === 'visible' && window.AtErp && window.AtErp.getUser && window.AtErp.getUser() && !syncing) syncPush(null, null).then(() => syncPull(false)).catch(() => {}); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && navigator.onLine !== false && window.AtErp && window.AtErp.getUser && window.AtErp.getUser() && !syncing) syncPush(null, null).catch(() => {}); });
  window.AtOffline = { setScope, getOfflineUser, saveApiSnapshot, readOfflineGet, enqueueOfflineWrite, syncPull, syncPush, updateIndicator, renderOfflinePanel };
})();
