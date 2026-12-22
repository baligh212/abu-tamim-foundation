-- Migration 009: v6.9.4 camera scan + customer WhatsApp notifications
ALTER TABLE customers ADD COLUMN whatsapp_opt_in INTEGER NOT NULL DEFAULT 1 CHECK (whatsapp_opt_in IN (0,1));
ALTER TABLE customers ADD COLUMN whatsapp_opt_out_at TEXT NOT NULL DEFAULT '';
ALTER TABLE whatsapp_notifications ADD COLUMN scheduled_at TEXT NOT NULL DEFAULT '';
ALTER TABLE whatsapp_notifications ADD COLUMN sent_at TEXT NOT NULL DEFAULT '';
ALTER TABLE whatsapp_notifications ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0);
ALTER TABLE whatsapp_notifications ADD COLUMN dedupe_key TEXT NOT NULL DEFAULT '';
ALTER TABLE whatsapp_notifications ADD COLUMN campaign_key TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_notif_dedupe ON whatsapp_notifications(dedupe_key) WHERE dedupe_key <> '';
CREATE INDEX IF NOT EXISTS idx_wa_notif_due ON whatsapp_notifications(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_wa_notif_campaign ON whatsapp_notifications(campaign_key, created_at);
CREATE INDEX IF NOT EXISTS idx_customers_wa_optin ON customers(branch_id, active, whatsapp_opt_in);
