'use strict';
const crypto = require('node:crypto');
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { httpError } = require('../../shared/http');
const { genCode } = require('../pos/pos.service');

function normalizeYemenPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00967')) return '967' + digits.slice(5);
  if (digits.startsWith('967') && digits.length >= 12) return digits.slice(0, 12);
  if (digits.startsWith('0') && digits.length === 10) return '967' + digits.slice(1);
  if (digits.length === 9 && /^(70|71|73|77|78)/.test(digits)) return '967' + digits;
  return digits.length >= 9 ? digits : '';
}
function buildWaLink(phone, message) {
  const intl = normalizeYemenPhone(phone);
  return intl ? `https://wa.me/${intl}?text=${encodeURIComponent(String(message || ''))}` : '';
}
function renderTemplate(templateType, ctx = {}) {
  const name = ctx.customer_name || 'عميلنا العزيز';
  const branch = ctx.branch_name || 'أبوتميم للهواتف الذكية — عدن';
  switch (templateType) {
    case 'sale_receipt': return `مرحباً ${name}،\nشكراً لتعاملكم مع ${branch}.\nفاتورة رقم: ${ctx.ref_no || '-'}\nالإجمالي: ${ctx.amount || 0} ${ctx.currency || 'SAR'}${ctx.warranty_no ? `\nرقم الضمان: ${ctx.warranty_no}` : ''}`;
    case 'repair_ready': return `مرحباً ${name}،\nجهازكم (${ctx.device || '-'}) تذكرة (${ctx.ref_no || '-'}) جاهز للاستلام في ${branch}.\nالمتبقي: ${ctx.amount || 0} ${ctx.currency || 'SAR'}.`;
    case 'repair_quote': return `مرحباً ${name}،\nتسعيرة صيانة (${ctx.device || '-'}) رقم ${ctx.ref_no || '-'}: ${ctx.amount || 0} ${ctx.currency || 'SAR'}.\n${ctx.link ? `للموافقة: ${ctx.link}` : 'رد بـ موافق للبدء.'}`;
    case 'installment_reminder': return `مرحباً ${name}،\nتذكير بقسط (${ctx.ref_no || '-'}) بقيمة ${ctx.amount || 0} ${ctx.currency || 'SAR'} المستحق بتاريخ ${ctx.due_date || '-'} لدى ${branch}.`;
    case 'debt_reminder': return `مرحباً ${name}،\nتذكير ودي بالرصيد المتبقي (${ctx.ref_no || '-'}): ${ctx.amount || 0} ${ctx.currency || 'SAR'} لدى ${branch}.`;
    case 'warranty_info': return `مرحباً ${name}،\nشهادة ضمان ${ctx.ref_no || '-'} صالحة حتى ${ctx.end_date || '-'} — ${branch}.`;
    default: return String(ctx.message || '').trim();
  }
}
async function tryMetaCloudApiSend(intlPhone, text) {
  const token = String(process.env.WHATSAPP_TOKEN || '').trim();
  const phoneId = String(process.env.WHATSAPP_PHONE_ID || '').trim();
  if (!token || !phoneId) return { mode: 'wa_link', status: 'queued', providerId: '', error: '' };
  try {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 9000);
    const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: intlPhone, type: 'text', text: { body: text } }),
    });
    clearTimeout(t);
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.messages && d.messages[0]) return { mode: 'cloud_api', status: 'sent', providerId: String(d.messages[0].id || ''), error: '' };
    return { mode: 'cloud_api', status: 'failed', providerId: '', error: (d.error && d.error.message) || ('HTTP ' + r.status) };
  } catch (e) { return { mode: 'cloud_api', status: 'failed', providerId: '', error: String(e.message || 'network_error') }; }
}
const VALID_TEMPLATES = ['sale_receipt', 'repair_ready', 'repair_quote', 'installment_reminder', 'debt_reminder', 'warranty_info', 'custom'];
const TEMPLATE_CATALOG = [
  { id: 'sale_receipt', label: 'إيصال بيع', variables: ['customer_name','ref_no','amount','currency','warranty_no'] },
  { id: 'repair_ready', label: 'الجهاز جاهز للاستلام', variables: ['customer_name','device','ref_no','amount','currency'] },
  { id: 'repair_quote', label: 'تسعيرة صيانة', variables: ['customer_name','device','ref_no','amount','currency','link'] },
  { id: 'installment_reminder', label: 'تذكير قسط', variables: ['customer_name','ref_no','amount','currency','due_date'] },
  { id: 'debt_reminder', label: 'تذكير رصيد', variables: ['customer_name','ref_no','amount','currency'] },
  { id: 'warranty_info', label: 'معلومات الضمان', variables: ['customer_name','ref_no','end_date'] },
  { id: 'custom', label: 'رسالة مخصصة ({name} لاسم العميل)', variables: ['name'] },
];
function parseScheduledAt(v) {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw httpError(400, 'موعد جدولة واتساب غير صالح');
  return d.toISOString();
}
function personalize(text, name) { return String(text || '').replaceAll('{name}', name || 'عميلنا العزيز').replaceAll('{customer_name}', name || 'عميلنا العزيز'); }

async function sendWhatsAppNotification({ branchId, body, actor }) {
  const b = body || {};
  const templateType = VALID_TEMPLATES.includes(String(b.template_type || 'custom')) ? String(b.template_type || 'custom') : 'custom';
  let customer = null;
  if (b.customer_id) {
    customer = await db.get('SELECT id,branch_id,name,phone,whatsapp,active,whatsapp_opt_in FROM customers WHERE id=?', [b.customer_id]);
    if (!customer) throw httpError(404, 'العميل غير موجود');
    if (customer.branch_id !== branchId) throw httpError(403, 'العميل يتبع فرعاً آخر');
    if (!Number(customer.active)) throw httpError(400, 'العميل غير نشط');
    if (customer.whatsapp_opt_in !== undefined && !Number(customer.whatsapp_opt_in)) throw httpError(400, 'العميل أوقف إشعارات واتساب');
  }
  const recipientName = String(b.recipient_name || (customer && customer.name) || '').slice(0, 120);
  const intlPhone = normalizeYemenPhone(b.recipient_phone || b.phone || (customer && (customer.whatsapp || customer.phone)));
  if (!intlPhone) throw httpError(400, 'أدخل رقم هاتف واتساب صالح للعميل');
  const dedupeKey = String(b.dedupe_key || '').trim().slice(0, 180);
  if (dedupeKey) {
    const existing = await db.get('SELECT * FROM whatsapp_notifications WHERE dedupe_key=?', [dedupeKey]);
    if (existing) return { ...existing, deduplicated: true };
  }
  const branch = await db.get('SELECT name FROM branches WHERE id=?', [branchId]);
  const rawText = String(b.message_text || renderTemplate(templateType, { ...(b.context || {}), customer_name: recipientName, branch_name: branch ? branch.name : '' })).trim();
  const msgText = personalize(rawText, recipientName).slice(0, 1500);
  if (!msgText) throw httpError(400, 'نص رسالة واتساب فارغ');
  const scheduledAt = parseScheduledAt(b.scheduled_at);
  const isFuture = scheduledAt && new Date(scheduledAt).getTime() > Date.now() + 1000;
  const waUrl = buildWaLink(intlPhone, msgText);
  const cloud = (!isFuture && b.auto_send !== false) ? await tryMetaCloudApiSend(intlPhone, msgText)
    : { mode: 'wa_link', status: 'queued', providerId: '', error: '' };
  const id = uid(), notifNo = genCode('WA'), t = nowIso();
  try {
    await db.run(
      `INSERT INTO whatsapp_notifications (
        id,notif_no,branch_id,customer_id,recipient_name,recipient_phone,template_type,entity_type,entity_id,
        message_text,whatsapp_url,delivery_mode,status,provider_message_id,error_text,sent_by,sent_by_name,created_at,
        scheduled_at,sent_at,attempts,dedupe_key,campaign_key
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, notifNo, branchId, b.customer_id || null, recipientName, intlPhone, templateType, String(b.entity_type || '').slice(0, 40), String(b.entity_id || '').slice(0, 80), msgText, waUrl, cloud.mode, cloud.status, cloud.providerId, cloud.error.slice(0, 300), actor ? actor.id : 'system', actor ? actor.name : 'system', t,
       scheduledAt, cloud.status === 'sent' ? t : '', cloud.mode === 'cloud_api' ? 1 : 0, dedupeKey, String(b.campaign_key || '').slice(0, 120)]
    );
  } catch (e) {
    if (dedupeKey && /unique|duplicate/i.test(String(e.message || ''))) {
      const existing = await db.get('SELECT * FROM whatsapp_notifications WHERE dedupe_key=?', [dedupeKey]);
      if (existing) return { ...existing, deduplicated: true };
    }
    throw e;
  }
  return db.get('SELECT * FROM whatsapp_notifications WHERE id=?', [id]);
}
async function dispatchDueWhatsAppNotifications({ branchId = '', limit = 50 } = {}) {
  const lim = Math.max(1, Math.min(100, Number(limit) || 50));
  const conds = ["status IN ('queued','failed')", "(scheduled_at='' OR scheduled_at<=?)", 'attempts<5'];
  const params = [nowIso()];
  if (branchId) { conds.push('branch_id=?'); params.push(branchId); }
  const rows = await db.all(`SELECT * FROM whatsapp_notifications WHERE ${conds.join(' AND ')} ORDER BY COALESCE(NULLIF(scheduled_at,''),created_at) ASC LIMIT ${lim}`, params);
  let sent = 0, failed = 0, queuedLinks = 0;
  for (const n of rows) {
    const cloud = await tryMetaCloudApiSend(n.recipient_phone, n.message_text);
    const t = nowIso();
    if (cloud.mode === 'wa_link') { queuedLinks++; continue; }
    await db.run('UPDATE whatsapp_notifications SET delivery_mode=?,status=?,provider_message_id=?,error_text=?,attempts=attempts+1,sent_at=? WHERE id=?',
      [cloud.mode, cloud.status, cloud.providerId, cloud.error.slice(0, 300), cloud.status === 'sent' ? t : (n.sent_at || ''), n.id]);
    if (cloud.status === 'sent') sent++; else failed++;
  }
  return { checked: rows.length, sent, failed, queued_links: queuedLinks, cloud_api_configured: Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID) };
}
async function retryWhatsAppNotification({ branchId, id }) {
  const n = await db.get('SELECT * FROM whatsapp_notifications WHERE id=?', [id]);
  if (!n) throw httpError(404, 'الإشعار غير موجود');
  if (branchId && n.branch_id !== branchId) throw httpError(403, 'الإشعار يتبع فرعاً آخر');
  if (n.status === 'sent') return n;
  const cloud = await tryMetaCloudApiSend(n.recipient_phone, n.message_text);
  if (cloud.mode === 'wa_link') return { ...n, status: 'queued', delivery_mode: 'wa_link' };
  const t = nowIso();
  // v6.10.6: exponential-ish backoff on failure (5,10,20,40,60 min).
  const backoffMin = Math.min(60, 5 * Math.pow(2, Math.min(4, Number(n.attempts) || 0)));
  const nextAt = cloud.status === 'sent' ? '' : new Date(Date.now() + backoffMin * 60000).toISOString();
  await db.run('UPDATE whatsapp_notifications SET delivery_mode=?,status=?,provider_message_id=?,error_text=?,attempts=attempts+1,sent_at=?,scheduled_at=? WHERE id=?',
    [cloud.mode, cloud.status, cloud.providerId, cloud.error.slice(0, 300), cloud.status === 'sent' ? t : (n.sent_at || ''), nextAt, id]);
  return db.get('SELECT * FROM whatsapp_notifications WHERE id=?', [id]);
}
async function sendWhatsAppToCustomers({ branchId, body, actor }) {
  const b = body || {};
  const segment = ['all','debtors','overdue_installments','repair_ready'].includes(b.segment) ? b.segment : 'all';
  const limit = Math.max(1, Math.min(b.auto_send === true ? 50 : 200, Number(b.limit) || 100));
  let sql = `SELECT c.id,c.name,c.phone,c.whatsapp FROM customers c
    WHERE c.branch_id=? AND c.active=1 AND c.whatsapp_opt_in=1 AND (c.whatsapp<>'' OR c.phone<>'')`;
  const params = [branchId];
  if (segment === 'debtors') sql += ' AND c.balance_base>0';
  if (segment === 'overdue_installments') sql += ` AND EXISTS (SELECT 1 FROM installment_plans p JOIN installment_schedules s ON s.plan_id=p.id
    WHERE p.customer_id=c.id AND p.branch_id=c.branch_id AND p.status='active' AND s.status IN ('pending','partial','overdue') AND s.due_date<?)`, params.push(new Date(Date.now()+3*3600*1000).toISOString().slice(0,10));
  if (segment === 'repair_ready') sql += ` AND EXISTS (SELECT 1 FROM repair_tickets r WHERE r.customer_id=c.id AND r.branch_id=c.branch_id AND r.status='ready')`;
  if (b.search) { sql += ' AND (c.name LIKE ? OR c.phone LIKE ? OR c.whatsapp LIKE ?)'; const q='%'+String(b.search).trim()+'%'; params.push(q,q,q); }
  sql += ` ORDER BY c.name LIMIT ${limit}`;
  const customers = await db.all(sql, params);
  if (!customers.length) throw httpError(400, 'لا عملاء مطابقون لهذه الشريحة مع رقم واتساب وموافقة إشعارات');
  const campaignKey = String(b.campaign_key || ('camp-' + uid())).slice(0, 120);
  const results = [];
  for (const c of customers) {
    try {
      const n = await sendWhatsAppNotification({ branchId, actor, body: { ...b, customer_id: c.id, recipient_name: c.name,
        recipient_phone: c.whatsapp || c.phone, campaign_key: campaignKey,
        dedupe_key: b.dedupe_prefix ? `${String(b.dedupe_prefix).slice(0,100)}:${c.id}` : '',
        auto_send: b.auto_send === true } });
      results.push({ customer_id: c.id, name: c.name, phone: n.recipient_phone, status: n.status, notif_no: n.notif_no, whatsapp_url: n.whatsapp_url, deduplicated: Boolean(n.deduplicated) });
    } catch (e) { results.push({ customer_id: c.id, name: c.name, status: 'failed', error: e.message }); }
  }
  return { segment, campaign_key: campaignKey, total: customers.length,
    queued_or_sent: results.filter((x) => x.notif_no).length, scheduled_at: parseScheduledAt(b.scheduled_at), results };
}
// Verify Meta's X-Hub-Signature-256: "sha256=" + HMAC_SHA256(rawBody, appSecret).
// Constant-time compare; any malformed/missing input is a rejection.
function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  const secret = String(appSecret || '');
  if (!secret || !Buffer.isBuffer(rawBody) || !rawBody.length) return false;
  const m = /^sha256=([0-9a-fA-F]{64})$/.exec(String(signatureHeader || '').trim());
  if (!m) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const provided = Buffer.from(m[1], 'hex');
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

async function sendWhatsAppBulk({ branchId, body, actor }) {
  const b = body || {}, list = Array.isArray(b.recipients) ? b.recipients.slice(0, 50) : [];
  if (!list.length) throw httpError(400, 'أضف مستلماً واحداً على الأقل (الحد 50)');
  const seen = new Set(), results = [];
  for (const r of list) {
    const phone = normalizeYemenPhone(r && (r.recipient_phone || r.phone));
    if (!phone || seen.has(phone)) { results.push({ phone: phone || '', status: 'skipped_duplicate_or_invalid' }); continue; }
    seen.add(phone);
    try { const n = await sendWhatsAppNotification({ branchId, actor, body: { ...b, recipient_phone: phone, recipient_name: r.recipient_name || r.name || '', customer_id: r.customer_id || null, context: { ...(b.context || {}), ...(r.context || {}) }, auto_send: b.auto_send === true } }); results.push({ phone, status: n.status, notif_no: n.notif_no, whatsapp_url: n.whatsapp_url }); }
    catch (e) { results.push({ phone, status: 'failed', error: e.message }); }
  }
  return { total: list.length, queued_or_sent: results.filter((x) => x.notif_no).length, results };
}
let waTimer = null;
function startWhatsAppScheduler() {
  if (waTimer || !(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID)) return null;
  const tick = () => dispatchDueWhatsAppNotifications({ limit: 50 }).catch(() => {});
  waTimer = setInterval(tick, 5 * 60 * 1000);
  if (waTimer.unref) waTimer.unref();
  setTimeout(tick, 15000).unref?.();
  return waTimer;
}
module.exports = { startWhatsAppScheduler, normalizeYemenPhone, buildWaLink, renderTemplate, personalize, parseScheduledAt, sendWhatsAppNotification, sendWhatsAppBulk, sendWhatsAppToCustomers, dispatchDueWhatsAppNotifications, retryWhatsAppNotification, VALID_TEMPLATES, TEMPLATE_CATALOG, verifyMetaSignature };
