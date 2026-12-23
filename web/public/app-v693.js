(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }
  waitBridge((erp) => {
    const { api, toast, esc, openModal } = erp;
    async function show() {
      openModal('✨ التنبيهات والأرباح والنسخ', '<div id="v693-box" class="muted">جارٍ التحميل…</div>'
        + '<div class="row-actions mt-12"><button type="button" id="v693-alerts" class="btn-primary">🔔 إرسال تنبيهات المخزون والأقساط</button>'
        + '<button type="button" id="v693-verify" class="btn-soft">🛡️ التحقق من أحدث نسخة احتياطية</button></div>'
        + '<form id="v693-bulk" class="form-grid mt-12"><label>إشعار واتساب جماعي — أرقام مفصولة بفواصل (حتى 50)<input type="text" id="v693-phones" placeholder="770000000, 771000000" /></label>'
        + '<label>نص الرسالة<input type="text" id="v693-msg" placeholder="مرحباً، لدينا تحديث لكم" /></label><button type="submit" class="btn-soft">💚 تجهيز روابط واتساب</button></form>'
        + '<div id="v693-out" class="mt-12"></div>');
      try {
        const [ins, al, bk] = await Promise.all([
          api('/api/v1/reports/profits/insights?granularity=daily').catch(() => null),
          api('/api/v1/alerts/summary').catch(() => null),
          api('/api/v1/backup').catch(() => null),
        ]);
        const hist = (() => { try { return JSON.parse(localStorage.getItem('at_scan_history') || '[]'); } catch (e) { return []; } })();
        $('v693-box').innerHTML =
          (ins ? '<div class="row-item">📈 أرباح 30 يوماً: <b>' + ins.current.net_profit_base + ' ' + esc(ins.base_currency) + '</b> (' + ins.change_pct.net_profit + '% عن الفترة السابقة) · الإيرادات ' + ins.current.total_revenue_base + '</div>' : '')
          + (al ? '<div class="row-item">🔔 التنبيهات: <b>' + al.total_count + '</b> (حرجة ' + al.critical_count + ') — نفد ' + al.out_of_stock.length + ' · منخفض ' + al.low_stock.length + ' · أقساط متأخرة ' + al.overdue_installments.length + '</div>' : '')
          + (bk ? '<div class="row-item">💾 النسخ الاحتياطي: ' + (bk.schedule.enabled ? 'مفعّل كل ' + bk.schedule.interval_hours + ' ساعة' : 'موقوف') + (bk.schedule.next_run_at ? ' · التالي ' + esc(bk.schedule.next_run_at.slice(0, 16).replace('T', ' ')) : '') + (bk.schedule.overdue ? ' · <b>متأخر!</b>' : '') + ' · ' + bk.count + ' نسخة</div>' : '')
          + (hist.length ? '<div class="row-item">📷 آخر مسح: ' + hist.slice(0, 5).map((h) => esc(h.code)).join('، ') + '</div>' : '');
        if ($('v693-alerts')) $('v693-alerts').addEventListener('click', async () => { try { const r = await api('/api/v1/alerts/dispatch', { method: 'POST', body: '{}' }); toast('تنبيهات جديدة: ' + r.created + ' (مكررة متخطاة ' + r.skipped_duplicates + ') ✓'); } catch (e) { toast(e.message, true); } });
        if ($('v693-verify')) $('v693-verify').addEventListener('click', async () => {
          try { const list = await api('/api/v1/backup'); if (!list.backups.length) return toast('لا توجد نسخة بعد', true);
            const r = await api('/api/v1/backup/' + encodeURIComponent(list.backups[0].id) + '/verify', { method: 'POST', body: '{}' });
            $('v693-out').innerHTML = '<div class="row-item">🛡️ ' + esc(r.report.backup_no) + ' سليمة ✓ — ' + r.report.rows_count + ' سجل في ' + r.report.tables_count + ' جدول</div>';
          } catch (e) { toast(e.message, true); }
        });
        if ($('v693-bulk')) $('v693-bulk').addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const phones = $('v693-phones').value.split(/[,\s]+/).filter(Boolean);
          try { const r = await api('/api/v1/notifications/whatsapp/bulk', { method: 'POST', body: JSON.stringify({ template_type: 'custom', message_text: $('v693-msg').value, recipients: phones.map((p) => ({ recipient_phone: p })) }) });
            $('v693-out').innerHTML = r.results.map((x) => x.whatsapp_url ? '<div class="row-item"><a href="' + esc(x.whatsapp_url) + '" target="_blank" rel="noopener">💚 ' + esc(x.phone) + '</a></div>' : '<div class="row-item">' + esc(x.phone) + ' — ' + esc((window.AtArLabel||((v)=>v))(x.status)) + '</div>').join('');
          } catch (e) { toast(e.message, true); }
        });
      } catch (e) { if ($('v693-box')) $('v693-box').textContent = e.message; }
    }
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-open="insights693"]'); if (b) { e.preventDefault(); e.stopPropagation(); show(); } }, true);
  });
})();
