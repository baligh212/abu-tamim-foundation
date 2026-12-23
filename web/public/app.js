(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = 'at_erp_token_v1';
  let token = localStorage.getItem(TOKEN_KEY) || '';
  let currentUser = null;
  let cachedProducts = [], cachedBranches = [], cachedCategories = [], cachedCustomers = [], cachedStaff = [];
  let currentModule = '', consoleLoaded = false; const moduleLoaded = {}, moduleLoading = {};

  const MOD_TITLES = {
    insights694: '✨ التنبيهات والإشعارات وواتساب العملاء',
    stafftools: '🧰 مساعد الفرع — بحث موحّد ويومي وسعر سريع',
    pos: 'نقطة البيع والاستبدال والمرتجعات',
    shifts: 'الورديات وتسليم الصندوق',
    inventory: 'الكتالوج والمخزون والحركات',
    imei: 'أجهزة IMEI والتتبع',
    purchases: 'المشتريات والموردون',
    transfers: 'التحويلات بين الفروع',
    stocktakes: 'الجرد بالباركود وIMEI',
    repairs: 'الصيانة والبرمجة',
    crm: 'العملاء — ملف شامل',
    accounting: 'المحاسبة والمصروفات والديون والرواتب',
    storefront: 'إدارة المتجر الإلكتروني',
    employees: '👥 الموظفون — إدارة وصلاحيات وفروع',
    system: 'الإدارة وقاعدة البيانات دون اتصال والأمان',
  };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const REPAIR_STATUS_LABELS = { received:'تم الاستلام', diagnosing:'قيد الفحص والتشخيص', awaiting_quote_approval:'بانتظار موافقة العميل على التسعيرة', approved:'تمت الموافقة على التسعيرة', in_progress:'قيد الإصلاح / البرمجة', waiting_parts:'بانتظار قطع غيار', quality_check:'فحص الجودة', ready:'جاهز للتسليم', delivered:'تم التسليم للعميل', rejected:'مرفوض من العميل', unrepairable:'غير قابل للإصلاح', abandoned:'جهاز مهجور', cancelled:'ملغى' };
  const repairStatusLabel = (status, label) => (label && /[\u0600-\u06FF]/.test(label) ? label : (REPAIR_STATUS_LABELS[status] || label || status || ''));
  window.AtRepairStatusLabels = REPAIR_STATUS_LABELS; window.AtRepairStatusLabel = repairStatusLabel;
  const ROLE_LABELS = { super_admin:'المدير العام', branch_manager:'مشرف فرع', sales:'بائع', cashier:'كاشير', technician:'فني صيانة وبرمجة', warehouse:'أمين مخزن', service_advisor:'استقبال صيانة', repair_technician:'فني هاردوير', software_technician:'فني برمجة' };
  const roleLabel = (r) => ROLE_LABELS[r] || r || '';
  const BRANCH_LABELS = { abutamim:'أبوتميم للهواتف الذكية — المنصورة', galaxy:'جلاكسي فون للهواتف الذكية — البساتين', trading:'أبوتميم للتجارة — دار سعد', ALL:'كل الفروع', all:'كل الفروع' };
  const branchLabel = (id) => { const b = cachedBranches.find((x) => x.id === id); return b ? b.name : (BRANCH_LABELS[id] || id || ''); };
  window.AtRoleLabels = ROLE_LABELS; window.AtRoleLabel = roleLabel; window.AtBranchLabel = branchLabel;
  const AR_LABELS = {
    active:'نشط', inactive:'غير نشط', open:'مفتوح', closed:'مغلق', draft:'مسودة', posted:'مُرحّل', voided:'ملغى', cancelled:'ملغى', canceled:'ملغى',
    paid:'مدفوع', unpaid:'غير مدفوع', partial:'مدفوع جزئياً', overdue:'متأخر', pending:'بانتظار المعالجة', pending_approval:'بانتظار الاعتماد', approved:'معتمد', rejected:'مرفوض',
    received:'تم الاستلام', in_transit:'قيد التحويل', returned:'مرتجع', exchanged:'مستبدل', completed:'مكتمل', confirmed:'مؤكد', preparing:'قيد التجهيز', ready:'جاهز', new:'جديد',
    sent:'تم الإرسال', queued:'في الانتظار', failed:'فشل', conflict:'تعارض', synced:'تمت المزامنة', offline_pending:'بانتظار المزامنة', held:'محفوظ', lost:'مفقود',
    auto:'تلقائي', manual:'يدوي', cash:'نقدي', credit:'آجل', installment:'تقسيط', exchange:'استبدال', return:'مرتجع', sale:'بيع', purchase:'شراء',
    kuraimi:'الكريمي', bank_transfer:'تحويل بنكي', card:'بطاقة دفع', wallet:'محفظة إلكترونية', credit_note:'رصيد مرتجع',
    receivable:'لنا', payable:'علينا', debit:'مدين', credit_side:'دائن', asset:'أصل', liability:'التزام', equity:'حقوق ملكية', revenue:'إيراد', expense:'مصروف',
    phone:'هاتف', accessory:'إكسسوار', spare_part:'قطعة غيار', service_item:'خدمة', hardware:'صيانة', software:'برمجة', both:'صيانة وبرمجة',
    note:'ملاحظة', whatsapp:'واتساب', phone_call:'اتصال', followup:'متابعة', custom:'رسالة مخصصة', sale_receipt:'إيصال بيع', repair_ready:'جهاز جاهز',
    installment_reminder:'تذكير قسط', debt_reminder:'تذكير دين', warranty_info:'معلومات الضمان', low_stock:'مخزون منخفض', out_of_stock:'نفاد المخزون',
    overdue_installment:'قسط متأخر', repair_ready_event:'جهاز صيانة جاهز', info:'معلومة', warning:'تنبيه', critical:'حرج', high:'عالي', medium:'متوسط', low:'منخفض',
    create:'إضافة', update:'تعديل', delete:'حذف', approve:'اعتماد', login:'تسجيل دخول', logout:'تسجيل خروج', cross_branch_blocked:'محاولة وصول لفرع آخر',
    in_stock:'متاح في المخزن', reserved:'محجوز', sold:'مُباع', in_repair:'في الصيانة', missing:'مفقود', damaged:'تالف', written_off:'مشطوب',
    expired:'منتهي', claimed:'تمت المطالبة به', replaced:'مستبدل', valid:'ساري المفعول', invalid:'غير صالح',
    create_product:'إضافة صنف', create_customer:'إضافة عميل', create_sale:'فاتورة بيع', create_repair:'بطاقة صيانة', create_expense:'مصروف', create_debt:'دين', update_repair_status:'تحديث حالة صيانة',
    opening:'افتتاحي', adjustment:'تسوية', transfer_in:'تحويل وارد', transfer_out:'تحويل صادر', sale_out:'بيع', purchase_in:'شراء', return_in:'مرتجع وارد', stocktake:'جرد',
    sar:'ريال سعودي', yer:'ريال يمني', usd:'دولار أمريكي'
  };
  const arLabel = (v) => { if (v == null || v === '') return ''; const t = String(v); if (/[\u0600-\u06FF]/.test(t)) return t; return AR_LABELS[t] || AR_LABELS[t.toLowerCase()] || t; };
  window.AtArLabels = AR_LABELS; window.AtArLabel = arLabel;
  function toast(msg, isErr) {
    const el = $('toast'); if (!el) return;
    el.textContent = msg; el.classList.toggle('err', Boolean(isErr)); el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 4200);
  }
  async function api(url, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (token) headers.Authorization = 'Bearer ' + token;
    try {
      const r = await fetch(url, { ...opts, headers });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error(d.error || ('خطأ ' + r.status)); e.status = r.status; throw e; }
      if (method === 'GET' && !opts._raw && window.AtOffline) window.AtOffline.saveApiSnapshot(url, d);
      return d;
    } catch (err) {
      const isNetErr = navigator.onLine === false || (err && (err.name === 'TypeError' || err.status === 502 || err.status === 503 || err.status === 504));
      if (method === 'GET' && isNetErr && window.AtOffline) {
        const local = await window.AtOffline.readOfflineGet(url);
        if (local) return local;
      }
      if (method === 'POST' && isNetErr && !opts._skipQueue && window.AtOffline) {
        const queued = await window.AtOffline.enqueueOfflineWrite(url, opts);
        if (queued) return queued;
      }
      throw err;
    }
  }
  const showView = (id) => {
    for (const v of ['view-setup', 'view-login', 'view-console']) $(v).classList.toggle('hidden', v !== id);
    if ($('fab-dock')) $('fab-dock').classList.toggle('hidden', id !== 'view-console');
  };
  function setBadge(id, text, cls) { const el = $(id); if (!el) return; el.textContent = String(text); el.classList.remove('ok', 'warn'); if (cls) el.classList.add(cls); }
  function setToken(nextToken) { token = nextToken || ''; if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); }
  function printLinks(type, paramKey, val) {
    const q = encodeURIComponent(val);
    return '<a class="btn-print" href="/print?type=' + type + '&' + paramKey + '=' + q + '&size=80mm" target="_blank" rel="noopener">🖨️ حراري</a><a class="btn-print" href="/print?type=' + type + '&' + paramKey + '=' + q + '&size=a4" target="_blank" rel="noopener">📄 ورق رسمي</a>';
  }

  function openModal(title, html) { $('modal-title').textContent = title || 'نافذة'; $('modal-body').innerHTML = html || ''; $('erp-modal').classList.remove('hidden'); }
  function closeModal() { $('erp-modal').classList.add('hidden'); $('modal-body').innerHTML = ''; }
  $('modal-close').addEventListener('click', closeModal);
  $('erp-modal').addEventListener('click', (e) => { if (e.target === $('erp-modal')) closeModal(); });

  function decorateSubtabIcons() {
    const icons = [[/فاتورة|بيع|سلة/,'🧾'],[/مستعمل|شراء/,'📱'],[/استبدال/,'🔄'],[/ضمان|تقسيط/,'🛡️'],[/مرتجع/,'↩️'],[/مخزون|كتالوج|أصناف|اصناف/,'📦'],[/imei|أجهزة|اجهزة/i,'📲'],[/مورد|مشتريات/,'🚚'],[/تحويل|فروع/,'🏪'],[/جرد/,'📋'],[/صيانة|برمجة/,'🔧'],[/عميل|عملاء|crm/i,'👥'],[/محاسبة|مصروف|ديون|رواتب|قيود|أرباح|ارباح/,'💰'],[/متجر|طلبات/,'🛒'],[/إعداد|اعداد|نظام|أمان|امان/,'⚙️'],[/نسخ|احتياطي|مزامنة|دون اتصال|اوفلاين/,'☁️'],[/واتساب|إشعار|اشعار|تنبيه/,'💬'],[/مسح|باركود/,'📷'],[/تقرير|تقارير|مؤشر/,'📊'],[/وردية|صندوق/,'🕒']];
    document.querySelectorAll('.subtab').forEach((t) => { const hit = icons.find(([re]) => re.test(t.textContent)); t.setAttribute('data-icon', hit ? hit[1] : '▦'); });
  }
  decorateSubtabIcons();
  function activateSubtab(pane, subId) {
    if (!pane) return;
    const tabs = pane.querySelectorAll('.subtab'), panes = pane.querySelectorAll('.sub-pane');
    const target = subId || (tabs[0] ? tabs[0].getAttribute('data-subtab') : '');
    tabs.forEach((t) => t.classList.toggle('active', t.getAttribute('data-subtab') === target));
    panes.forEach((p) => p.classList.toggle('hidden', p.getAttribute('data-subpane') !== target));
  }
  function openModule(modId, pushHist) {
    const pane = $('mod-' + modId); if (!pane) return;
    $('win-title').textContent = MOD_TITLES[modId] || modId;
    const _tile = document.querySelector('.app-tile[data-open="' + modId + '"] .tile-sub');
    if ($('win-sub')) $('win-sub').textContent = _tile ? _tile.textContent : '';
    document.dispatchEvent(new CustomEvent('erp:module-open', { detail: { modId } }));
    if (pane.parentElement !== $('win-body')) $('win-body').appendChild(pane);
    document.querySelectorAll('#win-overlay .mod-pane').forEach((p) => p.classList.toggle('hidden', p !== pane));
    activateSubtab(pane); currentModule = modId;
    if (!moduleLoaded[modId] && !pane.querySelector('.win-skeleton')) pane.insertAdjacentHTML('afterbegin', '<div class="win-skeleton" aria-label="جارٍ التحميل"><span></span><span></span><span></span></div>');
    requestAnimationFrame(() => loadModuleData(modId));
    $('win-overlay').classList.remove('hidden');
    $('win-body').scrollTop = 0;
    document.body.classList.add('win-open');
    if (modId === 'system' && window.AtOffline) window.AtOffline.renderOfflinePanel();
    if (pushHist !== false && window.history && window.history.pushState) {
      try { window.history.pushState({ win: modId }, '', '#w-' + modId); } catch (e) {}
    }
  }
  function closeWindow() { $('win-overlay').classList.add('hidden'); document.querySelectorAll('#win-overlay .mod-pane').forEach((p) => p.classList.add('hidden')); document.body.classList.remove('win-open'); }
  function handleBack() {
    if (!$('erp-modal').classList.contains('hidden')) { closeModal(); return true; }
    if (!$('win-overlay').classList.contains('hidden')) { closeWindow(); return true; }
    return false;
  }

  $('launcher-grid').addEventListener('click', (e) => { const tile = e.target.closest('.app-tile'); if (tile) openModule(tile.getAttribute('data-open'), true); });
  document.querySelectorAll('.kpi-tile[data-open]').forEach((t) => {
    t.addEventListener('click', () => openModule(t.getAttribute('data-open'), true));
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openModule(t.getAttribute('data-open'), true); } });
  });
  $('btn-win-close').addEventListener('click', closeWindow);
  $('win-overlay').addEventListener('click', (e) => { if (e.target === $('win-overlay')) closeWindow(); });
  $('btn-win-refresh').addEventListener('click', () => refreshCurrentModule().then(() => toast('تم تحديث البيانات ✓')).catch((e) => toast(e.message, true)));
  $('win-body').addEventListener('click', (e) => { const btn = e.target.closest('.subtab'); if (btn) activateSubtab(btn.closest('.mod-pane'), btn.getAttribute('data-subtab')); });
  window.addEventListener('popstate', () => { if (!$('erp-modal').classList.contains('hidden')) return closeModal(); if (!$('win-overlay').classList.contains('hidden')) closeWindow(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') handleBack(); });
  $('launcher-filter').addEventListener('input', () => {
    const q = $('launcher-filter').value.trim().toLowerCase();
    document.querySelectorAll('#launcher-grid .app-tile').forEach((t) => t.classList.toggle('hidden', Boolean(q && !(t.textContent + ' ' + (t.getAttribute('data-keys') || '')).toLowerCase().includes(q))));
    let label = null; let visible = 0;
    document.querySelectorAll('#launcher-grid > *').forEach((el) => {
      if (el.classList.contains('grid-group-label')) { if (label) label.classList.toggle('hidden', visible === 0); label = el; visible = 0; }
      else if (el.classList.contains('app-tile') && !el.classList.contains('hidden')) visible += 1;
    });
    if (label) label.classList.toggle('hidden', visible === 0);
  });

  function populateSelects() {
    const brOpts = cachedBranches.map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    for (const id of ['st-branch', 'br-edit-id', 'pos-branch', 'ti-branch', 'sh-branch', 'mig-branch', 'im-branch', 'adj-branch', 'po-branch', 'tr-from', 'tr-to', 'stk-branch', 'db-branch', 'rp-branch', 'ex-branch', 'cu-branch', 'py-branch', 'je-branch', 'pin-branch']) {
      if ($(id)) $(id).innerHTML = brOpts;
    }
    if ($('tr-to') && cachedBranches.length > 1) $('tr-to').selectedIndex = 1;
    const catOpts = cachedCategories.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join('');
    for (const id of ['pr-cat', 'stk-cat']) if ($(id)) $(id).innerHTML = catOpts;
    const prOpts = cachedProducts.map((p) => '<option value="' + esc(p.id) + '" data-price="' + p.retail_price + '" data-name="' + esc(p.name) + '" data-ser="' + (p.is_serialized ? '1' : '0') + '">' + esc(p.name) + ' (' + p.retail_price + ' ' + esc(p.price_currency) + ')</option>').join('');
    for (const id of ['pos-product', 'sfp-product', 'tr-product', 'ti-new-prod']) if ($(id)) $(id).innerHTML = prOpts || '<option value="">أضف صنفاً أولاً</option>';
    const serOpts = cachedProducts.filter((p) => p.is_serialized).map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('');
    if ($('ti-old-prod')) $('ti-old-prod').innerHTML = serOpts || '<option value="">أضف هاتفاً مسلسلاً أولاً</option>';
    if ($('pos-customer')) $('pos-customer').innerHTML = cachedCustomers.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + ' (' + esc(c.phone || c.code) + ')</option>').join('') || '<option value="">أضف عميلاً من إدارة العملاء أولاً</option>';
    if ($('py-staff')) $('py-staff').innerHTML = cachedStaff.map((s) => '<option value="' + esc(s.id) + '" data-branch="' + esc(branchLabel(s.branch_id)) + '">' + esc(s.name) + ' (' + esc(branchLabel(s.branch_id)) + ')</option>').join('') || '<option value="">أضف موظفاً أولاً</option>';
    if (cachedProducts.length && $('pos-pay-amt') && !$('pos-pay-amt').value) $('pos-pay-amt').value = String(cachedProducts[0].retail_price || '');
    if (cachedProducts.length && $('sfp-title') && !$('sfp-title').value) $('sfp-title').value = cachedProducts[0].name || '';
  }

  async function openImeiModal(code) {
    try {
      const d = await api('/api/v1/imei/lookup/' + encodeURIComponent(code));
      const u = d.unit, tl = d.timeline || [];
      const costPart = u.cost_hidden || u.base_cost_amount == null ? '' : (' · التكلفة: ' + u.base_cost_amount + ' ' + esc(u.base_currency || 'SAR'));
      if ($('imei-result')) $('imei-result').innerHTML = '<div class="row-item"><b>' + esc(u.product_name) + '</b> — ' + esc(u.imei1) + ' <span class="pill">' + esc(arLabel(u.status_label || u.status)) + '</span></div>';
      const condOpts = [['new_sealed','جديد مختوم'],['new_open_box','مفتوح كرتون'],['used_excellent','مستعمل ممتاز'],['used_good','مستعمل جيد'],['refurbished','مجدّد']].map(([k,l]) => '<option value="'+k+'"'+(k===u.condition?' selected':'')+'>'+l+'</option>').join('');
      const stOpts = [['in_stock','متاح بالمخزن'],['in_repair','بالصيانة'],['damaged','تالف'],['missing','مفقود'],['returned','مرتجع']].map(([k,l]) => '<option value="'+k+'"'+(k===u.status?' selected':'')+'>'+l+'</option>').join('');
      openModal('بطاقة الجهاز — ' + u.imei1,
        '<div class="row-item"><b>' + esc(u.product_name) + '</b><div class="muted">الفرع: ' + esc(u.branch_name || u.branch_id) + ' · الحالة: <b>' + esc(arLabel(u.status_label || u.status)) + '</b> · البطارية: ' + u.battery_health_pct + '%' + costPart + '</div></div>' +
        '<form id="m-imei-edit" class="form-grid"><div class="form-row-2"><label>حالة الهاتف<select id="m-im-cond">' + condOpts + '</select></label><label>الحالة التشغيلية<select id="m-im-st">' + stOpts + '</select></label></div><div class="form-row-2"><label>البطارية %<input type="number" id="m-im-bat" min="0" max="100" value="' + u.battery_health_pct + '" /></label><label>ملاحظة<input type="text" id="m-im-note" value="' + esc(u.cosmetic_notes || '') + '" /></label></div><button type="submit" class="btn-primary">تحديث بيانات الجهاز</button></form><hr class="sep" />' +
        '<h4>الخط الزمني (' + tl.length + ')</h4>' +
        (tl.map((ev) => '<div class="row-item"><b>' + esc(arLabel(ev.event_type)) + '</b> — ' + esc(ev.note || '') + '<div class="muted">' + esc(String(ev.created_at || '').slice(0, 19).replace('T', ' ')) + ' · ' + esc(ev.actor_name || '') + '</div></div>').join('') || '<p class="muted">لا توجد أحداث مسجلة.</p>')
      );
      $('m-imei-edit').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          await api('/api/v1/imei/' + encodeURIComponent(u.id), { method: 'PATCH', body: JSON.stringify({ condition: $('m-im-cond').value, status: $('m-im-st').value, battery_health_pct: Number($('m-im-bat').value) || 100, cosmetic_notes: $('m-im-note').value.trim(), note: $('m-im-note').value.trim() }) });
          toast('تم تحديث بيانات جهاز IMEI ✓'); await loadInventoryTab(); await openImeiModal(u.imei1);
        } catch (err) { toast(err.message, true); }
      });
    } catch (err) { if ($('imei-result')) $('imei-result').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; toast(err.message, true); }
  }

  async function loadInventoryTab() {
    try {
      const [cats, prods, st, imeis, movs] = await Promise.all([
        api('/api/v1/inventory/categories'), api('/api/v1/inventory/products?limit=60'),
        api('/api/v1/inventory/stock'), api('/api/v1/imei?limit=40'), api('/api/v1/inventory/movements?limit=30').catch(() => ({ movements: [] })),
      ]);
      cachedCategories = cats.categories || []; cachedProducts = prods.products || [];
      populateSelects();
      const unitList = imeis.units || [];
      setBadge('bdg-inv', cachedProducts.length); setBadge('bdg-imei', unitList.length);
      $('list-products').innerHTML = cachedProducts.map((p) => '<div class="row-item"><b>' + esc(p.name) + '</b> (' + esc(p.sku) + ') ' + (p.is_serialized ? '<span class="pill">IMEI</span>' : '') + '<div class="muted">' + esc(p.condition_label || '') + ' · بيع: <b>' + p.retail_price + ' ' + esc(p.price_currency) + '</b>' + (p.cost_price != null ? (' · تكلفة: ' + p.cost_price) : '') + '</div><div class="row-actions"><a class="btn-print" href="/print?type=label&code=' + encodeURIComponent(p.barcode || p.sku) + '&name=' + encodeURIComponent(p.name) + '&price=' + encodeURIComponent(p.retail_price) + '&cur=' + encodeURIComponent(p.price_currency || 'SAR') + '" target="_blank" rel="noopener">🏷️ ملصق</a><button type="button" class="btn-print btn-media-open" data-etype="product" data-eid="' + esc(p.id) + '" data-etitle="' + esc(p.name) + '">🖼️ صور</button></div></div>').join('') || '<p class="muted">لا توجد أصناف.</p>';
      $('list-stock').innerHTML = (st.stock || []).map((s) => '<div class="row-item"><b>' + esc(s.product_name) + '</b> — ' + esc(branchLabel(s.branch_id)) + '<div class="muted">المتاح: <b>' + s.qty_on_hand + '</b>' + (s.avg_cost_base != null ? (' · المتوسط: ' + s.avg_cost_base + ' ' + esc(s.base_currency || 'SAR')) : '') + '</div></div>').join('') || '<p class="muted">لا توجد أرصدة.</p>';
      $('list-imeis').innerHTML = unitList.map((u) => '<div class="row-item"><b>' + esc(u.product_name) + '</b> <span class="pill' + (u.status === 'in_stock' ? ' ok' : '') + '">' + esc(arLabel(u.status_label || u.status)) + '</span><div class="muted">IMEI: <b>' + esc(u.imei1) + '</b> · ' + esc(branchLabel(u.branch_id)) + ' · بطارية ' + u.battery_health_pct + '%</div><div class="row-actions"><button type="button" class="btn-print btn-imei-view" data-imei="' + esc(u.imei1) + '">🔍 تفاصيل وتعديل</button></div></div>').join('') || '<p class="muted">لا توجد أجهزة IMEI مسجّلة بعد.</p>';
      if ($('list-movements')) $('list-movements').innerHTML = (movs.movements || []).map((m) => '<div class="row-item"><b>' + esc(m.product_name) + '</b> (' + esc(branchLabel(m.branch_id)) + ') · <span class="pill' + (Number(m.qty_delta) > 0 ? ' ok' : ' warn') + '">' + (Number(m.qty_delta) > 0 ? '+' : '') + m.qty_delta + '</span> · الرصيد: <b>' + m.balance_after + '</b><div class="muted">' + esc(arLabel(m.movement_type)) + ' · ' + esc(m.notes || '') + '</div></div>').join('') || '<p class="muted">لا توجد حركات مخزنية بعد.</p>';
      if (window.AtErpInv && window.AtErpInv.refresh) await window.AtErpInv.refresh();
    } catch (e) {}
  }

  async function loadPosTab() {
    try {
      const [sales, held, inst, shifts, rets] = await Promise.all([
        api('/api/v1/pos/sales?limit=20'), api('/api/v1/pos/held-carts'),
        api('/api/v1/installments'), api('/api/v1/shifts?status=open').catch(() => ({ shifts: [] })), api('/api/v1/returns').catch(() => ({ returns: [] })),
      ]);
      const openShifts = shifts.shifts || [];
      setBadge('bdg-pos', (sales.sales || []).length);
      setBadge('bdg-sh', openShifts.length ? (openShifts.length + ' مفتوحة') : '0', openShifts.length ? 'ok' : '');
      $('kpi-shift').textContent = openShifts.length ? openShifts[0].shift_no : 'مغلقة';
      $('shift-status').innerHTML = openShifts.map((s) => '<div class="row-item"><b>' + esc(s.shift_no) + '</b> — فرع ' + esc(branchLabel(s.branch_id)) + ' (افتتاحي: ' + s.opening_total_base + ' ' + esc(s.base_currency) + ')<div class="row-actions"><a class="btn-print" href="/print?type=z_report&id=' + encodeURIComponent(s.id) + '&size=80mm" target="_blank" rel="noopener">🧾 تقرير إغلاق الوردية</a></div></div>').join('') || '<p class="muted">لا توجد وردية مفتوحة — افتح وردية للبدء بالبيع.</p>';
      if ($('shc-id')) $('shc-id').innerHTML = openShifts.map((s) => '<option value="' + esc(s.id) + '">' + esc(s.shift_no) + ' — ' + esc(branchLabel(s.branch_id)) + '</option>').join('') || '<option value="">لا توجد وردية مفتوحة</option>';
      $('list-sales').innerHTML = (sales.sales || []).map((s) => '<div class="row-item"><b>' + esc(s.invoice_no) + '</b> (' + esc(arLabel(s.sale_type)) + ') — ' + esc(s.customer_name || 'عميل نقدي') + ' · <b>' + s.base_total_amount + ' ' + esc(s.base_currency) + '</b><div class="row-actions">' + printLinks('sale', 'id', s.id) + (s.status !== 'returned' && s.status !== 'voided' && s.status !== 'offline_pending' ? '<button type="button" class="btn-print btn-sale-return" data-sale-id="' + esc(s.id) + '">↩️ مرتجع</button>' : '') + '</div></div>').join('') || '<p class="muted">لا توجد مبيعات.</p>';
      $('list-held').innerHTML = (held.carts || []).map((c) => '<div class="row-item"><b>' + esc(c.hold_no) + '</b> — ' + esc(c.customer_name) + ' (' + (c.items || []).length + ' بند)<div class="row-actions"><button type="button" class="btn-print btn-del-held" data-held-id="' + esc(c.id) + '">✕ إلغاء السلة</button></div></div>').join('') || '<p class="muted">لا توجد سلات معلّقة.</p>';
      $('list-installments').innerHTML = (inst.plans || []).map((p) => '<div class="row-item"><b>' + esc(p.plan_no) + '</b> — ' + esc(p.customer_name || '') + ' · المتبقي: <b>' + p.remaining_base + ' ' + esc(p.base_currency) + '</b> <span class="pill' + (p.status === 'paid' ? ' ok' : ' warn') + '">' + esc(arLabel(p.status)) + '</span>' + (p.status === 'active' ? '<div class="row-actions"><button type="button" class="btn-print btn-inst-pay" data-plan-id="' + esc(p.id) + '">💵 تحصيل قسط</button></div>' : '') + '</div>').join('') || '<p class="muted">لا توجد خطط تقسيط.</p>';
      if ($('list-returns')) $('list-returns').innerHTML = (rets.returns || []).map((r) => '<div class="row-item"><b>' + esc(r.return_no) + '</b> (' + esc(arLabel(r.return_type)) + ') — فاتورة ' + esc(r.original_invoice_no) + ' · القيمة: <b>' + r.return_total_base + ' ' + esc(r.base_currency) + '</b></div>').join('') || '<p class="muted">لا توجد مرتجعات مسجلة.</p>';
    } catch (e) {}
  }

  async function loadRepairsTab() {
    try {
      const [reps, custs, aband] = await Promise.all([api('/api/v1/repairs?limit=25'), api('/api/v1/crm/customers'), api('/api/v1/repairs/abandoned/candidates').catch(() => ({ candidates: [] }))]);
      const tks = reps.tickets || []; cachedCustomers = custs.customers || [];
      populateSelects();
      setBadge('bdg-rep', tks.length); setBadge('bdg-crm', cachedCustomers.length);
      $('list-repairs').innerHTML = tks.map((t) => '<div class="row-item"><b>' + esc(t.ticket_no) + '</b> — ' + esc(t.customer_name) + ' <span class="pill">' + esc(repairStatusLabel(t.status, t.status_label)) + '</span> · المتبقي: <b>' + t.due_base + ' ' + esc(t.base_currency) + '</b><div class="row-actions"><button type="button" class="btn-print btn-manage-rep" data-rep-id="' + esc(t.id) + '">⚙️ إدارة شاملة</button>' + printLinks('repair', 'id', t.id) + '<button type="button" class="btn-print btn-media-open" data-etype="repair_ticket" data-eid="' + esc(t.id) + '" data-etitle="' + esc(t.ticket_no) + '">📸 صور</button></div></div>').join('') || '<p class="muted">لا توجد تذاكر صيانة.</p>';
      $('list-customers').innerHTML = cachedCustomers.map((c) => '<div class="row-item"><b>' + esc(c.name) + '</b> — ' + esc(c.phone || '-') + ' · الرصيد: <b>' + (c.balance_base || 0) + ' SAR</b><div class="row-actions"><button type="button" class="btn-print btn-cust-360" data-cust-id="' + esc(c.id) + '">👤 ملف 360° ومتابعة</button><a class="btn-print" href="/print?type=customer_statement&id=' + esc(c.id) + '&size=a4" target="_blank" rel="noopener">📄 كشف حساب</a></div></div>').join('') || '<p class="muted">لا يوجد عملاء.</p>';
      $('list-abandoned').innerHTML = (aband.candidates || []).map((t) => '<div class="row-item"><b>' + esc(t.ticket_no) + '</b> — ' + esc(t.customer_name) + ' (' + esc(t.device_model || '') + ')<div class="row-actions"><button type="button" class="btn-print btn-aband-notice" data-rep-id="' + esc(t.id) + '">📩 إشعار واتساب</button><button type="button" class="btn-print btn-aband-mark" data-rep-id="' + esc(t.id) + '">⚠️ تحويل لمهجور</button></div></div>').join('') || '<p class="muted">لا توجد أجهزة متأخرة.</p>';
    } catch (e) {}
  }

  async function loadAccountingTab() {
    try {
      const [dash, tb] = await Promise.all([api('/api/v1/reports/dashboard'), api('/api/v1/accounting/trial-balance')]);
      const p = dash.period, alerts = dash.alerts || [];
      $('kpi-rev').textContent = p.total_revenue_base + ' ' + p.base_currency;
      $('kpi-profit').textContent = p.net_profit_base + ' ' + p.base_currency;
      $('kpi-stock').textContent = p.inventory_value_base + ' ' + p.base_currency;
      $('kpi-alerts-sub').textContent = alerts.length + ' تنبيهات';
      setBadge('bdg-acc', tb.is_balanced ? 'متوازن' : 'مراجعة', tb.is_balanced ? 'ok' : 'warn');
      $('smart-kpis').innerHTML = '<div class="row-item">الإيرادات: <b>' + p.total_revenue_base + '</b> · صافي الربح: <b>' + p.net_profit_base + ' ' + esc(p.base_currency) + '</b></div><div class="row-item">المخزون: <b>' + p.inventory_value_base + '</b> · الذمم لنا: <b>' + p.receivables_base + '</b></div>';
      $('smart-alerts').innerHTML = alerts.map((a) => '<div class="row-item"><b>[' + esc(arLabel(a.severity)) + ']</b> ' + esc(a.message) + '</div>').join('') || '<p class="muted">لا توجد تنبيهات حرجة ✓</p>';
      $('trial-balance').innerHTML = '<div class="row-item">ميزان المراجعة: <b>' + (tb.is_balanced ? 'متوازن ✓' : 'غير متوازن') + '</b> · مدين: ' + tb.total_debit_base + ' · دائن: ' + tb.total_credit_base + '</div>';
      if (window.AtErpExt && window.AtErpExt.refreshAccounting) await window.AtErpExt.refreshAccounting();
    } catch (e) {}
  }

  async function loadGrowthTab() {
    try {
      const [ords, ins, conf, ver] = await Promise.all([api('/api/v1/storefront/orders'), api('/api/v1/ai/insights'), api('/api/v1/sync/conflicts?status=open'), api('/api/v1/mobile/version')]);
      const statuses = ords.statuses || [{ key: 'confirmed', label: 'مؤكّد' }, { key: 'preparing', label: 'قيد التجهيز' }, { key: 'ready', label: 'جاهز' }, { key: 'completed', label: 'مكتمل' }, { key: 'cancelled', label: 'ملغى' }];
      setBadge('bdg-sf', (ords.orders || []).length);
      $('list-sf-orders').innerHTML = (ords.orders || []).map((o) => '<div class="row-item"><b>' + esc(o.order_no) + '</b> — ' + esc(o.customer_name) + ' (' + esc(o.customer_phone) + ') · <b>' + o.base_total_amount + ' ' + esc(o.base_currency) + '</b><div class="row-actions"><select class="ord-status-sel" data-ord-id="' + esc(o.id) + '">' + statuses.map((st) => '<option value="' + esc(st.key) + '"' + (st.key === o.status ? ' selected' : '') + '>' + esc(st.label) + '</option>').join('') + '</select><button type="button" class="btn-print btn-upd-ord" data-ord-id="' + esc(o.id) + '">تحديث</button></div></div>').join('') || '<p class="muted">لا توجد طلبات متجر إلكتروني بعد.</p>';
      $('list-ai-insights').innerHTML = (ins.recommendations || []).map((r) => '<div class="row-item"><b>' + esc(r.title) + '</b><div class="muted">' + esc(r.detail) + '</div></div>').join('');
      window._atLastConflicts = conf.conflicts || [];
      $('sync-conflicts-box').innerHTML = (conf.conflicts || []).map((c) => '<div class="row-item"><b>' + esc(c.conflict_no) + '</b> · ' + esc(c.reason) + '<div class="row-actions"><button type="button" class="btn-print btn-res-conf" data-cid="' + esc(c.id) + '" data-strat="resolved_server">اعتماد الخادم</button><button type="button" class="btn-print btn-conf-diff" data-cid="' + esc(c.id) + '">🔍 مقارنة</button><button type="button" class="btn-print btn-res-conf" data-cid="' + esc(c.id) + '" data-strat="resolved_client">اعتماد الجهاز</button><button type="button" class="btn-print btn-res-conf" data-cid="' + esc(c.id) + '" data-strat="dismissed">تجاهل</button></div></div>').join('') || '<p class="muted">لا توجد تعارضات مزامنة مفتوحة ✓</p>';
      $('android-ver-box').innerHTML = ver.latest ? '<div class="row-item"><b>الإصدار النشط:</b> ' + esc(ver.latest.app_id) + ' v' + esc(ver.latest.version_name) + ' (code ' + ver.latest.version_code + ')</div>' : '';
    } catch (e) {}
  }


  function renderStaff() {
    setBadge('bdg-emp', cachedStaff.length);
    if ($('card-staff-add') && currentUser) $('card-staff-add').classList.toggle('hidden', !currentUser.is_super_admin);
    if ($('list-staff')) $('list-staff').innerHTML = cachedStaff.map((s) => '<div class="row-item"><b>' + esc(s.name) + '</b> (' + esc(s.username) + ')<div class="muted">🏪 ' + esc(branchLabel(s.branch_id)) + ' · ' + esc(roleLabel(s.role)) + ' · سقف الخصم ' + (s.max_discount_pct || 0) + '%' + (s.has_pin ? ' · رقم سري ✓' : ' · بدون رقم سري') + '</div> <span class="pill' + (s.active ? ' ok' : ' err') + '">' + (s.active ? 'نشط' : 'موقوف') + '</span>' + (currentUser && currentUser.is_super_admin ? '<div class="row-actions"><button type="button" class="btn-print btn-staff-edit" data-sid="' + esc(s.id) + '">✏️ تعديل الفرع والدور</button><button type="button" class="btn-print btn-staff-perms" data-sid="' + esc(s.id) + '">🔐 الصلاحيات</button><button type="button" class="btn-print btn-staff-toggle" data-sid="' + esc(s.id) + '" data-next="' + (s.active ? '0' : '1') + '">' + (s.active ? 'إيقاف الحساب' : 'تفعيل الحساب') + '</button></div>' : '') + '</div>').join('') || '<p class="muted">لا يوجد موظفون بعد — أضف أول موظف من النموذج أعلاه.</p>';
  }
  function saveEssentialCache() { try { localStorage.setItem('at_erp_essential_v1', JSON.stringify({ branches: cachedBranches, staff: cachedStaff })); } catch (e) {} }
  function restoreEssentialCache() { try { const d = JSON.parse(localStorage.getItem('at_erp_essential_v1') || '{}'); if (Array.isArray(d.branches)) cachedBranches = d.branches; if (Array.isArray(d.staff)) cachedStaff = d.staff; } catch (e) {} }
  async function loadEmployeesData() {
    const [br, st] = await Promise.all([api('/api/v1/branches').catch(() => null), api('/api/v1/staff').catch(() => null)]);
    if (br) cachedBranches = br.branches || cachedBranches;
    if (st) cachedStaff = st.staff || [];
    renderStaff(); populateSelects(); saveEssentialCache();
    if (window.AtV69 && window.AtV69.refreshAll) window.AtV69.refreshAll().catch(() => {});
  }
  async function loadModuleData(modId, force) {
    if (!consoleLoaded || moduleLoading[modId] || (moduleLoaded[modId] && !force)) return;
    moduleLoading[modId] = true;
    try {
      if (['inventory','imei','purchases','transfers','stocktakes'].includes(modId)) await loadInventoryTab();
      else if (['pos','shifts'].includes(modId)) await loadPosTab();
      else if (['repairs','crm'].includes(modId)) await loadRepairsTab();
      else if (modId === 'accounting') await loadAccountingTab();
      else if (modId === 'storefront' || modId === 'system') await loadGrowthTab();
      else if (modId === 'employees') await loadEmployeesData();
      else if (window.AtV68 && window.AtV68.refreshAll) await window.AtV68.refreshAll();
      moduleLoaded[modId] = true;
    } catch (e) {} finally {
      moduleLoading[modId] = false;
      const pane = $('mod-' + modId); const sk = pane && pane.querySelector('.win-skeleton'); if (sk) sk.remove();
    }
  }
  async function refreshCurrentModule() { if (currentModule) { moduleLoaded[currentModule] = false; return loadModuleData(currentModule, true); } return loadConsole(); }
  async function loadConsole() {
    currentUser = (await api('/api/v1/auth/me')).user;
    if (window.AtOffline) await window.AtOffline.setScope(currentUser);
    $('hdr-user').textContent = currentUser.name + ' (' + (currentUser.is_super_admin ? 'المدير العام' : currentUser.branch_id) + ')';
    $('hdr-user').classList.remove('hidden'); $('btn-logout').classList.remove('hidden'); showView('view-console');
    if ($('totp-status')) $('totp-status').textContent = currentUser.totp_enabled ? 'الحالة: التحقق الثنائي مفعّل ومؤمّن ✓' : 'الحالة: غير مفعّل بعد — يُنصح بتفعيله فوراً';
    restoreEssentialCache(); renderStaff(); populateSelects();
    const [br, cur, st] = await Promise.all([api('/api/v1/branches'), api('/api/v1/settings/currency'), api('/api/v1/staff').catch(() => null)]);
    cachedBranches = br.branches || []; if (st) cachedStaff = st.staff || [];
    setBadge('bdg-core', cachedBranches.length + ' فروع', currentUser.totp_enabled ? 'ok' : 'warn');
    $('hdr-cur').textContent = cur.base_currency; $('cur-base').value = cur.base_currency; $('cur-usd-sar').value = cur.rates.usdToSar; $('cur-sar-yer').value = cur.rates.sarToYer;
    $('list-branches').innerHTML = cachedBranches.map((b) => '<div class="row-item"><b>' + esc(b.name) + '</b> (' + esc(b.code) + ')<div class="muted">' + esc(b.address) + (b.hours ? ' · ' + esc(b.hours) : '') + ' · ' + esc(b.phones) + '</div></div>').join('');
    renderStaff();
    populateSelects(); saveEssentialCache(); consoleLoaded = true;
    if (window.AtErpOps && window.AtErpOps.syncBranch) window.AtErpOps.syncBranch();
    if (currentModule) loadModuleData(currentModule);
    // Heavy sections load lazily on first open; only idle background sync remains.
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 2500));
    idle(() => { if (navigator.onLine !== false && window.AtOffline) { window.AtOffline.syncPull(false).catch(() => {}); window.AtOffline.renderOfflinePanel(); } });
  }

  $('form-setup').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/auth/setup', { method: 'POST', body: JSON.stringify({ name: $('su-name').value, username: $('su-user').value, password: $('su-pass').value }) }); setToken(d.token); toast('تم إنشاء حساب المدير العام بنجاح'); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = { username: $('li-user').value, password: $('li-pass').value };
      const totpVal = ($('li-totp') && $('li-totp').value || '').trim(); if (totpVal) payload.totp_code = totpVal;
      const d = await api('/api/v1/auth/login', { method: 'POST', body: JSON.stringify(payload) });
      if (d.requires_2fa) { $('li-totp-wrap').classList.remove('hidden'); $('li-totp').focus(); return toast(d.message || 'أدخل رمز التحقق الثنائي (6 أرقام)'); }
      setToken(d.token); $('li-totp-wrap').classList.add('hidden'); if ($('li-totp')) $('li-totp').value = '';
      toast('مرحباً ' + d.user.name); await loadConsole();
    } catch (err) { toast(err.message, true); }
  });
  $('form-currency').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/settings/currency', { method: 'PUT', body: JSON.stringify({ base_currency: $('cur-base').value, usd_to_sar: Number($('cur-usd-sar').value), sar_to_yer: Number($('cur-sar-yer').value) }) }); toast('تم حفظ أسعار الصرف ✓'); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-staff').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/staff', { method: 'POST', body: JSON.stringify({ name: $('st-name').value, username: $('st-user').value, password: $('st-pass').value, pin: $('st-pin').value, branch_id: $('st-branch').value, role: $('st-role').value, max_discount_pct: Number($('st-disc').value) }) }); e.target.reset(); toast('تم إضافة الموظف ✓'); await loadConsole(); } catch (err) { toast(err.message, true); } });
  $('form-product').addEventListener('submit', async (e) => { e.preventDefault(); try { const r = await api('/api/v1/inventory/products', { method: 'POST', body: JSON.stringify({ category_id: $('pr-cat').value, product_type: $('pr-type').value, is_serialized: $('pr-serial').checked, sku: $('pr-sku').value, barcode: $('pr-barcode').value, name: $('pr-name').value, default_condition: $('pr-cond').value, price_currency: $('pr-cur') ? $('pr-cur').value : 'SAR', cost_price: Number($('pr-cost').value), retail_price: Number($('pr-retail').value), prices: { SAR:{retail_price:Number(($('pr-retail-sar')||{}).value)||0}, YER:{retail_price:Number(($('pr-retail-yer')||{}).value)||0}, USD:{retail_price:Number(($('pr-retail-usd')||{}).value)||0} }, warranty_days: Number($('pr-warranty').value) || 0 }) }); e.target.reset(); if ($('pr-auto-hint')) $('pr-auto-hint').textContent = ''; toast(r.offline_queued ? r.message : 'تمت إضافة الصنف ✓'); await loadInventoryTab(); } catch (err) { toast(err.message, true); } });
  $('form-imei-lookup').addEventListener('submit', (e) => { e.preventDefault(); openImeiModal($('imei-q').value.trim()); });
  $('list-imeis').addEventListener('click', (e) => { const b = e.target.closest('.btn-imei-view'); if (b) openImeiModal(b.getAttribute('data-imei')); });
  $('form-shift-open').addEventListener('submit', async (e) => { e.preventDefault(); try { const body = { opening_cash_sar: Number($('sh-sar').value), opening_cash_yer: Number($('sh-yer').value), opening_cash_usd: Number($('sh-usd').value) }; if (currentUser && currentUser.is_super_admin) body.branch_id = $('sh-branch').value || 'abutamim'; await api('/api/v1/shifts/open', { method: 'POST', body: JSON.stringify(body) }); toast('تم فتح الوردية ✓'); await loadPosTab(); } catch (err) { toast(err.message, true); } });
  $('form-warranty-verify').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/warranties/verify/' + encodeURIComponent($('wr-q').value.trim())); const w = d.warranty; $('warranty-result').innerHTML = '<div class="row-item"><b>' + esc(w.warranty_no) + '</b> — ' + esc(w.product_name) + ' (' + esc(arLabel(w.effective_status)) + ')' + (d.offline ? ' <span class="pill warn">دون اتصال</span>' : '') + '<div class="row-actions">' + printLinks('warranty', 'code', w.warranty_no) + '</div></div>'; } catch (err) { $('warranty-result').innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; } });
  $('form-repair').addEventListener('submit', async (e) => { e.preventDefault(); try { const body = { customer_name: $('rp-cname').value, customer_phone: $('rp-cphone').value, service_type: $('rp-stype').value, device_model: $('rp-model').value, reported_issue: $('rp-issue').value, currency: $('rp-cur') ? $('rp-cur').value : 'SAR', labor_fee: Number(($('rp-labor')||{}).value) || 0, backup_choice: $('rp-backup').value, ownership_proof: $('rp-own').checked, customer_consent: $('rp-consent').checked, data_loss_ack: $('rp-dataloss').checked }; if (currentUser && currentUser.is_super_admin) body.branch_id = $('rp-branch').value || 'abutamim'; const created = await api('/api/v1/repairs', { method: 'POST', body: JSON.stringify(body) }); e.target.reset(); toast(created.offline_queued ? created.message : ('تم فتح التذكرة ' + created.ticket.ticket_no + ' ✓')); await loadRepairsTab(); } catch (err) { toast(err.message, true); } });
  $('form-expense').addEventListener('submit', async (e) => { e.preventDefault(); try { const body = { category: $('ex-cat').value, currency: $('ex-cur').value, amount: Number($('ex-amt').value), description: $('ex-desc').value }; if (currentUser && currentUser.is_super_admin) body.branch_id = $('ex-branch').value || 'abutamim'; const res = await api('/api/v1/accounting/expenses', { method: 'POST', body: JSON.stringify(body) }); e.target.reset(); toast(res.offline_queued ? res.message : 'تم حفظ المصروف ✓'); await loadAccountingTab(); } catch (err) { toast(err.message, true); } });
  $('form-ai').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/ai/universal', { method: 'POST', body: JSON.stringify({ prompt: $('ai-prompt').value, channel: 'web_erp' }) }); $('ai-answer').innerHTML = '<div class="row-item"><b>✨ [' + esc(d.intent) + ' · ' + esc(d.provider || 'ERP') + ']</b><pre class="ai-pre">' + esc(d.answer) + '</pre></div>'; } catch (err) { toast(err.message, true); } });
  $('btn-logout').addEventListener('click', async () => { try { await api('/api/v1/auth/logout', { method: 'POST' }); } catch (e) {} closeModal(); closeWindow(); setToken(''); $('hdr-user').classList.add('hidden'); $('btn-logout').classList.add('hidden'); $('net-pill').classList.add('hidden'); showView('view-login'); });

  window.AtErp = {
    api, toast, esc, printLinks, setBadge, setToken, openModal, closeModal, openModule, closeWindow, handleBack,
    getToken: () => token, getUser: () => currentUser, getBranches: () => cachedBranches, getProducts: () => cachedProducts, getStaff: () => cachedStaff,
    reloadConsole: loadConsole, reloadPos: loadPosTab, reloadInventory: loadInventoryTab,
    reloadRepairs: loadRepairsTab, reloadGrowth: loadGrowthTab, reloadAccounting: loadAccountingTab,
  };

  (async () => {
    try {
      const st = await api('/api/v1/auth/state');
      if (!st.initialized) return showView('view-setup');
      if (token) { try { return await loadConsole(); } catch (e) { if (navigator.onLine !== false) setToken(''); } }
      showView('view-login');
    } catch (e) {
      // Offline Boot: resume directly into IndexedDB ERP console if user has a saved local session!
      if (token && window.AtOffline) {
        const cachedUser = await window.AtOffline.getOfflineUser();
        if (cachedUser) {
          toast('وضع عدم الاتصال: تم فتح قاعدة البيانات المحلية ✓');
          return await loadConsole();
        }
      }
      showView('view-login');
      toast('لا يوجد اتصال بالإنترنت — سجّل الدخول مرة واحدة بوجود النت لتفعيل العمل دون اتصال', true);
    }
  })();
})();
