(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TOKEN_KEY = 'at_erp_token_v1';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const AR_LABELS = { active:'نشط', open:'مفتوح', closed:'مغلق', expired:'منتهي', voided:'ملغى', claimed:'تمت المطالبة به', replaced:'مستبدل', cancelled:'ملغى', pending:'بانتظار المعالجة', approved:'معتمد', rejected:'مرفوض', ready:'جاهز', delivered:'تم التسليم', received:'تم الاستلام', new:'جديد', confirmed:'مؤكد', preparing:'قيد التجهيز', completed:'مكتمل' };
  const arLabel = (v) => AR_LABELS[String(v || '')] || v || '';
  const SALE_LABELS = { cash: 'نقدي', credit: 'آجل', installment: 'تقسيط', exchange: 'استبدال' };
  const PAY_LABELS = { cash: 'نقدي', kuraimi: 'الكريمي', bank_transfer: 'تحويل بنكي', card: 'بطاقة', wallet: 'محفظة', credit_note: 'رصيد مرتجع' };
  const SERVICE_LABELS = { hardware: 'صيانة هاردوير', software: 'برمجة وسوفتوير', both: 'صيانة وبرمجة شاملة' };

  const params = new URLSearchParams(window.location.search);
  let docType = (params.get('type') || 'sale').trim().toLowerCase();
  let docId = (params.get('id') || '').trim();
  let docCode = (params.get('code') || '').trim();
  let paperSize = (params.get('size') || '80mm').trim().toLowerCase() === 'a4' ? 'a4' : '80mm';
  let isDemo = params.get('demo') === '1' || (!docId && !docCode);

  function setSize(sz) {
    paperSize = sz === 'a4' ? 'a4' : '80mm';
    document.body.classList.toggle('mode-a4', paperSize === 'a4');
    document.body.classList.toggle('mode-80mm', paperSize === '80mm');
    $('btn-size-80').classList.toggle('active', paperSize === '80mm');
    $('btn-size-a4').classList.toggle('active', paperSize === 'a4');
  }
  function showErr(msg) { const el = $('print-error'); el.textContent = msg; el.classList.remove('hidden'); }
  async function api(url) {
    const token = localStorage.getItem(TOKEN_KEY) || '';
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = await fetch(url, { headers });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || ('خطأ في تحميل البيانات (' + r.status + ')'));
    return d;
  }
  function qrHtml(urlText, caption) {
    const px = paperSize === 'a4' ? 116 : 96;
    const svg = (window.AbuTamimQR && window.AbuTamimQR.renderQrSvg) ? window.AbuTamimQR.renderQrSvg(urlText, px) : '';
    return '<div class="qr-block"><div class="qr-wrap">' + svg + '</div><div class="qr-caption"><strong>التحقق الإلكتروني السريع</strong><div>' + esc(caption) + '</div></div></div>';
  }
  function headerHtml(badgeText, branchName, branchAddr, branchPhones) {
    return '<div class="doc-head"><div class="doc-head-brand"><img src="/assets/logo.png" alt="شعار أبوتميم للهواتف الذكية" class="doc-logo" /><div><h1 class="doc-org">أبوتميم للهواتف الذكية</h1><div class="doc-branch">' + esc(branchName || 'فرع المنصورة — عدن') + '</div>' + (branchAddr ? '<div class="doc-sub">' + esc(branchAddr) + '</div>' : '') + '<div class="doc-sub">' + esc(branchPhones || '777057748 / 770937093') + '</div></div></div><div class="doc-badge">' + esc(badgeText) + '</div></div>';
  }
  function fmtDt(iso) { return String(iso || '').slice(0, 19).replace('T', ' '); }

  function renderSale(data, branchMap) {
    const inv = data.invoice, items = data.items || [], pays = data.payments || [], wrs = data.warranties || [];
    const br = branchMap[inv.branch_id] || {}, cur = inv.currency || 'SAR', baseCur = inv.base_currency || 'SAR';
    const verifyTarget = wrs.length ? (window.location.origin + '/store?verify=' + encodeURIComponent(wrs[0].warranty_no) + '#verify-sec') : (window.location.origin + '/store');
    const rowsHtml = items.map((it) => '<tr><td><strong>' + esc(it.product_name) + '</strong>' + (it.imei1 ? '<span class="imei-line">IMEI: ' + esc(it.imei1) + '</span>' : '') + (it.warranty_days > 0 ? '<div class="doc-sub">ضمان: ' + it.warranty_days + ' يوماً</div>' : '') + '</td><td class="num">' + it.qty + '</td><td class="num">' + it.unit_price + '</td><td class="num"><strong>' + it.line_total + '</strong></td></tr>').join('');
    const paysHtml = pays.map((p) => '<div class="tot-row"><span>' + esc(PAY_LABELS[p.payment_method] || p.payment_method) + ' (' + esc(p.currency) + ')</span><strong class="num">' + p.amount + ' ' + esc(p.currency) + '</strong></div>').join('');
    const wrHtml = wrs.length ? '<div class="info-box"><h4>شهادات الضمان المرتبطة بالفاتورة</h4><ul>' + wrs.map((w) => '<li><b>' + esc(w.warranty_no) + '</b> — كود التحقق: <b>' + esc(w.verification_code) + '</b> (حتى ' + esc(w.end_date) + ')</li>').join('') + '</ul></div>' : '';
    $('tb-title').textContent = 'فاتورة بيع ' + inv.invoice_no;
    document.title = 'فاتورة ' + inv.invoice_no + ' — أبوتميم للهواتف الذكية';
    $('print-sheet').innerHTML =
      headerHtml('فاتورة مبيعات — ' + (SALE_LABELS[inv.sale_type] || inv.sale_type), inv.branch_name || br.name, br.address, br.phones) +
      '<div class="meta-grid"><div class="meta-row"><span>رقم الفاتورة:</span><strong>' + esc(inv.invoice_no) + '</strong></div><div class="meta-row"><span>التاريخ:</span><strong>' + esc(fmtDt(inv.created_at)) + '</strong></div><div class="meta-row"><span>العميل:</span><strong>' + esc(inv.customer_name || 'عميل نقدي') + '</strong></div>' + (inv.customer_phone ? '<div class="meta-row"><span>الهاتف:</span><strong>' + esc(inv.customer_phone) + '</strong></div>' : '') + '<div class="meta-row"><span>البائع / الكاشير:</span><strong>' + esc(inv.sold_by_name || '-') + '</strong></div><div class="meta-row"><span>العملة:</span><strong>' + esc(cur) + (cur !== baseCur ? (' (الأساس: ' + baseCur + ')') : '') + '</strong></div></div>' +
      '<table class="doc-table"><thead><tr><th>الصنف / IMEI</th><th class="num">الكمية</th><th class="num">السعر</th><th class="num">الإجمالي</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
      '<div class="totals-box"><div class="tot-row"><span>المجموع الفرعي:</span><strong class="num">' + inv.subtotal + ' ' + esc(cur) + '</strong></div>' + (inv.discount_amount > 0 ? '<div class="tot-row"><span>الخصم (' + inv.discount_pct + '%):</span><strong class="num">-' + inv.discount_amount + ' ' + esc(cur) + '</strong></div>' : '') + '<div class="tot-row grand"><span>الإجمالي النهائي:</span><span class="num">' + inv.total_amount + ' ' + esc(cur) + '</span></div>' + (cur !== baseCur ? '<div class="tot-row"><span>المعادل بعملة الأساس:</span><strong class="num">' + inv.base_total_amount + ' ' + esc(baseCur) + '</strong></div>' : '') + paysHtml + (inv.change_base_amount > 0 ? '<div class="tot-row"><span>الباقي للعميل:</span><strong class="num">' + inv.change_base_amount + ' ' + esc(baseCur) + '</strong></div>' : '') + (inv.due_base_amount > 0 ? '<div class="tot-row"><span>المتبقي الآجل:</span><strong class="num">' + inv.due_base_amount + ' ' + esc(baseCur) + '</strong></div>' : '') + '</div>' +
      wrHtml + qrHtml(verifyTarget, 'امسح الكود للتحقق من الضمان أو زيارة متجر أبوتميم الإلكتروني') +
      '<div class="sig-row"><div class="sig-line">توقيع البائع / الختم</div><div class="sig-line">توقيع العميل بالاستلام</div></div><div class="doc-foot">شكراً لتسوقكم من محلات أبوتميم للهواتف الذكية — عدن · يُرجى الاحتفاظ بالفاتورة للضمان</div>';
  }

  function renderWarranty(data, branchMap) {
    const w = data.warranty, br = branchMap[w.branch_id] || {};
    const verifyUrl = window.location.origin + '/store?verify=' + encodeURIComponent(w.verification_code || w.warranty_no) + '#verify-sec';
    $('tb-title').textContent = 'شهادة ضمان ' + w.warranty_no;
    document.title = 'شهادة ضمان ' + w.warranty_no + ' — أبوتميم للهواتف الذكية';
    $('print-sheet').innerHTML =
      headerHtml('شهادة ضمان إلكترونية رسمية', w.branch_name || br.name, br.address, br.phones) +
      '<div class="cert-box"><div class="meta-row"><span>رقم الشهادة:</span><strong>' + esc(w.warranty_no) + '</strong></div><div class="cert-code">كود التحقق: ' + esc(w.verification_code) + '</div><div class="meta-grid"><div class="meta-row"><span>اسم العميل:</span><strong>' + esc(w.customer_name || 'عميل نقدي') + '</strong></div><div class="meta-row"><span>هاتف العميل:</span><strong>' + esc(w.customer_phone || '-') + '</strong></div><div class="meta-row"><span>الصنف / الجهاز:</span><strong>' + esc(w.product_name) + '</strong></div><div class="meta-row"><span>رقم IMEI:</span><strong class="imei-line">' + esc(w.imei1 || 'غير مسلسل') + '</strong></div><div class="meta-row"><span>فاتورة البيع:</span><strong>' + esc(w.invoice_no || '-') + '</strong></div><div class="meta-row"><span>مدة الضمان:</span><strong>' + esc(w.warranty_days) + ' يوماً</strong></div><div class="meta-row"><span>تاريخ البداية:</span><strong>' + esc(w.start_date) + '</strong></div><div class="meta-row"><span>تاريخ الانتهاء:</span><strong>' + esc(w.end_date) + '</strong></div><div class="meta-row"><span>الحالة:</span><strong class="' + (w.is_valid ? 'status-ok' : 'status-bad') + '">' + (w.is_valid ? 'ساري المفعول ✓' : esc(arLabel(w.effective_status))) + '</strong></div></div></div>' +
      '<div class="info-box"><h4>شروط وأحكام الضمان</h4><ul><li>يشمل الضمان العيوب المصنعية خلال الفترة الموضحة أعلاه فقط.</li><li>لا يشمل الضمان الكسر، الصدمات، السوائل، الشحن الخاطئ، أو فتح الجهاز خارج مركزنا.</li><li>يجب إبراز هذه الشهادة أو التحقق برقم IMEI وكود التحقق عند المراجعة.</li></ul></div>' +
      qrHtml(verifyUrl, 'امسح الكود للتحقق الفوري من سريان شهادة الضمان رقم ' + w.warranty_no) +
      '<div class="sig-row"><div class="sig-line">ختم وتوقيع فرع أبوتميم</div><div class="sig-line">توقيع العميل</div></div><div class="doc-foot">أبوتميم للهواتف الذكية — جلاكسي فون (عدن) · شهادة صادرة إلكترونياً</div>';
  }

  function renderRepair(data, branchMap) {
    const tk = data.ticket, parts = data.parts_used || [], custody = data.custody_items || [];
    const br = branchMap[tk.branch_id] || {}, isSw = tk.service_type === 'software' || tk.service_type === 'both';
    const custodyHtml = custody.length ? '<div class="info-box"><h4>الأمانات والملحقات المستلمة مع الجهاز</h4><ul>' + custody.map((c) => '<li>' + esc(c.item_type_label || c.item_type) + (c.description ? ' — ' + esc(c.description) : '') + ' (×' + c.qty + ') — <b>' + esc(c.status === 'returned' ? 'تم التسليم' : 'محفوظ') + '</b></li>').join('') + '</ul></div>' : '';
    const consentHtml = isSw ? '<div class="info-box"><h4>إقرار وضوابط البرمجة والسوفتوير</h4><div class="consent-grid"><div>إثبات الملكية: <b>' + (tk.ownership_proof ? 'نعم ✓' : 'لا') + '</b></div><div>موافقة العميل: <b>' + (tk.customer_consent ? 'نعم ✓' : 'لا') + '</b></div><div>النسخ الاحتياطي: <b>' + (tk.backup_choice === 'backup' ? 'عمل نسخة احتياطية' : 'بدون نسخة احتياطية') + '</b></div><div>إقرار فقد البيانات: <b>' + (tk.data_loss_ack ? 'موافق ✓' : 'لا') + '</b></div></div></div>' : '';
    const activeParts = parts.filter((p) => p.status === 'used');
    const partsHtml = activeParts.length ? '<table class="doc-table"><thead><tr><th>قطعة الغيار</th><th class="num">الكمية</th><th class="num">السعر</th><th class="num">الإجمالي</th></tr></thead><tbody>' + activeParts.map((p) => '<tr><td>' + esc(p.product_name) + '</td><td class="num">' + p.qty + '</td><td class="num">' + p.unit_price_base + '</td><td class="num">' + p.line_total_base + '</td></tr>').join('') + '</tbody></table>' : '';
    $('tb-title').textContent = 'تذكرة صيانة ' + tk.ticket_no;
    document.title = 'تذكرة ' + tk.ticket_no + ' — أبوتميم للهواتف الذكية';
    $('print-sheet').innerHTML =
      headerHtml('تذكرة ' + (SERVICE_LABELS[tk.service_type] || 'صيانة وبرمجة'), tk.branch_name || br.name, br.address, br.phones) +
      '<div class="meta-grid"><div class="meta-row"><span>رقم التذكرة:</span><strong>' + esc(tk.ticket_no) + '</strong></div><div class="meta-row"><span>التاريخ:</span><strong>' + esc(fmtDt(tk.created_at)) + '</strong></div><div class="meta-row"><span>الحالة:</span><strong>' + esc(arLabel(tk.status_label || tk.status)) + '</strong></div><div class="meta-row"><span>العميل:</span><strong>' + esc(tk.customer_name) + '</strong></div><div class="meta-row"><span>الهاتف:</span><strong>' + esc(tk.customer_phone || '-') + '</strong></div><div class="meta-row"><span>الجهاز:</span><strong>' + esc((tk.device_brand + ' ' + tk.device_model).trim() || '-') + '</strong></div>' + (tk.imei_or_serial ? '<div class="meta-row"><span>IMEI / سيريال:</span><strong class="imei-line">' + esc(tk.imei_or_serial) + '</strong></div>' : '') + (tk.assigned_tech_name ? '<div class="meta-row"><span>الفني المسؤول:</span><strong>' + esc(tk.assigned_tech_name) + '</strong></div>' : '') + '</div>' +
      '<div class="info-box"><h4>وصف العطل والتشخيص</h4><div><b>العطل المبلّغ:</b> ' + esc(tk.reported_issue) + '</div>' + (tk.diagnosis_notes ? '<div><b>ملاحظات الفحص:</b> ' + esc(tk.diagnosis_notes) + '</div>' : '') + '</div>' +
      consentHtml + custodyHtml + partsHtml +
      '<div class="totals-box"><div class="tot-row"><span>أجرة العمل:</span><strong class="num">' + tk.labor_fee_base + ' ' + esc(tk.base_currency) + '</strong></div><div class="tot-row"><span>قطع الغيار:</span><strong class="num">' + tk.parts_total_base + ' ' + esc(tk.base_currency) + '</strong></div>' + (tk.discount_base > 0 ? '<div class="tot-row"><span>الخصم:</span><strong class="num">-' + tk.discount_base + ' ' + esc(tk.base_currency) + '</strong></div>' : '') + '<div class="tot-row grand"><span>الإجمالي:</span><span class="num">' + tk.total_base + ' ' + esc(tk.base_currency) + '</span></div><div class="tot-row"><span>المدفوع (عربون/سداد):</span><strong class="num">' + tk.paid_base + ' ' + esc(tk.base_currency) + '</strong></div><div class="tot-row"><span>المتبقي عند الاستلام:</span><strong class="num">' + tk.due_base + ' ' + esc(tk.base_currency) + '</strong></div></div>' +
      qrHtml(window.location.origin + '/store', 'يُرجى إبراز هذا الإيصال عند استلام الجهاز · لا يتحمل المركز مسؤولية الأجهزة المتروكة بعد 60 يوماً من الإشعار') +
      '<div class="sig-row"><div class="sig-line">توقيع موظف الاستلام</div><div class="sig-line">توقيع العميل بالموافقة</div></div><div class="doc-foot">أبوتميم للهواتف الذكية — قسم الصيانة والبرمجة المعتمد (عدن)</div>';
  }

  function getDemoData(type) {
    const now = new Date().toISOString();
    if (type === 'warranty') return { warranty: { warranty_no: 'WR-20261221-DEMO', verification_code: 'ATM9842X1120', branch_id: 'abutamim', branch_name: 'أبوتميم للهواتف الذكية — المنصورة', product_name: 'Samsung Galaxy S24 Ultra 256GB', imei1: '358240057000010', invoice_no: 'INV-20261221-DEMO', customer_name: 'خالد العولقي', customer_phone: '777456789', warranty_days: 365, start_date: '2026-12-21', end_date: '2027-12-21', effective_status: 'active', is_valid: true } };
    if (type === 'repair') return { ticket: { ticket_no: 'REP-20261221-DEMO', branch_id: 'abutamim', branch_name: 'أبوتميم للهواتف الذكية — المنصورة', service_type: 'both', status: 'quality_check', status_label: 'فحص الجودة قبل التسليم', customer_name: 'سالم بن حفيظ', customer_phone: '777123456', device_brand: 'Samsung', device_model: 'Galaxy A55', imei_or_serial: '357891044000015', assigned_tech_name: 'فني الصيانة', reported_issue: 'كسر شاشة وتحديث النظام الرسمي', diagnosis_notes: 'تم تبديل شاشة أصلية وفحص اللمس والألوان', ownership_proof: true, customer_consent: true, backup_choice: 'backup', data_loss_ack: true, base_currency: 'SAR', labor_fee_base: 100, parts_total_base: 260, discount_base: 0, total_base: 360, paid_base: 100, due_base: 260, created_at: now }, parts_used: [{ product_name: 'شاشة سامسونج أصلية', qty: 1, unit_price_base: 260, line_total_base: 260, status: 'used' }], custody_items: [{ item_type: 'sim_card', item_type_label: 'شريحة اتصال', description: 'شريحة يمن موبايل', qty: 1, status: 'held' }] };
    return { invoice: { invoice_no: 'INV-20261221-DEMO', branch_id: 'abutamim', branch_name: 'أبوتميم للهواتف الذكية — المنصورة', sale_type: 'cash', currency: 'SAR', base_currency: 'SAR', customer_name: 'خالد العولقي', customer_phone: '777456789', sold_by_name: 'بائع المنصورة', subtotal: 4235, discount_pct: 0, discount_amount: 0, total_amount: 4235, base_total_amount: 4235, paid_base_amount: 4250, change_base_amount: 15, due_base_amount: 0, created_at: now }, items: [{ product_name: 'Samsung Galaxy S24 Ultra 256GB', imei1: '358240057000010', qty: 1, unit_price: 4150, line_total: 4150, warranty_days: 365 }, { product_name: 'شاحن سريع أصلي', imei1: '', qty: 1, unit_price: 85, line_total: 85, warranty_days: 90 }], payments: [{ payment_method: 'cash', currency: 'SAR', amount: 4250 }], warranties: [{ warranty_no: 'WR-20261221-DEMO', verification_code: 'ATM9842X1120', end_date: '2027-12-21' }] };
  }

  let cachedData = null, branchMap = {};

  function makeBarcodeSvg(text) {
    const s = String(text || '000000'), bars = [];
    let x = 4;
    bars.push('<rect x="' + x + '" y="2" width="2" height="44" fill="#000"/>'); x += 4;
    bars.push('<rect x="' + x + '" y="2" width="1" height="44" fill="#000"/>'); x += 3;
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      for (let b = 0; b < 4; b++) {
        const w = ((code >> b) & 1) ? 2.5 : 1.2;
        if (b % 2 === 0) bars.push('<rect x="' + x.toFixed(1) + '" y="2" width="' + w + '" height="44" fill="#000"/>');
        x += w + 1;
      }
    }
    bars.push('<rect x="' + x + '" y="2" width="2" height="44" fill="#000"/>'); x += 6;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + Math.max(150, Math.min(280, Math.ceil(x))) + '" height="48" viewBox="0 0 ' + Math.ceil(x) + ' 48">' + bars.join('') + '</svg>';
  }
  function renderLabel(paramsObj) {
    const code = paramsObj.code || 'ATM-0001', name = paramsObj.name || 'أبوتميم للهواتف الذكية', price = paramsObj.price || '', cur = paramsObj.cur || 'SAR';
    $('tb-title').textContent = 'ملصق باركود / IMEI';
    $('print-sheet').innerHTML = '<div class="cert-box"><div class="doc-org">أبوتميم للهواتف الذكية</div><div><strong>' + esc(name) + '</strong></div>' + (price ? '<div class="cert-code">' + esc(price) + ' ' + esc(cur) + '</div>' : '') + '<div class="qr-wrap">' + makeBarcodeSvg(code) + '</div><div class="imei-line"><strong>' + esc(code) + '</strong></div>' + qrHtml(window.location.origin + '/store?verify=' + encodeURIComponent(code), 'تحقق سريع') + '</div>';
  }
  function renderUsedPurchase(data, branchMap) {
    const v = data.voucher, insp = v.inspection || {}, br = branchMap[v.branch_id] || {};
    $('tb-title').textContent = 'سند شراء مستعمل ' + v.voucher_no;
    $('print-sheet').innerHTML = headerHtml('سند شراء / استبدال جهاز مستعمل', v.branch_name || br.name, br.address, br.phones) +
      '<div class="meta-grid"><div class="meta-row"><span>رقم السند:</span><strong>' + esc(v.voucher_no) + '</strong></div><div class="meta-row"><span>التاريخ:</span><strong>' + esc(fmtDt(v.created_at)) + '</strong></div><div class="meta-row"><span>اسم البائع:</span><strong>' + esc(v.seller_name) + '</strong></div><div class="meta-row"><span>الهاتف:</span><strong>' + esc(v.seller_phone || '-') + '</strong></div><div class="meta-row"><span>رقم الهوية:</span><strong>' + esc(v.seller_national_id || '-') + '</strong></div><div class="meta-row"><span>الموديل:</span><strong>' + esc(v.product_name || '-') + '</strong></div><div class="meta-row"><span>IMEI:</span><strong class="imei-line">' + esc(v.imei1) + '</strong></div><div class="meta-row"><span>البطارية:</span><strong>' + esc(v.battery_health_pct) + '%</strong></div></div>' +
      '<div class="info-box"><h4>قائمة الفحص الفني عند الاستلام</h4><div class="consent-grid"><div>الشاشة: <b>' + (insp.screen_ok ? 'سليمة ✓' : 'ملاحظة') + '</b></div><div>بصمة الوجه: <b>' + (insp.biometrics_ok ? 'سليمة ✓' : 'ملاحظة') + '</b></div><div>الكاميرات: <b>' + (insp.camera_ok ? 'سليمة ✓' : 'ملاحظة') + '</b></div><div>الصوت/المايك: <b>' + (insp.speakers_ok ? 'سليم ✓' : 'ملاحظة') + '</b></div><div>خلو من قفل آي كلاود وقفل الحماية: <b>' + (insp.icloud_frp_clear ? 'تم التأكد ✓' : 'لا') + '</b></div></div></div>' +
      '<div class="totals-box"><div class="tot-row grand"><span>المبلغ المتفق عليه:</span><span class="num">' + v.amount + ' ' + esc(v.currency) + '</span></div></div>' +
      '<div class="info-box">يقرّ البائع بأن الجهاز الموصوف أعلاه ملكه الشخصي وخالٍ من أي مطالبات أو بلاغات، ويتحمل المسؤولية القانونية الكاملة عن صحة بياناته.</div>' +
      '<div class="sig-row"><div class="sig-line">توقيع الموظف المستلم</div><div class="sig-line">توقيع وبصمة البائع</div></div>';
  }
  function renderStatement(data, isSupplier) {
    const party = isSupplier ? data.supplier : data.customer, lines = data.lines || [], title = isSupplier ? 'كشف حساب مورد' : 'كشف حساب عميل';
    $('tb-title').textContent = title + ' — ' + party.name;
    const rows = lines.map((l) => '<tr><td>' + esc(fmtDt(l.date).slice(0, 10)) + '</td><td>' + esc(l.ref) + '<div class="doc-sub">' + esc(l.desc) + '</div></td><td class="num">' + l.debit + '</td><td class="num">' + l.credit + '</td><td class="num"><strong>' + l.balance + '</strong></td></tr>').join('') || '<tr><td colspan="5">لا توجد حركات مالية مسجلة.</td></tr>';
    $('print-sheet').innerHTML = headerHtml(title, party.branch_name || 'أبوتميم للهواتف الذكية — عدن', party.branch_address || '', party.branch_phones || '777057748 / 770937093') +
      '<div class="meta-grid"><div class="meta-row"><span>الطرف:</span><strong>' + esc(party.name) + '</strong></div><div class="meta-row"><span>الهاتف:</span><strong>' + esc(party.phone || '-') + '</strong></div></div>' +
      '<table class="doc-table"><thead><tr><th>التاريخ</th><th>المرجع / البيان</th><th class="num">مدين</th><th class="num">دائن</th><th class="num">الرصيد</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="totals-box"><div class="tot-row grand"><span>الرصيد النهائي:</span><span class="num">' + data.final_balance + ' ' + esc(data.base_currency) + '</span></div></div>' +
      (data.whatsapp_url ? '<div class="no-print"><a class="tb-btn primary" href="' + esc(data.whatsapp_url) + '" target="_blank" rel="noopener">💬 مشاركة الكشف عبر واتساب</a></div>' : '');
  }
  function renderZReport(data) {
    const sh = data.shift, sum = data.summary || {}, ec = sum.expected_cash || {};
    $('tb-title').textContent = 'تقرير إغلاق الوردية — ' + sh.shift_no;
    $('print-sheet').innerHTML = headerHtml('تقرير إغلاق الوردية', sh.branch_name, sh.branch_address, sh.branch_phones) +
      '<div class="meta-grid"><div class="meta-row"><span>الوردية:</span><strong>' + esc(sh.shift_no) + '</strong></div><div class="meta-row"><span>الحالة:</span><strong>' + esc(arLabel(sh.status)) + '</strong></div><div class="meta-row"><span>الفتح:</span><strong>' + esc(fmtDt(sh.opened_at)) + '</strong></div><div class="meta-row"><span>الإغلاق:</span><strong>' + esc(fmtDt(sh.closed_at || new Date().toISOString())) + '</strong></div><div class="meta-row"><span>الكاشير:</span><strong>' + esc(sh.opened_by_name || '-') + '</strong></div><div class="meta-row"><span>عدد الفواتير:</span><strong>' + (sum.sales_count || 0) + '</strong></div></div>' +
      '<div class="totals-box"><div class="tot-row"><span>إجمالي المبيعات:</span><strong class="num">' + (sum.sales_total_base || 0) + ' ' + esc(sh.base_currency) + '</strong></div><div class="tot-row"><span>النقد المتوقع (SAR):</span><strong class="num">' + (ec.SAR || 0) + '</strong></div><div class="tot-row"><span>النقد المتوقع (YER):</span><strong class="num">' + (ec.YER || 0) + '</strong></div><div class="tot-row"><span>النقد المتوقع (USD):</span><strong class="num">' + (ec.USD || 0) + '</strong></div><div class="tot-row grand"><span>المعادل المتوقع بالأساس:</span><span class="num">' + (sum.expected_total_base || 0) + ' ' + esc(sh.base_currency) + '</span></div>' + (sh.status === 'closed' ? '<div class="tot-row"><span>الجرد الفعلي:</span><strong class="num">' + sh.closing_total_base + '</strong></div><div class="tot-row"><span>الفارق:</span><strong class="num">' + sh.variance_base + '</strong></div>' : '') + '</div>' +
      '<div class="sig-row"><div class="sig-line">توقيع الكاشير المسلّم</div><div class="sig-line">توقيع المشرف المستلم</div></div>';
  }

  function renderCurrent() {
    if (!cachedData) return;
    if (docType === 'warranty') renderWarranty(cachedData, branchMap);
    else if (docType === 'repair') renderRepair(cachedData, branchMap);
    else if (docType === 'used_purchase') renderUsedPurchase(cachedData, branchMap);
    else if (docType === 'customer_statement') renderStatement(cachedData, false);
    else if (docType === 'supplier_statement') renderStatement(cachedData, true);
    else if (docType === 'z_report') renderZReport(cachedData);
    else if (docType === 'label') renderLabel({ code: docCode || params.get('code'), name: params.get('name'), price: params.get('price'), cur: params.get('cur') });
    else renderSale(cachedData, branchMap);
  }
  async function loadAndRender() {
    $('print-error').classList.add('hidden');
    try {
      const brRes = await fetch('/api/v1/storefront/public/branches').then((r) => r.json()).catch(() => ({ branches: [] }));
      for (const b of (brRes.branches || [])) branchMap[b.id] = b;
    } catch (e) {}
    if (docType === 'label') { $('demo-switcher').classList.add('hidden'); cachedData = {}; renderCurrent(); return; }
    if (isDemo) { cachedData = getDemoData(docType); renderCurrent(); return; }
    $('demo-switcher').classList.add('hidden');
    try {
      if (docType === 'sale') cachedData = await api('/api/v1/pos/sales/' + encodeURIComponent(docId));
      else if (docType === 'warranty') cachedData = await api('/api/v1/warranties/verify/' + encodeURIComponent(docCode || docId));
      else if (docType === 'repair') cachedData = await api('/api/v1/repairs/' + encodeURIComponent(docId));
      else if (docType === 'used_purchase') cachedData = await api('/api/v1/used-purchases/' + encodeURIComponent(docId));
      else if (docType === 'customer_statement') cachedData = await api('/api/v1/reports/statements/customer/' + encodeURIComponent(docId));
      else if (docType === 'supplier_statement') cachedData = await api('/api/v1/reports/statements/supplier/' + encodeURIComponent(docId));
      else if (docType === 'z_report') cachedData = await api('/api/v1/reports/z-report/' + encodeURIComponent(docId));
      else throw new Error('نوع المستند غير مدعوم');
      renderCurrent();
      if (params.get('auto') === '1') setTimeout(triggerPrint, 350);
    } catch (err) {
      showErr(err.message);
      $('print-sheet').innerHTML = '<p class="loading-msg">تعذّر تحميل المستند — تأكد من تسجيل الدخول في بوابة الإدارة.</p>';
    }
  }
  function triggerPrint() {
    if (window.AndroidPrint && typeof window.AndroidPrint.printPage === 'function') window.AndroidPrint.printPage(document.title || 'AbuTamimERP');
    else window.print();
  }
  $('btn-size-80').addEventListener('click', () => { setSize('80mm'); renderCurrent(); });
  $('btn-size-a4').addEventListener('click', () => { setSize('a4'); renderCurrent(); });
  $('btn-do-print').addEventListener('click', triggerPrint);
  if (window.AndroidBluetoothPrint && $('btn-bt-print')) {
    $('btn-bt-print').classList.remove('hidden');
    $('btn-bt-print').addEventListener('click', () => { try { window.AndroidBluetoothPrint.printEscPosText('', ($('print-sheet').innerText || '').trim()); } catch (e) {} });
  }
  $('demo-switcher').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-demo]'); if (!btn) return;
    docType = btn.getAttribute('data-demo'); isDemo = true; cachedData = getDemoData(docType); renderCurrent();
  });
  setSize(paperSize);
  loadAndRender();
})();
