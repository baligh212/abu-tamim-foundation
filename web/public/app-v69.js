(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }
  waitBridge((erp) => {
    const { api, toast, esc, printLinks, openModal, closeModal } = erp;
    const cartItems = [], cartPays = [];
    function renderPosCart() {
      const itemsBox = $('mc-items-list'), paysBox = $('mc-pays-list'), totBox = $('mc-totals'); if (!itemsBox) return;
      const cur = ($('mc-cur') && $('mc-cur').value) || 'SAR', disc = Math.max(0, Math.min(100, Number(($('mc-disc') && $('mc-disc').value) || 0)));
      let sub = 0;
      itemsBox.innerHTML = cartItems.map((it, idx) => { const line = Math.round(it.unit_price * it.qty * 100) / 100; sub += line; return '<div class="row-item"><b>' + esc(it.name) + '</b> × ' + it.qty + (it.imei1 ? (' [' + esc(it.imei1) + ']') : '') + ' = <b>' + line + ' ' + esc(cur) + '</b> <button type="button" class="btn-print btn-mc-rm-it" data-idx="' + idx + '">✕</button></div>'; }).join('') || '<p class="muted">السلة فارغة — أضف صنفاً أو أكثر بالأعلى.</p>';
      const net = Math.round(sub * (1 - disc / 100) * 100) / 100, paidSum = Math.round(cartPays.reduce((a, p) => a + p.amount, 0) * 100) / 100;
      if (paysBox) paysBox.innerHTML = cartPays.map((p, idx) => '<div class="row-item">' + esc((window.AtArLabel||((v)=>v))(p.payment_method)) + ' — <b>' + p.amount + ' ' + esc(p.currency) + '</b> <button type="button" class="btn-print btn-mc-rm-pay" data-idx="' + idx + '">✕</button></div>').join('') || '<p class="muted">لم تُضف دفعات مقسّمة (اختياري).</p>';
      if (totBox) totBox.innerHTML = 'المجموع: <b>' + sub + '</b> · بعد الخصم: <b>' + net + ' ' + esc(cur) + '</b> · المدفوع: <b>' + paidSum + '</b>';
    }
    function syncV69Selects() {
      const brs = erp.getBranches ? (erp.getBranches() || []) : [], prods = erp.getProducts ? (erp.getProducts() || []) : [], staff = erp.getStaff ? (erp.getStaff() || []) : [];
      const brOpts = brs.map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
      for (const id of ['mc-branch', 'up-branch', 'hr-branch']) if ($(id) && !$(id).options.length) $(id).innerHTML = brOpts;
      if ($('mc-product')) $('mc-product').innerHTML = prods.map((p) => '<option value="' + esc(p.id) + '" data-price="' + p.retail_price + '" data-name="' + esc(p.name) + '">' + esc(p.name) + ' (' + p.retail_price + ' ' + esc(p.price_currency) + ')</option>').join('') || '<option value="">أضف صنفاً أولاً</option>';
      if ($('up-product')) $('up-product').innerHTML = prods.filter((p) => p.is_serialized).map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('') || '<option value="">أضف هاتفاً مسلسلاً أولاً</option>';
      if ($('hr-staff')) $('hr-staff').innerHTML = staff.map((s) => '<option value="' + esc(s.id) + '">' + esc(s.name) + ' (' + esc((window.AtBranchLabel||((v)=>v))(s.branch_id)) + ')</option>').join('') || '<option value="">أضف موظفاً أولاً</option>';
      if ($('hr-month') && !$('hr-month').value) $('hr-month').value = new Date().toISOString().slice(0, 7);
    }
    if ($('btn-mc-add-item')) $('btn-mc-add-item').addEventListener('click', () => { const sel = $('mc-product'); if (!sel || !sel.value) return; const opt = sel.selectedOptions[0]; cartItems.push({ product_id: sel.value, name: opt.getAttribute('data-name') || opt.textContent, unit_price: Number(opt.getAttribute('data-price')) || 0, qty: Math.max(1, Number($('mc-qty').value) || 1), imei1: ($('mc-imei').value || '').trim() }); $('mc-imei').value = ''; $('mc-qty').value = '1'; renderPosCart(); });
    if ($('btn-mc-add-pay')) $('btn-mc-add-pay').addEventListener('click', () => { const amt = Number($('mc-pay-amt').value) || 0; if (amt <= 0) return toast('أدخل مبلغ الدفعة', true); cartPays.push({ payment_method: $('mc-pay-method').value, currency: $('mc-pay-cur').value, amount: amt }); $('mc-pay-amt').value = ''; renderPosCart(); });
    if ($('mc-items-list')) $('mc-items-list').addEventListener('click', (e) => { const b = e.target.closest('.btn-mc-rm-it'); if (b) { cartItems.splice(Number(b.getAttribute('data-idx')), 1); renderPosCart(); } });
    if ($('mc-pays-list')) $('mc-pays-list').addEventListener('click', (e) => { const b = e.target.closest('.btn-mc-rm-pay'); if (b) { cartPays.splice(Number(b.getAttribute('data-idx')), 1); renderPosCart(); } });
    if ($('mc-disc')) $('mc-disc').addEventListener('input', renderPosCart);
    if ($('mc-cur')) $('mc-cur').addEventListener('change', renderPosCart);
    if ($('btn-mc-checkout')) $('btn-mc-checkout').addEventListener('click', async () => {
      if (!cartItems.length) return toast('أضف صنفاً واحداً على الأقل للسلة', true);
      try {
        const u = erp.getUser(), body = { sale_type: 'cash', currency: $('mc-cur').value, discount_pct: Number($('mc-disc').value) || 0, customer_name: $('mc-cname').value.trim() || 'عميل نقدي', customer_phone: $('mc-cphone').value.trim(), items: cartItems.map((it) => { const o = { product_id: it.product_id, qty: it.qty }; if (it.imei1) o.imei1 = it.imei1; return o; }), payments: cartPays.length ? cartPays : [{ payment_method: 'cash', currency: $('mc-cur').value, amount: cartItems.reduce((a, it) => a + it.unit_price * it.qty, 0) * (1 - (Number($('mc-disc').value) || 0) / 100) }] };
        if (u && u.is_super_admin && $('mc-branch').value) body.branch_id = $('mc-branch').value;
        const res = await api('/api/v1/pos/sales', { method: 'POST', body: JSON.stringify(body) });
        cartItems.length = 0; cartPays.length = 0; renderPosCart(); const inv = res.invoice;
        toast(res.offline_queued ? res.message : ('تم إصدار فاتورة السلة ' + inv.invoice_no + ' ✓'));
        if (inv && $('mc-result')) $('mc-result').innerHTML = '<div class="row-item"><b>فاتورة: ' + esc(inv.invoice_no) + '</b> — ' + inv.base_total_amount + ' ' + esc(inv.base_currency) + (res.offline_queued ? '' : ('<div class="row-actions">' + printLinks('sale', 'id', inv.id) + '</div>')) + '</div>';
        await Promise.all([erp.reloadPos(), erp.reloadInventory(), erp.reloadAccounting()]);
      } catch (err) { toast(err.message, true); }
    });
    async function loadUsedPurchases() { const box = $('list-used-purchases'); if (!box) return; try { const d = await api('/api/v1/used-purchases'); box.innerHTML = (d.vouchers || []).map((v) => '<div class="row-item"><b>' + esc(v.voucher_no) + '</b> — ' + esc(v.product_name) + ' · IMEI: <b>' + esc(v.imei1) + '</b> · البائع: ' + esc(v.seller_name) + ' · <b>' + v.amount + ' ' + esc(v.currency) + '</b><div class="row-actions"><a class="btn-print" href="/print?type=used_purchase&id=' + encodeURIComponent(v.id) + '&size=a4" target="_blank" rel="noopener">📄 طباعة سند الشراء</a><button type="button" class="btn-print btn-media-open" data-etype="used_purchase" data-eid="' + esc(v.id) + '" data-etitle="' + esc(v.voucher_no) + '">📸 صور الجهاز</button></div></div>').join('') || '<p class="muted">لا توجد سندات شراء مستعمل بعد.</p>'; } catch (e) {} }
    if ($('form-used-purchase')) $('form-used-purchase').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const u = erp.getUser(), body = { product_id: $('up-product').value, seller_name: $('up-seller').value.trim(), seller_phone: $('up-phone').value.trim(), seller_national_id: $('up-nid').value.trim(), imei1: $('up-imei').value.trim(), device_condition: $('up-cond').value, battery_health_pct: Number($('up-bat').value) || 85, amount: Number($('up-amt').value) || 0, currency: $('up-cur').value, screen_ok: $('up-chk-scr').checked, biometrics_ok: $('up-chk-bio').checked, camera_ok: $('up-chk-cam').checked, speakers_ok: $('up-chk-spk').checked, icloud_frp_clear: $('up-chk-clr').checked, notes: $('up-notes').value.trim() };
        if (u && u.is_super_admin && $('up-branch').value) body.branch_id = $('up-branch').value;
        const r = await api('/api/v1/used-purchases', { method: 'POST', body: JSON.stringify(body) }); e.target.reset(); toast('تم إصدار سند الشراء ' + r.voucher.voucher_no + ' وإدخال الجهاز للمخزون ✓'); await Promise.all([loadUsedPurchases(), erp.reloadInventory()]);
      } catch (err) { toast(err.message, true); }
    });
    function compressImageToDataUrl(file) {
      return new Promise((resolve, reject) => {
        const rd = new FileReader(); rd.onerror = () => reject(new Error('فشل قراءة الصورة'));
        rd.onload = () => { const img = new Image(); img.onerror = () => reject(new Error('ملف صورة غير صالح')); img.onload = () => { const maxDim = 800; let w = img.width, h = img.height; if (w > maxDim || h > maxDim) { if (w >= h) { h = Math.round(h * maxDim / w); w = maxDim; } else { w = Math.round(w * maxDim / h); h = maxDim; } } const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h); resolve(c.toDataURL('image/jpeg', 0.72)); }; img.src = String(rd.result); };
        rd.readAsDataURL(file);
      });
    }
    async function openMediaModal(eType, eId, title) {
      try {
        const d = await api('/api/v1/media?entity_type=' + encodeURIComponent(eType) + '&entity_id=' + encodeURIComponent(eId));
        const grid = (d.items || []).map((m) => '<div class="media-card"><img src="' + esc(m.url) + '" alt="' + esc(m.caption || title) + '" class="media-thumb" /><div class="muted">' + esc(m.caption || '') + '</div><button type="button" class="btn-print btn-media-del" data-mid="' + esc(m.id) + '">🗑️ حذف</button></div>').join('') || '<p class="muted">لا توجد صور مرفقة بعد.</p>';
        openModal('🖼️ صور — ' + title, '<div class="form-grid"><label>التقاط / اختيار صورة (تُضغط تلقائياً)<input type="file" id="m-med-file" accept="image/*" capture="environment" /></label><label>وصف الصورة (اختياري)<input type="text" id="m-med-cap" placeholder="مثال: خدش أعلى الشاشة / صورة الجهاز" /></label></div><div class="media-grid mt-12">' + grid + '</div>');
        $('m-med-file').addEventListener('change', async (ev) => { const f = ev.target.files && ev.target.files[0]; if (!f) return; try { const dataUrl = await compressImageToDataUrl(f); await api('/api/v1/media', { method: 'POST', body: JSON.stringify({ entity_type: eType, entity_id: eId, data_url: dataUrl, file_name: f.name, caption: ($('m-med-cap') && $('m-med-cap').value.trim()) || '' }) }); toast('تم ضغط ورفع الصورة ✓'); await openMediaModal(eType, eId, title); } catch (err) { toast(err.message, true); } });
        document.querySelectorAll('.btn-media-del').forEach((btn) => btn.addEventListener('click', async () => { try { await api('/api/v1/media/' + encodeURIComponent(btn.getAttribute('data-mid')), { method: 'DELETE' }); toast('تم حذف الصورة ✓'); await openMediaModal(eType, eId, title); } catch (err) { toast(err.message, true); } }));
      } catch (err) { toast(err.message, true); }
    }
    document.addEventListener('click', (e) => { const b = e.target.closest('.btn-media-open'); if (b) openMediaModal(b.getAttribute('data-etype'), b.getAttribute('data-eid'), b.getAttribute('data-etitle') || ''); });
    async function loadHrPreview() {
      const box = $('hr-preview-box'); if (!box) return;
      try {
        const qs = new URLSearchParams({ period_month: ($('hr-month') && $('hr-month').value) || new Date().toISOString().slice(0, 7) });
        if ($('hr-branch') && $('hr-branch').value) qs.set('branch_id', $('hr-branch').value);
        const d = await api('/api/v1/hr/payroll-preview?' + qs.toString());
        const rows = (d.employees || []).map((em) => '<tr><td><b>' + esc(em.name) + '</b></td><td>' + em.commission_base + '</td><td>' + em.advances_deducted_base + '</td><td>' + em.days_present + '</td><td>' + em.days_absent + '</td></tr>').join('');
        box.innerHTML = '<div class="table-wrap"><table class="data-table"><thead><tr><th>الموظف</th><th>عمولات</th><th>سلف</th><th>حضور</th><th>غياب</th></tr></thead><tbody>' + (rows || '<tr><td colspan="5">لا يوجد موظفون نشطون.</td></tr>') + '</tbody></table></div>';
      } catch (e) {}
    }
    if ($('form-hr-comm')) $('form-hr-comm').addEventListener('submit', async (e) => { e.preventDefault(); try { const body = { user_id: $('hr-staff').value, period_month: $('hr-month').value, source_type: $('hr-ctype').value, amount_base: Number($('hr-camt').value), notes: $('hr-note').value.trim() }; const u = erp.getUser(); if (u && u.is_super_admin) body.branch_id = $('hr-branch').value; await api('/api/v1/hr/commissions', { method: 'POST', body: JSON.stringify(body) }); $('hr-camt').value = ''; toast('تم تسجيل العمولة ✓'); await loadHrPreview(); } catch (err) { toast(err.message, true); } });
    if ($('form-hr-adv')) $('form-hr-adv').addEventListener('submit', async (e) => { e.preventDefault(); try { const body = { user_id: $('hr-staff').value, period_month: $('hr-month').value, amount_base: Number($('hr-aamt').value), reason: $('hr-note').value.trim() || 'سلفة موظف' }; const u = erp.getUser(); if (u && u.is_super_admin) body.branch_id = $('hr-branch').value; await api('/api/v1/hr/advances', { method: 'POST', body: JSON.stringify(body) }); $('hr-aamt').value = ''; toast('تم تسجيل السلفة ✓'); await loadHrPreview(); } catch (err) { toast(err.message, true); } });
    if ($('btn-hr-att-p')) $('btn-hr-att-p').addEventListener('click', async () => { try { const body = { user_id: $('hr-staff').value, status: 'present' }; const u = erp.getUser(); if (u && u.is_super_admin) body.branch_id = $('hr-branch').value; await api('/api/v1/hr/attendance', { method: 'POST', body: JSON.stringify(body) }); toast('تم تسجيل الحضور لليوم ✓'); await loadHrPreview(); } catch (err) { toast(err.message, true); } });
    if ($('btn-hr-att-a')) $('btn-hr-att-a').addEventListener('click', async () => { try { const body = { user_id: $('hr-staff').value, status: 'absent' }; const u = erp.getUser(); if (u && u.is_super_admin) body.branch_id = $('hr-branch').value; await api('/api/v1/hr/attendance', { method: 'POST', body: JSON.stringify(body) }); toast('تم تسجيل الغياب لليوم ✓'); await loadHrPreview(); } catch (err) { toast(err.message, true); } });
    if ($('btn-hr-refresh')) $('btn-hr-refresh').addEventListener('click', loadHrPreview);
    async function loadAnalytics() {
      const box = $('analytics-box'); if (!box) return;
      try {
        const d = await api('/api/v1/reports/analytics?days=' + encodeURIComponent(($('an-days') && $('an-days').value) || '30'));
        const top = (d.top_products || []).map((p) => '<li><b>' + esc(p.name) + '</b> — ' + p.units_sold + ' قطعة · ربح: <b>' + p.profit_base + '</b></li>').join('') || '<li class="muted">لا توجد مبيعات</li>';
        const slow = (d.slow_moving_stock || []).map((s) => '<li><b>' + esc(s.name) + '</b> (' + s.qty_on_hand + ') — قيمة محتجزة: ' + s.tied_value_base + '</li>').join('') || '<li class="muted">لا يوجد مخزون راكد ✓</li>';
        const brands = (d.by_brand || []).map((b) => '<li>' + esc(b.brand) + ': ربح <b>' + b.profit_base + '</b></li>').join('') || '<li class="muted">-</li>';
        const cats = (d.by_category || []).map((c) => '<li>' + esc(c.category_name) + ': ربح <b>' + c.profit_base + '</b></li>').join('') || '<li class="muted">-</li>';
        box.innerHTML = '<div class="row-item">متوسط زمن إنجاز الصيانة: <b>' + d.avg_repair_turnaround_hours + ' ساعة</b> (' + d.completed_repairs_measured + ' تذكرة مكتملة)</div><div class="row-item"><b>🏆 الأكثر مبيعاً:</b><ul>' + top + '</ul></div><div class="row-item"><b>🐢 مخزون راكد (بدون بيع خلال ' + d.days + ' يوماً):</b><ul>' + slow + '</ul></div><div class="row-item"><b>🏷️ الأرباح حسب الماركة:</b><ul>' + brands + '</ul></div><div class="row-item"><b>📂 الأرباح حسب التصنيف:</b><ul>' + cats + '</ul></div>';
      } catch (err) { box.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
    }
    if ($('btn-an-load')) $('btn-an-load').addEventListener('click', loadAnalytics);
    document.addEventListener('click', (e) => {
      const b = e.target.closest('.btn-conf-diff'); if (!b) return;
      const conf = (window._atLastConflicts || []).find((x) => x.id === b.getAttribute('data-cid')); if (!conf) return;
      openModal('🔍 مقارنة تعارض المزامنة — ' + conf.conflict_no, '<div class="row-item"><b>السبب:</b> ' + esc(conf.reason) + '</div><div class="diff-grid mt-12"><div><h4>نسخة الجهاز</h4><pre class="ai-pre">' + esc(conf.client_payload_json || '{}') + '</pre></div><div><h4>نسخة الخادم</h4><pre class="ai-pre">' + esc(conf.server_payload_json || '{}') + '</pre></div></div>');
    });
    async function refreshAll() { syncV69Selects(); renderPosCart(); await Promise.all([loadUsedPurchases(), loadHrPreview(), loadAnalytics()]); }
    window.AtV69 = { refreshAll, loadUsedPurchases, loadHrPreview, loadAnalytics };
  });
})();
