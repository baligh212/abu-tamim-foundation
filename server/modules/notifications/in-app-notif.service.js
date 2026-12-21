'use strict';
const db = require('../../db/client');
const { uid, nowIso } = require('../../shared/crypto');
const { sendWhatsAppNotification } = require('./whatsapp.service');

async function pushInAppNotification({ branchId = '', targetRole = '', targetUserId = '', severity = 'info', eventType, title, body = '', entityType = '', entityId = '' }) {
  try {
    const id = uid(), t = nowIso();
    await db.run(
      'INSERT INTO in_app_notifications (id,branch_id,target_role,target_user_id,severity,event_type,title,body,entity_type,entity_id,is_read,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)',
      [id, String(branchId || ''), String(targetRole || ''), String(targetUserId || ''), severity, String(eventType || 'info'), String(title || '').slice(0, 180), String(body || '').slice(0, 500), String(entityType || ''), String(entityId || ''), t]
    );
    return id;
  } catch (e) { return null; }
}
async function emitRepairEventNotifications({ ticket, nextStatus, prevTechId, actor }) {
  if (!ticket) return;
  try {
    if (nextStatus === 'ready') {
      await pushInAppNotification({ branchId: ticket.branch_id, targetRole: 'service_advisor', severity: 'medium', eventType: 'repair_ready', title: `جهاز جاهز للاستلام: ${ticket.ticket_no}`, body: `${ticket.customer_name} — ${ticket.device_model || ''}`, entityType: 'repair_ticket', entityId: ticket.id });
      if (ticket.customer_whatsapp || ticket.customer_phone) {
        await sendWhatsAppNotification({
          branchId: ticket.branch_id, actor,
          body: { recipient_name: ticket.customer_name, recipient_phone: ticket.customer_whatsapp || ticket.customer_phone, customer_id: ticket.customer_id || null, template_type: 'repair_ready', entity_type: 'repair_ticket', entity_id: ticket.id, context: { ref_no: ticket.ticket_no, device: ticket.device_model || ticket.device_brand || '-', amount: ticket.due_base || 0, currency: ticket.base_currency || 'SAR' } },
        });
      }
    }
    if (ticket.assigned_tech_id && ticket.assigned_tech_id !== prevTechId) {
      await pushInAppNotification({ branchId: ticket.branch_id, targetUserId: ticket.assigned_tech_id, severity: 'info', eventType: 'repair_assigned', title: `إسناد تذكرة صيانة جديدة: ${ticket.ticket_no}`, body: `${ticket.device_model || ''} — ${ticket.reported_issue || ''}`, entityType: 'repair_ticket', entityId: ticket.id });
    }
  } catch (e) {}
}
async function emitSaleEventNotifications({ invoice, warranties, actor }) {
  if (!invoice || !invoice.customer_phone) return;
  try {
    await sendWhatsAppNotification({
      branchId: invoice.branch_id, actor,
      body: { recipient_name: invoice.customer_name || 'عميلنا العزيز', recipient_phone: invoice.customer_phone, customer_id: invoice.customer_id || null, template_type: 'sale_receipt', entity_type: 'sales_invoice', entity_id: invoice.id, context: { ref_no: invoice.invoice_no, amount: invoice.base_total_amount, currency: invoice.base_currency || 'SAR', warranty_no: warranties && warranties[0] ? warranties[0].warranty_no : '' } },
    });
  } catch (e) {}
}
module.exports = { pushInAppNotification, emitRepairEventNotifications, emitSaleEventNotifications };
