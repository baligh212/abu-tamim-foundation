(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }
  const SPARE_RE = /شاش[ةه]|بطاري[ةه]|فلات[ةه]|كونكتر|مدخل شحن|بورد|مايك|كاميرا|ظهر خلفي|ايسي|آيسي|ic\b|lcd|oled|flex/i;
  const CHARGER_RE = /شاحن|كيبل|كابل|سلك|باور\s*بانك|محول|ادابتر|أدابتر|adapter|cable|charger|power\s*bank|anker|pd\s*\d+w|gan/i;
  const WEAR_RE = /ساع[ةه]|سماع[ةه]|ايربودز|آيربودز|بودز|باند|watch|airpods|buds|earbuds|headset/i;
  const ACC_RE = /كفر|جراب|حافظ[ةه]|لصق[ةه]|استيكر|حماي[ةه]|زجاج|ستاند|حامل|ميموري|فلاش|ذاكر[ةه]|case|cover|glass|protector/i;
  const PHONE_RE = /iphone|ايفون|آيفون|samsung|سامسونج|galaxy|جلاكسي|xiaomi|شاومي|redmi|ريدمي|poco|oppo|اوبو|vivo|realme|tecno|تكنو|infinix|huawei|هواوي|honor|هونر|nokia|pixel|ipad|هاتف|جوال/i;
  function detectCat(name) {
    const s = String(name || '').trim();
    if (SPARE_RE.test(s)) return { cat: 'spare_parts', type: 'spare_part', ser: false, label: 'قطع غيار' };
    if (CHARGER_RE.test(s)) return { cat: 'chargers', type: 'accessory', ser: false, label: 'شواحن وكيابل' };
    if (WEAR_RE.test(s)) return { cat: 'wearables', type: 'accessory', ser: false, label: 'ساعات وسماعات' };
    if (ACC_RE.test(s)) return { cat: 'accessories', type: 'accessory', ser: false, label: 'إكسسوارات وحماية' };
    if (PHONE_RE.test(s)) return { cat: 'phones', type: 'phone', ser: true, label: 'هواتف ذكية (IMEI)' };
    return { cat: 'accessories', type: 'accessory', ser: false, label: 'إكسسوارات' };
  }
  function normalizeDigits(v) { return String(v || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); }
  function imeiLuhnOk(v) { const d = String(v || ''); if (!/^\d{15}$/.test(d)) return false; let sum = 0; for (let i = 0; i < 15; i++) { let n = Number(d[i]); if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; } sum += n; } return sum % 10 === 0; }
  function extractScanCode(raw) {
    const text = normalizeDigits(raw).trim();
    const candidates = text.replace(/\D/g, '').match(/\d{15}/g) || [];
    // v6.10.6: prefer the first IMEI candidate that passes Luhn.
    const imei = candidates.find((c) => imeiLuhnOk(c)) || candidates[0];
    if (imei && (/imei/i.test(text) || /^\d[\d\s-]*$/.test(text))) return imei;
    return text.replace(/^IMEI\s*[:#]?\s*/i, '').trim();
  }
  function scanFeedback() {
    try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
    try { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; const c = new AC(), o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = 1040; g.gain.value = 0.08; o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.09); } catch (e) {}
  }
  waitBridge((erp) => {
    const { api, toast, esc, openModal, closeModal, openModule } = erp;
    let manualCat = false;
    if ($('pr-cat')) $('pr-cat').addEventListener('change', () => { manualCat = true; });
    if ($('pr-name')) $('pr-name').addEventListener('input', () => {
      const v = $('pr-name').value.trim(), hint = $('pr-auto-hint');
      if (!v) { manualCat = false; if (hint) hint.textContent = ''; return; }
      if (manualCat) return;
      const d = detectCat(v);
      if ($('pr-cat') && $('pr-cat').querySelector('option[value="' + d.cat + '"]')) $('pr-cat').value = d.cat;
      if ($('pr-type')) $('pr-type').value = d.type;
      if ($('pr-serial')) $('pr-serial').checked = d.ser;
      if (hint) hint.textContent = 'التصنيف التلقائي: ' + d.label;
    });
    function startVoice(targetInputId, autoSubmitFormId) {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return toast('الإدخال الصوتي غير مدعوم', true);
      try {
        const rec = new SR(); rec.lang = 'ar-YE'; rec.interimResults = false; rec.maxAlternatives = 1; toast('🎤 تحدّث الآن بالعربية...');
        rec.onresult = (ev) => { const txt = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript.trim() : ''; const inp = $(targetInputId); if (inp && txt) { inp.value = txt; inp.dispatchEvent(new Event('input', { bubbles: true })); toast('تم التقاط الصوت: «' + txt + '» ✓'); if (autoSubmitFormId && $(autoSubmitFormId)) $(autoSubmitFormId).requestSubmit(); } };
        rec.onerror = () => toast('تعذّر التقاط الصوت', true); rec.start();
      } catch (e) { toast('تعذّر تشغيل الميكروفون', true); }
    }
    if ($('btn-voice-home')) $('btn-voice-home').addEventListener('click', () => startVoice('launcher-filter'));
    if ($('btn-voice-ai')) $('btn-voice-ai').addEventListener('click', () => startVoice('ai-prompt', 'form-ai'));
    let activeStream = null, scanTimer = null, facing = 'environment', torchOn = false, lastScan = { code: '', at: 0 };
    function stopCamera() { if (scanTimer) { clearInterval(scanTimer); scanTimer = null; } if (activeStream) { activeStream.getTracks().forEach((t) => t.stop()); activeStream = null; } torchOn = false; }
    $('modal-close').addEventListener('click', stopCamera);
    $('erp-modal').addEventListener('click', (e) => { if (e.target === $('erp-modal')) stopCamera(); });
    async function handleScannedCode(code, targetInputId) {
      stopCamera(); const clean = extractScanCode(code); if (!clean) return;
      const nowMs = Date.now(); if (lastScan.code === clean && nowMs - lastScan.at < 1500) return; lastScan = { code: clean, at: nowMs };
      if (/^\d{15}$/.test(clean) && !imeiLuhnOk(clean)) toast('تنبيه: رقم IMEI لا يجتاز تحقق Luhn — تأكد من الرقم', true);
      scanFeedback(); try { const h = JSON.parse(localStorage.getItem('at_scan_history') || '[]'); h.unshift({ code: clean, at: new Date().toISOString() }); localStorage.setItem('at_scan_history', JSON.stringify(h.slice(0, 10))); } catch (e) {}
      if (targetInputId && $(targetInputId)) { $(targetInputId).value = clean; $(targetInputId).dispatchEvent(new Event('input', { bubbles: true })); closeModal(); toast('تم مسح الكود: ' + clean + ' ✓'); return; }
      try {
        const d = await api('/api/v1/inventory/barcode/' + encodeURIComponent(clean));
        if (d.found && d.match_type === 'product') {
          const p = d.product;
          openModal('نتيجة مسح الباركود — ' + p.sku, '<div class="row-item"><b>' + esc(p.name) + '</b> (' + esc(p.sku) + ')' + (d.offline ? ' <span class="pill warn">دون اتصال</span>' : '') + '<div class="muted">السعر: <b>' + p.retail_price + ' ' + esc(p.price_currency) + '</b>' + (p.cost_price != null ? (' · التكلفة: ' + p.cost_price) : '') + '</div></div><div class="row-actions mt-12"><button type="button" id="m-go-pos" class="btn-primary">🛒 بيع من نقطة البيع</button><a class="btn-print" href="/print?type=label&code=' + encodeURIComponent(p.barcode || p.sku) + '&name=' + encodeURIComponent(p.name) + '&price=' + encodeURIComponent(p.retail_price) + '&cur=' + encodeURIComponent(p.price_currency || 'SAR') + '" target="_blank" rel="noopener">🏷️ طباعة ملصق</a><button type="button" id="m-scan-again" class="btn-soft">📷 مسح آخر</button></div>');
          if ($('m-go-pos')) $('m-go-pos').addEventListener('click', () => { closeModal(); openModule('pos', true); if ($('pos-product')) { $('pos-product').value = p.id; $('pos-product').dispatchEvent(new Event('change', { bubbles: true })); } });
          if ($('m-scan-again')) $('m-scan-again').addEventListener('click', () => openScanner(''));
        } else if (d.found && d.match_type === 'imei') {
          const u = d.unit;
          openModal('نتيجة مسح IMEI — ' + u.imei1, '<div class="row-item"><b>' + esc(u.product_name) + '</b> — <b>' + esc(u.imei1) + '</b>' + (d.offline ? ' <span class="pill warn">دون اتصال</span>' : '') + '<div class="muted">الفرع: ' + esc((window.AtBranchLabel||((v)=>v))(u.branch_id)) + ' · الحالة: <b>' + esc((window.AtArLabel||((v)=>v))(u.status)) + '</b></div></div><div class="row-actions mt-12"><button type="button" id="m-go-pos-imei" class="btn-primary">🛒 بيع الجهاز</button><a class="btn-print" href="/print?type=label&code=' + encodeURIComponent(u.imei1) + '&name=' + encodeURIComponent(u.product_name) + '&price=' + encodeURIComponent(u.retail_price || '') + '&cur=' + encodeURIComponent(u.price_currency || 'SAR') + '" target="_blank" rel="noopener">🏷️ ملصق IMEI</a><button type="button" id="m-scan-again" class="btn-soft">📷 مسح آخر</button></div>');
          if ($('m-go-pos-imei')) $('m-go-pos-imei').addEventListener('click', () => { closeModal(); openModule('pos', true); if ($('pos-product') && u.product_id) { $('pos-product').value = u.product_id; $('pos-product').dispatchEvent(new Event('change', { bubbles: true })); } if ($('pos-imei')) $('pos-imei').value = u.imei1; });
          if ($('m-scan-again')) $('m-scan-again').addEventListener('click', () => openScanner(''));
        } else {
          openModal('كود جديد — ' + clean, '<div class="row-item">الكود <b>' + esc(clean) + '</b> غير مسجّل بعد.</div><div class="row-actions mt-12"><button type="button" id="m-reg-imei" class="btn-primary">📱 تسجيل IMEI</button><button type="button" id="m-reg-prod" class="btn-soft">➕ إضافة صنف</button></div>');
          if ($('m-reg-imei')) $('m-reg-imei').addEventListener('click', () => { closeModal(); openModule('imei', true); if ($('im-imei1')) $('im-imei1').value = clean; });
          if ($('m-reg-prod')) $('m-reg-prod').addEventListener('click', () => { closeModal(); openModule('inventory', true); if ($('pr-barcode')) $('pr-barcode').value = clean; });
        }
      } catch (err) { toast(err.message, true); }
    }
    async function startStream(targetInputId) {
      stopCamera(); const vid = $('m-scan-vid'), st = $('m-scan-status');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { if (st) st.textContent = 'الكاميرا غير متاحة — استخدم تصوير صورة أو الإدخال اليدوي.'; return; }
      try {
        activeStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } });
        if (!vid) return stopCamera(); vid.srcObject = activeStream; vid.classList.remove('hidden');
        const tr = activeStream.getVideoTracks()[0]; if (tr && tr.getCapabilities && tr.getCapabilities().torch && $('m-scan-torch')) $('m-scan-torch').classList.remove('hidden');
        if ('BarcodeDetector' in window) {
          const det = new window.BarcodeDetector({ formats: ['ean_13','ean_8','code_128','code_39','code_93','qr_code','upc_a','upc_e','itf','data_matrix','pdf417','aztec'] });
          if (st) st.textContent = 'وجّه الكاميرا نحو الباركود أو IMEI...';
          scanTimer = setInterval(async () => { if (!vid || vid.readyState < 2) return; try { const r = await det.detect(vid); if (r && r.length && r[0].rawValue) handleScannedCode(r[0].rawValue, targetInputId); } catch (e) {} }, 380);
        } else if (st) st.textContent = 'الكاميرا نشطة — يمكنك التقاط صورة أو استخدام قارئ باركود خارجي.';
      } catch (e) { if (st) st.textContent = 'لم يتم منح إذن الكاميرا — يمكنك رفع صورة أو الكتابة أدناه.'; }
    }
    window.__abuNativeScanResult = (code, targetInputId) => { if (code) handleScannedCode(code, targetInputId || ''); };
    window.__abuNativeScanError = (msg) => { toast(msg || 'تعذّر المسح الأصلي — جرّب كاميرا الويب', true); openWebScanner(window.__abuScanTarget || ''); };
    async function openScanner(targetInputId) {
      window.__abuScanTarget = targetInputId || '';
      if (window.AbuTamimScanner && typeof window.AbuTamimScanner.scan === 'function') {
        try { window.AbuTamimScanner.scan(targetInputId || ''); return; } catch (e) { /* fall through to web camera */ }
      }
      return openWebScanner(targetInputId);
    }
    async function openWebScanner(targetInputId) {
      stopCamera();
      openModal('📷 ماسح الباركود والـ IMEI الذكي', '<video id="m-scan-vid" class="scan-video hidden" autoplay playsinline muted></video><div id="m-scan-status" class="muted">جارٍ تهيئة الكاميرا...</div><div class="row-actions mt-12"><button type="button" id="m-scan-flip" class="btn-soft">🔄 تبديل الكاميرا</button><button type="button" id="m-scan-torch" class="btn-soft hidden">🔦 الفلاش</button><label class="btn-soft scan-file-lbl">📸 التقاط صورة<input type="file" id="m-scan-file" accept="image/*" capture="environment" class="hidden" /></label></div><form id="m-scan-manual" class="form-grid mt-12"><label>الكود / الباركود / IMEI<input type="text" id="m-scan-in" placeholder="امسح بقارئ USB أو أدخل يدوياً" required /></label><button type="submit" class="btn-primary">اعتماد الكود</button></form>');
      $('m-scan-manual').addEventListener('submit', (ev) => { ev.preventDefault(); handleScannedCode($('m-scan-in').value, targetInputId); });
      $('m-scan-flip').addEventListener('click', () => { facing = facing === 'environment' ? 'user' : 'environment'; startStream(targetInputId); });
      $('m-scan-torch').addEventListener('click', async () => { if (!activeStream) return; const tr = activeStream.getVideoTracks()[0]; if (!tr || !tr.applyConstraints) return; torchOn = !torchOn; try { await tr.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch (e) {} });
      $('m-scan-file').addEventListener('change', async (ev) => { const f = ev.target.files && ev.target.files[0]; if (!f) return; if (!('BarcodeDetector' in window)) return toast('المتصفح لا يدعم قراءة الباركود من الصور', true); try { const bmp = await createImageBitmap(f), det = new window.BarcodeDetector({ formats: ['ean_13','ean_8','code_128','code_39','code_93','qr_code','upc_a','upc_e','itf','data_matrix','pdf417','aztec'] }), r = await det.detect(bmp); if (r && r.length && r[0].rawValue) return handleScannedCode(r[0].rawValue, targetInputId); toast('لم يُعثر على باركود واضح في الصورة', true); } catch (e) { toast('تعذّر قراءة الصورة', true); } });
      if ($('m-scan-in')) $('m-scan-in').focus(); await startStream(targetInputId);
    }
    document.addEventListener('click', (e) => { const b = e.target.closest('.btn-scan-for'); if (b) openScanner(b.getAttribute('data-target')); });
    if ($('fab-scan-btn')) $('fab-scan-btn').addEventListener('click', () => openScanner(''));
    if ($('fab-ai-btn')) $('fab-ai-btn').addEventListener('click', () => { openModule('system', true); const sysPane = $('mod-system'); if (sysPane) { sysPane.querySelectorAll('.subtab').forEach((t) => t.classList.toggle('active', t.getAttribute('data-subtab') === 'sys-ai')); sysPane.querySelectorAll('.sub-pane').forEach((p) => p.classList.toggle('hidden', p.getAttribute('data-subpane') !== 'sys-ai')); } if ($('ai-prompt')) $('ai-prompt').focus(); });
    if ($('net-pill')) $('net-pill').addEventListener('click', () => { if (window.AtOffline) { if (navigator.onLine !== false) window.AtOffline.syncPush(toast, erp.reloadConsole).catch((e) => toast(e.message, true)); openModule('system', true); } });
    window.AtScanVoice = { openScanner, openWebScanner, startVoice, stopCamera, extractScanCode, imeiLuhnOk, normalizeDigits };
  });
})();
