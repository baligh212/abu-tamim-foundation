(function () {
  'use strict';
  const CACHE_PREFIX = 'at-cache-v2:';
  const QUEUE_KEY = 'at-offline-queue-v2';
  const CACHEABLE_GET = /^\/api\/v1\/(branches|settings\/currency|inventory\/(categories|products|stock|movements)|imei|purchases\/(suppliers|invoices)|transfers|stocktakes|shifts|pos\/(sales|held-carts)|installments|returns|repairs|crm\/customers|accounting\/(expenses|debts|payroll|journal|accounts|trial-balance)|reports\/dashboard|storefront\/orders|ai\/insights|sync\/conflicts|mobile\/version)(\?|$)/;
  const QUEUEABLE_POST = /^\/api\/v1\/(pos\/sales|repairs|accounting\/expenses|crm\/customers)$/;

  let scopeKey = 'anon';

  function setScope(user) {
    scopeKey = user ? ((user.id || user.username || 'u') + ':' + (user.branch_id || 'all')) : 'anon';
    updateIndicator();
  }

  function saveCache(url, data) {
    if (!CACHEABLE_GET.test(url)) return;
    try { localStorage.setItem(CACHE_PREFIX + scopeKey + ':' + url, JSON.stringify({ t: Date.now(), data })); } catch (e) {}
  }

  function readCache(url) {
    if (!CACHEABLE_GET.test(url)) return null;
    try {
      const raw = JSON.parse(localStorage.getItem(CACHE_PREFIX + scopeKey + ':' + url) || 'null');
      return raw && raw.data ? raw.data : null;
    } catch (e) { return null; }
  }

  function getQueue() {
    try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch (e) { return []; }
  }

  function saveQueue(arr) {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(arr)); } catch (e) {}
    updateIndicator();
  }

  function enqueue(url, opts) {
    if (!opts || (opts.method || 'GET').toUpperCase() !== 'POST' || !QUEUEABLE_POST.test(url)) return null;
    const q = getQueue();
    const id = 'OFF-' + Date.now().toString(36).toUpperCase();
    q.push({ id, scope: scopeKey, url, body: opts.body || '{}', created_at: new Date().toISOString() });
    saveQueue(q);
    return { ok: true, offline_queued: true, queue_id: id, message: 'تم حفظ العملية محلياً بدون إنترنت وستُرسل تلقائياً عند عودة الاتصال' };
  }

  function updateIndicator() {
    const pill = document.getElementById('net-pill');
    if (!pill) return;
    const q = getQueue().filter((x) => x.scope === scopeKey);
    const online = navigator.onLine !== false;
    pill.classList.remove('hidden');
    pill.classList.toggle('offline', !online || q.length > 0);
    if (!online) pill.textContent = '● أوفلاين' + (q.length ? ' (' + q.length + ')' : '');
    else if (q.length) pill.textContent = '↻ مزامنة (' + q.length + ')';
    else pill.textContent = '● متصل';
  }

  async function flushQueue(apiFn, toastFn, reloadFn) {
    if (navigator.onLine === false) return toastFn && toastFn('لا يوجد اتصال بالإنترنت حالياً', true);
    const all = getQueue();
    const mine = all.filter((x) => x.scope === scopeKey);
    const others = all.filter((x) => x.scope !== scopeKey);
    if (!mine.length) return updateIndicator();
    const remaining = [];
    let synced = 0;
    for (const item of mine) {
      try {
        await apiFn(item.url, { method: 'POST', body: item.body, _skipQueue: true });
        synced++;
      } catch (e) {
        remaining.push(item);
      }
    }
    saveQueue(others.concat(remaining));
    if (synced && toastFn) toastFn('تمت مزامنة ' + synced + ' عملية محفوظة بنجاح ✓');
    if (synced && reloadFn) reloadFn();
  }

  window.addEventListener('online', () => {
    updateIndicator();
    if (window.AtErp) flushQueue(window.AtErp.api, window.AtErp.toast, window.AtErp.reloadConsole);
  });
  window.addEventListener('offline', updateIndicator);

  window.AtOffline = { setScope, saveCache, readCache, enqueue, flushQueue, updateIndicator, getQueue };
})();
