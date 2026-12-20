(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let catalogItems = [];

  function toast(msg, isErr) {
    const el = $('sf-toast'); if (!el) return;
    el.textContent = msg; el.classList.toggle('err', Boolean(isErr)); el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 4500);
  }
  async function api(url, opts = {}) {
    const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || ('خطأ ' + r.status));
    return d;
  }

  function renderCatalog() {
    const cur = $('sf-cur').value || 'SAR';
    $('sf-catalog').innerHTML = catalogItems.map((it) => {
      const p = it.prices[cur] !== undefined ? it.prices[cur] : it.prices.SAR;
      const avail = it.in_stock ? ('متوفر في: ' + it.available_branches.map((b) => esc(b.branch_name)).join(' · ')) : 'غير متوفر حالياً';
      return '<article class="prod-card">' +
        (it.badge_text ? '<span class="prod-badge">' + esc(it.badge_text) + '</span>' : '') +
        '<strong>' + esc(it.title) + '</strong>' +
        '<div class="muted">' + esc(it.condition_label) + (it.storage ? ' · ' + esc(it.storage) : '') + (it.color ? ' · ' + esc(it.color) : '') + '</div>' +
        '<div class="price">' + p + ' ' + esc(cur) + '</div>' +
        '<div class="muted">' + avail + '</div>' +
        '</article>';
    }).join('') || '<div class="card"><p class="muted">لا توجد منتجات منشورة مطابقة للبحث حالياً.</p></div>';

    $('ord-prod').innerHTML = catalogItems.filter((i) => i.in_stock).map((i) => '<option value="' + esc(i.product_id) + '">' + esc(i.title) + ' (' + i.prices[cur] + ' ' + esc(cur) + ')</option>').join('');
  }

  async function loadCatalog() {
    const br = $('sf-branch').value, q = $('sf-search').value.trim();
    const qs = new URLSearchParams();
    if (br) qs.set('branch_id', br);
    if (q) qs.set('q', q);
    const d = await api('/api/v1/storefront/public/catalog?' + qs.toString());
    catalogItems = d.items || [];
    renderCatalog();
  }

  async function init() {
    const br = await api('/api/v1/storefront/public/branches');
    const list = br.branches || [];
    $('sf-branch').innerHTML = '<option value="">كل الفروع</option>' + list.map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    $('ord-branch').innerHTML = list.map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    $('sf-branches-list').innerHTML = list.map((b) => '<div class="branch-box"><b>' + esc(b.name) + '</b><div class="muted">' + esc(b.address) + '</div><div class="muted">' + esc(b.hours) + ' · ' + esc(b.phones) + '</div></div>').join('');
    await loadCatalog();
  }

  $('sf-cur').addEventListener('change', renderCatalog);
  $('sf-branch').addEventListener('change', () => loadCatalog().catch((e) => toast(e.message, true)));
  $('sf-btn-search').addEventListener('click', () => loadCatalog().catch((e) => toast(e.message, true)));

  $('sf-order-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const d = await api('/api/v1/storefront/public/orders', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: $('ord-branch').value,
          currency: $('sf-cur').value,
          customer_name: $('ord-name').value,
          customer_phone: $('ord-phone').value,
          delivery_type: $('ord-deliv').value,
          delivery_address: $('ord-addr').value,
          items: [{ product_id: $('ord-prod').value, qty: Number($('ord-qty').value) }],
        }),
      });
      const o = d.order;
      $('ord-result').innerHTML = '<div class="branch-box"><b>تم تسجيل الطلب بنجاح: ' + esc(o.order_no) + '</b><div class="muted">الإجمالي: ' + o.total_amount + ' ' + esc(o.currency) + '</div><a href="' + esc(o.whatsapp_url) + '" target="_blank" rel="noopener">تأكيد الطلب عبر واتساب الفرع ↗</a></div>';
      toast('تم تسجيل طلبك رقم ' + o.order_no);
    } catch (err) { toast(err.message, true); }
  });

  $('sf-warranty-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const d = await api('/api/v1/storefront/public/warranty/' + encodeURIComponent($('sf-wr-code').value.trim()));
      const w = d.warranty;
      $('sf-wr-res').innerHTML = '<div class="branch-box"><b>' + esc(w.warranty_no) + '</b> — ' + esc(w.product_name) + '<div class="muted">الحالة: <b>' + (w.is_valid ? 'ساري ✓' : esc(w.status)) + '</b> · ينتهي في: ' + esc(w.end_date) + '</div></div>';
    } catch (err) { $('sf-wr-res').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
  });

  $('sf-track-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const d = await api('/api/v1/storefront/public/orders/track/' + encodeURIComponent($('sf-trk-code').value.trim()));
      const o = d.order;
      $('sf-trk-res').innerHTML = '<div class="branch-box"><b>' + esc(o.order_no) + '</b> — ' + esc(o.branch_name) + '<div class="muted">الحالة: <b>' + esc(o.status_label) + '</b> · الإجمالي: ' + o.total_amount + ' ' + esc(o.currency) + '</div></div>';
    } catch (err) { $('sf-trk-res').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
  });

  init().catch((e) => toast(e.message, true));
})();
