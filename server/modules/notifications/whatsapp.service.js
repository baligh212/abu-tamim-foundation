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
async function sendWhatsAppNotification({ branchId, body, actor }) {
  const b = body || {};
  const templateType = VALID_TEMPLATES.includes(String(b.template_type || 'custom')) ? String(b.template_type || 'custom') : 'custom';
  const intlPhone = normalizeYemenPhone(b.recipient_phone || b.phone);
  if (!intlPhone) throw httpError(400, 'أدخل رقم هاتف واتساب صالح للعميل');
  const branch = await db.get('SELECT name FROM branches WHERE id=?', [branchId]);
  const msgText = String(b.message_text || renderTemplate(templateType, { ...(b.context || {}), customer_name: b.recipient_name, branch_name: branch ? branch.name : '' })).trim().slice(0, 1500);
  if (!msgText) throw httpError(400, 'نص رسالة واتساب فارغ');
  const waUrl = buildWaLink(intlPhone, msgText);
  const cloud = b.auto_send !== false ? await tryMetaCloudApiSend(intlPhone, msgText) : { mode: 'wa_link', status: 'queued', providerId: '', error: '' };
  const id = uid(), notifNo = genCode('WA'), t = nowIso();
  await db.run(
    `INSERT INTO whatsapp_notifications (
      id,notif_no,branch_id,customer_id,recipient_name,recipient_phone,template_type,entity_type,entity_id,
      message_text,whatsapp_url,delivery_mode,status,provider_message_id,error_text,sent_by,sent_by_name,created_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, notifNo, branchId, b.customer_id || null, String(b.recipient_name || '').slice(0, 120), intlPhone, templateType, String(b.entity_type || '').slice(0, 40), String(b.entity_id || '').slice(0, 80), msgText, waUrl, cloud.mode, cloud.status, cloud.providerId, cloud.error.slice(0, 300), actor ? actor.id : 'system', actor ? actor.name : 'system', t]
  );
  return db.get('SELECT * FROM whatsapp_notifications WHERE id=?', [id]);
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
module.exports = { normalizeYemenPhone, buildWaLink, renderTemplate, sendWhatsAppNotification, sendWhatsAppBulk, VALID_TEMPLATES, verifyMetaSignature };
