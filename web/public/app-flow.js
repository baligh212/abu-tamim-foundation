(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }

  waitBridge((erp) => {
    const { api, toast, esc, setBadge, openModal, closeModal } = erp;

    async function refreshFlows() { await Promise.all([loadTransfers(), loadStocktakes(), loadDebts()]); }

    async function loadTransfers() {
      try {
        const d = await api('/api/v1/transfers'); const list = d.transfers || [];
        const inTr = list.filter((t) => t.status === 'in_transit').length;
        setBadge('bdg-tr', inTr ? (inTr + ' شحن') : list.length, inTr ? 'warn' : '');
        $('list-transfers').innerHTML = list.map((t) => '<div class="row-item"><b>' + esc(t.transfer_no) + '</b> — من <b>' + esc(t.from_branch_id) + '</b> إلى <b>' + esc(t.to_branch_id) + '</b> <span class="pill' + (t.status === 'received' ? ' ok' : (t.status === 'in_transit' ? ' warn' : '')) + '">' + esc(t.status) + '</span>' + (t.notes ? '<div class="muted">' + esc(t.notes) + '</div>' : '') + '<div class="row-actions"><button type="button" class="btn-print btn-tr-open" data-tr-id="' + esc(t.id) + '">' + (t.status === 'in_transit' ? '📦 مسح واستلام' : '👁️ التفاصيل') + '</button></div></div>').join('') || '<p class="muted">لا توجد تحويلات بين الفروع بعد.</p>';
      } catch (e) {}
    }

    $('form-transfer-create').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const u = erp.getUser();
        const imeis = ($('tr-imeis').value || '').split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
        const item = { product_id: $('tr-product').value }; if (imeis.length) item.imeis = imeis; else item.qty = Math.trunc(Number($('tr-qty').value)) || 1;
        const body = { to_branch_id: $('tr-to').value, notes: $('tr-notes').value.trim(), items: [item] };
        if (u && u.is_super_admin) body.from_branch_id = $('tr-from').value;
        const res = await api('/api/v1/transfers', { method: 'POST', body: JSON.stringify(body) });
        $('tr-imeis').value = ''; $('tr-notes').value = '';
        toast('تم إرسال التحويل ' + res.transfer.transfer_no + ' ✓');
        await Promise.all([loadTransfers(), erp.reloadInventory()]);
      } catch (err) { toast(err.message, true); }
    });

    async function openTransferModal(trId) {
      try {
        const d = await api('/api/v1/transfers/' + encodeURIComponent(trId));
        const tr = d.transfer, items = d.items || [];
        const rows = items.map((it) => '<tr><td>' + esc(it.product_name) + (it.imei1 ? '<div class="muted">' + esc(it.imei1) + '</div>' : '') + '</td><td>' + it.expected_qty + '</td><td><b>' + it.scanned_qty + '</b></td><td><span class="pill' + (it.scanned_qty >= it.expected_qty ? ' ok' : ' warn') + '">' + (it.scanned_qty >= it.expected_qty ? 'مطابق' : 'متبقي') + '</span></td></tr>').join('');
        const scanBox = tr.status === 'in_transit' ? '<form id="m-tr-scan" class="form-grid mt-12"><div class="form-row-2"><label>امسح IMEI أو الباركود أو SKU<input type="text" id="m-tr-code" required /></label><label>الكمية<input type="number" id="m-tr-qty" min="1" value="1" /></label></div><button type="submit" class="btn-primary">تأكيد مسح القطعة</button></form><div class="row-actions mt-12"><button type="button" id="m-tr-recv" class="btn-warn">✓ اعتماد الاستلام</button></div>' : '';
        openModal('تحويل ' + tr.transfer_no + ' (' + tr.from_branch_id + ' ← ' + tr.to_branch_id + ')', '<div class="table-wrap"><table class="data-table"><thead><tr><th>الصنف / IMEI</th><th>مرسل</th><th>ممسوح</th><th>الحالة</th></tr></thead><tbody>' + rows + '</tbody></table></div>' + scanBox);
        if ($('m-tr-scan')) {
          $('m-tr-scan').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('/api/v1/transfers/' + encodeURIComponent(trId) + '/scan', { method: 'POST', body: JSON.stringify({ code: $('m-tr-code').value.trim(), qty: Number($('m-tr-qty').value) || 1 }) }); toast('تم مسح القطعة ✓'); await openTransferModal(trId); } catch (err) { toast(err.message, true); } });
          $('m-tr-recv').addEventListener('click', async () => { try { await api('/api/v1/transfers/' + encodeURIComponent(trId) + '/receive', { method: 'POST', body: JSON.stringify({ allow_discrepancy: false }) }); closeModal(); toast('تم استلام التحويل ✓'); await Promise.all([loadTransfers(), erp.reloadInventory()]); } catch (err) { toast(err.message, true); } });
        }
      } catch (err) { toast(err.message, true); }
    }
    $('list-transfers').addEventListener('click', (e) => { const b = e.target.closest('.btn-tr-open'); if (b) openTransferModal(b.getAttribute('data-tr-id')); });

    async function loadStocktakes() {
      try {
        const d = await api('/api/v1/stocktakes'); const list = d.sessions || [];
        const openCnt = list.filter((s) => s.status === 'open').length;
        setBadge('bdg-st', openCnt ? (openCnt + ' مفتوح') : list.length, openCnt ? 'warn' : '');
        $('list-stocktakes').innerHTML = list.map((s) => '<div class="row-item"><b>' + esc(s.session_no) + '</b> — فرع ' + esc(s.branch_id) + ' (' + esc(s.scope) + ') <span class="pill' + (s.status === 'approved' ? ' ok' : ' warn') + '">' + esc(s.status) + '</span><div class="row-actions"><button type="button" class="btn-print btn-stk-open" data-stk-id="' + esc(s.id) + '">' + (s.status === 'open' ? '📷 مسح وفروقات' : '📋 التقرير') + '</button></div></div>').join('') || '<p class="muted">لا توجد جلسات جرد بعد.</p>';
      } catch (e) {}
    }

    $('form-stocktake-open').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const u = erp.getUser();
        const body = { scope: $('stk-scope').value, category_id: $('stk-scope').value === 'category' ? $('stk-cat').value : undefined, notes: $('stk-notes').value.trim() };
        if (u && u.is_super_admin) body.branch_id = $('stk-branch').value;
        const res = await api('/api/v1/stocktakes', { method: 'POST', body: JSON.stringify(body) });
        $('stk-notes').value = ''; toast('تم فتح جلسة الجرد ' + res.session.session_no + ' ✓');
        await loadStocktakes(); await openStocktakeModal(res.session.id);
      } catch (err) { toast(err.message, true); }
    });

    async function openStocktakeModal(sessId) {
      try {
        const r = await api('/api/v1/stocktakes/' + encodeURIComponent(sessId) + '/variance');
        const s = r.session, sum = r.summary || {}, lines = r.lines || [];
        const missCount = lines.reduce((acc, l) => acc + ((l.missing_imeis || []).length), 0);
        const rows = lines.map((it) => '<tr><td>' + esc(it.product_name) + '</td><td>' + it.expected_qty + '</td><td>' + it.counted_qty + '</td><td><b>' + it.variance_qty + '</b></td></tr>').join('');
        const scanBox = s.status === 'open' ? '<form id="m-stk-scan" class="form-grid mt-12"><div class="form-row-2"><label>امسح IMEI أو الباركود أو SKU<input type="text" id="m-stk-code" required /></label><label>الكمية<input type="number" id="m-stk-qty" min="1" value="1" /></label></div><button type="submit" class="btn-primary">تسجيل المسح</button></form><div class="row-actions mt-12"><button type="button" id="m-stk-approve" class="btn-warn">✓ اعتماد الجرد وتسوية الفروقات</button></div>' : '';
        openModal('جلسة جرد ' + s.session_no + ' (' + s.branch_id + ')', '<div class="row-item">الأصناف: <b>' + (sum.total_lines || 0) + '</b> · مطابق: <b>' + (sum.matched_lines || 0) + '</b> · عجز: <b>' + (sum.shortage_lines || 0) + '</b> · فائض: <b>' + (sum.surplus_lines || 0) + '</b> · مفقود: <b>' + missCount + '</b></div><div class="table-wrap"><table class="data-table"><thead><tr><th>الصنف</th><th>متوقع</th><th>معدود</th><th>الفارق</th></tr></thead><tbody>' + rows + '</tbody></table></div>' + scanBox);
        if ($('m-stk-scan')) {
          $('m-stk-scan').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('/api/v1/stocktakes/' + encodeURIComponent(sessId) + '/scan', { method: 'POST', body: JSON.stringify({ code: $('m-stk-code').value.trim(), qty: Number($('m-stk-qty').value) || 1 }) }); toast('تم تسجيل المسح ✓'); await openStocktakeModal(sessId); } catch (err) { toast(err.message, true); } });
          $('m-stk-approve').addEventListener('click', async () => { try { await api('/api/v1/stocktakes/' + encodeURIComponent(sessId) + '/approve', { method: 'POST' }); closeModal(); toast('تم اعتماد الجرد ✓'); await Promise.all([loadStocktakes(), erp.reloadInventory(), erp.reloadAccounting()]); } catch (err) { toast(err.message, true); } });
        }
      } catch (err) { toast(err.message, true); }
    }
    $('list-stocktakes').addEventListener('click', (e) => { const b = e.target.closest('.btn-stk-open'); if (b) openStocktakeModal(b.getAttribute('data-stk-id')); });

    async function loadDebts() {
      try {
        const d = await api('/api/v1/accounting/debts'); const list = d.debts || [];
        $('list-debts').innerHTML = list.map((x) => '<div class="row-item"><b>' + esc(x.debt_no) + '</b> — ' + esc(x.party_name) + ' <span class="pill' + (x.debt_type === 'receivable' ? ' ok' : ' warn') + '">' + (x.debt_type === 'receivable' ? 'لنا' : 'علينا') + '</span> · المتبقي: <b>' + x.remaining_base + ' ' + esc(x.base_currency) + '</b> (' + esc(x.status) + ')' + (['open', 'partial'].includes(x.status) ? '<div class="row-actions"><button type="button" class="btn-print btn-pay-debt" data-debt-id="' + esc(x.id) + '" data-debt-no="' + esc(x.debt_no) + '" data-rem="' + x.remaining_base + '">💵 تحصيل / سداد</button></div>' : '') + '</div>').join('') || '<p class="muted">لا توجد ديون مسجلة.</p>';
      } catch (e) {}
    }

    $('form-debt-create').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const u = erp.getUser();
        const body = { debt_type: $('db-type').value, party_name: $('db-name').value.trim(), party_phone: $('db-phone').value.trim(), currency: $('db-cur').value, original_amount: Number($('db-amt').value), notes: $('db-notes').value.trim() };
        if (u && u.is_super_admin) body.branch_id = $('db-branch').value;
        const res = await api('/api/v1/accounting/debts', { method: 'POST', body: JSON.stringify(body) });
        e.target.reset(); toast('تم تسجيل الدين ' + res.debt.debt_no + ' ✓');
        await Promise.all([loadDebts(), erp.reloadAccounting()]);
      } catch (err) { toast(err.message, true); }
    });

    $('list-debts').addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-pay-debt'); if (!btn) return;
      const did = btn.getAttribute('data-debt-id'), dno = btn.getAttribute('data-debt-no'), rem = btn.getAttribute('data-rem');
      openModal('تحصيل / سداد للدين ' + dno, '<form id="m-debt-pay" class="form-grid"><div class="form-row-2"><label>الوسيلة<select id="m-dp-method"><option value="cash">نقدي</option><option value="kuraimi">الكريمي</option><option value="bank_transfer">تحويل بنكي</option></select></label><label>العملة<select id="m-dp-cur"><option value="SAR">SAR</option><option value="YER">YER</option><option value="USD">USD</option></select></label></div><label>المبلغ<input type="number" id="m-dp-amt" min="0.01" step="0.01" value="' + esc(rem) + '" required /></label><label>ملاحظة<input type="text" id="m-dp-note" /></label><button type="submit" class="btn-primary">اعتماد الدفعة</button></form>');
      $('m-debt-pay').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('/api/v1/accounting/debts/' + encodeURIComponent(did) + '/pay', { method: 'POST', body: JSON.stringify({ payment_method: $('m-dp-method').value, currency: $('m-dp-cur').value, amount: Number($('m-dp-amt').value), notes: $('m-dp-note').value.trim() }) }); closeModal(); toast('تم تسجيل الدفعة ✓'); await Promise.all([loadDebts(), erp.reloadAccounting()]); } catch (err) { toast(err.message, true); } });
    });

    $('btn-run-recon').addEventListener('click', async () => {
      try {
        const u = erp.getUser(); const body = u && u.is_super_admin ? { branch_id: $('db-branch').value || 'abutamim' } : {};
        const d = await api('/api/v1/reports/reconciliation', { method: 'POST', body: JSON.stringify(body) });
        const r = d.reconciliation;
        $('recon-result').innerHTML = '<div class="row-item"><b>مطابقة ' + esc(r.branch_id) + ':</b> إيرادات ' + r.total_revenue_base + ' · مصروفات ' + r.expenses_base + ' · صافي الربح: <b>' + r.net_profit_base + ' ' + esc(r.base_currency) + '</b></div>';
      } catch (err) { toast(err.message, true); }
    });

    $('btn-branches-cmp').addEventListener('click', async () => {
      try {
        const d = await api('/api/v1/reports/branches-comparison');
        const rows = (d.branches || []).map((b) => '<tr><td><b>' + esc(b.branch_name) + '</b></td><td>' + b.total_revenue_base + '</td><td>' + b.expenses_base + '</td><td><b>' + b.net_profit_base + '</b></td><td>' + b.inventory_value_base + '</td></tr>').join('');
        openModal('مقارنة الفروع (' + (d.consolidated && d.consolidated.base_currency || 'SAR') + ')', '<div class="table-wrap"><table class="data-table"><thead><tr><th>الفرع</th><th>الإيرادات</th><th>المصروفات</th><th>الربح</th><th>المخزون</th></tr></thead><tbody>' + rows + '</tbody></table></div>');
      } catch (err) { toast(err.message, true); }
    });

    async function openRepairModal(rid) {
      try {
        const d = await api('/api/v1/repairs/' + encodeURIComponent(rid));
        const t = d.ticket, parts = d.parts_used || [], cust = d.custody_items || [];
        const stOpts = ['received','diagnosing','awaiting_quote_approval','approved','in_progress','waiting_parts','quality_check','ready','delivered','cancelled'].map((s) => '<option value="' + s + '"' + (s === t.status ? ' selected' : '') + '>' + s + '</option>').join('');
        const nonSerOpts = (erp.getProducts() || []).filter((p) => !p.is_serialized).map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + ' (' + p.retail_price + ')</option>').join('') || '<option value="">لا توجد قطع غيار</option>';
        openModal('إدارة التذكرة ' + t.ticket_no + ' — ' + t.customer_name,
          '<div class="row-item">الإجمالي: <b>' + t.total_base + '</b> · مدفوع: <b>' + t.paid_base + '</b> · متبقي: <b>' + t.due_base + ' ' + esc(t.base_currency) + '</b></div>' +
          '<form id="m-rep-upd" class="form-grid"><div class="form-row-2"><label>الحالة<select id="m-rp-st">' + stOpts + '</select></label><label>أجرة العمل (' + esc(t.base_currency) + ')<input type="number" id="m-rp-lab" min="0" step="0.01" value="' + t.labor_fee_base + '" /></label></div><label>التشخيص<input type="text" id="m-rp-diag" value="' + esc(t.diagnosis_notes || '') + '" /></label><button type="submit" class="btn-primary">حفظ الحالة والأجرة</button></form><hr class="sep" />' +
          '<h4>1) تسعيرة موافقة واتساب</h4><form id="m-rep-qt" class="form-grid"><div class="form-row-2"><label>أجرة<input type="number" id="m-qt-lab" min="0" step="0.01" value="' + (t.labor_fee_base || 100) + '" /></label><label>قطع<input type="number" id="m-qt-prt" min="0" step="0.01" value="' + (t.parts_total_base || 0) + '" /></label></div><button type="submit" class="btn-warn">توليد رابط واتساب</button></form><div id="m-qt-res" class="mt-12"></div><hr class="sep" />' +
          '<h4>2) صرف قطعة غيار (' + parts.length + ')</h4><form id="m-rep-part" class="form-grid"><div class="form-row-2"><label>القطعة<select id="m-pt-prod">' + nonSerOpts + '</select></label><label>الكمية<input type="number" id="m-pt-qty" min="1" value="1" /></label></div><button type="submit" class="btn-soft">صرف القطعة من المخزون</button></form><hr class="sep" />' +
          '<h4>3) أمانات العميل (' + cust.length + ')</h4><form id="m-rep-cust" class="form-grid"><div class="form-row-2"><label>النوع<select id="m-cs-type"><option value="sim_card">شريحة SIM</option><option value="case_cover">كفر / حافظة</option><option value="sd_card">ذاكرة SD</option><option value="charger">شاحن</option><option value="other">أخرى</option></select></label><label>الوصف<input type="text" id="m-cs-desc" placeholder="تفاصيل الأمانة" /></label></div><button type="submit" class="btn-soft">تسجيل أمانة</button></form><hr class="sep" />' +
          '<h4>4) تحصيل دفعة صيانة</h4><form id="m-rep-pay" class="form-grid"><div class="form-row-2"><label>المبلغ<input type="number" id="m-py-amt" min="0.01" step="0.01" value="' + (t.due_base || 0) + '" required /></label><label>الوسيلة<select id="m-py-meth"><option value="cash">نقدي</option><option value="kuraimi">الكريمي</option><option value="bank_transfer">تحويل</option></select></label></div><button type="submit" class="btn-primary">تحصيل الدفعة</button></form>'
        );
        $('m-rep-upd').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('/api/v1/repairs/' + encodeURIComponent(rid), { method: 'PATCH', body: JSON.stringify({ status: $('m-rp-st').value, labor_fee: Number($('m-rp-lab').value) || 0, currency: t.base_currency || 'SAR', diagnosis_notes: $('m-rp-diag').value.trim() }) }); toast('تم التحديث ✓'); await erp.reloadRepairs(); await openRepairModal(rid); } catch (err) { toast(err.message, true); } });
        $('m-rep-qt').addEventListener('submit', async (ev) => { ev.preventDefault(); try { const q = await api('/api/v1/repairs/' + encodeURIComponent(rid) + '/quotes', { method: 'POST', body: JSON.stringify({ labor_fee: Number($('m-qt-lab').value) || 0, parts_estimate: Number($('m-qt-prt').value) || 0, currency: t.base_currency || 'SAR' }) }); const qt = q.quote || {}; $('m-qt-res').innerHTML = '<div class="row-item"><b>تسعيرة: ' + qt.total_amount + ' ' + esc(qt.currency || t.base_currency) + '</b> · كود: <b>' + esc(qt.approval_code || '') + '</b><div class="row-actions">' + (qt.whatsapp_url ? '<a class="btn-print" href="' + esc(qt.whatsapp_url) + '" target="_blank" rel="noopener">إرسال واتساب ↗</a>' : '') + (qt.approval_token ? '<a class="btn-print" href="/quote/' + encodeURIComponent(qt.approval_token) + '" target="_blank" rel="noopener">معاينة صفحة العميل ↗</a>' : '') + '</div></div>'; await erp.reloadRepairs(); } catch (err) { toast(err.message, true); } });
        $('m-rep-part').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('/api/v1/repairs/' + encodeURIComponent(rid) + '/parts', { method: 'POST', body: JSON.stringify({ product_id: $('m-pt-prod').value, qty: Number($('m-pt-qty').value) || 1 }) }); toast('تم صرف قطعة الغيار ✓'); await Promise.all([erp.reloadRepairs(), erp.reloadInventory()]); await openRepairModal(rid); } catch (err) { toast(err.message, true); } });
        $('m-rep-cust').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('/api/v1/repairs/' + encodeURIComponent(rid) + '/custody', { method: 'POST', body: JSON.stringify({ item_type: $('m-cs-type').value, description: $('m-cs-desc').value.trim() }) }); toast('تم تسجيل الأمانة ✓'); await openRepairModal(rid); } catch (err) { toast(err.message, true); } });
        $('m-rep-pay').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('/api/v1/repairs/' + encodeURIComponent(rid) + '/payments', { method: 'POST', body: JSON.stringify({ amount: Number($('m-py-amt').value), payment_method: $('m-py-meth').value, currency: t.base_currency || 'SAR', payment_kind: 'partial' }) }); toast('تم تحصيل الدفعة ✓'); await Promise.all([erp.reloadRepairs(), erp.reloadAccounting()]); await openRepairModal(rid); } catch (err) { toast(err.message, true); } });
      } catch (err) { toast(err.message, true); }
    }
    $('list-repairs').addEventListener('click', (e) => { const b = e.target.closest('.btn-manage-rep'); if (b) openRepairModal(b.getAttribute('data-rep-id')); });

    async function openCustomer360(cid) {
      try {
        const d = await api('/api/v1/crm/customers/' + encodeURIComponent(cid) + '/profile-360');
        const c = d.customer, k = d.kpis || {}, notes = d.notes || [];
        openModal('ملف العميل 360° — ' + c.name,
          '<div class="row-item"><b>' + esc(c.name) + '</b> (' + esc(c.code) + ') · الهاتف: ' + esc(c.phone || '-') + '</div>' +
          '<div class="row-item">المبيعات: <b>' + (k.sales_count || 0) + '</b> (' + (k.sales_total_base || 0) + ' SAR) · الصيانة: <b>' + (k.repairs_count || 0) + '</b> · الضمانات: <b>' + (k.active_warranties_count || 0) + '</b> · الرصيد: <b>' + (c.balance_base || 0) + ' SAR</b></div>' +
          '<form id="m-crm-note" class="form-grid mt-12"><div class="form-row-2"><label>القناة<select id="m-cn-ch"><option value="note">ملاحظة</option><option value="whatsapp">واتساب</option><option value="phone_call">اتصال</option><option value="followup">متابعة</option></select></label><label>تاريخ المتابعة<input type="date" id="m-cn-dt" /></label></div><label>نص الملاحظة<input type="text" id="m-cn-txt" required /></label><button type="submit" class="btn-primary">حفظ الملاحظة</button></form><hr class="sep" />' +
          (notes.map((n) => '<div class="row-item"><b>[' + esc(n.channel) + ']</b> ' + esc(n.note) + '<div class="muted">' + esc(n.created_by_name || '') + ' · ' + esc(String(n.created_at || '').slice(0, 10)) + '</div></div>').join('') || '<p class="muted">لا توجد ملاحظات بعد.</p>')
        );
        $('m-crm-note').addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api('/api/v1/crm/customers/' + encodeURIComponent(cid) + '/notes', { method: 'POST', body: JSON.stringify({ channel: $('m-cn-ch').value, followup_date: $('m-cn-dt').value, note: $('m-cn-txt').value.trim() }) }); toast('تمت إضافة الملاحظة ✓'); await openCustomer360(cid); } catch (err) { toast(err.message, true); } });
      } catch (err) { toast(err.message, true); }
    }
    $('list-customers').addEventListener('click', (e) => { const b = e.target.closest('.btn-cust-360'); if (b) openCustomer360(b.getAttribute('data-cust-id')); });

    window.AtErpFlow = { refresh: refreshFlows };
    refreshFlows();
  });
})();
