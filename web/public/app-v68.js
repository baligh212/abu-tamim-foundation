(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }

  waitBridge((erp) => {
    const { api, toast, esc, openModal, closeModal } = erp;
    const CLIENT_VER = '6.8.0';
    let lastProfitGran = 'daily';
    let rolesCatalog = null;

    async function downloadAuthFile(url, fallbackName) {
      try {
        const hdrs = {};
        if (erp.getToken && erp.getToken()) hdrs.Authorization = 'Bearer ' + erp.getToken();
        const r = await fetch(url, { headers: hdrs });
        if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || 'تعذّر التنزيل'); }
        const blob = await r.blob();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = fallbackName; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (err) { toast(err.message, true); }
    }

    async function loadBackups() {
      const listEl = $('list-backups'), schedEl = $('bkp-sched-status');
      if (!listEl) return;
      try {
        const d = await api('/api/v1/backups');
        const sc = d.schedule || {};
        if ($('bkp-auto-en')) $('bkp-auto-en').checked = Boolean(sc.enabled);
        if ($('bkp-interval')) $('bkp-interval').value = String(sc.interval_hours || 24);
        if ($('bkp-retain')) $('bkp-retain').value = String(sc.retention_count || 14);
        if (schedEl) schedEl.textContent = 'الحالة: ' + (sc.enabled ? ('تلقائي كل ' + sc.interval_hours + ' ساعة') : 'موقوف') + ' · يحتفظ بآخر ' + (sc.retention_count || 14) + ' نسخة' + (sc.last_auto_at ? (' · آخر نسخة تلقائية: ' + sc.last_auto_at.slice(0, 16).replace('T', ' ')) : '');
        listEl.innerHTML = (d.backups || []).map((b) =>
          '<div class="row-item"><b>' + esc(b.backup_no) + '</b> <span class="pill' + (b.backup_type === 'auto' ? ' ok' : '') + '">' + esc(b.backup_type) + '</span> · ' + b.rows_count + ' سجل · ' + Math.round((b.size_bytes || 0) / 1024) + ' KB<div class="muted">' + esc(String(b.created_at || '').slice(0, 19).replace('T', ' ')) + ' · ' + esc(b.status) + '</div>' +
          '<div class="row-actions"><button type="button" class="btn-print btn-bkp-dl" data-bid="' + esc(b.id) + '" data-fmt="json" data-fn="' + esc(b.backup_no + '.json') + '">⬇️ JSON</button><button type="button" class="btn-print btn-bkp-dl" data-bid="' + esc(b.id) + '" data-fmt="gz" data-fn="' + esc(b.file_name || (b.backup_no + '.json.gz')) + '">⬇️ GZ</button><button type="button" class="btn-print btn-bkp-dry" data-bid="' + esc(b.id) + '">🔍 فحص استعادة</button><button type="button" class="btn-print btn-bkp-restore" data-bid="' + esc(b.id) + '">♻️ استعادة</button></div></div>'
        ).join('') || '<p class="muted">لا توجد نسخ احتياطية محفوظة بعد — اضغط «إنشاء نسخة الآن».</p>';
      } catch (e) { listEl.innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; }
    }

    if ($('form-bkp-sched')) $('form-bkp-sched').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/backups/schedule', { method: 'PUT', body: JSON.stringify({ enabled: $('bkp-auto-en').checked, interval_hours: Number($('bkp-interval').value) || 24, retention_count: Number($('bkp-retain').value) || 14 }) });
        toast('تم حفظ جدولة النسخ الاحتياطي التلقائي ✓'); await loadBackups();
      } catch (err) { toast(err.message, true); }
    });
    if ($('btn-bkp-run')) $('btn-bkp-run').addEventListener('click', async () => {
      try {
        const d = await api('/api/v1/backups/run', { method: 'POST', body: JSON.stringify({ notes: 'نسخة احتياطية يدوية من الواجهة' }) });
        toast('تم إنشاء النسخة ' + d.backup.backup_no + ' (' + d.backup.rows_count + ' سجل) ✓'); await loadBackups();
      } catch (err) { toast(err.message, true); }
    });
    if ($('list-backups')) $('list-backups').addEventListener('click', async (e) => {
      const dl = e.target.closest('.btn-bkp-dl'), dry = e.target.closest('.btn-bkp-dry'), rst = e.target.closest('.btn-bkp-restore');
      try {
        if (dl) return downloadAuthFile('/api/v1/backups/' + encodeURIComponent(dl.getAttribute('data-bid')) + '/download?format=' + dl.getAttribute('data-fmt'), dl.getAttribute('data-fn'));
        if (dry) { const r = await api('/api/v1/backups/' + encodeURIComponent(dry.getAttribute('data-bid')) + '/restore', { method: 'POST', body: JSON.stringify({ mode: 'dry_run' }) }); return toast('الفحص سليم: ' + r.report.rows_found + ' سجل جاهز للاستعادة في ' + r.report.tables_checked + ' جدول ✓'); }
        if (rst) { const r = await api('/api/v1/backups/' + encodeURIComponent(rst.getAttribute('data-bid')) + '/restore', { method: 'POST', body: JSON.stringify({ mode: 'commit' }) }); toast('تمت الاستعادة بنجاح (' + r.report.rows_restored + ' سجل) مع نسخة أمان تلقائية ✓'); await erp.reloadConsole(); }
      } catch (err) { toast(err.message, true); }
    });
    if ($('bkp-upload-file')) $('bkp-upload-file').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = async () => {
        try {
          const dump = JSON.parse(String(rd.result || '{}'));
          const dry = await api('/api/v1/backups/upload-restore', { method: 'POST', body: JSON.stringify({ mode: 'dry_run', dump }) });
          openModal('تأكيد استعادة النسخة المرفوعة',
            '<div class="row-item">الجداول المطابقة: <b>' + dry.report.tables_checked + '</b> · السجلات: <b>' + dry.report.rows_found + '</b><div class="muted">سيأخذ الخادم نسخة أمان تلقائية قبل الدمج الآمن (ON CONFLICT DO NOTHING).</div></div>' +
            '<button type="button" id="m-bkp-confirm" class="btn-warn mt-12">♻️ اعتماد الاستعادة الآن</button>'
          );
          $('m-bkp-confirm').addEventListener('click', async () => {
            try {
              const r = await api('/api/v1/backups/upload-restore', { method: 'POST', body: JSON.stringify({ mode: 'commit', dump }) });
              closeModal(); toast('تمت الاستعادة (' + r.report.rows_restored + ' سجل) ✓'); await erp.reloadConsole();
            } catch (err) { toast(err.message, true); }
          });
        } catch (err) { toast('ملف النسخة الاحتياطية غير صالح: ' + err.message, true); }
      };
      rd.readAsText(f, 'utf-8');
    });

    async function loadAlertsBadge() {
      const bell = $('btn-alerts-bell'); if (!bell) return;
      try {
        const d = await api('/api/v1/alerts/summary');
        bell.classList.remove('hidden');
        bell.textContent = '🔔 ' + (d.total_count || 0);
        bell.classList.toggle('crit', (d.critical_count || 0) > 0);
      } catch (e) {}
    }

    async function openAlertsModal() {
      try {
        const d = await api('/api/v1/alerts/summary');
        const sec = (title, itemsHtml) => itemsHtml ? ('<h4 class="mt-12">' + title + '</h4>' + itemsHtml) : '';
        const outHtml = (d.out_of_stock || []).map((x) => '<div class="row-item"><span class="pill err">نفد المخزون</span> <b>' + esc(x.product_name) + '</b> — ' + esc(x.branch_name) + '</div>').join('');
        const lowHtml = (d.low_stock || []).map((x) => '<div class="row-item"><span class="pill warn">منخفض (' + x.qty_on_hand + '/' + x.reorder_level + ')</span> <b>' + esc(x.product_name) + '</b> — ' + esc(x.branch_name) + '</div>').join('');
        const ovHtml = (d.overdue_installments || []).map((x) => '<div class="row-item"><span class="pill err">متأخر ' + x.days_overdue + ' يوم</span> <b>' + esc(x.customer_name) + '</b> — ' + esc(x.plan_no) + ' (#' + x.installment_no + ') · المتبقي: <b>' + x.due_rem + ' ' + esc(d.base_currency) + '</b>' + (x.whatsapp_url ? '<div class="row-actions"><a class="btn-print" href="' + esc(x.whatsapp_url) + '" target="_blank" rel="noopener">📩 تذكير واتساب ↗</a></div>' : '') + '</div>').join('');
        const upHtml = (d.upcoming_installments || []).map((x) => '<div class="row-item"><span class="pill">قادم ' + esc(x.due_date) + '</span> <b>' + esc(x.customer_name) + '</b> — ' + esc(x.plan_no) + ' · <b>' + x.due_rem + ' ' + esc(d.base_currency) + '</b>' + (x.whatsapp_url ? '<div class="row-actions"><a class="btn-print" href="' + esc(x.whatsapp_url) + '" target="_blank" rel="noopener">💬 تذكير مبكّر ↗</a></div>' : '') + '</div>').join('');
        const expHtml = (d.pending_expenses || []).map((x) => '<div class="row-item"><span class="pill warn">مصروف معلّق</span> <b>' + esc(x.description) + '</b> · ' + x.base_amount + ' ' + esc(d.base_currency) + '</div>').join('');
        openModal('🔔 مركز التنبيهات (' + (d.total_count || 0) + ')',
          '<div class="row-item">الحرجة (نفاد مخزون / أقساط متأخرة): <b>' + (d.critical_count || 0) + '</b></div>' +
          (sec('🔴 أقساط متأخرة عن السداد', ovHtml) + sec('🚫 أصناف نفدت من المخزون', outHtml) + sec('⚠️ أصناف قاربت النفاد', lowHtml) + sec('📅 أقساط تستحق خلال ' + ((d.rules && d.rules.installment_upcoming_days) || 7) + ' أيام', upHtml) + sec('💸 مصروفات بانتظار الاعتماد', expHtml) || '<p class="muted mt-12">لا توجد تنبيهات نشطة — كل الفروع مستقرة ✓</p>')
        );
      } catch (err) { toast(err.message, true); }
    }
    if ($('btn-alerts-bell')) $('btn-alerts-bell').addEventListener('click', openAlertsModal);

    async function loadProfitReport(gran) {
      lastProfitGran = gran || lastProfitGran || 'daily';
      const box = $('profit-report-box'); if (!box) return;
      const qs = new URLSearchParams({ granularity: lastProfitGran });
      if ($('pr-from') && $('pr-from').value) qs.set('from', $('pr-from').value);
      if ($('pr-to') && $('pr-to').value) qs.set('to', $('pr-to').value);
      try {
        const d = await api('/api/v1/reports/profits?' + qs.toString());
        const t = d.totals || {}, rows = d.rows || [], maxRev = Math.max(1, ...rows.map((r) => Number(r.total_revenue_base) || 0));
        const bars = rows.slice(0, 12).map((r) => {
          const pct = Math.max(2, Math.round(((Number(r.total_revenue_base) || 0) / maxRev) * 100));
          return '<div class="bar-row"><span class="bar-lbl">' + esc(r.period) + '</span><progress class="bar-prog" value="' + pct + '" max="100"></progress><span class="bar-val">' + r.net_profit_base + '</span></div>';
        }).join('');
        const tbl = rows.map((r) => '<tr><td><b>' + esc(r.period) + '</b></td><td>' + r.sales_count + '</td><td>' + r.total_revenue_base + '</td><td>' + r.cogs_base + '</td><td>' + r.expenses_base + '</td><td><b>' + r.net_profit_base + '</b></td><td>' + r.margin_pct + '%</td></tr>').join('');
        box.innerHTML =
          (d.offline ? '<div class="row-item"><span class="pill warn">حساب محلي أوفلاين من IndexedDB (الإيرادات والمصروفات)</span></div>' : '') +
          '<div class="row-item">الإيرادات: <b>' + t.total_revenue_base + '</b> · التكلفة: <b>' + (t.cogs_base || 0) + '</b> · المصروفات: <b>' + (t.expenses_base || 0) + '</b> · الرواتب: <b>' + (t.payroll_base || 0) + '</b> · صافي الربح: <b>' + (t.net_profit_base || 0) + ' ' + esc(d.base_currency || 'SAR') + '</b> (' + (t.margin_pct || 0) + '%)</div>' +
          (bars ? '<div class="bar-chart mt-12">' + bars + '</div>' : '') +
          '<div class="table-wrap mt-12"><table class="data-table"><thead><tr><th>الفترة</th><th>فواتير</th><th>إيراد</th><th>تكلفة</th><th>مصروف</th><th>صافي ربح</th><th>هامش</th></tr></thead><tbody>' + (tbl || '<tr><td colspan="7">لا توجد بيانات ضمن الفترة المختارة.</td></tr>') + '</tbody></table></div>';
      } catch (err) { box.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
    }
    if ($('btn-pr-daily')) $('btn-pr-daily').addEventListener('click', () => loadProfitReport('daily'));
    if ($('btn-pr-monthly')) $('btn-pr-monthly').addEventListener('click', () => loadProfitReport('monthly'));
    if ($('btn-pr-csv')) $('btn-pr-csv').addEventListener('click', () => {
      const qs = new URLSearchParams({ granularity: lastProfitGran });
      if ($('pr-from') && $('pr-from').value) qs.set('from', $('pr-from').value);
      if ($('pr-to') && $('pr-to').value) qs.set('to', $('pr-to').value);
      downloadAuthFile('/api/v1/reports/profits/export?' + qs.toString(), 'profits-' + lastProfitGran + '.csv');
    });

    async function loadWaLog() {
      const listEl = $('list-wa-notifs'); if (!listEl) return;
      try {
        const d = await api('/api/v1/notifications/whatsapp');
        listEl.innerHTML = (d.notifications || []).map((n) =>
          '<div class="row-item"><b>' + esc(n.recipient_name || n.recipient_phone) + '</b> <span class="pill">' + esc(n.template_type) + '</span> <span class="pill' + (n.status === 'sent' ? ' ok' : '') + '">' + esc(n.status) + '</span><div class="muted">' + esc(n.message_text) + '</div>' +
          (n.whatsapp_url ? '<div class="row-actions"><a class="btn-print" href="' + esc(n.whatsapp_url) + '" target="_blank" rel="noopener">💬 فتح في واتساب ↗</a></div>' : '') + '</div>'
        ).join('') || '<p class="muted">لا توجد إشعارات واتساب مسجّلة بعد.</p>';
      } catch (e) {}
    }
    if ($('form-wa-send')) $('form-wa-send').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const u = erp.getUser();
        const body = { recipient_name: $('wa-name').value.trim(), recipient_phone: $('wa-phone').value.trim(), template_type: $('wa-tpl').value, message_text: $('wa-msg').value.trim() };
        if (u && u.is_super_admin && $('wa-branch').value) body.branch_id = $('wa-branch').value;
        const r = await api('/api/v1/notifications/whatsapp/send', { method: 'POST', body: JSON.stringify(body) });
        const n = r.notification;
        toast(n.status === 'sent' ? 'تم إرسال رسالة واتساب تلقائياً ✓' : 'تم تجهيز رابط واتساب ✓');
        if (n.status !== 'sent' && n.whatsapp_url) window.open(n.whatsapp_url, '_blank', 'noopener');
        $('wa-msg').value = ''; await loadWaLog();
      } catch (err) { toast(err.message, true); }
    });

    document.addEventListener('click', async (e) => {
      const btn = e.target.closest('.btn-staff-perms'); if (!btn) return;
      const sid = btn.getAttribute('data-sid');
      const staff = (erp.getStaff() || []).find((x) => x.id === sid);
      if (!staff) return;
      try {
        if (!rolesCatalog) rolesCatalog = await api('/api/v1/staff/roles-catalog');
        const perms = staff.permissions || {};
        const extraHtml = (rolesCatalog.extra_perms || []).map((ep) => '<label class="chk-row"><input type="checkbox" class="m-perm-cb" data-pk="' + esc(ep.key) + '"' + (perms[ep.key] ? ' checked' : '') + ' /> ' + esc(ep.label) + '</label>').join('');
        const modHtml = (rolesCatalog.modules || []).map((m) =>
          '<div class="perm-row"><b>' + esc(m) + '</b><div class="perm-acts">' +
          (rolesCatalog.actions || []).map((a) => {
            const pk = m + ':' + a;
            return '<label><input type="checkbox" class="m-perm-cb" data-pk="' + esc(pk) + '"' + (perms[pk] ? ' checked' : '') + ' /> ' + esc(a) + '</label>';
          }).join('') + '</div></div>'
        ).join('');
        openModal('🔐 الصلاحيات الدقيقة — ' + staff.name,
          '<div class="muted">الدور الأساسي: <b>' + esc(staff.role) + '</b> · الفرع: <b>' + esc(staff.branch_id) + '</b></div>' +
          '<h4 class="mt-12">صلاحيات خاصة حساسة</h4><div class="form-grid">' + extraHtml + '</div><hr class="sep" /><h4>مصفوفة الوحدات × الإجراءات</h4><div class="perm-matrix">' + modHtml + '</div>' +
          '<button type="button" id="m-save-perms" class="btn-primary mt-12">حفظ الصلاحيات المخصصة</button>'
        );
        $('m-save-perms').addEventListener('click', async () => {
          const next = {};
          document.querySelectorAll('.m-perm-cb').forEach((cb) => { next[cb.getAttribute('data-pk')] = cb.checked; });
          try {
            await api('/api/v1/staff/' + encodeURIComponent(sid), { method: 'PATCH', body: JSON.stringify({ permissions: next }) });
            closeModal(); toast('تم حفظ الصلاحيات المخصصة للموظف ✓'); await erp.reloadConsole();
          } catch (err) { toast(err.message, true); }
        });
      } catch (err) { toast(err.message, true); }
    });

    async function loadFilteredAudit() {
      const box = $('list-audit'); if (!box) return;
      const qs = new URLSearchParams({ limit: '50' });
      if ($('au-q') && $('au-q').value.trim()) qs.set('q', $('au-q').value.trim());
      if ($('au-action') && $('au-action').value) qs.set('action', $('au-action').value);
      if ($('au-from') && $('au-from').value) qs.set('from', $('au-from').value);
      if ($('au-to') && $('au-to').value) qs.set('to', $('au-to').value);
      try {
        const d = await api('/api/v1/audit?' + qs.toString());
        box.innerHTML = (d.logs || []).map((l) => '<div class="row-item"><b>' + esc(l.action) + '</b> — ' + esc(l.summary) + '<div class="muted">' + esc(l.actor_name || '') + ' · ' + esc(l.branch_id || 'ALL') + ' · ' + esc(String(l.created_at || '').slice(0, 19).replace('T', ' ')) + '</div></div>').join('') || '<p class="muted">لا توجد سجلات مطابقة.</p>';
      } catch (e) {}
    }
    if ($('btn-au-filter')) $('btn-au-filter').addEventListener('click', loadFilteredAudit);
    if ($('btn-au-csv')) $('btn-au-csv').addEventListener('click', () => {
      const qs = new URLSearchParams();
      if ($('au-q') && $('au-q').value.trim()) qs.set('q', $('au-q').value.trim());
      if ($('au-action') && $('au-action').value) qs.set('action', $('au-action').value);
      if ($('au-from') && $('au-from').value) qs.set('from', $('au-from').value);
      if ($('au-to') && $('au-to').value) qs.set('to', $('au-to').value);
      downloadAuthFile('/api/v1/audit/export?' + qs.toString(), 'audit-log.csv');
    });

    async function checkUpdates(manual) {
      if (window.AndroidUpdate && window.AndroidUpdate.checkForUpdates && manual) {
        return window.AndroidUpdate.checkForUpdates();
      }
      try {
        const h = await fetch('/api/health', { cache: 'no-store' }).then((r) => r.json());
        if (h && h.version && h.version !== CLIENT_VER) {
          const b = $('update-banner'); if (b) b.classList.remove('hidden');
          if (manual) toast('يتوفر إصدار أحدث على الخادم: v' + h.version);
        } else if (manual) toast('أنت على أحدث إصدار (v' + CLIENT_VER + ') ✓');
      } catch (e) { if (manual) toast('تعذّر التحقق من التحديث الآن', true); }
    }
    if ($('btn-check-upd')) $('btn-check-upd').addEventListener('click', () => checkUpdates(true));
    if ($('btn-apply-upd')) $('btn-apply-upd').addEventListener('click', async () => {
      try {
        if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg && reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      } catch (e) {}
      window.location.reload();
    });

    function syncWaBranches() {
      const sel = $('wa-branch'); if (!sel) return;
      const brs = erp.getBranches() || [];
      if (brs.length && !sel.options.length) sel.innerHTML = brs.map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join('');
    }

    async function refreshAll() {
      syncWaBranches();
      await Promise.all([loadAlertsBadge(), loadBackups(), loadProfitReport(lastProfitGran), loadWaLog()]);
      checkUpdates(false).catch(() => {});
    }
    window.AtV68 = { refreshAll, loadAlertsBadge, loadBackups, loadProfitReport, loadWaLog, checkUpdates };
  });
})();
