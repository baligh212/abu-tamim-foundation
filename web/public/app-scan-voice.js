(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }

  // Local instant auto-category detector (matches server/shared/category-detect.js)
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

  waitBridge((erp) => {
    const { api, toast, esc, openModal, closeModal, openModule } = erp;

    // 1) Smart Auto-Category Binding on Product Name Input
    let manualCat = false;
    if ($('pr-cat')) $('pr-cat').addEventListener('change', () => { manualCat = true; });
    if ($('pr-name')) {
      $('pr-name').addEventListener('input', () => {
        const v = $('pr-name').value.trim();
        const hint = $('pr-auto-hint');
        if (!v) { manualCat = false; if (hint) hint.textContent = ''; return; }
        if (manualCat) return;
        const d = detectCat(v);
        if ($('pr-cat') && $('pr-cat').querySelector('option[value="' + d.cat + '"]')) $('pr-cat').value = d.cat;
        if ($('pr-type')) $('pr-type').value = d.type;
        if ($('pr-serial')) $('pr-serial').checked = d.ser;
        if (hint) hint.textContent = 'التصنيف التلقائي: ' + d.label;
      });
    }

    // 2) Arabic Voice Input (Web Speech API ar-YE / ar-SA)
    function startVoice(targetInputId, autoSubmitFormId) {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) return toast('الإدخال الصوتي غير مدعوم في هذا المتصفح', true);
      try {
        const rec = new SR();
        rec.lang = 'ar-YE';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        toast('🎤 تحدّث الآن بالعربية...');
        rec.onresult = (ev) => {
          const text = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript.trim() : '';
          const inp = $(targetInputId);
          if (inp && text) {
            inp.value = text;
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            toast('تم التقاط الصوت: «' + text + '» ✓');
            if (autoSubmitFormId && $(autoSubmitFormId)) $(autoSubmitFormId).requestSubmit();
          }
        };
        rec.onerror = () => toast('تعذّر التقاط الصوت — تأكد من إذن الميكروفون', true);
        rec.start();
      } catch (e) { toast('تعذّر تشغيل الميكروفون', true); }
    }
    if ($('btn-voice-home')) $('btn-voice-home').addEventListener('click', () => startVoice('launcher-filter'));
    if ($('btn-voice-ai')) $('btn-voice-ai').addEventListener('click', () => startVoice('ai-prompt', 'form-ai'));

    // 3) Unified Camera Barcode / IMEI Scanner Modal
    let activeStream = null;
    let scanTimer = null;
    function stopCamera() {
      if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
      if (activeStream) { activeStream.getTracks().forEach((t) => t.stop()); activeStream = null; }
    }
    $('modal-close').addEventListener('click', stopCamera);
    $('erp-modal').addEventListener('click', (e) => { if (e.target === $('erp-modal')) stopCamera(); });

    async function handleScannedCode(code, targetInputId) {
      stopCamera();
      const clean = String(code || '').trim();
      if (!clean) return;
      if (targetInputId && $(targetInputId)) {
        $(targetInputId).value = clean;
        $(targetInputId).dispatchEvent(new Event('input', { bubbles: true }));
        closeModal();
        toast('تم مسح الكود: ' + clean + ' ✓');
        return;
      }
      // Global barcode/IMEI lookup via backend
      try {
        const d = await api('/api/v1/inventory/barcode/' + encodeURIComponent(clean));
        if (d.found && d.match_type === 'product') {
          const p = d.product;
          openModal('نتيجة مسح الباركود — ' + p.sku,
            '<div class="row-item"><b>' + esc(p.name) + '</b> (' + esc(p.sku) + ')<div class="muted">السعر: <b>' + p.retail_price + ' ' + esc(p.price_currency) + '</b>' + (p.cost_price != null ? (' · التكلفة: ' + p.cost_price) : '') + '</div></div>'
          );
        } else if (d.found && d.match_type === 'imei') {
          const u = d.unit;
          openModal('نتيجة مسح IMEI — ' + u.imei1,
            '<div class="row-item"><b>' + esc(u.product_name) + '</b> — <b>' + esc(u.imei1) + '</b><div class="muted">الفرع: ' + esc(u.branch_id) + ' · الحالة: <b>' + esc(u.status) + '</b> · السعر: ' + u.retail_price + ' ' + esc(u.price_currency) + '</div></div>'
          );
        } else {
          toast('الكود ' + clean + ' غير مسجّل بعد في الكتالوج', true);
          closeModal();
        }
      } catch (err) { toast(err.message, true); }
    }

    async function openScanner(targetInputId) {
      stopCamera();
      openModal('📷 ماسح الباركود والـ IMEI',
        '<video id="m-scan-vid" class="scan-video hidden" autoplay playsinline muted></video>' +
        '<div id="m-scan-status" class="muted">جارٍ تهيئة الكاميرا... يمكنك أيضاً لصق أو كتابة الكود مباشرة بالأسفل.</div>' +
        '<form id="m-scan-manual" class="form-grid mt-12"><label>الكود / الباركود / IMEI<input type="text" id="m-scan-in" placeholder="امسح بقارئ USB أو أدخل يدوياً" required /></label><button type="submit" class="btn-primary">اعتماد الكود</button></form>'
      );
      $('m-scan-manual').addEventListener('submit', (ev) => { ev.preventDefault(); handleScannedCode($('m-scan-in').value, targetInputId); });
      if ($('m-scan-in')) $('m-scan-in').focus();

      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        try {
          activeStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
          const vid = $('m-scan-vid');
          if (!vid) { stopCamera(); return; }
          vid.srcObject = activeStream;
          vid.classList.remove('hidden');
          if ('BarcodeDetector' in window) {
            const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'qr_code', 'upc_a'] });
            $('m-scan-status').textContent = 'وجّه الكاميرا نحو الباركود أو IMEI...';
            scanTimer = setInterval(async () => {
              if (!vid || vid.readyState < 2) return;
              try {
                const res = await det.detect(vid);
                if (res && res.length && res[0].rawValue) handleScannedCode(res[0].rawValue, targetInputId);
              } catch (e) {}
            }, 450);
          } else {
            $('m-scan-status').textContent = 'الكاميرا نشطة — المتصفح لا يدعم BarcodeDetector التلقائي، أدخل الكود في الحقل أدناه.';
          }
        } catch (e) {
          if ($('m-scan-status')) $('m-scan-status').textContent = 'لم يتم منح إذن الكاميرا — يمكنك الإدخال اليدوي أو قارئ الباركود أدناه.';
        }
      }
    }

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-scan-for');
      if (btn) openScanner(btn.getAttribute('data-target'));
    });

    // 4) Floating Side-by-Side Dock Actions (✨ Gemini AI + 📷 Quick Scan)
    if ($('fab-scan-btn')) $('fab-scan-btn').addEventListener('click', () => openScanner(''));
    if ($('fab-ai-btn')) {
      $('fab-ai-btn').addEventListener('click', () => {
        openModule('system', true);
        const sysPane = $('mod-system');
        if (sysPane) {
          sysPane.querySelectorAll('.subtab').forEach((t) => t.classList.toggle('active', t.getAttribute('data-subtab') === 'sys-ai'));
          sysPane.querySelectorAll('.sub-pane').forEach((p) => p.classList.toggle('hidden', p.getAttribute('data-subpane') !== 'sys-ai'));
        }
        if ($('ai-prompt')) $('ai-prompt').focus();
      });
    }

    // 5) Offline Pill manual sync click
    if ($('net-pill')) {
      $('net-pill').addEventListener('click', () => {
        if (window.AtOffline) window.AtOffline.flushQueue(api, toast, erp.reloadConsole);
      });
    }

    window.AtScanVoice = { openScanner, startVoice, stopCamera };
  });
})();
