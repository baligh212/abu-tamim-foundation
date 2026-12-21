(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }

  waitBridge((erp) => {
    const { api, toast, esc, printLinks, openModal, closeModal } = erp;
    if ($('py-month') && !$('py-month').value) $('py-month').value = new Date().toISOString().slice(0, 7);

    // 0) Trade-In (Old Used Phone -> Stock + New Phone Sale with Trade-In Credit Deduction)
    if ($('form-trade-in')) {
      $('form-trade-in').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const u = erp.getUser();
          const brId = (u && u.is_super_admin) ? ($('ti-branch').value || 'abutamim') : (u && u.branch_id);
          const oldVal = Number($('ti-old-val').value) || 0;
          const diffAmt = Number($('ti-diff-amt').value) || 0;
          const cname = $('ti-cname').value.trim();

          // Step 1: Register traded-in used device into branch stock
          const imBody = {
            product_id: $('ti-old-prod').value, imei1: $('ti-old-imei').value.trim(),
            condition: $('ti-old-cond').value, cost_amount: oldVal, cost_currency: 'SAR',
            opening_balance: false, notes: 'استبدال (Trade-In) من العميل ' + cname,
          };
          if (u && u.is_super_admin) imBody.branch_id = brId;
          const imRes = await api('/api/v1/imei', { method: 'POST', body: JSON.stringify(imBody) });

          // Step 2: Create exchange sale for the new device with credit_note = oldVal + cash diffAmt
          const newItem = { product_id: $('ti-new-prod').value, qty: 1 };
          if ($('ti-new-imei').value.trim()) newItem.imei1 = $('ti-new-imei').value.trim();
          const pays = [{ payment_method: 'credit_note', currency: 'SAR', amount: oldVal, reference: 'TRADE-IN:' + imRes.unit.imei1 }];
          if (diffAmt > 0) pays.push({ payment_method: 'cash', currency: 'SAR', amount: diffAmt });
          const saleBody = { sale_type: 'exchange', currency: 'SAR', customer_name: cname, notes: 'استبدال مقابل IMEI: ' + imRes.unit.imei1, items: [newItem], payments: pays };
          if (u && u.is_super_admin) saleBody.branch_id = brId;
          const sRes = await api('/api/v1/pos/sales', { method: 'POST', body: JSON.stringify(saleBody) });

          $('ti-old-imei').value = ''; $('ti-new-imei').value = '';
          $('ti-result').innerHTML = '<div class="row-item"><b>تم الاستبدال بنجاح ✓</b> — دخل الجهاز القديم <b>' + esc(imRes.unit.imei1) + '</b> للمخزون وصدرت فاتورة <b>' + esc(sRes.invoice.invoice_no) + '</b><div class="row-actions">' + printLinks('sale', 'id', sRes.invoice.id) + '</div></div>';
          toast('تم إتمام عملية الاستبدال (Trade-In) بنجاح ✓');
          await Promise.all([erp.reloadPos(), erp.reloadInventory(), erp.reloadAccounting()]);
        } catch (err) { toast(err.message, true); }
      });
    }

    $('list-sales').addEventListener('click', async (e) => {
      const btn = e.target.closest('.btn-sale-return'); if (!btn) return;
      const saleId = btn.getAttribute('data-sale-id');
      try {
        const d = await api('/api/v1/pos/sales/' + encodeURIComponent(saleId));
        const inv = d.invoice, items = (d.items || []).filter((it) => Number(it.qty) > Number(it.returned_qty || 0));
        if (!items.length) return toast('تم إرجاع جميع بنود هذه الفاتورة مسبقاً', true);
        const itemOpts = items.map((it) => '<option value="' + esc(it.id) + '">' + esc(it.product_name) + (it.imei1 ? ' [' + esc(it.imei1) + ']' : '') + ' (متبقي ' + (it.qty - (it.returned_qty || 0)) + ')</option>').join('');
        openModal('مرتجع للفاتورة ' + inv.invoice_no, '<form id="m-ret-form" class="form-grid"><label>البند المرتجع<select id="m-rt-item">' + itemOpts + '</select></label><div class="form-row-2"><label>الكمية<input type="number" id="m-rt-qty" min="1" value="1" required /></label><label>إعادة للمخزون كـ<select id="m-rt-restock"><option value="in_stock">سليم بالمخزون</option><option value="in_repair">للصيانة</option><option value="damaged">تالف</option></select></label></div><div class="form-row-2"><label>طريقة الاسترداد<select id="m-rt-meth"><option value="cash">نقدي</option><option value="kuraimi">الكريمي</option><option value="credit_balance">رصيد للعميل</option></select></label><label>السبب<input type="text" id="m-rt-reason" value="مرتجع عميل" /></label></div><button type="submit" class="btn-primary">اعتماد المرتجع</button></form>');
        $('m-ret-form').addEventListener('submit', async (ev) => { ev.preventDefault(); try { const res = await api('/api/v1/returns', { method: 'POST', body: JSON.stringify({ original_sale_id: inv.id, return_type: 'return', refund_method: $('m-rt-meth').value, reason: $('m-rt-reason').value.trim(), items: [{ sale_item_id: $('m-rt-item').value, qty: Number($('m-rt-qty').value) || 1, restock_status: $('m-rt-restock').value }] }) }); closeModal(); toast('تم تسجيل المرتجع ' + res.return_record.return_no + ' ✓'); await Promise.all([erp.reloadPos(), erp.reloadInventory(), erp.reloadAccounting()]); } catch (err) { toast(err.message, true); } });
      } catch (err) { toast(err.message, true); }
    });

    $('list-held').addEventListener('click', async (e) => { const btn = e.target.closest('.btn-del-held'); if (!btn) return; try { await api('/api/v1/pos/held-carts/' + encodeURIComponent(btn.getAttribute('data-held-id')), { method: 'DELETE' }); toast('تم إلغاء السلة ✓'); await erp.reloadPos(); } catch (err) { toast(err.message, true); } });

    $('list-installments').addEventListener('click', async (e) => {
      const btn = e.target.closest('.btn-inst-pay'); if (!btn) return;
      const pid = btn.getAttribute('data-plan-id');
      try {
        const d = await api('/api/v1/installments/' + encodeURIComponent(pid));
        const pl = d.plan, sch = d.schedules || [];
        const rows = sch.map((s) => '<tr><td>#' + s.installment_no + '</td><td>' + esc(s.due_date) + '</td><td>' + s.due_amount_base + '</td><td><b>' + s.remaining_base + '</b></td><td>' + esc(s.status) + '</td></tr>').join('');
        const nextDue = sch.find((x) => x.status !== 'paid');
        openModal('خطة التقسيط ' + pl.plan_no, '<div class="row-item">المتبقي: <b>' + pl.remaining_base + ' ' + esc(pl.base_currency) + '</b></div><div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>الاستحقاق</th><th>القسط</th><th>متبقي</th><th>الحالة</th></tr></thead><tbody>' + rows + '</tbody></table></div><form id="m-inst-pay" class="form-grid mt-12"><div class="form-row-2"><label>مبلغ السداد<input type="number" id="m-ip-amt" min="0.01" step="0.01" value="' + (nextDue ? nextDue.remaining_base : pl.remaining_base) + '" required /></label><label>العملة<select id="m-ip-cur"><option value="SAR">SAR</option><option value="YER">YER</option><option value="USD">USD</option></select></label></div><label>الوسيلة<select id="m-ip-meth"><option value="cash">نقدي</option><option value="kuraimi">الكريمي</option><option value="bank_transfer">تحويل بنكي</option></select></label><button type="submit" class="btn-primary">تحصيل القسط</button></form>');
        $('m-inst-pay').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('/api/v1/installments/' + encodeURIComponent(pid) + '/pay', { method: 'POST', body: JSON.stringify({ amount: Number($('m-ip-amt').value), currency: $('m-ip-cur').value, payment_method: $('m-ip-meth').value }) }); closeModal(); toast('تم تحصيل القسط ✓'); await Promise.all([erp.reloadPos(), erp.reloadAccounting()]); } catch (err) { toast(err.message, true); } });
      } catch (err) { toast(err.message, true); }
    });

    $('list-abandoned').addEventListener('click', async (e) => {
      const nBtn = e.target.closest('.btn-aband-notice'), mBtn = e.target.closest('.btn-aband-mark');
      try {
        if (nBtn) { const d = await api('/api/v1/repairs/' + encodeURIComponent(nBtn.getAttribute('data-rep-id')) + '/abandonment-notice', { method: 'POST', body: JSON.stringify({ channel: 'whatsapp' }) }); toast('تم تسجيل إشعار الاستلام ✓'); if (d.notice && d.notice.whatsapp_url) window.open(d.notice.whatsapp_url, '_blank', 'noopener'); }
        else if (mBtn) { await api('/api/v1/repairs/' + encodeURIComponent(mBtn.getAttribute('data-rep-id')) + '/mark-abandoned', { method: 'POST', body: JSON.stringify({ disposition: 'stored_archive' }) }); toast('تم تحويل الجهاز إلى مهجور ✓'); await erp.reloadRepairs(); }
      } catch (err) { toast(err.message, true); }
    });

    async function refreshAccounting() {
      try {
        const [exRes, pyRes, jeRes, acRes] = await Promise.all([api('/api/v1/accounting/expenses?limit=25'), api('/api/v1/accounting/payroll'), api('/api/v1/accounting/journal?limit=20'), api('/api/v1/accounting/accounts')]);
        const accs = acRes.accounts || [], accOpts = accs.map((a) => '<option value="' + esc(a.code) + '">' + esc(a.code + ' — ' + a.name) + '</option>').join('');
        if ($('je-debit') && !$('je-debit').options.length) { $('je-debit').innerHTML = accOpts; $('je-credit').innerHTML = accOpts; if ($('je-credit').options.length > 1) $('je-credit').selectedIndex = 1; }
        $('list-expenses').innerHTML = (exRes.expenses || []).map((x) => '<div class="row-item"><b>' + esc(x.expense_no) + '</b> — ' + esc(x.description) + ' · <b>' + x.amount + ' ' + esc(x.currency) + '</b> <span class="pill' + (x.status === 'approved' ? ' ok' : (x.status === 'rejected' ? ' err' : ' warn')) + '">' + esc(x.status) + '</span>' + (x.status === 'pending_approval' ? '<div class="row-actions"><button type="button" class="btn-print btn-exp-dec" data-eid="' + esc(x.id) + '" data-dec="approved">✓ اعتماد</button><button type="button" class="btn-print btn-exp-dec" data-eid="' + esc(x.id) + '" data-dec="rejected">✕ رفض</button></div>' : '') + '</div>').join('') || '<p class="muted">لا توجد مصروفات.</p>';
        $('list-payroll').innerHTML = (pyRes.runs || []).map((r) => '<div class="row-item"><b>' + esc(r.run_no) + '</b> (' + esc(r.period_month) + ') — ' + esc(r.branch_id) + ' · الصافي: <b>' + r.total_net_base + ' ' + esc(r.base_currency) + '</b> <span class="pill' + (r.status === 'paid' ? ' ok' : ' warn') + '">' + esc(r.status) + '</span><div class="row-actions">' + (r.status === 'draft' ? '<button type="button" class="btn-print btn-py-act" data-rid="' + esc(r.id) + '" data-act="approve">✓ اعتماد</button>' : '') + (r.status === 'approved' ? '<button type="button" class="btn-print btn-py-act" data-rid="' + esc(r.id) + '" data-act="pay">💵 صرف</button>' : '') + '</div></div>').join('') || '<p class="muted">لا توجد مسيرات رواتب.</p>';
        $('list-journals').innerHTML = (jeRes.entries || []).map((j) => '<div class="row-item"><b>' + esc(j.entry_no) + '</b> (' + esc(j.entry_date) + ') — ' + esc(j.description) + ' · <b>' + j.total_debit_base + ' ' + esc(j.base_currency) + '</b> <span class="pill' + (j.status === 'posted' ? ' ok' : ' err') + '">' + esc(j.status) + '</span>' + (j.status === 'posted' && j.reference_type === 'manual' ? '<div class="row-actions"><button type="button" class="btn-print btn-je-void" data-jid="' + esc(j.id) + '">↩️ عكس القيد</button></div>' : '') + '</div>').join('') || '<p class="muted">لا توجد قيود يومية.</p>';
      } catch (e) {}
    }

    $('list-expenses').addEventListener('click', async (e) => { const b = e.target.closest('.btn-exp-dec'); if (!b) return; try { await api('/api/v1/accounting/expenses/' + encodeURIComponent(b.getAttribute('data-eid')) + '/decide', { method: 'POST', body: JSON.stringify({ decision: b.getAttribute('data-dec') }) }); toast('تم تحديث المصروف ✓'); await erp.reloadAccounting(); } catch (err) { toast(err.message, true); } });
    $('form-payroll-create').addEventListener('submit', async (e) => { e.preventDefault(); try { const u = erp.getUser(); const body = { period_month: $('py-month').value, items: [{ user_id: $('py-staff').value, currency: $('py-cur').value, base_salary: Number($('py-sal').value), bonuses_base: Number($('py-bonus').value) || 0, deductions_base: Number($('py-ded').value) || 0 }] }; if (u && u.is_super_admin) body.branch_id = $('py-branch').value; const res = await api('/api/v1/accounting/payroll', { method: 'POST', body: JSON.stringify(body) }); toast('تم إنشاء مسير الرواتب ' + res.run.run_no + ' ✓'); await refreshAccounting(); } catch (err) { toast(err.message, true); } });
    $('list-payroll').addEventListener('click', async (e) => { const b = e.target.closest('.btn-py-act'); if (!b) return; try { await api('/api/v1/accounting/payroll/' + encodeURIComponent(b.getAttribute('data-rid')) + '/' + b.getAttribute('data-act'), { method: 'POST' }); toast('تم تنفيذ العملية ✓'); await erp.reloadAccounting(); } catch (err) { toast(err.message, true); } });
    $('form-je-create').addEventListener('submit', async (e) => { e.preventDefault(); try { const u = erp.getUser(), amt = Number($('je-amt').value), cur = $('je-cur').value; const body = { currency: cur, description: $('je-desc').value.trim(), lines: [{ account_code: $('je-debit').value, debit: amt, currency: cur }, { account_code: $('je-credit').value, credit: amt, currency: cur }] }; if (u && u.is_super_admin) body.branch_id = $('je-branch').value; const res = await api('/api/v1/accounting/journal', { method: 'POST', body: JSON.stringify(body) }); e.target.reset(); toast('تم ترحيل القيد ' + res.entry.entry_no + ' ✓'); await erp.reloadAccounting(); } catch (err) { toast(err.message, true); } });
    $('list-journals').addEventListener('click', async (e) => { const b = e.target.closest('.btn-je-void'); if (!b) return; try { await api('/api/v1/accounting/journal/' + encodeURIComponent(b.getAttribute('data-jid')) + '/void', { method: 'POST', body: JSON.stringify({ reason: 'عكس يدوي' }) }); toast('تم عكس القيد ✓'); await erp.reloadAccounting(); } catch (err) { toast(err.message, true); } });
    $('list-staff').addEventListener('click', async (e) => { const b = e.target.closest('.btn-staff-toggle'); if (!b) return; try { await api('/api/v1/staff/' + encodeURIComponent(b.getAttribute('data-sid')), { method: 'PATCH', body: JSON.stringify({ active: b.getAttribute('data-next') === '1' }) }); toast('تم تحديث حالة الموظف ✓'); await erp.reloadConsole(); } catch (err) { toast(err.message, true); } });
    $('form-pin-switch').addEventListener('submit', async (e) => { e.preventDefault(); try { const d = await api('/api/v1/auth/pin-switch', { method: 'POST', body: JSON.stringify({ branch_id: $('pin-branch').value, pin: $('pin-code').value.trim() }) }); $('pin-code').value = ''; erp.setToken(d.token); erp.closeWindow(); toast('تم التبديل السريع إلى: ' + d.user.name + ' ✓'); await erp.reloadConsole(); } catch (err) { toast(err.message, true); } });
    $('form-chg-pass').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/auth/change-password', { method: 'POST', body: JSON.stringify({ current_password: $('cp-cur').value, new_password: $('cp-new').value }) }); e.target.reset(); toast('تم تغيير كلمة المرور ✓'); } catch (err) { toast(err.message, true); } });
    $('btn-logout-all').addEventListener('click', async () => { try { await api('/api/v1/auth/logout-all', { method: 'POST' }); toast('تم إنهاء جميع الجلسات ✓'); window.location.reload(); } catch (err) { toast(err.message, true); } });

    async function refreshSecurity() {
      try {
        const d = await api('/api/v1/settings/security/lockouts');
        $('list-lockouts').innerHTML = (d.active_lockouts || []).map((l) => '<div class="row-item"><b>' + esc(l.lock_key) + '</b> (' + l.attempts + ' محاولات)<div class="row-actions"><button type="button" class="btn-print btn-unlock-lk" data-lk="' + esc(l.lock_key) + '">🔓 فك القفل</button></div></div>').join('') || '<p class="muted">لا توجد حسابات مقفلة ✓</p>';
      } catch (e) {}
    }
    $('list-lockouts').addEventListener('click', async (e) => { const b = e.target.closest('.btn-unlock-lk'); if (!b) return; try { await api('/api/v1/settings/security/lockouts/' + encodeURIComponent(b.getAttribute('data-lk')), { method: 'DELETE' }); toast('تم فك القفل ✓'); await refreshSecurity(); } catch (err) { toast(err.message, true); } });
    $('sync-conflicts-box').addEventListener('click', async (e) => { const b = e.target.closest('.btn-res-conf'); if (!b) return; try { await api('/api/v1/sync/conflicts/' + encodeURIComponent(b.getAttribute('data-cid')) + '/resolve', { method: 'POST', body: JSON.stringify({ strategy: b.getAttribute('data-strat') }) }); toast('تم حل التعارض ✓'); await erp.reloadGrowth(); } catch (err) { toast(err.message, true); } });

    window.AtErpExt = { refreshAccounting, refreshSecurity };
    refreshAccounting(); refreshSecurity();
  });
})();
