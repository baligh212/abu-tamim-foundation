(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  function waitBridge(cb) { if (window.AtErp) return cb(window.AtErp); setTimeout(() => waitBridge(cb), 50); }
  waitBridge((erp) => {
    const { api, toast, esc, openModule } = erp;
    const userKey = () => { const u = erp.getUser && erp.getUser(); return u ? String(u.id || u.username || 'user') : 'guest'; };
    const store = {
      get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
      set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
      del(k) { try { localStorage.removeItem(k); } catch (e) {} },
    };
    function openAt(module, subtab) {
      openModule(module, true);
      if (subtab) setTimeout(() => { const b = document.querySelector('#mod-' + module + ' .subtab[data-subtab="' + subtab + '"]'); if (b) b.click(); }, 30);
    }

    /* ---------- 3) Favorites + recent shortcuts ---------- */
    const favKey = () => 'at_fav_' + userKey();
    const recentKey = () => 'at_recent_' + userKey();
    function tileInfo(mod) {
      const t = document.querySelector('.app-tile[data-open="' + mod + '"]');
      if (!t) return null;
      const title = t.querySelector('.tile-title');
      return { mod, title: title ? title.textContent.trim() : mod };
    }
    function renderFavStrip() {
      const strip = $('fav-strip'); if (!strip) return;
      const favs = store.get(favKey(), []); const recent = store.get(recentKey(), []).filter((m) => !favs.includes(m));
      const chip = (mod, star) => { const i = tileInfo(mod); return i ? '<button type="button" class="fav-chip" data-fav-open="' + esc(mod) + '">' + star + ' ' + esc(i.title) + '</button>' : ''; };
      const html = favs.map((m) => chip(m, '⭐')).join('') + recent.slice(0, 4).map((m) => chip(m, '🕘')).join('');
      strip.innerHTML = html ? '<span class="fav-label">اختصاراتي:</span>' + html : '';
      strip.classList.toggle('hidden', !html);
      document.querySelectorAll('.app-tile[data-open]').forEach((t) => {
        const pin = t.querySelector('.tile-pin');
        if (pin) { const on = favs.includes(t.getAttribute('data-open')); pin.textContent = on ? '⭐' : '☆'; pin.classList.toggle('on', on); }
      });
    }
    document.querySelectorAll('.app-tile[data-open]').forEach((t) => {
      const pin = document.createElement('span');
      pin.className = 'tile-pin'; pin.setAttribute('role', 'button'); pin.title = 'تثبيت في المفضلة'; pin.textContent = '☆';
      t.appendChild(pin);
    });
    document.addEventListener('click', (e) => {
      const pin = e.target.closest('.tile-pin');
      if (pin) {
        e.preventDefault(); e.stopPropagation();
        const mod = pin.closest('.app-tile').getAttribute('data-open');
        let favs = store.get(favKey(), []);
        favs = favs.includes(mod) ? favs.filter((m) => m !== mod) : [mod, ...favs].slice(0, 8);
        store.set(favKey(), favs); renderFavStrip();
        toast(favs.includes(mod) ? 'ثُبّت في المفضلة ⭐' : 'أُزيل من المفضلة');
        return;
      }
      const chip = e.target.closest('[data-fav-open]');
      if (chip) { openAt(chip.getAttribute('data-fav-open')); return; }
      const tile = e.target.closest('.app-tile[data-open]');
      if (tile) {
        const mod = tile.getAttribute('data-open');
        const recent = [mod, ...store.get(recentKey(), []).filter((m) => m !== mod)].slice(0, 6);
        store.set(recentKey(), recent); setTimeout(renderFavStrip, 60);
      }
    }, true);

    /* ---------- 4) Autosave drafts (sale / repair / purchase) ---------- */
    const DRAFT_FORMS = { 'form-pos-sale': 'مسودة بيع', 'form-repair': 'مسودة صيانة', 'form-purchase': 'مسودة شراء' };
    const draftKey = (formId) => 'at_draft_' + userKey() + '_' + formId;
    function formFields(form) { return [...form.querySelectorAll('input[id],select[id],textarea[id]')].filter((f) => f.type !== 'password' && f.type !== 'file'); }
    function saveDraft(form) {
      const data = {}; let any = false;
      formFields(form).forEach((f) => { const v = f.type === 'checkbox' ? f.checked : f.value; data[f.id] = v; if (v && v !== '0' && v !== '1') any = true; });
      if (any) store.set(draftKey(form.id), { at: new Date().toISOString(), data });
    }
    function restoreDraft(form) {
      const d = store.get(draftKey(form.id), null); if (!d || !d.data) return false;
      let filled = 0;
      formFields(form).forEach((f) => {
        if (!(f.id in d.data)) return;
        if (f.type === 'checkbox') f.checked = Boolean(d.data[f.id]);
        else if (d.data[f.id] !== '' && d.data[f.id] != null) { f.value = d.data[f.id]; if (f.value === String(d.data[f.id])) filled++; }
        f.dispatchEvent(new Event('change', { bubbles: true }));
      });
      if (filled && !form.dataset.draftBanner) {
        form.dataset.draftBanner = '1';
        const bar = document.createElement('div'); bar.className = 'draft-bar';
        bar.innerHTML = '📝 استُعيدت ' + esc(DRAFT_FORMS[form.id]) + ' محفوظة تلقائياً <button type="button" class="btn-print">مسح المسودة</button>';
        bar.querySelector('button').addEventListener('click', () => { store.del(draftKey(form.id)); form.reset(); bar.remove(); delete form.dataset.draftBanner; toast('مُسحت المسودة'); });
        form.parentNode.insertBefore(bar, form);
      }
      return filled > 0;
    }
    Object.keys(DRAFT_FORMS).forEach((formId) => {
      const form = $(formId); if (!form) return;
      let timer = null;
      form.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => saveDraft(form), 400); });
      form.addEventListener('change', () => saveDraft(form));
      form.addEventListener('submit', () => {
        setTimeout(() => { const t = $('toast'); if (t && !t.classList.contains('err') && !t.classList.contains('hidden')) store.del(draftKey(formId)); }, 1800);
      });
    });
    function restoreAllDrafts() { Object.keys(DRAFT_FORMS).forEach((id) => { const f = $(id); if (f) restoreDraft(f); }); }
    document.addEventListener('erp:module-open', () => setTimeout(restoreAllDrafts, 350));

    /* ---------- 1) Unified search ---------- */
    const searchForm = $('form-st-search');
    if (searchForm) searchForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const out = $('st-search-out'); out.innerHTML = '<p class="muted">جارٍ البحث…</p>';
      try {
        const d = await api('/api/v1/staff-tools/search?q=' + encodeURIComponent($('st-q').value.trim()));
        out.innerHTML = d.results.length ? d.results.map((r, i) =>
          '<div class="row-item st-result" data-idx="' + i + '" role="button" tabindex="0"><span class="pill">' + esc(r.type_label) + '</span> <b>' + esc(r.title) + '</b><div class="muted">' + esc(r.subtitle || '') + '</div>'
          + (r.phone ? '<div class="row-actions"><a class="btn-print" target="_blank" rel="noopener" href="https://wa.me/' + esc(String(r.phone).replace(/\D/g, '').replace(/^0/, '967')) + '">💚 واتساب</a></div>' : '') + '</div>').join('')
          : '<p class="muted">لا نتائج. جرّب الاسم أو الهاتف أو رقم البطاقة.</p>';
        out.querySelectorAll('.st-result').forEach((el) => el.addEventListener('click', (ev) => {
          if (ev.target.closest('a')) return;
          const r = d.results[Number(el.getAttribute('data-idx'))];
          openAt(r.module, r.subtab);
          setTimeout(() => {
            if (r.type === 'imei' && $('imei-q')) { $('imei-q').value = r.imei; const f = $('form-imei-lookup'); if (f) f.dispatchEvent(new Event('submit', { cancelable: true })); }
            if (r.type === 'warranty' && $('wr-q')) { $('wr-q').value = r.title.split(' — ')[0]; const f = $('form-warranty-verify'); if (f) f.dispatchEvent(new Event('submit', { cancelable: true })); }
          }, 250);
        }));
      } catch (err) { out.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
    });

    /* ---------- 2) My day ---------- */
    async function loadMyDay() {
      const out = $('st-day-out'); if (!out) return;
      out.innerHTML = '<p class="muted">جارٍ التحميل…</p>';
      try {
        const d = await api('/api/v1/staff-tools/my-day');
        out.innerHTML = '<p class="muted">' + esc(d.user_name) + ' · ' + esc(d.date) + ' · إجمالي المهام: <b>' + d.total + '</b></p>'
          + (d.sections.length ? d.sections.map((s) =>
            '<div class="card st-section"><h4>' + esc(s.icon) + ' ' + esc(s.title) + ' <span class="pill">' + s.count + '</span> <button type="button" class="btn-print" data-day-open="' + esc(s.module) + '|' + esc(s.subtab) + '">فتح القسم</button></h4>'
            + (s.items.length ? s.items.map((it) => '<div class="row-item"><b>' + esc(it.title) + '</b><div class="muted">' + esc(it.subtitle || '') + '</div>'
              + (it.phone ? '<div class="row-actions"><a class="btn-print" target="_blank" rel="noopener" href="https://wa.me/' + esc(String(it.phone).replace(/\D/g, '').replace(/^0/, '967')) + '">💚 واتساب العميل</a></div>' : '') + '</div>').join('') : '<p class="muted">لا شيء اليوم ✓</p>') + '</div>').join('')
            : '<p class="muted">لا أقسام متاحة لصلاحياتك.</p>');
        out.querySelectorAll('[data-day-open]').forEach((b) => b.addEventListener('click', () => { const [m, s] = b.getAttribute('data-day-open').split('|'); openAt(m, s); }));
      } catch (err) { out.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
    }
    if ($('btn-st-day')) $('btn-st-day').addEventListener('click', loadMyDay);

    /* ---------- 6) Quick price ---------- */
    const priceForm = $('form-st-price');
    if (priceForm) priceForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const out = $('st-price-out'); out.innerHTML = '<p class="muted">جارٍ البحث…</p>';
      try {
        const d = await api('/api/v1/staff-tools/quick-price?q=' + encodeURIComponent($('st-price-q').value.trim()));
        out.innerHTML = d.items.length ? d.items.map((it) =>
          '<div class="row-item"><b>' + esc(it.name) + '</b> <span class="pill">' + esc(it.sku) + '</span>'
          + '<div class="st-price-big">' + esc(it.retail_price) + ' ' + esc(it.price_currency) + (it.warranty_days ? ' · ضمان ' + it.warranty_days + ' يوم' : '') + '</div>'
          + (it.prices_all ? '<div class="muted">💱 ' + it.prices_all.map((x) => '<b>' + esc(x.amount) + ' ' + esc(x.currency) + '</b>' + (x.explicit ? '' : ' (تحويل)')).join(' · ') + '</div>' : '')
          + '<div class="muted">' + (it.branches.length ? it.branches.map((b) => esc(b.branch_name) + ': <b>' + b.qty + '</b>').join(' · ') : 'لا رصيد مسجل') + '</div>'
          + '<div class="row-actions"><a class="btn-print" target="_blank" rel="noopener" href="' + esc(it.whatsapp_url) + '">💚 إرسال السعر واتساب</a></div></div>').join('')
          : '<p class="muted">لا صنف مطابق.</p>';
      } catch (err) { out.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
    });

    const convForm = $('form-st-convert');
    if (convForm) convForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const d = await api('/api/v1/staff-tools/convert?amount=' + encodeURIComponent($('st-conv-amt').value) + '&from=' + $('st-conv-from').value + '&to=' + $('st-conv-to').value);
        $('st-conv-out').innerHTML = '<div class="row-item"><b>' + esc(d.amount) + ' ' + esc(d.from) + ' = ' + esc(d.result) + ' ' + esc(d.to) + '</b><div class="muted">'
          + d.all.map((x) => esc(x.amount) + ' ' + esc(x.currency)).join(' · ') + ' · سعر الصرف: 1 USD = ' + esc(d.rates.usdToSar) + ' SAR · 1 SAR = ' + esc(d.rates.sarToYer) + ' YER</div></div>';
      } catch (err) { toast(err.message, true); }
    });

    /* ---------- 5) Repair templates ---------- */
    async function loadTemplates() {
      const out = $('st-tpl-out'); if (!out) return;
      try {
        const d = await api('/api/v1/staff-tools/repair-templates');
        out.innerHTML = d.templates.length ? '<div class="tpl-grid">' + d.templates.map((t, i) =>
          '<button type="button" class="tpl-card" data-tpl="' + i + '"><b>🔧 ' + esc(t.name) + '</b><span>' + esc(t.reported_issue || '') + '</span>'
          + '<span class="muted">' + (Number(t.default_price) ? esc(t.default_price) + ' ' + esc(t.currency) : 'السعر يحدده الفرع') + (Number(t.estimated_hours) ? ' · ' + esc(t.estimated_hours) + ' ساعة' : '') + '</span></button>').join('') + '</div>'
          : '<p class="muted">لا قوالب بعد.</p>';
        out.querySelectorAll('[data-tpl]').forEach((b) => b.addEventListener('click', () => {
          const t = d.templates[Number(b.getAttribute('data-tpl'))];
          openAt('repairs', 'rp-new');
          setTimeout(() => {
            if ($('rp-stype')) $('rp-stype').value = t.service_type;
            if ($('rp-issue')) $('rp-issue').value = t.name + (t.reported_issue ? ' — ' + t.reported_issue : '')
              + (Number(t.default_price) ? ' (سعر مبدئي ' + t.default_price + ' ' + t.currency + ')' : '')
              + (Number(t.estimated_hours) ? ' (مدة متوقعة ' + t.estimated_hours + ' ساعة)' : '')
              + (t.diagnosis_notes ? ' — ' + t.diagnosis_notes : '');
            const f = $('form-repair'); if (f) saveDraft(f);
            toast('طُبّق قالب: ' + t.name + ' ✓ أكمل بيانات العميل');
          }, 250);
        }));
      } catch (err) { out.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
    }
    const tplForm = $('form-st-tpl');
    if (tplForm) tplForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/v1/staff-tools/repair-templates', { method: 'POST', body: JSON.stringify({ name: $('st-tpl-name').value, reported_issue: $('st-tpl-issue').value, default_price: Number($('st-tpl-price').value) || 0, estimated_hours: Number($('st-tpl-hours').value) || 0, currency: $('st-tpl-cur') ? $('st-tpl-cur').value : 'SAR' }) });
        tplForm.reset(); toast('أُضيف القالب ✓'); loadTemplates();
      } catch (err) { toast(err.message, true); }
    });

    /* ---------- 7) Shift handover summary ---------- */
    let handoverText = '';
    async function loadHandover() {
      const out = $('st-hand-out'); if (!out) return;
      out.innerHTML = '<p class="muted">جارٍ التجهيز…</p>';
      try {
        const d = await api('/api/v1/staff-tools/shift-handover');
        const notes = ($('st-hand-notes') && $('st-hand-notes').value.trim()) || '';
        handoverText = d.summary_text + (notes ? '\nملاحظات: ' + notes : '');
        if ($('st-hand-wa')) $('st-hand-wa').href = 'https://wa.me/?text=' + encodeURIComponent(handoverText);
        out.innerHTML = '<pre class="ai-pre">' + esc(handoverText) + '</pre>'
          + (d.payments.length ? '<div class="row-item"><b>المدفوعات:</b> ' + d.payments.map((p) => esc((window.AtArLabel||((v)=>v))(p.payment_method)) + ' ' + esc(p.amount) + ' ' + esc(p.currency)).join(' · ') + '</div>' : '');
      } catch (err) { out.innerHTML = '<p class="muted">' + esc(err.message) + '</p>'; }
    }
    if ($('btn-st-hand')) $('btn-st-hand').addEventListener('click', loadHandover);
    if ($('btn-st-hand-copy')) $('btn-st-hand-copy').addEventListener('click', async () => {
      if (!handoverText) await loadHandover();
      try { await navigator.clipboard.writeText(handoverText); toast('نُسخ ملخص التسليم ✓'); } catch (e) { toast('تعذّر النسخ — حدّد النص يدوياً', true); }
    });

    /* Load pane data when opened; init favorites/drafts once user known */
    document.addEventListener('erp:module-open', (e) => {
      if (e.detail && e.detail.modId === 'stafftools') { loadMyDay(); loadTemplates(); loadHandover(); }
    });
    let lastUser = '';
    setInterval(() => {
      const u = userKey();
      if (u !== 'guest' && u !== lastUser) { lastUser = u; renderFavStrip(); setTimeout(restoreAllDrafts, 600); }
    }, 800);
    window.AtV610 = { loadMyDay, loadTemplates, loadHandover, renderFavStrip };
  });
})();
