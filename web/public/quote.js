(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const token = (pathParts[0] === 'quote' && pathParts[1]) ? pathParts[1] : (new URLSearchParams(window.location.search).get('token') || '');

  function toast(msg, isErr) {
    const el = $('qt-toast'); if (!el) return;
    el.textContent = msg; el.classList.toggle('err', Boolean(isErr)); el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 5000);
  }

  async function load() {
    if (!token) { $('qt-sub').textContent = 'رابط التسعيرة غير مكتمل.'; return; }
    try {
      const r = await fetch('/api/v1/repairs/public/quote/' + encodeURIComponent(token));
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'تعذّر تحميل التسعيرة');
      const q = d.quote;
      $('qt-sub').textContent = (q.branch_name || 'أبوتميم') + ' — تذكرة ' + q.ticket_no;
      $('qt-details').innerHTML =
        '<div class="row-item"><b>العميل:</b> ' + esc(q.customer_name) + ' · <b>الجهاز:</b> ' + esc((q.device_brand || '') + ' ' + (q.device_model || '')) + '</div>' +
        '<div class="row-item"><b>رقم التسعيرة:</b> ' + esc(q.quote_no) + ' · <b>الحالة:</b> <span class="pill' + (q.status === 'approved' ? ' ok' : (q.status === 'rejected' ? ' err' : ' warn')) + '">' + esc(q.status) + '</span></div>' +
        '<div class="row-item">أجرة العمل: <b>' + q.labor_fee + '</b> · قطع الغيار: <b>' + q.parts_estimate + '</b><div class="mt-12">الإجمالي: <b>' + q.total_amount + ' ' + esc(q.currency) + '</b></div></div>' +
        (q.summary_notes ? '<div class="row-item"><b>تفاصيل الفحص:</b> ' + esc(q.summary_notes) + '</div>' : '') +
        (q.valid_until ? '<div class="muted">صلاحية التسعيرة حتى: ' + esc(q.valid_until) + '</div>' : '');
      $('qt-form').classList.toggle('hidden', q.status !== 'pending');
    } catch (err) {
      $('qt-sub').textContent = err.message;
      toast(err.message, true);
    }
  }

  async function submitDecision(decision) {
    try {
      const r = await fetch('/api/v1/repairs/public/quote/' + encodeURIComponent(token) + '/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, customer_note: $('qt-note').value.trim() }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'تعذّر حفظ الرد');
      toast(decision === 'approved' ? 'تم تسجيل موافقتك وسيبدأ الفني العمل فوراً ✓' : 'تم تسجيل رفض التسعيرة ✓');
      await load();
    } catch (err) { toast(err.message, true); }
  }

  $('btn-qt-approve').addEventListener('click', () => submitDecision('approved'));
  $('btn-qt-reject').addEventListener('click', () => submitDecision('rejected'));
  load();
})();
