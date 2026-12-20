(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = 'at_erp_token_v1';
  let token = localStorage.getItem(TOKEN_KEY) || '';
  let currentUser = null;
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
      $('list-stock').innerHTML = (st.stock || []).map((s) => '<div class="row-item"><b>' + esc(s.product_name) + '</b> — فرع: ' + esc(s.branch_id) + '<div class="muted">المتاح: <b>' + s.qty_on_hand + '</b> · متوسط التكلفة: ' + s.avg_cost_base + ' ' + esc(s.base_currency) + '</div></div>').join('') || '<p class="muted">لا توجد أرصدة مخزنية بعد.</p>';
    } catch (e) {}
  }

  async function loadPosTab() {
    try {
      const [sales, held, inst, shifts] = await Promise.all([api('/api/v1/pos/sales?limit=20'), api('/api/v1/pos/held-carts'), api('/api/v1/installments'), api('/api/v1/shifts?status=open')]);
      $('shift-status').innerHTML = (shifts.shifts || []).map((s) => '<div class="row-item"><b>' + esc(s.shift_no) + '</b> — فرع: ' + esc(s.branch_id) + '<div class="muted">مفتوحة بواسطة: ' + esc(s.opened_by_name) + '</div></div>').join('') || '<p class="muted">لا توجد وردية مفتوحة حالياً.</p>';
      $('list-sales').innerHTML = (sales.sales || []).map((s) => '<div class="row-item"><b>' + esc(s.invoice_no) + '</b> (' + esc(s.sale_type) + ')<div class="muted">الإجمالي: <b>' + s.base_total_amount + ' ' + esc(s.base_currency) + '</b></div></div>').join('') || '<p class="muted">لا توجد فواتير مبيعات بعد.</p>';
      $('list-held').innerHTML = (held.carts || []).map((c) => '<div class="row-item"><b>' + esc(c.hold_no) + '</b> — ' + esc(c.customer_name) + '</div>').join('') || '<p class="muted">لا توجد سلات معلّقة.</p>';
      $('list-installments').innerHTML = (inst.plans || []).map((p) => '<div class="row-item"><b>' + esc(p.plan_no) + '</b> — ' + esc(p.customer_name) + '<div class="muted">المتبقي: <b>' + p.remaining_base + ' ' + esc(p.base_currency) + '</b></div></div>').join('') || '<p class="muted">لا توجد خطط تقسيط بعد.</p>';
    } catch (e) {}
  }

  async function loadRepairsTab() {
    try {
      const [reps, custs, aband] = await Promise.all([api('/api/v1/repairs?limit=25'), api('/api/v1/crm/customers'), api('/api/v1/repairs/abandoned/candidates')]);
      $('list-repairs').innerHTML = (reps.tickets || []).map((t) => '<div class="row-item"><b>' + esc(t.ticket_no) + '</b> — ' + esc(t.customer_name) + '<div class="muted">الحالة: <b>' + esc(t.status) + '</b> · الإجمالي: ' + t.total_base + ' ' + esc(t.base_currency) + '</div></div>').join('') || '<p class="muted">لا توجد تذاكر صيانة بعد.</p>';
      $('list-customers').innerHTML = (custs.customers || []).map((c) => '<div class="row-item"><b>' + esc(c.name) + '</b> (' + esc(c.code) + ')<div class="muted">الرصيد الآجل: ' + c.balance_base + ' SAR</div></div>').join('') || '<p class="muted">لا يوجد عملاء مسجلون بعد.</p>';
      $('list-abandoned').innerHTML = (aband.candidates || []).map((t) => '<div class="row-item"><b>' + esc(t.ticket_no) + '</b> — ' + esc(t.customer_name) + '</div>').join('') || '<p class="muted">لا توجد أجهزة متأخرة تتجاوز ' + aband.threshold_days + ' يوماً.</p>';
    } catch (e) {}
  }

  async function loadAccountingTab() {
    try {
      const [dash, tb] = await Promise.all([api('/api/v1/reports/dashboard'), api('/api/v1/accounting/trial-balance')]);
      const p = dash.period;
      $('smart-kpis').innerHTML =
        '<div class="row-item">إيرادات المبيعات والصيانة: <b>' + p.total_revenue_base + ' ' + esc(p.base_currency) + '</b> · مجمل الربح: <b>' + p.gross_profit_base + '</b> (' + p.gross_margin_pct + '%)</div>' +
        '<div class="row-item">المصروفات: <b>' + p.expenses_base + '</b> · الرواتب: <b>' + p.payroll_base + '</b> · صافي الربح: <b>' + p.net_profit_base + ' ' + esc(p.base_currency) + '</b></div>' +
        '<div class="row-item">قيمة المخزون: <b>' + p.inventory_value_base + '</b> · الديون المدينة (لنا): <b>' + p.receivables_base + '</b> · الدائنة (علينا): <b>' + p.payables_base + '</b></div>';
      $('smart-alerts').innerHTML = (dash.alerts || []).map((a) => '<div class="row-item"><b>[' + esc(a.severity) + ']</b> ' + esc(a.message) + '</div>').join('') || '<p class="muted">لا توجد تنبيهات حرجة حالياً ✓</p>';
      const nonZero = (tb.accounts || []).filter((a) => a.total_debit_base > 0 || a.total_credit_base > 0);
      $('trial-balance').innerHTML =
        '<div class="row-item">التوازن: <b>' + (tb.is_balanced ? 'متوازن ✓' : 'غير متوازن') + '</b> · مدين: ' + tb.total_debit_base + ' · دائن: ' + tb.total_credit_base + ' ' + esc(tb.base_currency) + '</div>' +
        (nonZero.map((a) => '<div class="row-item"><b>' + esc(a.code) + ' — ' + esc(a.name) + '</b><div class="muted">مدين: ' + a.total_debit_base + ' · دائن: ' + a.total_credit_base + ' · الصافي: ' + a.net_balance_base + '</div></div>').join('') || '<p class="muted">لا توجد قيود مرحّلة بعد.</p>');
    } catch (e) {}
  }

  async function loadGrowthTab() {
    try {
      const [ords, ins, conf, ver] = await Promise.all([
        api('/api/v1/storefront/orders'),
        api('/api/v1/ai/insights'),
        api('/api/v1/sync/conflicts?status=open'),
        api('/api/v1/mobile/version'),
      ]);
      $('list-sf-orders').innerHTML = (ords.orders || []).map((o) => '<div class="row-item"><b>' + esc(o.order_no) + '</b> — ' + esc(o.customer_name) + ' (' + esc(o.status) + ') · ' + o.base_total_amount + ' ' + esc(o.base_currency) + '</div>').join('') || '<p class="muted">لا توجد طلبات متجر إلكتروني بعد.</p>';
      $('list-ai-insights').innerHTML = (ins.recommendations || []).map((r) => '<div class="row-item"><b>' + esc(r.title) + '</b><div class="muted">' + esc(r.detail) + '</div></div>').join('');
      $('sync-conflicts-box').innerHTML = (conf.conflicts || []).map((c) => '<div class="row-item"><b>' + esc(c.conflict_no) + '</b> · ' + esc(c.reason) + '</div>').join('') || '<p class="muted">لا توجد تعارضات مزامنة مفتوحة ✓</p>';
      $('android-ver-box').innerHTML = ver.latest ? '<div class="row-item"><b>Android App:</b> ' + esc(ver.latest.app_id) + ' v' + esc(ver.latest.version_name) + ' (code ' + ver.latest.version_code + ')</div>' : '';
    } catch (e) {}
  }

  async function loadConsole() {
    currentUser = (await api('/api/v1/auth/me')).user;
    $('hdr-user').textContent = currentUser.name + ' (' + (currentUser.is_super_admin ? 'المدير العام' : currentUser.branch_id) + ')';
    $('hdr-user').classList.remove('hidden'); $('btn-logout').classList.remove('hidden'); showView('view-console');
    const [br, cur] = await Promise.all([api('/api/v1/branches'), api('/api/v1/settings/currency')]);
    $('hdr-cur').textContent = cur.base_currency; $('cur-base').value = cur.base_currency; $('cur-usd-sar').value = cur.rates.usdToSar; $('cur-sar-yer').value = cur.rates.sarToYer;
    $('list-branches').innerHTML = (br.branches || []).map((b) => '<div class="row-item"><b>' + esc(b.name) + '</b> (' + esc(b.code) + ')<div class="muted">' + esc(b.address) + ' · ' + esc(b.hours) + '</div></div>').join('');
    $('sv-branch').innerHTML = (br.branches || []).map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    $('st-branch').innerHTML = (br.branches || []).map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    try { const st = await api('/api/v1/staff'); $('list-staff').innerHTML = (st.staff || []).map((s) => '<div class="row-item"><b>' + esc(s.name) + '</b> (' + esc(s.username) + ') — فرع: <b>' + esc(s.branch_id) + '</b> · ' + esc(s.role) + '</div>').join('') || '<p class="muted">لا يوجد موظفون مضافون بعد.</p>'; } catch (e) {}
    try { const au = await api('/api/v1/audit?limit=15'); $('list-audit').innerHTML = (au.logs || []).map((l) => '<div class="row-item"><b>' + esc(l.action) + '</b> · ' + esc(l.summary) + '<div class="muted">' + esc(l.actor_name) + ' · ' + esc(l.created_at.slice(0, 19).replace('T', ' ')) + '</div></div>').join('') || '<p class="muted">لا توجد عمليات مسجلة بعد.</p>'; } catch (e) {}
    await Promise.all([loadInventoryTab(), loadPosTab(), loadRepairsTab(), loadAccountingTab(), loadService(), loadGrowthTab()]);
  }

  async function loadService() {
    try { const d = await api('/api/v1/service-desk');
      $('list-service').innerHTML = (d.jobs || []).map((j) => '<div class="row-item"><b>' + esc(j.job_no) + '</b> · ' + esc(j.customer_name) + '<div class="muted">' + esc(j.kind) + ' · ' + esc(j.status) + ' · فرع: ' + esc(j.branch_id) + ' · ' + esc(j.issue) + '</div></div>').join('') || '<p class="muted">لا أوامر خدمة بعد.</p>';
    } catch (err) { $('list-service').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
  }
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const t = btn.getAttribute('data-tab');
      for (const id of ['core', 'inventory', 'pos', 'repairs', 'accounting', 'service', 'growth']) $('tab-' + id).classList.toggle('hidden', t !== id);
    });
  });

  $('form-setup').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/auth/setup', { method: 'POST', body: JSON.stringify({ name: $('su-name').value, username: $('su-user').value, password: $('su-pass').value }) }); token = d.token; localStorage.setItem(TOKEN_KEY, token); toast('تم إنشاء حساب المدير العام بنجاح'); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-login').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ username: $('li-user').value, password: $('li-pass').value }) }); token = d.token; localStorage.setItem(TOKEN_KEY, token); toast('مرحباً ' + d.user.name); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-currency').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/settings/currency', { method: 'PUT', body: JSON.stringify({ base_currency: $('cur-base').value, usd_to_sar: Number($('cur-usd-sar').value), sar_to_yer: Number($('cur-sar-yer').value) }) }); toast('تم حفظ العملة الأساسية وأسعار الصرف ✓'); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-staff').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/staff', { method: 'POST', body: JSON.stringify({ name: $('st-name').value, username: $('st-user').value, password: $('st-pass').value, pin: $('st-pin').value, branch_id: $('st-branch').value, role: $('st-role').value, max_discount_pct: Number($('st-disc').value) }) }); e.target.reset(); toast('تم إضافة الموظف وربطه بفرعه بنجاح ✓'); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-product').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/inventory/products', { method: 'POST', body: JSON.stringify({ category_id: $('pr-cat').value, sku: $('pr-sku').value, barcode: $('pr-barcode').value, name: $('pr-name').value, default_condition: $('pr-cond').value, cost_price: Number($('pr-cost').value), retail_price: Number($('pr-retail').value) }) }); e.target.reset(); toast('تمت إضافة الصنف للكتالوج بنجاح ✓'); await loadInventoryTab(); } catch (err) { toast(err.message, true); } });
  $('form-imei-lookup').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/imei/lookup/' + encodeURIComponent($('imei-q').value.trim())); const u = d.unit; const tl = (d.timeline || []).map((ev) => '<div class="row-item"><b>' + esc(ev.event_type) + '</b> · ' + esc(ev.note) + '</div>').join(''); $('imei-result').innerHTML = '<div class="row-item"><b>' + esc(u.product_name) + '</b> — IMEI: <b>' + esc(u.imei1) + '</b></div>' + tl; } catch (err) { $('imei-result').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; } });
  $('form-shift-open').addEventListener('submit', async (e) => { e.preventDefault(); try { const body = { opening_cash_sar: Number($('sh-sar').value), opening_cash_yer: Number($('sh-yer').value), opening_cash_usd: Number($('sh-usd').value) }; if (currentUser && currentUser.is_super_admin) body.branch_id = $('st-branch').value || 'abutamim'; await api('/api/v1/shifts/open', { method: 'POST', body: JSON.stringify(body) }); toast('تم فتح الوردية بنجاح ✓'); await loadPosTab(); } catch (err) { toast(err.message, true); } });
  $('form-warranty-verify').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/warranties/verify/' + encodeURIComponent($('wr-q').value.trim())); const w = d.warranty; $('warranty-result').innerHTML = '<div class="row-item"><b>' + esc(w.warranty_no) + '</b> — ' + esc(w.product_name) + ' (' + esc(w.effective_status) + ')</div>'; } catch (err) { $('warranty-result').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; } });
  $('form-repair').addEventListener('submit', async (e) => { e.preventDefault(); try { const body = { customer_name: $('rp-cname').value, customer_phone: $('rp-cphone').value, service_type: $('rp-stype').value, device_model: $('rp-model').value, reported_issue: $('rp-issue').value }; if (currentUser && currentUser.is_super_admin) body.branch_id = 'abutamim'; await api('/api/v1/repairs', { method: 'POST', body: JSON.stringify(body) }); e.target.reset(); toast('تم فتح التذكرة بنجاح ✓'); await loadRepairsTab(); } catch (err) { toast(err.message, true); } });
  $('form-expense').addEventListener('submit', async (e) => { e.preventDefault(); try { const body = { category: $('ex-cat').value, currency: $('ex-cur').value, amount: Number($('ex-amt').value), description: $('ex-desc').value }; if (currentUser && currentUser.is_super_admin) body.branch_id = 'abutamim'; await api('/api/v1/accounting/expenses', { method: 'POST', body: JSON.stringify(body) }); e.target.reset(); toast('تم تسجيل المصروف وترحيله بنجاح ✓'); await loadAccountingTab(); } catch (err) { toast(err.message, true); } });
  $('form-ai').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/ai/ask', { method: 'POST', body: JSON.stringify({ prompt: $('ai-prompt').value }) }); $('ai-answer').innerHTML = '<div class="row-item"><b>[' + esc(d.intent) + ']</b><pre class="ai-pre">' + esc(d.answer) + '</pre></div>'; } catch (err) { toast(err.message, true); } });
  $('btn-logout').addEventListener('click', async () => { try { await api('/api/v1/auth/logout', { method: 'POST' }); } catch (e) {} token = ''; localStorage.removeItem(TOKEN_KEY); $('hdr-user').classList.add('hidden'); $('btn-logout').classList.add('hidden'); showView('view-login'); });
  (async () => { const st = await api('/api/v1/auth/state'); if (!st.initialized) return showView('view-setup'); if (token) { try { return await loadConsole(); } catch (e) { token = ''; localStorage.removeItem(TOKEN_KEY); } } showView('view-login'); })().catch((e) => toast(e.message, true));
  $('form-service').addEventListener('submit', async (e) => { e.preventDefault(); try {
    await api('/api/v1/service-desk', { method: 'POST', body: JSON.stringify({ branch_id: $('sv-branch').value, kind: $('sv-kind').value, customer_name: $('sv-customer').value, customer_phone: $('sv-phone').value, device_model: $('sv-device').value, issue: $('sv-issue').value, ownership_proof: $('sv-owner').checked, customer_consent: $('sv-consent').checked, backup_choice: $('sv-backup').value, data_loss_ack: $('sv-ack').checked }) });
    e.target.reset(); toast('تم استلام الجهاز وإنشاء أمر الخدمة ✓'); await loadService();
  } catch (err) { toast(err.message, true); } });
})();
