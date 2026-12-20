(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = 'at_erp_token_v1';
  let token = localStorage.getItem(TOKEN_KEY) || '';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function toast(msg, isErr) { const el = $('toast'); if (!el) return; el.textContent = msg; el.classList.toggle('err', Boolean(isErr)); el.classList.remove('hidden'); setTimeout(() => el.classList.add('hidden'), 4000); }
  async function api(url, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = await fetch(url, { ...opts, headers }), d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || ('خطأ ' + r.status));
    return d;
  }
  const showView = (id) => { for (const v of ['view-setup', 'view-login', 'view-console']) $(v).classList.toggle('hidden', v !== id); };

  async function loadInventoryTab() {
    try {
      const [cats, prods, st] = await Promise.all([api('/api/v1/inventory/categories'), api('/api/v1/inventory/products?limit=40'), api('/api/v1/inventory/stock')]);
      $('pr-cat').innerHTML = (cats.categories || []).map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join('');
      $('list-products').innerHTML = (prods.products || []).map((p) => '<div class="row-item"><b>' + esc(p.name) + '</b> (' + esc(p.sku) + ')<div class="muted">' + esc(p.condition_label) + ' · بيع: ' + p.retail_price + ' ' + esc(p.price_currency) + '</div></div>').join('') || '<p class="muted">لا توجد أصناف مضافة بعد.</p>';
      $('list-stock').innerHTML = (st.stock || []).map((s) => '<div class="row-item"><b>' + esc(s.product_name) + '</b> — فرع: ' + esc(s.branch_id) + '<div class="muted">المتاح: <b>' + s.qty_on_hand + '</b> · قيد التحويل: ' + s.qty_in_transit + ' · متوسط التكلفة: ' + s.avg_cost_base + ' ' + esc(s.base_currency) + '</div></div>').join('') || '<p class="muted">لا توجد أرصدة مخزنية بعد.</p>';
    } catch (e) { toast(e.message, true); }
  }

  async function loadConsole() {
    const u = (await api('/api/v1/auth/me')).user;
    $('hdr-user').textContent = u.name + ' (' + (u.is_super_admin ? 'المدير العام' : u.branch_id) + ')';
    $('hdr-user').classList.remove('hidden'); $('btn-logout').classList.remove('hidden'); showView('view-console');
    const [br, cur] = await Promise.all([api('/api/v1/branches'), api('/api/v1/settings/currency')]);
    $('hdr-cur').textContent = cur.base_currency; $('cur-base').value = cur.base_currency; $('cur-usd-sar').value = cur.rates.usdToSar; $('cur-sar-yer').value = cur.rates.sarToYer;
    $('list-branches').innerHTML = (br.branches || []).map((b) => '<div class="row-item"><b>' + esc(b.name) + '</b> (' + esc(b.code) + ')<div class="muted">' + esc(b.address) + ' · ' + esc(b.hours) + '</div></div>').join('');
    $('sv-branch').innerHTML = (br.branches || []).map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    $('st-branch').innerHTML = (br.branches || []).map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    try { const st = await api('/api/v1/staff'); $('list-staff').innerHTML = (st.staff || []).map((s) => '<div class="row-item"><b>' + esc(s.name) + '</b> (' + esc(s.username) + ') — فرع: <b>' + esc(s.branch_id) + '</b> · ' + esc(s.role) + ' · سقف خصم: ' + s.max_discount_pct + '%</div>').join('') || '<p class="muted">لا يوجد موظفون مضافون بعد.</p>'; } catch (e) { $('list-staff').innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; }
    try { const au = await api('/api/v1/audit?limit=15'); $('list-audit').innerHTML = (au.logs || []).map((l) => '<div class="row-item"><b>' + esc(l.action) + '</b> · ' + esc(l.summary) + '<div class="muted">' + esc(l.actor_name) + ' · ' + esc(l.created_at.slice(0, 19).replace('T', ' ')) + '</div></div>').join('') || '<p class="muted">لا توجد عمليات مسجلة بعد.</p>'; } catch (e) { $('list-audit').innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; }
    await loadInventoryTab();
  }

  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const t = btn.getAttribute('data-tab');
      $('tab-core').classList.toggle('hidden', t !== 'core');
      $('tab-inventory').classList.toggle('hidden', t !== 'inventory');
      $('tab-service').classList.toggle('hidden', t !== 'service');
      if (t === 'service') loadService();
    });
  });

  async function loadService() {
    try { const d = await api('/api/v1/service-desk');
      $('list-service').innerHTML = (d.jobs || []).map((j) => '<div class="row-item"><b>' + esc(j.job_no) + '</b> · ' + esc(j.customer_name) + '<div class="muted">' + esc(j.kind) + ' · ' + esc(j.status) + ' · فرع: ' + esc(j.branch_id) + ' · ' + esc(j.issue) + '</div></div>').join('') || '<p class="muted">لا أوامر خدمة بعد.</p>';
    } catch (err) { $('list-service').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
  }
  $('form-service').addEventListener('submit', async (e) => { e.preventDefault(); try {
    await api('/api/v1/service-desk', { method: 'POST', body: JSON.stringify({ branch_id: $('sv-branch').value, kind: $('sv-kind').value, customer_name: $('sv-customer').value, customer_phone: $('sv-phone').value, device_model: $('sv-device').value, issue: $('sv-issue').value, ownership_proof: $('sv-owner').checked, customer_consent: $('sv-consent').checked, backup_choice: $('sv-backup').value, data_loss_ack: $('sv-ack').checked }) });
    e.target.reset(); toast('تم استلام الجهاز وإنشاء أمر الخدمة ✓'); await loadService();
  } catch (err) { toast(err.message, true); } });
  $('form-setup').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/auth/setup', { method: 'POST', body: JSON.stringify({ name: $('su-name').value, username: $('su-user').value, password: $('su-pass').value }) }); token = d.token; localStorage.setItem(TOKEN_KEY, token); toast('تم إنشاء حساب المدير العام بنجاح'); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-login').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ username: $('li-user').value, password: $('li-pass').value }) }); token = d.token; localStorage.setItem(TOKEN_KEY, token); toast('مرحباً ' + d.user.name); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-currency').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/settings/currency', { method: 'PUT', body: JSON.stringify({ base_currency: $('cur-base').value, usd_to_sar: Number($('cur-usd-sar').value), sar_to_yer: Number($('cur-sar-yer').value) }) }); toast('تم حفظ العملة الأساسية وأسعار الصرف ✓'); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-staff').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/staff', { method: 'POST', body: JSON.stringify({ name: $('st-name').value, username: $('st-user').value, password: $('st-pass').value, branch_id: $('st-branch').value, role: $('st-role').value, max_discount_pct: Number($('st-disc').value) }) }); e.target.reset(); toast('تم إضافة الموظف وربطه بفرعه بنجاح ✓'); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-product').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/inventory/products', { method: 'POST', body: JSON.stringify({ category_id: $('pr-cat').value, sku: $('pr-sku').value, barcode: $('pr-barcode').value, name: $('pr-name').value, default_condition: $('pr-cond').value, cost_price: Number($('pr-cost').value), retail_price: Number($('pr-retail').value) }) }); e.target.reset(); toast('تمت إضافة الصنف للكتالوج بنجاح ✓'); await loadInventoryTab(); } catch (err) { toast(err.message, true); } });
  $('form-imei-lookup').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const d = await api('/api/v1/imei/lookup/' + encodeURIComponent($('imei-q').value.trim()));
      const u = d.unit;
      const tl = (d.timeline || []).map((ev) => '<div class="row-item"><b>' + esc(ev.event_type) + '</b> · ' + esc(ev.note) + '<div class="muted">' + esc(ev.created_at.slice(0, 19).replace('T', ' ')) + ' · ' + esc(ev.actor_name) + '</div></div>').join('');
      $('imei-result').innerHTML = '<div class="row-item"><b>' + esc(u.product_name) + '</b> — IMEI: <b>' + esc(u.imei1) + '</b><div class="muted">الفرع: ' + esc(u.branch_name) + ' · الحالة: ' + esc(u.condition_label) + ' · الوضع: ' + esc(u.status_label) + '</div></div>' + tl;
    } catch (err) { $('imei-result').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
  });
  $('btn-logout').addEventListener('click', async () => { try { await api('/api/v1/auth/logout', { method: 'POST' }); } catch (e) {} token = ''; localStorage.removeItem(TOKEN_KEY); $('hdr-user').classList.add('hidden'); $('btn-logout').classList.add('hidden'); showView('view-login'); });
  (async () => { const st = await api('/api/v1/auth/state'); if (!st.initialized) return showView('view-setup'); if (token) { try { return await loadConsole(); } catch (e) { token = ''; localStorage.removeItem(TOKEN_KEY); } } showView('view-login'); })().catch((e) => toast(e.message, true));
})();
