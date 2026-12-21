(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  function waitBridge(cb) {
    if (window.AtErp) return cb(window.AtErp);
    setTimeout(() => waitBridge(cb), 50);
  }

  waitBridge((erp) => {
    const { api, toast, esc } = erp;

    // Auto-sync is_serialized toggle when product type changes
    if ($('pr-type') && $('pr-serial')) {
      $('pr-type').addEventListener('change', () => {
        $('pr-serial').checked = $('pr-type').value === 'phone';
      });
    }

    function syncProductDropdowns() {
      const prods = erp.getProducts ? (erp.getProducts() || []) : [];
      const serProds = prods.filter((p) => p.is_serialized);
      const nonSerProds = prods.filter((p) => !p.is_serialized);

      if ($('im-product')) {
        $('im-product').innerHTML = serProds.map((p) =>
          '<option value="' + esc(p.id) + '" data-cost="' + p.cost_price + '" data-wr="' + (p.warranty_days || 365) + '">' +
          esc(p.name) + ' (' + esc(p.sku) + ')</option>'
        ).join('') || '<option value="">أضف هاتفاً مسلسلاً بالـ IMEI أولاً</option>';
        if (serProds.length && $('im-cost') && !Number($('im-cost').value)) {
          $('im-cost').value = String(serProds[0].cost_price || 0);
        }
      }

      if ($('adj-product')) {
        $('adj-product').innerHTML = nonSerProds.map((p) =>
          '<option value="' + esc(p.id) + '" data-cost="' + p.cost_price + '">' +
          esc(p.name) + ' (' + esc(p.sku) + ')</option>'
        ).join('') || '<option value="">أضف إكسسواراً أو قطعة غير مسلسلة أولاً</option>';
        if (nonSerProds.length && $('adj-cost') && !Number($('adj-cost').value)) {
          $('adj-cost').value = String(nonSerProds[0].cost_price || 0);
        }
      }

      if ($('po-product')) {
        $('po-product').innerHTML = prods.map((p) =>
          '<option value="' + esc(p.id) + '" data-cost="' + p.cost_price + '" data-ser="' + (p.is_serialized ? '1' : '0') + '">' +
          esc(p.name) + (p.is_serialized ? ' [IMEI]' : '') + '</option>'
        ).join('') || '<option value="">أضف صنفاً للكتالوج أولاً</option>';
        if (prods.length && $('po-cost') && !$('po-cost').value) {
          $('po-cost').value = String(prods[0].cost_price || 0);
        }
      }
    }

    async function refreshSuppliersAndPurchases() {
      syncProductDropdowns();
      try {
        const [supRes, poRes] = await Promise.all([
          api('/api/v1/purchases/suppliers'),
          api('/api/v1/purchases/invoices?limit=20'),
        ]);
        const sups = supRes.suppliers || [];
        if ($('po-supplier')) {
          $('po-supplier').innerHTML = sups.map((s) =>
            '<option value="' + esc(s.id) + '" data-cur="' + esc(s.default_currency) + '">' +
            esc(s.name) + ' (' + esc(s.code) + ')</option>'
          ).join('') || '<option value="">أضف مورداً أولاً</option>';
        }
        if ($('list-suppliers')) {
          $('list-suppliers').innerHTML = sups.map((s) =>
            '<div class="row-item"><b>' + esc(s.name) + '</b> (' + esc(s.code) + ')' +
            '<div class="muted">' + esc(s.city || '') + (s.phone ? ' · ' + esc(s.phone) : '') +
            ' · الرصيد: <b>' + s.balance_base + ' SAR</b></div></div>'
          ).join('') || '<p class="muted">لا يوجد موردون بعد.</p>';
        }
        if ($('list-purchases')) {
          const pos = poRes.invoices || [];
          $('list-purchases').innerHTML = pos.map((inv) =>
            '<div class="row-item"><b>' + esc(inv.invoice_no) + '</b> — ' + esc(inv.supplier_name) +
            ' · <b>' + inv.total_amount + ' ' + esc(inv.currency) + '</b> (' + esc(inv.status) + ')' +
            (inv.status === 'draft'
              ? '<div class="row-actions"><button type="button" class="btn-print btn-post-po" data-po-id="' + esc(inv.id) + '">✓ ترحيل للمخزون</button></div>'
              : '') +
            '</div>'
          ).join('') || '<p class="muted">لا توجد فواتير مشتريات بعد.</p>';
        }
      } catch (e) {}
    }

    if ($('im-product')) {
      $('im-product').addEventListener('change', () => {
        const opt = $('im-product').selectedOptions[0];
        if (!opt) return;
        if ($('im-cost')) $('im-cost').value = opt.getAttribute('data-cost') || '0';
        if ($('im-wr')) $('im-wr').value = opt.getAttribute('data-wr') || '365';
      });
    }
    if ($('adj-product')) {
      $('adj-product').addEventListener('change', () => {
        const opt = $('adj-product').selectedOptions[0];
        if (opt && $('adj-cost')) $('adj-cost').value = opt.getAttribute('data-cost') || '0';
      });
    }
    if ($('po-product')) {
      $('po-product').addEventListener('change', () => {
        const opt = $('po-product').selectedOptions[0];
        if (opt && $('po-cost')) $('po-cost').value = opt.getAttribute('data-cost') || '0';
      });
    }
    if ($('po-supplier')) {
      $('po-supplier').addEventListener('change', () => {
        const opt = $('po-supplier').selectedOptions[0];
        if (opt && $('po-cur') && opt.getAttribute('data-cur')) $('po-cur').value = opt.getAttribute('data-cur');
      });
    }

    // 1) Direct IMEI unit intake
    if ($('form-imei-add')) {
      $('form-imei-add').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const u = erp.getUser();
          const body = {
            product_id: $('im-product').value,
            imei1: $('im-imei1').value.trim(),
            serial_no: $('im-serial').value.trim(),
            condition: $('im-cond').value,
            battery_health_pct: Number($('im-bat').value) || 100,
            cost_amount: Number($('im-cost').value) || 0,
            cost_currency: $('im-cur').value,
            warranty_days: Number($('im-wr').value) || 0,
            opening_balance: $('im-opening').checked,
          };
          if (u && u.is_super_admin && $('im-branch').value) body.branch_id = $('im-branch').value;
          const res = await api('/api/v1/imei', { method: 'POST', body: JSON.stringify(body) });
          $('im-imei1').value = '';
          $('im-serial').value = '';
          toast('تم إدخال الجهاز IMEI ' + res.unit.imei1 + ' للمخزون ✓');
          await Promise.all([erp.reloadInventory(), erp.reloadAccounting()]);
        } catch (err) { toast(err.message, true); }
      });
    }

    // 2) Non-serialized opening stock / adjustment
    if ($('form-stock-adj')) {
      $('form-stock-adj').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const u = erp.getUser();
          const body = {
            product_id: $('adj-product').value,
            qty_delta: Math.trunc(Number($('adj-qty').value)),
            unit_cost: Number($('adj-cost').value) || 0,
            currency: $('adj-cur').value,
            opening_balance: $('adj-opening').checked,
            notes: $('adj-notes').value.trim(),
          };
          if (u && u.is_super_admin && $('adj-branch').value) body.branch_id = $('adj-branch').value;
          const res = await api('/api/v1/inventory/adjustments', { method: 'POST', body: JSON.stringify(body) });
          toast('تم تحديث الرصيد المخزني بنجاح — المتاح الآن: ' + res.balance_after + ' ✓');
          await Promise.all([erp.reloadInventory(), erp.reloadAccounting()]);
        } catch (err) { toast(err.message, true); }
      });
    }

    // 3) Create supplier
    if ($('form-supplier')) {
      $('form-supplier').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api('/api/v1/purchases/suppliers', {
            method: 'POST',
            body: JSON.stringify({
              name: $('sup-name').value.trim(),
              code: $('sup-code').value.trim() || undefined,
              contact_person: $('sup-contact').value.trim(),
              phone: $('sup-phone').value.trim(),
              whatsapp: $('sup-phone').value.trim(),
              city: $('sup-city').value.trim(),
              default_currency: $('sup-cur').value,
              payment_terms_days: Number($('sup-terms').value) || 0,
            }),
          });
          e.target.reset();
          if ($('sup-city')) $('sup-city').value = 'عدن';
          toast('تم حفظ المورد «' + res.supplier.name + '» ✓');
          await refreshSuppliersAndPurchases();
        } catch (err) { toast(err.message, true); }
      });
    }

    // 4) Create purchase invoice (with optional IMEIs & auto-post)
    if ($('form-purchase')) {
      $('form-purchase').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const u = erp.getUser();
          const imeisList = ($('po-imeis').value || '')
            .split(/[\r\n,]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          const item = {
            product_id: $('po-product').value,
            qty: Math.trunc(Number($('po-qty').value)) || 1,
            unit_cost: Number($('po-cost').value) || 0,
            condition: $('po-cond').value,
          };
          if (imeisList.length) item.imeis = imeisList;
          const body = {
            supplier_id: $('po-supplier').value,
            currency: $('po-cur').value,
            auto_post: $('po-autopost').checked,
            notes: $('po-notes').value.trim(),
            items: [item],
          };
          if (u && u.is_super_admin && $('po-branch').value) body.branch_id = $('po-branch').value;
          const res = await api('/api/v1/purchases/invoices', { method: 'POST', body: JSON.stringify(body) });
          $('po-imeis').value = '';
          $('po-notes').value = '';
          toast('تم تسجيل فاتورة المشتريات ' + res.invoice.invoice_no + ' (' + res.invoice.status + ') ✓');
          await Promise.all([erp.reloadInventory(), erp.reloadAccounting()]);
        } catch (err) { toast(err.message, true); }
      });
    }

    // 5) Post draft purchase invoice directly from list
    if ($('list-purchases')) {
      $('list-purchases').addEventListener('click', async (e) => {
        const btn = e.target.closest('.btn-post-po');
        if (!btn) return;
        const poId = btn.getAttribute('data-po-id');
        try {
          const res = await api('/api/v1/purchases/invoices/' + encodeURIComponent(poId) + '/post', { method: 'POST' });
          toast('تم ترحيل فاتورة المشتريات ' + res.invoice.invoice_no + ' إلى المخزون ✓');
          await Promise.all([erp.reloadInventory(), erp.reloadAccounting()]);
        } catch (err) { toast(err.message, true); }
      });
    }

    window.AtErpInv = { refresh: refreshSuppliersAndPurchases };
    refreshSuppliersAndPurchases();
  });
})();
