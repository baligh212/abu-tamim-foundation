(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  function waitBridge(cb) {
    if (window.AtErp) return cb(window.AtErp);
    setTimeout(() => waitBridge(cb), 50);
  }

  waitBridge((erp) => {
    const { api, toast, esc, printLinks } = erp;

    // 1) Branch hours & phones editor
    const brSel = $('br-edit-id');
    const syncBranchFields = () => {
      const b = (erp.getBranches() || []).find((x) => x.id === (brSel && brSel.value));
      if (!b) return;
      if ($('br-edit-hours')) $('br-edit-hours').value = b.hours || '';
      if ($('br-edit-phones')) $('br-edit-phones').value = b.phones || '';
    };
    if (brSel) brSel.addEventListener('change', syncBranchFields);
    if ($('form-branch-edit')) {
      $('form-branch-edit').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const id = $('br-edit-id').value;
          await api('/api/v1/branches/' + encodeURIComponent(id), {
            method: 'PATCH',
            body: JSON.stringify({ hours: $('br-edit-hours').value, phones: $('br-edit-phones').value }),
          });
          toast('تم تحديث بيانات الفرع بنجاح ✓');
          await erp.reloadConsole();
        } catch (err) { toast(err.message, true); }
      });
    }

    // 2) 2FA TOTP Setup (with local offline QR SVG) & Verify
    if ($('btn-2fa-setup')) {
      $('btn-2fa-setup').addEventListener('click', async () => {
        try {
          const d = await api('/api/v1/auth/2fa/setup', { method: 'POST' });
          const qrSvg = (window.AbuTamimQR && window.AbuTamimQR.renderQrSvg)
            ? window.AbuTamimQR.renderQrSvg(d.otpauth_uri, 150) : '';
          $('totp-qr-box').innerHTML =
            '<div>امسح هذا الكود بتطبيق <b>Google Authenticator</b> أو <b>Authy</b>:</div>' +
            qrSvg +
            '<div class="muted">أو أدخل المفتاح يدوياً:</div>' +
            '<div class="qr-secret">' + esc(d.secret) + '</div>';
          $('totp-qr-box').classList.remove('hidden');
          $('form-2fa-verify').classList.remove('hidden');
          toast('تم توليد مفتاح 2FA — امسح الكود ثم أدخل الـ 6 أرقام لتأكيد التفعيل');
        } catch (err) { toast(err.message, true); }
      });
    }
    if ($('form-2fa-verify')) {
      $('form-2fa-verify').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api('/api/v1/auth/2fa/verify', {
            method: 'POST',
            body: JSON.stringify({ code: $('totp-code-in').value.trim() }),
          });
          $('totp-qr-box').classList.add('hidden');
          $('form-2fa-verify').classList.add('hidden');
          $('totp-code-in').value = '';
          toast('تم تفعيل التحقق الثنائي 2FA لحسابك بنجاح ✓');
          await erp.reloadConsole();
        } catch (err) { toast(err.message, true); }
      });
    }

    // 3) Quick POS Sale Checkout
    const syncPosPrice = () => {
      const sel = $('pos-product');
      if (!sel || !sel.selectedOptions.length) return;
      const up = Number(sel.selectedOptions[0].getAttribute('data-price')) || 0;
      const qty = Math.max(1, Number($('pos-qty').value) || 1);
      const disc = Math.max(0, Math.min(100, Number($('pos-disc').value) || 0));
      const net = Math.round(up * qty * (1 - disc / 100) * 100) / 100;
      if (net > 0) $('pos-pay-amt').value = String(net);
    };
    if ($('pos-product')) $('pos-product').addEventListener('change', syncPosPrice);
    if ($('pos-qty')) $('pos-qty').addEventListener('input', syncPosPrice);
    if ($('pos-disc')) $('pos-disc').addEventListener('input', syncPosPrice);

    if ($('form-pos-sale')) {
      $('form-pos-sale').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const item = { product_id: $('pos-product').value, qty: Number($('pos-qty').value) || 1 };
          const imei = $('pos-imei').value.trim();
          if (imei) item.imei1 = imei;
          const u = erp.getUser();
          const body = {
            sale_type: 'cash',
            currency: $('pos-pay-cur').value,
            discount_pct: Number($('pos-disc').value) || 0,
            customer_name: $('pos-cname').value.trim() || 'عميل نقدي',
            customer_phone: $('pos-cphone').value.trim(),
            items: [item],
            payments: [{
              payment_method: $('pos-pay-method').value,
              currency: $('pos-pay-cur').value,
              amount: Number($('pos-pay-amt').value),
            }],
          };
          if (u && u.is_super_admin && $('pos-branch').value) body.branch_id = $('pos-branch').value;
          const res = await api('/api/v1/pos/sales', { method: 'POST', body: JSON.stringify(body) });
          const inv = res.invoice;
          $('pos-imei').value = '';
          $('pos-sale-res').innerHTML =
            '<div class="row-item"><b>تم إصدار الفاتورة: ' + esc(inv.invoice_no) + '</b> — الإجمالي: ' +
            inv.base_total_amount + ' ' + esc(inv.base_currency) +
            (res.warranties && res.warranties.length ? (' · ضمان: <b>' + esc(res.warranties[0].warranty_no) + '</b>') : '') +
            printLinks('sale', 'id', inv.id) + '</div>';
          toast('تم تسجيل فاتورة البيع ' + inv.invoice_no + ' ✓');
          await Promise.all([erp.reloadPos(), erp.reloadInventory(), erp.reloadAccounting()]);
        } catch (err) { toast(err.message, true); }
      });
    }

    // 4) Dual-PIN Shift Close
    if ($('form-shift-close')) {
      $('form-shift-close').addEventListener('submit', async (e) => {
        e.preventDefault();
        const sid = $('shc-id').value;
        if (!sid) return toast('لا توجد وردية مفتوحة للإغلاق', true);
        try {
          const res = await api('/api/v1/shifts/' + encodeURIComponent(sid) + '/close', {
            method: 'POST',
            body: JSON.stringify({
              closer_pin: $('shc-closer-pin').value.trim(),
              handover_pin: $('shc-handover-pin').value.trim(),
              closing_cash_sar: Number($('shc-sar').value) || 0,
              closing_cash_yer: Number($('shc-yer').value) || 0,
              closing_cash_usd: Number($('shc-usd').value) || 0,
              notes: $('shc-notes').value.trim(),
            }),
          });
          $('shc-closer-pin').value = '';
          $('shc-handover-pin').value = '';
          $('shift-close-res').innerHTML =
            '<div class="row-item"><b>تم إغلاق الوردية ' + esc(res.shift.shift_no) + ' ✓</b>' +
            '<div class="muted">المتوقع: ' + res.shift.expected_total_base + ' · الفعلي: ' + res.shift.closing_total_base +
            ' · الفارق: <b>' + res.variance_base + ' ' + esc(res.shift.base_currency) + '</b></div></div>';
          toast('تم إغلاق وتسليم الوردية بـ PIN مزدوج ✓');
          await erp.reloadPos();
        } catch (err) { toast(err.message, true); }
      });
    }

    // 5) Storefront Product Publisher & Order Status Updater
    if ($('sfp-product')) {
      $('sfp-product').addEventListener('change', () => {
        const opt = $('sfp-product').selectedOptions[0];
        if (opt && $('sfp-title')) $('sfp-title').value = opt.getAttribute('data-name') || '';
      });
    }
    if ($('form-sf-publish')) {
      $('form-sf-publish').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api('/api/v1/storefront/listings', {
            method: 'POST',
            body: JSON.stringify({
              product_id: $('sfp-product').value,
              public_title: $('sfp-title').value.trim(),
              badge_text: $('sfp-badge').value.trim(),
              featured: $('sfp-featured').checked,
              published: $('sfp-published').checked,
            }),
          });
          toast('تم نشر «' + res.listing.public_title + '» في المتجر العام ✓');
        } catch (err) { toast(err.message, true); }
      });
    }
    if ($('list-sf-orders')) {
      $('list-sf-orders').addEventListener('click', async (e) => {
        const btn = e.target.closest('.btn-upd-ord');
        if (!btn) return;
        const oid = btn.getAttribute('data-ord-id');
        const sel = $('list-sf-orders').querySelector('.ord-status-sel[data-ord-id="' + oid + '"]');
        if (!sel) return;
        try {
          await api('/api/v1/storefront/orders/' + encodeURIComponent(oid) + '/status', {
            method: 'PATCH',
            body: JSON.stringify({ status: sel.value }),
          });
          toast('تم تحديث حالة الطلب الإلكتروني ✓');
          await erp.reloadGrowth();
        } catch (err) { toast(err.message, true); }
      });
    }

    // 6) Legacy JSON Data Migration (Dry-Run & Commit)
    if ($('mig-file')) {
      $('mig-file').addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => { $('mig-json').value = String(reader.result || ''); };
        reader.readAsText(file, 'utf-8');
      });
    }
    async function runMigration(mode) {
      try {
        const raw = $('mig-json').value.trim();
        if (!raw) return toast('اختر ملف JSON أو الصق البيانات أولاً', true);
        const parsed = JSON.parse(raw);
        const res = await api('/api/v1/migration/import', {
          method: 'POST',
          body: JSON.stringify({
            mode,
            source_system: 'legacy_v33',
            branch_id: $('mig-branch').value || 'abutamim',
            data: parsed,
          }),
        });
        const r = res.report;
        $('mig-result').innerHTML =
          '<div class="row-item"><b>نتيجة ' + (mode === 'commit' ? 'الاستيراد الفعلي' : 'الفحص التجريبي') + ' (' + esc(res.job.job_no) + '):</b>' +
          '<div class="muted">مستورد: <b>' + r.imported + '</b> · متخطّى: <b>' + r.skipped + '</b> · أخطاء: <b>' + r.errors.length + '</b></div>' +
          (r.errors.length ? '<pre class="ai-pre">' + esc(JSON.stringify(r.errors.slice(0, 10), null, 2)) + '</pre>' : '') +
          '</div>';
        toast(mode === 'commit' ? 'تم اعتماد ترحيل البيانات بنجاح ✓' : 'اكتمل الفحص التجريبي — راجع التقرير');
        if (mode === 'commit') await Promise.all([erp.reloadInventory(), erp.reloadConsole()]);
      } catch (err) { toast(err.message, true); }
    }
    if ($('btn-mig-dry')) $('btn-mig-dry').addEventListener('click', () => runMigration('dry_run'));
    if ($('btn-mig-commit')) $('btn-mig-commit').addEventListener('click', () => runMigration('commit'));

    // 7) Android Release Publisher
    if ($('form-android-rel')) {
      $('form-android-rel').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api('/api/v1/mobile/releases', {
            method: 'POST',
            body: JSON.stringify({
              app_id: 'net.abutamim.foundation',
              version_code: Number($('ar-code').value),
              version_name: $('ar-name').value.trim(),
              min_supported_version_code: Number($('ar-min').value),
              download_url: $('ar-url').value.trim(),
              sha256: $('ar-sha').value.trim(),
              release_notes: $('ar-notes').value.trim(),
              force_update: $('ar-force').checked,
            }),
          });
          toast('تم تسجيل إصدار Android v' + res.release.version_name + ' ✓');
          await erp.reloadGrowth();
        } catch (err) { toast(err.message, true); }
      });
    }
  });
})();
