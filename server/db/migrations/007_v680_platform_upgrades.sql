-- Migration 007: v6.8.0 Platform Upgrades (Auto Backup Snapshots, WhatsApp Notification Queue/Log, Smart Alert Config)
CREATE TABLE IF NOT EXISTS backup_snapshots (
  id TEXT PRIMARY KEY,
  backup_no TEXT UNIQUE NOT NULL,
  backup_type TEXT NOT NULL DEFAULT 'manual' CHECK (backup_type IN ('manual','auto','pre_restore')),
  file_name TEXT NOT NULL DEFAULT '',
  storage_mode TEXT NOT NULL DEFAULT 'disk_and_db' CHECK (storage_mode IN ('disk_and_db','disk_only','db_only')),
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  tables_count INTEGER NOT NULL DEFAULT 0 CHECK (tables_count >= 0),
  rows_count INTEGER NOT NULL DEFAULT 0 CHECK (rows_count >= 0),
  sha256 TEXT NOT NULL DEFAULT '',
  encrypted INTEGER NOT NULL DEFAULT 0 CHECK (encrypted IN (0,1)),
  offsite_status TEXT NOT NULL DEFAULT '',
  payload_gz_b64 TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','failed','restored')),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_backup_snapshots_dt ON backup_snapshots(created_at);

CREATE TABLE IF NOT EXISTS whatsapp_notifications (
  id TEXT PRIMARY KEY,
  notif_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  recipient_phone TEXT NOT NULL,
  template_type TEXT NOT NULL DEFAULT 'custom' CHECK (template_type IN (
    'sale_receipt','repair_ready','repair_quote','installment_reminder','debt_reminder','warranty_info','custom'
  )),
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  message_text TEXT NOT NULL,
  whatsapp_url TEXT NOT NULL DEFAULT '',
  delivery_mode TEXT NOT NULL DEFAULT 'wa_link' CHECK (delivery_mode IN ('wa_link','cloud_api')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','link_opened','failed')),
  provider_message_id TEXT NOT NULL DEFAULT '',
  error_text TEXT NOT NULL DEFAULT '',
  sent_by TEXT NOT NULL DEFAULT '',
  sent_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wa_notif_branch_dt ON whatsapp_notifications(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_wa_notif_template ON whatsapp_notifications(template_type, status);

CREATE TABLE IF NOT EXISTS app_alert_rules (
  branch_id TEXT PRIMARY KEY REFERENCES branches(id) ON DELETE CASCADE,
  low_stock_threshold_default INTEGER NOT NULL DEFAULT 3 CHECK (low_stock_threshold_default >= 0),
  installment_upcoming_days INTEGER NOT NULL DEFAULT 7 CHECK (installment_upcoming_days >= 1),
  abandoned_days INTEGER NOT NULL DEFAULT 60 CHECK (abandoned_days >= 7),
  notify_on_shift_variance INTEGER NOT NULL DEFAULT 1 CHECK (notify_on_shift_variance IN (0,1)),
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
