(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const AR_LABELS = { active:'نشط', open:'مفتوح', closed:'مغلق', expired:'منتهي', voided:'ملغى', claimed:'تمت المطالبة به', replaced:'مستبدل', cancelled:'ملغى', pending:'بانتظار المعالجة', approved:'معتمد', rejected:'مرفوض', ready:'جاهز', delivered:'تم التسليم', received:'تم الاستلام', new:'جديد', confirmed:'مؤكد', preparing:'قيد التجهيز', completed:'مكتمل' };
  const arLabel = (v) => AR_LABELS[String(v || '')] || v || '';
  let catalogItems = [], selectedCat = '';
  const cart = new Map();

  function toast(msg, isErr) { const el = $('sf-toast'); if (!el) return; el.textContent = msg; el.classList.toggle('err', Boolean(isErr)); el.classList.remove('hidden'); setTimeout(() => el.classList.add('hidden'), 4500); }
  async function api(url, opts = {}) { const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || ('خطأ ' + r.status)); return d; }
  function unitPriceFor(item, cur) { return item.prices && item.prices[cur] !== undefined ? Number(item.prices[cur]) : Number(item.prices.SAR || 0); }

  function renderCart() {
    const cur = $('sf-cur').value || 'SAR'; let count = 0, total = 0; const rows = [];
    cart.forEach((entry, pid) => {
      const up = unitPriceFor(entry.item, cur), sub = Math.round(up * entry.qty * 100) / 100;
      count += entry.qty; total = Math.round((total + sub) * 100) / 100;
      rows.push('<div class="cart-row"><div><b>' + esc(entry.item.title) + '</b><div class="muted">' + up + ' ' + esc(cur) + ' × ' + entry.qty + ' = <b>' + sub + ' ' + esc(cur) + '</b></div></div><div class="cart-qty"><button type="button" class="qty-btn" data-act="dec" data-pid="' + esc(pid) + '">-</button><span>' + entry.qty + '</span><button type="button" class="qty-btn" data-act="inc" data-pid="' + esc(pid) + '">+</button></div></div>');
    });
    const _nc=$('nav-cart-count'); if(_nc)_nc.textContent=String(count); const _tc=$('tile-cart-count'); if(_tc)_tc.textContent=String(count);
    $('sf-cart-total').textContent = total + ' ' + cur;
    $('sf-cart-list').innerHTML = rows.join('') || '<p class="muted">السلة فارغة — اضغط «أضف للسلة» على أي منتج بالأعلى.</p>';
  }

  function renderCatalog() {
    const cur = $('sf-cur').value || 'SAR';
    $('sf-catalog').innerHTML = catalogItems.map((it) => {
      const p = unitPriceFor(it, cur), specs = [it.condition_label, it.storage, it.ram, it.color].filter(Boolean).join(' · ');
      const avail = it.in_stock ? ('متوفر في: ' + it.available_branches.map((b) => esc(b.branch_name)).join(' · ')) : 'غير متوفر حالياً';
      const imgHtml = it.image_url ? ('<img class="prod-img" src="' + esc(it.image_url) + '" alt="' + esc(it.title) + '" loading="lazy" />') : ''; return '<article class="prod-card">' + imgHtml + '<div class="prod-top"><span class="prod-badge">' + esc(it.badge_text || it.category_name || 'منتج أصلي') + '</span><span class="stock-pill' + (it.in_stock ? '' : ' out') + '">' + (it.in_stock ? 'متوفر' : 'نفد') + '</span></div><strong>' + esc(it.title) + '</strong>' + (specs ? '<div class="muted">' + esc(specs) + '</div>' : '') + (it.warranty_days > 0 ? '<div class="muted">ضمان إلكتروني: ' + it.warranty_days + ' يوماً</div>' : '') + '<div class="price">' + p + ' ' + esc(cur) + '</div><div class="muted">' + avail + '</div><button type="button" class="btn-primary btn-add-cart" data-pid="' + esc(it.product_id) + '"' + (it.in_stock ? '' : ' disabled') + '>+ أضف للسلة</button></article>';
    }).join('') || '<p class="muted">لا توجد منتجات منشورة مطابقة للبحث حالياً — يمكن نشر المنتجات من بوابة الإدارة.</p>';
    renderCart();
  }

  async function loadCatalog() {
    const br = $('sf-branch').value, q = $('sf-search').value.trim(), qs = new URLSearchParams();
    if (br) qs.set('branch_id', br); if (selectedCat) qs.set('category_id', selectedCat); if (q) qs.set('q', q);
    const d = await api('/api/v1/storefront/public/catalog?' + qs.toString());
    catalogItems = d.items || [];
    if (d.rates) $('sf-rates-info').textContent = 'سعر الصرف المعتمد: 1 USD = ' + d.rates.usdToSar + ' SAR · 1 SAR = ' + d.rates.sarToYer + ' YER';
    renderCatalog();
  }

  async function runWarrantyVerify(code) {
    try {
      const d = await api('/api/v1/storefront/public/warranty/' + encodeURIComponent(code));
      const w = d.warranty;
      $('sf-wr-res').innerHTML = '<div class="branch-box"><b>' + esc(w.warranty_no) + '</b> — ' + esc(w.product_name) + '<div class="muted">الفرع: ' + esc(w.branch_name) + (w.imei_masked ? ' · IMEI: ' + esc(w.imei_masked) : '') + '</div><div class="muted">الحالة: <b>' + (w.is_valid ? 'ساري المفعول ✓' : esc(arLabel(w.status))) + '</b> · من ' + esc(w.start_date) + ' حتى ' + esc(w.end_date) + '</div></div>';
    } catch (err) { $('sf-wr-res').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
  }

  async function init() {
    const br = await api('/api/v1/storefront/public/branches');
    const list = br.branches || [];
    $('sf-branch').innerHTML = '<option value="">كل الفروع</option>' + list.map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    $('ord-branch').innerHTML = list.map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    $('sf-branches-list').innerHTML = list.map((b) => {
      const firstPhone = String(b.phones || '').split('/')[0].replace(/\D/g, '');
      return '<div class="branch-box"><b>' + esc(b.name) + '</b><div class="muted">' + esc(b.address) + '</div><div class="muted">' + esc(b.phones) + (b.hours ? ' · ' + esc(b.hours) : '') + '</div><div class="branch-actions">' + (b.whatsapp_url ? '<a class="wa-link" href="' + esc(b.whatsapp_url) + '" target="_blank" rel="noopener">تواصل واتساب ↗</a>' : '') + (firstPhone ? '<a class="call-link" href="tel:' + esc(firstPhone) + '">اتصال مباشر</a>' : '') + '</div></div>';
    }).join('');
    await loadCatalog();
    const qrVerify = new URLSearchParams(window.location.search).get('verify');
    if (qrVerify) { openPanel('verify-sec'); $('sf-wr-code').value = qrVerify; await runWarrantyVerify(qrVerify); }
  }

  $('sf-catalog').addEventListener('click', (e) => { const btn = e.target.closest('.btn-add-cart'); if (!btn) return; const pid = btn.getAttribute('data-pid'); const item = catalogItems.find((x) => x.product_id === pid); if (!item) return; const cur = cart.get(pid); cart.set(pid, { item, qty: cur ? Math.min(20, cur.qty + 1) : 1 }); renderCart(); toast('تمت إضافة «' + item.title + '» إلى السلة ✓'); });
  $('sf-cart-list').addEventListener('click', (e) => { const btn = e.target.closest('.qty-btn'); if (!btn) return; const pid = btn.getAttribute('data-pid'), act = btn.getAttribute('data-act'), entry = cart.get(pid); if (!entry) return; if (act === 'inc') entry.qty = Math.min(20, entry.qty + 1); else { entry.qty -= 1; if (entry.qty <= 0) cart.delete(pid); } renderCart(); });
  $('sf-cats').addEventListener('click', (e) => { const chip = e.target.closest('.chip'); if (!chip) return; $('sf-cats').querySelectorAll('.chip').forEach((c) => c.classList.remove('active')); chip.classList.add('active'); selectedCat = chip.getAttribute('data-cat') || ''; loadCatalog().catch((err) => toast(err.message, true)); });
  $('sf-cur').addEventListener('change', renderCatalog);
  $('sf-branch').addEventListener('change', () => loadCatalog().catch((e) => toast(e.message, true)));
  $('sf-btn-search').addEventListener('click', () => loadCatalog().catch((e) => toast(e.message, true)));
  $('sf-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); loadCatalog().catch((err) => toast(err.message, true)); } });
  $('sf-order-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!cart.size) return toast('أضف منتجاً واحداً على الأقل إلى السلة قبل التأكيد', true);
    const items = []; cart.forEach((entry, pid) => items.push({ product_id: pid, qty: entry.qty }));
    try {
      const d = await api('/api/v1/storefront/public/orders', { method: 'POST', body: JSON.stringify({ branch_id: $('ord-branch').value, currency: $('sf-cur').value, customer_name: $('ord-name').value, customer_phone: $('ord-phone').value, delivery_type: $('ord-deliv').value, delivery_address: $('ord-addr').value, notes: $('ord-notes').value, items }) });
      const o = d.order; cart.clear(); renderCart(); $('sf-order-form').reset();
      $('ord-result').innerHTML = '<div class="branch-box"><b>تم تسجيل الطلب بنجاح: ' + esc(o.order_no) + '</b><div class="muted">رمز التتبع السري (احفظه): <b>' + esc(o.tracking_token || '') + '</b></div><div class="muted">الفرع: ' + esc(o.branch_name) + ' · الإجمالي: <b>' + o.total_amount + ' ' + esc(o.currency) + '</b></div><div class="branch-actions"><a class="wa-link" href="' + esc(o.whatsapp_url) + '" target="_blank" rel="noopener">إرسال وتأكيد الطلب عبر واتساب الفرع ↗</a></div></div>';
      toast('تم تسجيل طلبك رقم ' + o.order_no + ' ✓');
    } catch (err) { toast(err.message, true); }
  });
  $('sf-warranty-form').addEventListener('submit', (e) => { e.preventDefault(); runWarrantyVerify($('sf-wr-code').value.trim()); });
  $('sf-track-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const d = await api('/api/v1/storefront/public/orders/track/' + encodeURIComponent($('sf-trk-code').value.trim())); const o = d.order; $('sf-trk-res').innerHTML = '<div class="branch-box"><b>' + esc(o.order_no) + '</b> — ' + esc(o.branch_name) + '<div class="muted">الحالة: <b>' + esc(o.status_label) + '</b> · الإجمالي: ' + o.total_amount + ' ' + esc(o.currency) + '</div></div>'; } catch (err) { $('sf-trk-res').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
  });

  async function loadMaintenancePrices() {
    try {
      const d = await api('/api/v1/storefront/public/maintenance-prices');
      const box = $('sf-maint-prices'); if (!box) return;
      box.innerHTML = (d.items || []).map((it) => '<div class="mp-card"><div><b>' + esc(it.service) + '</b><div class="muted">' + esc(it.category) + '</div></div><span class="mp-price">' + esc(it.price_sar) + ' SAR</span></div>').join('');
    } catch (e) {}
  }
  if ($('sf-repair-form')) {
    $('sf-repair-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const qs = new URLSearchParams({ branch_id: $('sf-rep-branch').value, code: $('sf-rep-code').value.trim(), phone: $('sf-rep-phone').value.trim() });
        const d = await api('/api/v1/storefront/public/repair-status?' + qs.toString());
        if (!d.found) { $('sf-rep-res').innerHTML = '<div class="branch-box muted">لم يتم العثور على بطاقة صيانة مطابقة.</div>'; return; }
        const t = d.ticket;
        $('sf-rep-res').innerHTML = '<div class="branch-box"><strong>' + esc(t.ticket_no) + ' — ' + esc(t.branch_name) + '</strong><p class="muted">الجهاز: ' + esc(t.device_model || '-') + ' · العطل: ' + esc(t.reported_issue) + '</p><p class="muted">الحالة: <b>' + esc(t.status_label) + '</b>' + (t.total_base > 0 ? (' · التكلفة: <b>' + t.total_base + ' ' + esc(t.base_currency) + '</b>') : '') + '</p></div>';
      } catch (err) { $('sf-rep-res').innerHTML = '<div class="branch-box muted">' + esc(err.message) + '</div>'; }
    });
  }
  if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {}); }
  loadMaintenancePrices();


  const PANEL_TITLES={'catalog-sec':'📱 المنتجات','cart-sec':'🛒 السلة والطلب','verify-sec':'🛡️ الضمان والتتبع والصيانة','services-sec':'🔧 الصيانة والخدمات','branches-sec':'🏪 فروعنا'};
  // v6.9.7: every icon opens its own window containing that section's data;
  // the clean icon home stays behind it. Panels are moved (not cloned) so
  // forms, cart state and listeners are preserved.
  const panelHome={};
  document.querySelectorAll('.sf-panel').forEach((p)=>{ panelHome[p.id]={parent:p.parentNode,next:p.nextSibling}; });
  let openPanelId=null;
  function closeWindow(){
    const ov=$('sf-win-overlay');
    if(openPanelId){ const p=$(openPanelId), h=panelHome[openPanelId];
      if(p&&h){ p.classList.add('hidden'); h.parent.insertBefore(p,h.next); } openPanelId=null; }
    if(ov)ov.classList.add('hidden');
    document.body.classList.remove('sf-win-open');
    if(window.location.hash) history.replaceState(null,'',window.location.pathname+window.location.search);
  }
  function openPanel(id){
    if(!id||id==='home'){ closeWindow(); window.scrollTo({top:0,behavior:'smooth'}); return; }
    const p=$(id); if(!p||!PANEL_TITLES[id])return;
    if(openPanelId&&openPanelId!==id) closeWindow();
    $('sf-win-body').appendChild(p);
    p.classList.remove('hidden');
    $('sf-win-title').textContent=PANEL_TITLES[id];
    $('sf-win-overlay').classList.remove('hidden');
    $('sf-win-body').scrollTop=0;
    document.body.classList.add('sf-win-open');
    openPanelId=id;
    try{ history.replaceState(null,'','#'+id); }catch(e){}
  }
  document.addEventListener('click',(e)=>{ const b=e.target.closest('[data-open]'); if(b) openPanel(b.getAttribute('data-open')); });
  const _ov=$('sf-win-overlay');
  if(_ov)_ov.addEventListener('click',(e)=>{ if(e.target===_ov) closeWindow(); });
  document.addEventListener('keydown',(e)=>{ if(e.key==='Escape'&&openPanelId) closeWindow(); });
  window.addEventListener('popstate',()=>{ if(openPanelId) closeWindow(); });
  const _hash=(window.location.hash||'').replace('#','');
  if(PANEL_TITLES[_hash]) openPanel(_hash);
  init().catch((e) => toast(e.message, true));
})();
