(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }
  waitBridge((erp) => {
    const { api, toast, esc, openModal, closeModal } = erp;
    const CLIENT_VER = '6.10.6'; let lastProfitGran = 'daily', rolesCatalog = null;
    async function downloadAuthFile(url, fallbackName) {
      try {
        const hdrs = {}; if (erp.getToken && erp.getToken()) hdrs.Authorization = 'Bearer ' + erp.getToken();
        const r = await fetch(url, { headers: hdrs }); if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || 'تعذّر التنزيل'); }
        const blob = await r.blob(), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fallbackName; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (err) { toast(err.message, true); }
    }
    async function loadBackups() {
      const listEl = $('list-backups'), schedEl = $('bkp-sched-status'); if (!listEl) return;
      try {
        const d = await api('/api/v1/backups'), sc = d.schedule || {};
        if ($('bkp-auto-en')) $('bkp-auto-en').checked = Boolean(sc.enabled);
        if ($('bkp-interval')) $('bkp-interval').value = String(sc.interval_hours || 24);
        if ($('bkp-retain')) $('bkp-retain').value = String(sc.retention_count || 14);
        if (schedEl) schedEl.textContent = (sc.enabled ? ('تلقائي كل ' + sc.interval_hours + 'س') : 'موقوف') + ' · احتفاظ بآخر ' + (sc.retention_count || 14) + ' · التشفير: ' + (sc.encryption_enabled ? 'مفعّل ✓' : 'اختياري') + ' · سحابي: ' + (sc.offsite_configured ? 'مربوط ✓' : 'محلي');
        listEl.innerHTML = (d.backups || []).map((b) => '<div class="row-item"><b>' + esc(b.backup_no) + '</b> <span class="pill' + (b.backup_type === 'auto' ? ' ok' : '') + '">' + esc((window.AtArLabel||((v)=>v))(b.backup_type)) + '</span>' + (b.encrypted ? ' <span class="pill ok">🔒 مشفّر</span>' : '') + (b.offsite_status ? ' <span class="pill">' + esc((window.AtArLabel||((v)=>v))(b.offsite_status)) + '</span>' : '') + ' · ' + b.rows_count + ' سجل · ' + Math.round((b.size_bytes || 0) / 1024) + ' KB<div class="muted">' + esc(String(b.created_at || '').slice(0, 19).replace('T', ' ')) + ' · ' + esc((window.AtArLabel||((v)=>v))(b.status)) + '</div><div class="row-actions"><button type="button" class="btn-print btn-bkp-dl" data-bid="' + esc(b.id) + '" data-fmt="json" data-fn="' + esc(b.backup_no + '.json') + '">⬇️ JSON</button><button type="button" class="btn-print btn-bkp-dl" data-bid="' + esc(b.id) + '" data-fmt="gz" data-fn="' + esc(b.backup_no + '.json.gz') + '">⬇️ GZ</button><button type="button" class="btn-print btn-bkp-dry" data-bid="' + esc(b.id) + '">🔍 فحص</button><button type="button" class="btn-print btn-bkp-restore" data-bid="' + esc(b.id) + '">♻️ استعادة</button></div></div>').join('') || '<p class="muted">لا توجد نسخ احتياطية بعد.</p>';
      } catch (e) { listEl.innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; }
    }
    if ($('form-bkp-sched')) $('form-bkp-sched').addEventListener('submit', async (e) => { e.preventDefault(); try { await api('/api/v1/backups/schedule', { method: 'PUT', body: JSON.stringify({ enabled: $('bkp-auto-en').checked, interval_hours: Number($('bkp-interval').value) || 24, retention_count: Number($('bkp-retain').value) || 14 }) }); toast('تم حفظ جدولة النسخ الاحتياطي ✓'); await loadBackups(); } catch (err) { toast(err.message, true); } });
    if ($('btn-bkp-run')) $('btn-bkp-run').addEventListener('click', async () => { try { const d = await api('/api/v1/backups/run', { method: 'POST', body: JSON.stringify({ notes: 'نسخة يدوية' }) }); toast('تم إنشاء النسخة ' + d.backup.backup_no + ' (' + d.backup.rows_count + ' سجل) ✓'); await loadBackups(); } catch (err) { toast(err.message, true); } });
    if ($('list-backups')) $('list-backups').addEventListener('click', async (e) => {
      const dl = e.target.closest('.btn-bkp-dl'), dry = e.target.closest('.btn-bkp-dry'), rst = e.target.closest('.btn-bkp-restore');
      try {
        if (dl) return downloadAuthFile('/api/v1/backups/' + encodeURIComponent(dl.getAttribute('data-bid')) + '/download?format=' + dl.getAttribute('data-fmt'), dl.getAttribute('data-fn'));
        if (dry) { const r = await api('/api/v1/backups/' + encodeURIComponent(dry.getAttribute('data-bid')) + '/restore', { method: 'POST', body: JSON.stringify({ mode: 'dry_run' }) }); return toast('الفحص سليم: ' + r.report.rows_found + ' سجل في ' + r.report.tables_checked + ' جدول ✓'); }
        if (rst) { const r = await api('/api/v1/backups/' + encodeURIComponent(rst.getAttribute('data-bid')) + '/restore', { method: 'POST', body: JSON.stringify({ mode: 'commit' }) }); toast('تمت الاستعادة (' + r.report.rows_restored + ' سجل) ✓'); await erp.reloadConsole(); }
      } catch (err) { toast(err.message, true); }
    });
    if ($('bkp-upload-file')) $('bkp-upload-file').addEventListener('change', (ev) => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = async () => {
        try {
          const dump = JSON.parse(String(rd.result || '{}')), dry = await api('/api/v1/backups/upload-restore', { method: 'POST', body: JSON.stringify({ mode: 'dry_run', dump }) });
          openModal('تأكيد استعادة النسخة المرفوعة', '<div class="row-item">الجداول: <b>' + dry.report.tables_checked + '</b> · السجلات: <b>' + dry.report.rows_found + '</b></div><button type="button" id="m-bkp-confirm" class="btn-warn mt-12">♻️ اعتماد الاستعادة</button>');
          $('m-bkp-confirm').addEventListener('click', async () => { try { const r = await api('/api/v1/backups/upload-restore', { method: 'POST', body: JSON.stringify({ mode: 'commit', dump }) }); closeModal(); toast('تمت الاستعادة (' + r.report.rows_restored + ' سجل) ✓'); await erp.reloadConsole(); } catch (err) { toast(err.message, true); } });
        } catch (err) { toast('ملف غير صالح: ' + err.message, true); }
      };
      rd.readAsText(f, 'utf-8');
    });
    async function loadAlertsBadge() { const bell = $('btn-alerts-bell'); if (!bell) return; try { const d = await api('/api/v1/alerts/summary'); bell.classList.remove('hidden'); bell.textContent = '🔔 ' + (d.total_count || 0); bell.classList.toggle('crit', (d.critical_count || 0) > 0); } catch (e) {} }
    async function openAlertsModal() {
      try {
        const d = await api('/api/v1/alerts/summary'), sec = (t, h) => h ? ('<h4 class="mt-12">' + t + '</h4>' + h) : '';
        const inAppHtml = (d.in_app_notifications || []).map((n) => '<div class="row-item"><span class="pill">' + esc((window.AtArLabel||((v)=>v))(n.event_type)) + '</span> <b>' + esc(n.title) + '</b><div class="muted">' + esc(n.body) + '</div></div>').join('');
        const outHtml = (d.out_of_stock || []).map((x) => '<div class="row-item"><span class="pill err">نفد</span> <b>' + esc(x.product_name) + '</b> — ' + esc(x.branch_name) + '</div>').join('');
        const lowHtml = (d.low_stock || []).map((x) => '<div class="row-item"><span class="pill warn">منخفض (' + x.qty_on_hand + ')</span> <b>' + esc(x.product_name) + '</b> — ' + esc(x.branch_name) + '</div>').join('');
        const ovHtml = (d.overdue_installments || []).map((x) => '<div class="row-item"><span class="pill err">متأخر ' + x.days_overdue + ' يوم</span> <b>' + esc(x.customer_name) + '</b> — ' + esc(x.plan_no) + ' · <b>' + x.due_rem + ' ' + esc(d.base_currency) + '</b>' + (x.whatsapp_url ? '<div class="row-actions"><a class="btn-print" href="' + esc(x.whatsapp_url) + '" target="_blank" rel="noopener">📩 تذكير واتساب ↗</a></div>' : '') + '</div>').join('');
        const upHtml = (d.upcoming_installments || []).map((x) => '<div class="row-item"><span class="pill">قادم ' + esc(x.due_date) + '</span> <b>' + esc(x.customer_name) + '</b> — ' + x.due_rem + ' ' + esc(d.base_currency) + '</div>').join('');
        openModal('🔔 مركز التنبيهات والإشعارات (' + (d.total_count || 0) + ')', '<div class="row-actions"><button type="button" id="m-inapp-readall" class="btn-soft">✓ تعليم الكل كمقروء</button></div>' + (sec('📬 إشعارات فورية', inAppHtml) + sec('🔴 أقساط متأخرة', ovHtml) + sec('🚫 نفاد المخزون', outHtml) + sec('⚠️ مخزون منخفض', lowHtml) + sec('📅 أقساط قادمة', upHtml) || '<p class="muted mt-12">لا توجد تنبيهات نشطة ✓</p>'));
        if ($('m-inapp-readall')) $('m-inapp-readall').addEventListener('click', async () => { try { await api('/api/v1/notifications/in-app/read-all', { method: 'POST' }); closeModal(); await loadAlertsBadge(); } catch (err) { toast(err.message, true); } });
      } catch (err) { toast(err.message, true); }
    }
    if ($('btn-alerts-bell')) $('btn-alerts-bell').addEventListener('click', openAlertsModal);
    async function loadProfitReport(gran) {
      lastProfitGran = gran || lastProfitGran || 'daily'; const box = $('profit-report-box'); if (!box) return;
      const qs = new URLSearchParams({ granularity: lastProfitGran }); if ($('pr-from') && $('pr-from').value) qs.set('from', $('pr-from').value); if ($('pr-to') && $('pr-to').value) qs.set('to', $('pr-to').value);
      try {
        const d = await api('/api/v1/reports/profits?' + qs.toString()), t = d.totals || {}, rows = d.rows || [], maxRev = Math.max(1, ...rows.map((r) => Number(r.total_revenue_base) || 0));
        const bars = rows.slice(0, 12).map((r) => '<div class="bar-row"><span class="bar-lbl">' + esc(r.period) + '</span><progress class="bar-prog" value="' + Math.max(2, Math.round(((Number(r.total_revenue_base) || 0) / maxRev) * 100)) + '" max="100"></progress><span class="bar-val">' + r.net_profit_base + '</span></div>').join('');
        const tbl = rows.map((r) => '<tr><td><b>' + esc(r.period) + '</b></td><td>' + r.sales_count + '</td><td>' + r.total_revenue_base + '</td><td>' + r.cogs_base + '</td><td>' + r.expenses_base + '</td><td><b>' + r.net_profit_base + '</b></td><td>' + r.margin_pct + '%</td></tr>').join('');
        box.innerHTML = (d.offline ? '<div class="row-item"><span class="pill warn">حساب دون اتصال من القاعدة المحلية</span></div>' : '') + '<div class="row-item">الإيرادات: <b>' + t.total_revenue_base + '</b> · التكلفة: <b>' + (t.cogs_base || 0) + '</b> · المصروفات: <b>' + (t.expenses_base || 0) + '</b> · صافي الربح: <b>' + (t.net_profit_base || 0) + ' ' + esc(d.base_currency || 'SAR') + '</b> (' + (t.margin_pct || 0) + '%)</div>' + (bars ? '<div class="bar-chart mt-12">' + bars + '</div>' : '') + '<div class="table-wrap mt-12"><table class="data-table"><thead><tr><th>الفترة</th><th>فواتير</th><th>إيراد</th><th>تكلفة</th><th>مصروف</th><th>صافي ربح</th><th>هامش</th></tr></thead><tbody>' + (tbl || '<tr><td colspan="7">لا توجد بيانات.</td></tr>') + '</tbody></table></div>';
      } catch (err) { box.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
    }
    if ($('btn-pr-daily')) $('btn-pr-daily').addEventListener('click', () => loadProfitReport('daily'));
    if ($('btn-pr-monthly')) $('btn-pr-monthly').addEventListener('click', () => loadProfitReport('monthly'));
    if ($('btn-pr-csv')) $('btn-pr-csv').addEventListener('click', () => { const qs = new URLSearchParams({ granularity: lastProfitGran }); if ($('pr-from') && $('pr-from').value) qs.set('from', $('pr-from').value); if ($('pr-to') && $('pr-to').value) qs.set('to', $('pr-to').value); downloadAuthFile('/api/v1/reports/profits/export?' + qs.toString(), 'profits-' + lastProfitGran + '.csv'); });
    async function loadWaLog() { const listEl = $('list-wa-notifs'); if (!listEl) return; try { const d = await api('/api/v1/notifications/whatsapp'); listEl.innerHTML = (d.notifications || []).map((n) => '<div class="row-item"><b>' + esc(n.recipient_name || n.recipient_phone) + '</b> <span class="pill">' + esc((window.AtArLabel||((v)=>v))(n.template_type)) + '</span> <span class="pill' + (n.status === 'sent' ? ' ok' : '') + '">' + esc((window.AtArLabel||((v)=>v))(n.status)) + '</span><div class="muted">' + esc(n.message_text) + '</div>' + (n.whatsapp_url ? '<div class="row-actions"><a class="btn-print" href="' + esc(n.whatsapp_url) + '" target="_blank" rel="noopener">💬 فتح في واتساب ↗</a></div>' : '') + '</div>').join('') || '<p class="muted">لا توجد إشعارات بعد.</p>'; } catch (e) {} }
    if ($('form-wa-send')) $('form-wa-send').addEventListener('submit', async (e) => { e.preventDefault(); try { const u = erp.getUser(), body = { recipient_name: $('wa-name').value.trim(), recipient_phone: $('wa-phone').value.trim(), template_type: $('wa-tpl').value, message_text: $('wa-msg').value.trim() }; if (u && u.is_super_admin && $('wa-branch').value) body.branch_id = $('wa-branch').value; const r = await api('/api/v1/notifications/whatsapp/send', { method: 'POST', body: JSON.stringify(body) }); toast(r.notification.status === 'sent' ? 'تم إرسال واتساب تلقائياً ✓' : 'تم تجهيز رابط واتساب ✓'); if (r.notification.status !== 'sent' && r.notification.whatsapp_url) window.open(r.notification.whatsapp_url, '_blank', 'noopener'); $('wa-msg').value = ''; await loadWaLog(); } catch (err) { toast(err.message, true); } });
    document.addEventListener('click', async (e) => {
      const eb = e.target.closest('.btn-staff-edit'); if (!eb) return;
      const staff = (erp.getStaff() || []).find((x) => x.id === eb.getAttribute('data-sid')); if (!staff) return;
      const brOpts = (erp.getBranches() || []).map((b) => '<option value="' + esc(b.id) + '"' + (b.id === staff.branch_id ? ' selected' : '') + '>' + esc(b.name) + '</option>').join('');
      const roles = [['sales','بائع'],['cashier','كاشير'],['technician','فني صيانة وبرمجة'],['warehouse','أمين مخزن'],['service_advisor','استقبال صيانة'],['repair_technician','فني هاردوير'],['software_technician','فني برمجة'],['branch_manager','مشرف فرع']];
      const roleOpts = roles.map(([k,l]) => '<option value="' + k + '"' + (k === staff.role ? ' selected' : '') + '>' + l + '</option>').join('');
      openModal('✏️ تعديل الموظف — ' + staff.name, '<form id="m-staff-edit" class="form-grid"><label>الاسم<input type="text" id="m-st-name" value="' + esc(staff.name) + '" required /></label><div class="form-row-2"><label>الفرع<select id="m-st-branch" required>' + brOpts + '</select></label><label>الدور<select id="m-st-role">' + roleOpts + '</select></label></div><div class="form-row-2"><label>سقف الخصم %<input type="number" id="m-st-disc" min="0" max="100" value="' + (staff.max_discount_pct || 0) + '" /></label><label>الرقم السري جديد (اختياري)<input type="password" id="m-st-pin" inputmode="numeric" placeholder="اتركه فارغاً للإبقاء" /></label></div><label>كلمة مرور جديدة (اختيارية)<input type="password" id="m-st-pass" minlength="8" placeholder="اتركها فارغة للإبقاء" /></label><button type="submit" class="btn-primary">حفظ تعديل الموظف</button></form>');
      $('m-staff-edit').addEventListener('submit', async (ev) => { ev.preventDefault(); try { const body = { name: $('m-st-name').value.trim(), branch_id: $('m-st-branch').value, role: $('m-st-role').value, max_discount_pct: Number($('m-st-disc').value) || 0 }; if ($('m-st-pin').value.trim()) body.pin = $('m-st-pin').value.trim(); if ($('m-st-pass').value) body.password = $('m-st-pass').value; await api('/api/v1/staff/' + encodeURIComponent(staff.id), { method: 'PATCH', body: JSON.stringify(body) }); closeModal(); toast('تم تعديل الموظف ✓'); await erp.reloadConsole(); } catch (err) { toast(err.message, true); } });
    });
    document.addEventListener('click', async (e) => {
      const btn = e.target.closest('.btn-staff-perms'); if (!btn) return;
      const sid = btn.getAttribute('data-sid'), staff = (erp.getStaff() || []).find((x) => x.id === sid); if (!staff) return;
      try {
        if (!rolesCatalog) rolesCatalog = await api('/api/v1/staff/roles-catalog');
        const perms = staff.permissions || {};
        const MOD_AR = Object.assign({ branches:'الفروع', staff:'الموظفون', inventory:'المخزون والكتالوج', imei:'الأجهزة والرقم التسلسلي', purchases:'المشتريات', pos:'نقطة البيع', repairs:'الصيانة والبرمجة', accounting:'المحاسبة', crm:'العملاء', reports:'التقارير', settings:'الإعدادات', audit:'سجل التدقيق', sync:'المزامنة', ai:'المساعد الذكي' }, rolesCatalog.module_labels || {});
        const ACT_AR = Object.assign({ read:'عرض', create:'إضافة', update:'تعديل', delete:'حذف', approve:'اعتماد' }, rolesCatalog.action_labels || {});
        const roleAr = (window.AtRoleLabel ? window.AtRoleLabel(staff.role) : staff.role);
        const branchAr = (window.AtBranchLabel ? window.AtBranchLabel(staff.branch_id) : staff.branch_id);
        const extraHtml = (rolesCatalog.extra_perms || []).map((ep) => '<label class="chk-row"><input type="checkbox" class="m-perm-cb" data-pk="' + esc(ep.key) + '"' + (perms[ep.key] ? ' checked' : '') + ' /> ' + esc(ep.label) + '</label>').join('');
        const modHtml = (rolesCatalog.modules || []).map((m) => '<div class="perm-row"><b>' + esc(MOD_AR[m] || m) + '</b> <label class="chk-row"><input type="checkbox" class="m-perm-mod-all" data-mod="' + esc(m) + '" /> كل صلاحيات القسم</label><div class="perm-acts">' + (rolesCatalog.actions || []).map((a) => { const pk = m + ':' + a; return '<label><input type="checkbox" class="m-perm-cb" data-pk="' + esc(pk) + '"' + (perms[pk] ? ' checked' : '') + ' /> ' + esc(ACT_AR[a] || a) + '</label>'; }).join('') + '</div></div>').join('');
        openModal('🔐 الصلاحيات الدقيقة — ' + staff.name, '<div class="muted">الدور: <b>' + esc(roleAr) + '</b> · الفرع: <b>' + esc(branchAr) + '</b></div><label class="chk-row mt-12"><input type="checkbox" id="m-perm-all" /> <b>تفعيل جميع الأدوار والصلاحيات للموظف</b></label><div class="row-actions"><button type="button" id="m-perm-all-on" class="btn-soft">✓ تفعيل الكل</button><button type="button" id="m-perm-all-off" class="btn-soft">✕ إلغاء الكل</button></div><h4 class="mt-12">صلاحيات خاصة حساسة</h4><div class="form-grid">' + extraHtml + '</div><hr class="sep" /><h4>صلاحيات الأقسام</h4><div class="perm-matrix">' + modHtml + '</div><button type="button" id="m-save-perms" class="btn-primary mt-12">حفظ الصلاحيات</button>');
        const allCbs = () => Array.from(document.querySelectorAll('.m-perm-cb'));
        const syncMaster = () => {
          const cbs = allCbs(), on = cbs.filter((cb) => cb.checked).length, master = $('m-perm-all');
          if (master) { master.checked = cbs.length > 0 && on === cbs.length; master.indeterminate = on > 0 && on < cbs.length; }
          document.querySelectorAll('.m-perm-mod-all').forEach((mc) => { const mod = mc.getAttribute('data-mod'), list = cbs.filter((cb) => cb.getAttribute('data-pk').indexOf(mod + ':') === 0), onN = list.filter((cb) => cb.checked).length; mc.checked = list.length > 0 && onN === list.length; mc.indeterminate = onN > 0 && onN < list.length; });
        };
        const setAll = (val) => { allCbs().forEach((cb) => { cb.checked = val; }); syncMaster(); };
        if ($('m-perm-all')) $('m-perm-all').addEventListener('change', (ev) => setAll(ev.target.checked));
        if ($('m-perm-all-on')) $('m-perm-all-on').addEventListener('click', () => setAll(true));
        if ($('m-perm-all-off')) $('m-perm-all-off').addEventListener('click', () => setAll(false));
        document.querySelectorAll('.m-perm-mod-all').forEach((mc) => mc.addEventListener('change', () => { const mod = mc.getAttribute('data-mod'); allCbs().forEach((cb) => { if (cb.getAttribute('data-pk').indexOf(mod + ':') === 0) cb.checked = mc.checked; }); syncMaster(); }));
        allCbs().forEach((cb) => cb.addEventListener('change', syncMaster));
        syncMaster();
        $('m-save-perms').addEventListener('click', async () => { const next = {}; document.querySelectorAll('.m-perm-cb').forEach((cb) => { next[cb.getAttribute('data-pk')] = cb.checked; }); try { await api('/api/v1/staff/' + encodeURIComponent(sid), { method: 'PATCH', body: JSON.stringify({ permissions: next }) }); closeModal(); toast('تم حفظ الصلاحيات ✓'); await erp.reloadConsole(); } catch (err) { toast(err.message, true); } });
      } catch (err) { toast(err.message, true); }
    });
    async function loadFilteredAudit() { const box = $('list-audit'); if (!box) return; const qs = new URLSearchParams({ limit: '50' }); if ($('au-q') && $('au-q').value.trim()) qs.set('q', $('au-q').value.trim()); if ($('au-action') && $('au-action').value) qs.set('action', $('au-action').value); if ($('au-from') && $('au-from').value) qs.set('from', $('au-from').value); if ($('au-to') && $('au-to').value) qs.set('to', $('au-to').value); try { const d = await api('/api/v1/audit?' + qs.toString()); box.innerHTML = (d.logs || []).map((l) => '<div class="row-item"><b>' + esc((window.AtArLabel||((v)=>v))(l.action)) + '</b> — ' + esc(l.summary) + '<div class="muted">' + esc(l.actor_name || '') + ' · ' + esc((window.AtBranchLabel||((v)=>v))(l.branch_id || 'ALL')) + ' · ' + esc(String(l.created_at || '').slice(0, 19).replace('T', ' ')) + '</div></div>').join('') || '<p class="muted">لا توجد سجلات.</p>'; } catch (e) {} }
    if ($('btn-au-filter')) $('btn-au-filter').addEventListener('click', loadFilteredAudit);
    if ($('btn-au-csv')) $('btn-au-csv').addEventListener('click', () => { const qs = new URLSearchParams(); if ($('au-q') && $('au-q').value.trim()) qs.set('q', $('au-q').value.trim()); if ($('au-action') && $('au-action').value) qs.set('action', $('au-action').value); if ($('au-from') && $('au-from').value) qs.set('from', $('au-from').value); if ($('au-to') && $('au-to').value) qs.set('to', $('au-to').value); downloadAuthFile('/api/v1/audit/export?' + qs.toString(), 'audit-log.csv'); });
    async function checkUpdates(manual) { if (window.AndroidUpdate && window.AndroidUpdate.checkForUpdates && manual) return window.AndroidUpdate.checkForUpdates(); try { const h = await fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()); if (h && h.version && h.version !== CLIENT_VER) { const b = $('update-banner'); if (b) b.classList.remove('hidden'); if (manual) toast('يتوفر إصدار أحدث: v' + h.version); } else if (manual) toast('أنت على أحدث إصدار (v' + CLIENT_VER + ') ✓'); } catch (e) { if (manual) toast('تعذّر التحقق الآن', true); } }
    if ($('btn-check-upd')) $('btn-check-upd').addEventListener('click', () => checkUpdates(true));
    if ($('btn-apply-upd')) $('btn-apply-upd').addEventListener('click', async () => { try { if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) { const r = await navigator.serviceWorker.getRegistration(); if (r && r.waiting) r.waiting.postMessage({ type: 'SKIP_WAITING' }); } } catch (e) {} window.location.reload(); });
    async function refreshAll() { const sel = $('wa-branch'); if (sel && !sel.options.length) sel.innerHTML = (erp.getBranches() || []).map((b) => '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>').join(''); await Promise.all([loadAlertsBadge(), loadBackups(), loadProfitReport(lastProfitGran), loadWaLog()]); checkUpdates(false).catch(() => {}); }
    window.AtV68 = { refreshAll, loadAlertsBadge, loadBackups, loadProfitReport, loadWaLog, checkUpdates };
  });
})();
