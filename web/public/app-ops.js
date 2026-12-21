(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }

  waitBridge((erp) => {
    const { api, toast, esc, printLinks } = erp;

    const brSel = $('br-edit-id');
    const syncBranchFields = () => {
      const b = (erp.getBranches() || []).find((x) => x.id === (brSel && brSel.value));
      if (!b) return;
      if ($('br-edit-hours')) $('br-edit-hours').value = b.hours || '';
      if ($('br-edit-phones')) $('br-edit-phones').value = b.phones || '';
    };
    window.AtErpOps = { syncBranch: syncBranchFields };
    if (brSel) brSel.addEventListener('change', syncBranchFields);
    syncBranchFields();

    $('form-branch-edit').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/branches/' + encodeURIComponent($('br-edit-id').value), { method: 'PATCH', body: JSON.stringify({ hours: $('br-edit-hours').value, phones: $('br-edit-phones').value }) });
        toast('تم تحديث بيانات الفرع ✓'); await erp.reloadConsole();
      } catch (err) { toast(err.message, true); }
    });

    $('form-customer-add').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const u = erp.getUser();
        const body = { name: $('cu-name').value.trim(), phone: $('cu-phone').value.trim(), whatsapp: $('cu-phone').value.trim(), address: $('cu-addr').value.trim(), credit_limit_base: Number($('cu-limit').value) || 0 };
        if (u && u.is_super_admin) body.branch_id = $('cu-branch').value || 'abutamim';
        const res = await api('/api/v1/crm/customers', { method: 'POST', body: JSON.stringify(body) });
        e.target.reset(); toast(res.offline_queued ? res.message : ('تم حفظ العميل «' + res.customer.name + '» ✓')); if (!res.offline_queued) await erp.reloadRepairs();
      } catch (err) { toast(err.message, true); }
    });

    $('btn-2fa-setup').addEventListener('click', async () => {
      try {
        const d = await api('/api/v1/auth/2fa/setup', { method: 'POST' });
        const qrSvg = (window.AbuTamimQR && window.AbuTamimQR.renderQrSvg) ? window.AbuTamimQR.renderQrSvg(d.otpauth_uri, 150) : '';
        $('totp-qr-box').innerHTML = '<div>امسح الكود بتطبيق <b>Google Authenticator</b>:</div>' + qrSvg + '<div class="muted">أو المفتاح اليدوي:</div><div class="qr-secret">' + esc(d.secret) + '</div>';
        $('totp-qr-box').classList.remove('hidden'); $('form-2fa-verify').classList.remove('hidden');
        toast('تم توليد مفتاح 2FA — امسح الكود وأدخل 6 أرقام');
      } catch (err) { toast(err.message, true); }
    });
    $('form-2fa-verify').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/auth/2fa/verify', { method: 'POST', body: JSON.stringify({ code: $('totp-code-in').value.trim() }) });
        $('totp-qr-box').classList.add('hidden'); $('form-2fa-verify').classList.add('hidden'); $('totp-code-in').value = '';
        toast('تم تفعيل التحقق الثنائي 2FA ✓'); await erp.reloadConsole();
      } catch (err) { toast(err.message, true); }
    });

    const syncSaleType = () => {
      const st = $('pos-sale-type').value;
      $('pos-cust-wrap').classList.toggle('hidden', st === 'cash');
      $('pos-inst-wrap').classList.toggle('hidden', st !== 'installment');
    };
    $('pos-sale-type').addEventListener('change', syncSaleType);
    const syncPosPrice = () => {
      const sel = $('pos-product'); if (!sel || !sel.selectedOptions.length) return;
      const up = Number(sel.selectedOptions[0].getAttribute('data-price')) || 0;
      const qty = Math.max(1, Number($('pos-qty').value) || 1);
      const disc = Math.max(0, Math.min(100, Number($('pos-disc').value) || 0));
      const net = Math.round(up * qty * (1 - disc / 100) * 100) / 100;
      if (net > 0) $('pos-pay-amt').value = String(net);
    };
    $('pos-product').addEventListener('change', syncPosPrice);
    $('pos-qty').addEventListener('input', syncPosPrice);
    $('pos-disc').addEventListener('input', syncPosPrice);

    $('form-pos-sale').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const st = $('pos-sale-type').value;
        const item = { product_id: $('pos-product').value, qty: Number($('pos-qty').value) || 1 };
        const imei = $('pos-imei').value.trim(); if (imei) item.imei1 = imei;
        const u = erp.getUser();
        const payAmt = Number($('pos-pay-amt').value) || 0;
        const body = {
          sale_type: st, currency: $('pos-pay-cur').value, discount_pct: Number($('pos-disc').value) || 0,
          customer_name: $('pos-cname').value.trim() || 'عميل نقدي', customer_phone: $('pos-cphone').value.trim(),
          items: [item],
          payments: payAmt > 0 ? [{ payment_method: $('pos-pay-method').value, currency: $('pos-pay-cur').value, amount: payAmt }] : [],
        };
        if (st !== 'cash') body.customer_id = $('pos-customer').value;
        if (st === 'installment') body.installment = { installment_count: Number($('pos-inst-cnt').value) || 3, interval_days: Number($('pos-inst-days').value) || 30 };
        if (u && u.is_super_admin && $('pos-branch').value) body.branch_id = $('pos-branch').value;
        const res = await api('/api/v1/pos/sales', { method: 'POST', body: JSON.stringify(body) });
        if (res.offline_queued) return toast(res.message);
        const inv = res.invoice; $('pos-imei').value = '';
        $('pos-sale-res').innerHTML = '<div class="row-item"><b>فاتورة: ' + esc(inv.invoice_no) + '</b> — ' + inv.base_total_amount + ' ' + esc(inv.base_currency) + (res.warranties && res.warranties.length ? (' · ضمان: <b>' + esc(res.warranties[0].warranty_no) + '</b>') : '') + '<div class="row-actions">' + printLinks('sale', 'id', inv.id) + '</div></div>';
        toast('تم تسجيل فاتورة البيع ' + inv.invoice_no + ' ✓');
        await Promise.all([erp.reloadPos(), erp.reloadInventory(), erp.reloadAccounting()]);
      } catch (err) { toast(err.message, true); }
    });

    $('btn-pos-hold').addEventListener('click', async () => {
      try {
        const u = erp.getUser();
        const item = { product_id: $('pos-product').value, qty: Number($('pos-qty').value) || 1 };
        if ($('pos-imei').value.trim()) item.imei1 = $('pos-imei').value.trim();
        const body = { customer_name: $('pos-cname').value.trim() || 'عميل نقدي', currency: $('pos-pay-cur').value, discount_pct: Number($('pos-disc').value) || 0, items: [item] };
        if (u && u.is_super_admin && $('pos-branch').value) body.branch_id = $('pos-branch').value;
        const res = await api('/api/v1/pos/held-carts', { method: 'POST', body: JSON.stringify(body) });
        toast('تم تعليق السلة ' + res.cart.hold_no + ' ✓'); await erp.reloadPos();
      } catch (err) { toast(err.message, true); }
    });

    $('form-shift-close').addEventListener('submit', async (e) => {
      e.preventDefault();
      const sid = $('shc-id').value; if (!sid) return toast('لا توجد وردية مفتوحة للإغلاق', true);
      try {
        const res = await api('/api/v1/shifts/' + encodeURIComponent(sid) + '/close', {
          method: 'POST',
          body: JSON.stringify({ closer_pin: $('shc-closer-pin').value.trim(), handover_pin: $('shc-handover-pin').value.trim(), closing_cash_sar: Number($('shc-sar').value) || 0, closing_cash_yer: Number($('shc-yer').value) || 0, closing_cash_usd: Number($('shc-usd').value) || 0, notes: $('shc-notes').value.trim() }),
        });
        $('shc-closer-pin').value = ''; $('shc-handover-pin').value = '';
        $('shift-close-res').innerHTML = '<div class="row-item"><b>تم إغلاق الوردية ' + esc(res.shift.shift_no) + ' ✓</b><div class="muted">المتوقع: ' + res.shift.expected_total_base + ' · الفعلي: ' + res.shift.closing_total_base + ' · الفارق: <b>' + res.variance_base + ' ' + esc(res.shift.base_currency) + '</b></div></div>';
        toast('تم إغلاق وتسليم الوردية بـ PIN مزدوج ✓'); await erp.reloadPos();
      } catch (err) { toast(err.message, true); }
    });

    $('sfp-product').addEventListener('change', () => { const opt = $('sfp-product').selectedOptions[0]; if (opt) $('sfp-title').value = opt.getAttribute('data-name') || ''; });
    $('form-sf-publish').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/v1/storefront/listings', { method: 'POST', body: JSON.stringify({ product_id: $('sfp-product').value, public_title: $('sfp-title').value.trim(), badge_text: $('sfp-badge').value.trim(), featured: $('sfp-featured').checked, published: $('sfp-published').checked }) });
        toast('تم نشر «' + res.listing.public_title + '» في المتجر ✓');
      } catch (err) { toast(err.message, true); }
    });
    $('list-sf-orders').addEventListener('click', async (e) => {
      const btn = e.target.closest('.btn-upd-ord'); if (!btn) return;
      const oid = btn.getAttribute('data-ord-id');
      const sel = $('list-sf-orders').querySelector('.ord-status-sel[data-ord-id="' + oid + '"]'); if (!sel) return;
      try {
        await api('/api/v1/storefront/orders/' + encodeURIComponent(oid) + '/status', { method: 'PATCH', body: JSON.stringify({ status: sel.value }) });
        toast('تم تحديث حالة الطلب الإلكتروني ✓'); await erp.reloadGrowth();
      } catch (err) { toast(err.message, true); }
    });

    $('mig-file').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; const rd = new FileReader(); rd.onload = () => { $('mig-json').value = String(rd.result || ''); }; rd.readAsText(f, 'utf-8'); });
    async function runMigration(mode) {
      try {
        const raw = $('mig-json').value.trim(); if (!raw) return toast('اختر ملف JSON أو الصق البيانات أولاً', true);
        const res = await api('/api/v1/migration/import', { method: 'POST', body: JSON.stringify({ mode, source_system: 'json_backup', branch_id: $('mig-branch').value || 'abutamim', data: JSON.parse(raw) }) });
        const r = res.report;
        $('mig-result').innerHTML = '<div class="row-item"><b>نتيجة ' + (mode === 'commit' ? 'الاعتماد' : 'الفحص التجريبي') + ' (' + esc(res.job.job_no) + '):</b><div class="muted">مستورد: <b>' + r.imported + '</b> · متخطّى: <b>' + r.skipped + '</b> · أخطاء: <b>' + r.errors.length + '</b></div>' + (r.errors.length ? '<pre class="ai-pre">' + esc(JSON.stringify(r.errors.slice(0, 10), null, 2)) + '</pre>' : '') + '</div>';
        toast(mode === 'commit' ? 'تم اعتماد الاستيراد ✓' : 'اكتمل الفحص التجريبي');
        if (mode === 'commit') await Promise.all([erp.reloadInventory(), erp.reloadConsole()]);
      } catch (err) { toast(err.message, true); }
    }
    $('btn-mig-dry').addEventListener('click', () => runMigration('dry_run'));
    $('btn-mig-commit').addEventListener('click', () => runMigration('commit'));

    $('form-android-rel').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/v1/mobile/releases', { method: 'POST', body: JSON.stringify({ app_id: 'net.abutamim.foundation', version_code: Number($('ar-code').value), version_name: $('ar-name').value.trim(), min_supported_version_code: Number($('ar-min').value), download_url: $('ar-url').value.trim(), sha256: $('ar-sha').value.trim(), release_notes: $('ar-notes').value.trim(), force_update: $('ar-force').checked }) });
        toast('تم تسجيل إصدار Android v' + res.release.version_name + ' ✓'); await erp.reloadGrowth();
      } catch (err) { toast(err.message, true); }
    });
  });
})();
