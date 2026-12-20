'use strict';
const crypto = require('node:crypto');
const db = require('../../db/client');
const { ABANDONMENT_DISPOSITIONS, CURRENCY_LABELS } = require('../../config/constants');
const { uid, nowIso, adenDateStr } = require('../../shared/crypto');
const { getCurrencyConfig, normCurrency, rateBetween } = require('../../shared/currency');
const { httpError } = require('../../shared/http');
const { normPhone, roundMoney } = require('../../shared/validators');
const { genCode } = require('../pos/pos.service');
const { logRepairStatus, recalcTicketTotals, getTicketDetails } = require('./repairs.service');

function formatWaPhone(raw) {
  const d = normPhone(raw);
  if (!d) return '';
  if (d.length === 9 && d.startsWith('7')) return '967' + d;
  return d;
}

function buildWhatsappUrl(phone, text) {
  const p = formatWaPhone(phone);
  const enc = encodeURIComponent(text);
  return p ? `https://wa.me/${p}?text=${enc}` : `https://wa.me/?text=${enc}`;
}

async function createRepairQuote({ ticketId, body, actor, publicBaseUrl = '' }) {
  const tk = await db.get(
    'SELECT rt.*, b.name AS branch_name FROM repair_tickets rt JOIN branches b ON b.id=rt.branch_id WHERE rt.id=?',
    [ticketId]
  );
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');
  if (['delivered', 'abandoned', 'cancelled'].includes(tk.status)) {
    throw httpError(400, 'لا يمكن إصدار تسعيرة لتذكرة مغلقة');
  }

  const b = body || {};
  const cfg = await getCurrencyConfig(db);
  const currency = normCurrency(b.currency || tk.currency || cfg.baseCurrency, cfg.baseCurrency);
  const fxRate = rateBetween(currency, cfg.baseCurrency, cfg.rates);

  const laborFee = roundMoney(Math.max(0, Number(b.labor_fee) || 0));
  const partsEst = roundMoney(Math.max(0, Number(b.parts_estimate) || 0));
  const totalAmount = roundMoney(laborFee + partsEst);
  if (totalAmount <= 0) throw httpError(400, 'يجب أن يكون إجمالي التسعيرة أكبر من صفر');
  const baseTotal = roundMoney(totalAmount * fxRate);

  const validDays = Math.max(1, Math.min(30, Math.trunc(Number(b.valid_days) || 3)));
  const validUntil = adenDateStr(validDays);
  const quoteId = uid();
  const quoteNo = genCode('QT');
  const approvalToken = crypto.randomBytes(16).toString('hex');
  const approvalCode = String(crypto.randomInt(100000, 999999));
  const summaryNotes = String(b.summary_notes || tk.diagnosis_notes || tk.reported_issue).trim().slice(0, 400);
  const curLabel = CURRENCY_LABELS[currency] || currency;
  const approvePath = `/api/v1/repairs/public/quote/${approvalToken}`;
  const approveLink = publicBaseUrl ? `${publicBaseUrl.replace(/\/$/, '')}${approvePath}` : approvePath;

  const waMsg = [
    `مرحباً ${tk.customer_name} 👋`,
    `من: ${tk.branch_name}`,
    `تسعيرة صيانة/برمجة للتذكرة رقم: ${tk.ticket_no}`,
    `الجهاز: ${tk.device_brand} ${tk.device_model}`.trim(),
    `التشخيص: ${summaryNotes}`,
    `أجرة العمل: ${laborFee} ${curLabel} | القطع التقديرية: ${partsEst} ${curLabel}`,
    `الإجمالي: ${totalAmount} ${curLabel} (${baseTotal} ${cfg.baseCurrency})`,
    `صلاحية التسعيرة حتى: ${validUntil}`,
    `كود الموافقة: ${approvalCode}`,
    `رابط التأكيد أو الرفض: ${approveLink}`,
    `يرجى الرد بكلمة (موافق) أو (رفض) أو فتح الرابط أعلاه.`,
  ].join('\n');

  const waUrl = buildWhatsappUrl(tk.customer_whatsapp || tk.customer_phone, waMsg);
  const t = nowIso();

  // Supersede older pending quotes
  await db.run("UPDATE repair_quotes SET status='superseded', updated_at=? WHERE ticket_id=? AND status='pending'", [t, tk.id]);

  await db.run(
    `INSERT INTO repair_quotes (
      id,quote_no,ticket_id,branch_id,approval_token,approval_code,currency,fx_rate_at_txn,base_currency,
      labor_fee,parts_estimate,total_amount,base_total_amount,summary_notes,whatsapp_message,whatsapp_url,
      status,response_channel,customer_note,valid_until,responded_at,created_by,created_at,updated_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending','','',?,'',?,?,?)`,
    [
      quoteId, quoteNo, tk.id, tk.branch_id, approvalToken, approvalCode, currency, fxRate, cfg.baseCurrency,
      laborFee, partsEst, totalAmount, baseTotal, summaryNotes, waMsg, waUrl, validUntil, actor.id, t, t,
    ]
  );

  if (tk.status !== 'awaiting_quote_approval') {
    await db.run("UPDATE repair_tickets SET status='awaiting_quote_approval', updated_at=? WHERE id=?", [t, tk.id]);
    await logRepairStatus({
      ticketId: tk.id, fromStatus: tk.status, toStatus: 'awaiting_quote_approval',
      note: `إصدار تسعيرة واتساب ${quoteNo} بقيمة ${totalAmount} ${currency} (${baseTotal} ${cfg.baseCurrency})`, actor,
    });
  }

  const quote = await db.get('SELECT * FROM repair_quotes WHERE id=?', [quoteId]);
  return { quote, ...(await getTicketDetails(tk.id)) };
}

async function getPublicQuoteByToken(token) {
  const row = await db.get(
    `SELECT q.id, q.quote_no, q.status, q.currency, q.labor_fee, q.parts_estimate, q.total_amount,
            q.base_currency, q.base_total_amount, q.summary_notes, q.valid_until, q.responded_at,
            rt.ticket_no, rt.device_brand, rt.device_model, rt.service_type, rt.customer_name,
            b.name AS branch_name, b.phones AS branch_phones, b.whatsapp AS branch_whatsapp
     FROM repair_quotes q
     JOIN repair_tickets rt ON rt.id=q.ticket_id
     JOIN branches b ON b.id=q.branch_id
     WHERE q.approval_token=?`,
    [String(token || '').trim()]
  );
  if (!row) return null;
  const expired = row.status === 'pending' && row.valid_until && row.valid_until < adenDateStr(0);
  return { ...row, effective_status: expired ? 'expired' : row.status };
}

async function respondToQuote({ quote, decision, channel = 'whatsapp_link', customerNote = '', actor = null }) {
  if (!quote) throw httpError(404, 'التسعيرة غير موجودة');
  if (quote.status !== 'pending') throw httpError(400, `تم الرد على هذه التسعيرة مسبقاً (الحالة: ${quote.status})`);
  if (quote.valid_until && quote.valid_until < adenDateStr(0)) {
    await db.run("UPDATE repair_quotes SET status='expired', updated_at=? WHERE id=?", [nowIso(), quote.id]);
    throw httpError(400, 'انتهت صلاحية هذه التسعيرة — يرجى طلب تسعيرة محدثة');
  }
  const cleanDecision = String(decision || '').trim().toLowerCase();
  if (!['approved', 'rejected'].includes(cleanDecision)) throw httpError(400, 'قرار التسعيرة يجب أن يكون approved أو rejected');

  const cleanChannel = ['whatsapp_link', 'whatsapp_reply', 'in_person', 'phone_call'].includes(channel) ? channel : 'whatsapp_reply';
  const tk = await db.get('SELECT * FROM repair_tickets WHERE id=?', [quote.ticket_id]);
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');

  const t = nowIso();
  await db.run(
    'UPDATE repair_quotes SET status=?, response_channel=?, customer_note=?, responded_at=?, updated_at=? WHERE id=?',
    [cleanDecision, cleanChannel, String(customerNote || '').trim().slice(0, 300), t, t, quote.id]
  );

  if (cleanDecision === 'approved') {
    const laborBase = roundMoney((Number(quote.labor_fee) || 0) * (Number(quote.fx_rate_at_txn) || 1));
    await db.run(
      "UPDATE repair_tickets SET status='approved', labor_fee_base=?, updated_at=? WHERE id=?",
      [laborBase, t, tk.id]
    );
    await recalcTicketTotals(tk.id);
    await logRepairStatus({
      ticketId: tk.id, fromStatus: tk.status, toStatus: 'approved',
      note: `موافقة العميل على التسعيرة ${quote.quote_no} عبر (${cleanChannel})` + (customerNote ? ` — ${customerNote}` : ''),
      actor: actor || { id: 'customer', name: tk.customer_name },
    });
  } else {
    await db.run("UPDATE repair_tickets SET status='rejected', ready_at=?, updated_at=? WHERE id=?", [tk.ready_at || t, t, tk.id]);
    await logRepairStatus({
      ticketId: tk.id, fromStatus: tk.status, toStatus: 'rejected',
      note: `رفض العميل للتسعيرة ${quote.quote_no} عبر (${cleanChannel})` + (customerNote ? ` — ${customerNote}` : ''),
      actor: actor || { id: 'customer', name: tk.customer_name },
    });
  }

  return { quote: await db.get('SELECT * FROM repair_quotes WHERE id=?', [quote.id]), ...(await getTicketDetails(tk.id)) };
}

async function listAbandonedCandidates({ branchId = null, daysOverride = null }) {
  const setting = await db.get("SELECT value FROM settings WHERE key='abandoned_device_days'");
  const thresholdDays = Math.max(0, Math.trunc(daysOverride !== null && daysOverride !== undefined ? Number(daysOverride) : (Number(setting && setting.value) || 60)));
  const cutoffIso = new Date(Date.now() - thresholdDays * 86400000).toISOString();

  const conds = ["rt.status IN ('ready','rejected','unrepairable')"];
  const params = [];
  if (branchId) { conds.push('rt.branch_id=?'); params.push(branchId); }
  conds.push("((rt.ready_at <> '' AND rt.ready_at <= ?) OR (rt.ready_at = '' AND rt.updated_at <= ?))");
  params.push(cutoffIso, cutoffIso);

  const rows = await db.all(
    `SELECT rt.*, b.name AS branch_name FROM repair_tickets rt JOIN branches b ON b.id=rt.branch_id WHERE ${conds.join(' AND ')} ORDER BY rt.ready_at ASC, rt.updated_at ASC LIMIT 100`,
    params
  );
  return { threshold_days: thresholdDays, cutoff_iso: cutoffIso, count: rows.length, candidates: rows };
}

async function sendAbandonmentNotice({ ticketId, channel = 'whatsapp', actor }) {
  const tk = await db.get('SELECT rt.*, b.name AS branch_name FROM repair_tickets rt JOIN branches b ON b.id=rt.branch_id WHERE rt.id=?', [ticketId]);
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');
  if (['delivered', 'abandoned', 'cancelled'].includes(tk.status)) throw httpError(400, 'التذكرة مغلقة ولا تحتاج إشعار استلام');

  const noticeNo = (Number(tk.reminder_count) || 0) + 1;
  const msg = `تذكير رقم (${noticeNo}) من ${tk.branch_name}: جهازكم (${tk.device_brand} ${tk.device_model}) للتذكرة ${tk.ticket_no} جاهز للاستلام. نرجو الحضور للاستلام قبل انتهاء مهلة الحفظ وتحويله لسجل الأجهزة المهجورة.`;
  const waUrl = buildWhatsappUrl(tk.customer_whatsapp || tk.customer_phone, msg);
  const t = nowIso();
  const id = uid();
  const cleanChannel = ['whatsapp', 'phone_call', 'sms'].includes(channel) ? channel : 'whatsapp';

  await db.run(
    'INSERT INTO repair_abandonment_notices (id,ticket_id,branch_id,notice_no,channel,message_text,whatsapp_url,sent_by,sent_at) VALUES (?,?,?,?,?,?,?,?,?)',
    [id, tk.id, tk.branch_id, noticeNo, cleanChannel, msg, waUrl, actor.id, t]
  );
  await db.run('UPDATE repair_tickets SET reminder_count=?, last_reminder_at=?, updated_at=? WHERE id=?', [noticeNo, t, t, tk.id]);

  return { notice: await db.get('SELECT * FROM repair_abandonment_notices WHERE id=?', [id]), ...(await getTicketDetails(tk.id)) };
}

async function markTicketAbandoned({ ticketId, disposition = 'stored_archive', note = '', actor }) {
  const tk = await db.get('SELECT * FROM repair_tickets WHERE id=?', [ticketId]);
  if (!tk) throw httpError(404, 'تذكرة الصيانة غير موجودة');
  if (['delivered', 'abandoned', 'cancelled'].includes(tk.status)) throw httpError(400, 'التذكرة مغلقة مسبقاً');
  if (!ABANDONMENT_DISPOSITIONS.includes(disposition)) throw httpError(400, 'إجراء التصرف بالجهاز المهجور غير صالح');

  const t = nowIso();
  await db.run(
    "UPDATE repair_tickets SET status='abandoned', abandoned_at=?, abandonment_disposition=?, updated_at=? WHERE id=?",
    [t, disposition, t, tk.id]
  );
  await logRepairStatus({
    ticketId: tk.id, fromStatus: tk.status, toStatus: 'abandoned',
    note: note || `تحويل الجهاز إلى سجل الأجهزة المهجورة — الإجراء: ${disposition}`, actor,
  });

  return getTicketDetails(tk.id);
}

module.exports = {
  formatWaPhone, buildWhatsappUrl, createRepairQuote, getPublicQuoteByToken, respondToQuote,
  listAbandonedCandidates, sendAbandonmentNotice, markTicketAbandoned,
};
