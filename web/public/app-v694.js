(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }
  waitBridge((erp) => {
    const { api, toast, esc, openModule } = erp;
    async function show() {
      openModule('insights694', true);
      $('v694-pane').innerHTML =
        '<div class="card"><h3>📷💚 مسح الكاميرا وإشعارات واتساب العملاء</h3><div id="v694-stats" class="muted">جارٍ التحميل…</div>'
        + '<div class="row-actions mt-12"><button type="button" id="v694-scan" class="btn-primary">📷 مسح باركود / IMEI بالكاميرا</button>'
        + '<button type="button" id="v694-dispatch" class="btn-soft">⏰ إرسال المستحقة الآن</button></div>'
        + '<form id="v694-campaign" class="form-grid mt-12">'
        + '<label>شريحة العملاء<select id="v694-segment"><option value="all">كل العملاء الموافقين</option><option value="debtors">أصحاب أرصدة</option><option value="overdue_installments">أقساط متأخرة</option><option value="repair_ready">أجهزة جاهزة للاستلام</option></select></label>'
        + '<label>القالب<select id="v694-template"><option value="custom">رسالة مخصصة</option><option value="sale_receipt">إيصال بيع</option><option value="repair_ready">الجهاز جاهز</option><option value="installment_reminder">تذكير قسط</option><option value="debt_reminder">تذكير رصيد</option><option value="warranty_info">الضمان</option></select></label>'
        + '<label>نص الرسالة ({name} = اسم العميل)<input type="text" id="v694-msg" placeholder="مرحباً {name}، لدينا تحديث لكم من أبوتميم" /></label>'
        + '<label>جدولة (اختياري)<input type="datetime-local" id="v694-when" /></label>'
        + '<label class="chk-row"><input type="checkbox" id="v694-auto" /> إرسال تلقائي عبر واتساب للأعمال (إن كان مهيأً؛ وإلا روابط واتساب)</label>'
        + '<button type="submit" class="btn-primary">💚 تجهيز/إرسال للعملاء</button></form>'
        + '<div id="v694-out" class="mt-12"></div></div>';
      try {
        const st = await api('/api/v1/notifications/whatsapp/stats').catch(() => null);
        if ($('v694-stats')) $('v694-stats').innerHTML = st
          ? '<div class="row-item">💚 عملاء موافقون: <b>' + st.opted_in_customers + '</b> · مستحقة الآن: <b>' + st.due_count + '</b> · مجدولة: <b>' + st.scheduled_count + '</b> · Cloud API: <b>' + (st.cloud_api_configured ? 'مهيأ' : 'غير مهيأ (روابط واتساب)') + '</b></div>'
          : 'تعذّر جلب إحصائيات واتساب.';
      } catch (e) { if ($('v694-stats')) $('v694-stats').textContent = e.message; }
      if ($('v694-scan')) $('v694-scan').addEventListener('click', () => { if (window.AtScanVoice) window.AtScanVoice.openScanner(''); });
      if ($('v694-dispatch')) $('v694-dispatch').addEventListener('click', async () => {
        try { const r = await api('/api/v1/notifications/whatsapp/dispatch-due', { method: 'POST', body: '{}' });
          toast('فحص ' + r.checked + ' · أُرسل ' + r.sent + ' · روابط بانتظار الفتح ' + r.queued_links + (r.cloud_api_configured ? '' : ' (الإرسال التلقائي غير مهيأ)') + ' ✓');
        } catch (e) { toast(e.message, true); }
      });
      if ($('v694-campaign')) $('v694-campaign').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const when = $('v694-when').value ? new Date($('v694-when').value).toISOString() : '';
        try {
          const r = await api('/api/v1/notifications/whatsapp/customers', { method: 'POST', body: JSON.stringify({
            segment: $('v694-segment').value, template_type: $('v694-template').value,
            message_text: $('v694-msg').value, scheduled_at: when, auto_send: $('v694-auto').checked,
          }) });
          toast('جهّز ' + r.queued_or_sent + '/' + r.total + ' إشعاراً ✓');
          if ($('v694-out')) $('v694-out').innerHTML = r.results.slice(0, 50).map((x) => x.whatsapp_url
            ? '<div class="row-item"><a href="' + esc(x.whatsapp_url) + '" target="_blank" rel="noopener">💚 ' + esc(x.name || x.phone) + ' — ' + esc((window.AtArLabel||((v)=>v))(x.status)) + '</a></div>'
            : '<div class="row-item">' + esc(x.name || x.phone || '') + ' — ' + esc((window.AtArLabel||((v)=>v))(x.status)) + '</div>').join('');
        } catch (e) { toast(e.message, true); }
      });
    }
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-open="insights694"]'); if (b) { e.preventDefault(); e.stopPropagation(); show(); } }, true);
  });
})();
