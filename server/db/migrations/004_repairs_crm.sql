-- Migration 006: Repairs & Programming, WhatsApp Quote Approval, Spare Parts & Custody Items, Abandoned Devices, Customer 360 CRM

CREATE TABLE IF NOT EXISTS repair_tickets (
  id TEXT PRIMARY KEY,
  ticket_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_whatsapp TEXT NOT NULL DEFAULT '',
  source_ref TEXT NOT NULL DEFAULT '',
  service_type TEXT NOT NULL DEFAULT 'hardware' CHECK (service_type IN ('hardware','software','both')),
  programming_service TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','urgent')),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN (
    'received','diagnosing','awaiting_quote_approval','approved','in_progress',
    'waiting_parts','quality_check','ready','delivered','rejected','unrepairable','abandoned','cancelled'
  )),
  device_brand TEXT NOT NULL DEFAULT '',
  device_model TEXT NOT NULL DEFAULT '',
  device_color TEXT NOT NULL DEFAULT '',
  imei_or_serial TEXT NOT NULL DEFAULT '',
  imei_unit_id TEXT REFERENCES imei_units(id) ON DELETE SET NULL,
  warranty_id TEXT REFERENCES warranties(id) ON DELETE SET NULL,
  passcode_or_pattern TEXT NOT NULL DEFAULT '',
  ownership_proof INTEGER NOT NULL DEFAULT 0 CHECK (ownership_proof IN (0,1)),
  customer_consent INTEGER NOT NULL DEFAULT 0 CHECK (customer_consent IN (0,1)),
  backup_choice TEXT NOT NULL DEFAULT '' CHECK (backup_choice IN ('','backup','no_backup')),
  data_loss_ack INTEGER NOT NULL DEFAULT 0 CHECK (data_loss_ack IN (0,1)),
  intake_condition_notes TEXT NOT NULL DEFAULT '',
  reported_issue TEXT NOT NULL,
  diagnosis_notes TEXT NOT NULL DEFAULT '',
  assigned_tech_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  assigned_tech_name TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  fx_rate_at_txn NUMERIC NOT NULL DEFAULT 1 CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  labor_fee_base NUMERIC NOT NULL DEFAULT 0 CHECK (labor_fee_base >= 0),
  parts_total_base NUMERIC NOT NULL DEFAULT 0 CHECK (parts_total_base >= 0),
  discount_base NUMERIC NOT NULL DEFAULT 0 CHECK (discount_base >= 0),
  total_base NUMERIC NOT NULL DEFAULT 0 CHECK (total_base >= 0),
  paid_base NUMERIC NOT NULL DEFAULT 0 CHECK (paid_base >= 0),
  due_base NUMERIC NOT NULL DEFAULT 0 CHECK (due_base >= 0),
  repair_warranty_days INTEGER NOT NULL DEFAULT 0 CHECK (repair_warranty_days >= 0),
  estimated_ready_at TEXT NOT NULL DEFAULT '',
  ready_at TEXT NOT NULL DEFAULT '',
  delivered_at TEXT NOT NULL DEFAULT '',
  abandoned_at TEXT NOT NULL DEFAULT '',
  abandonment_disposition TEXT NOT NULL DEFAULT '' CHECK (abandonment_disposition IN ('','stored_archive','salvaged_parts','disposed','auctioned')),
  reminder_count INTEGER NOT NULL DEFAULT 0 CHECK (reminder_count >= 0),
  last_reminder_at TEXT NOT NULL DEFAULT '',
  received_by TEXT NOT NULL DEFAULT '',
  received_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_repair_tickets_source_ref ON repair_tickets(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_repair_tickets_branch_status ON repair_tickets(branch_id, status);
CREATE INDEX IF NOT EXISTS idx_repair_tickets_customer ON repair_tickets(customer_id);
CREATE INDEX IF NOT EXISTS idx_repair_tickets_tech ON repair_tickets(assigned_tech_id, status);
CREATE INDEX IF NOT EXISTS idx_repair_tickets_imei ON repair_tickets(imei_or_serial);

CREATE TABLE IF NOT EXISTS repair_status_logs (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES repair_tickets(id) ON DELETE CASCADE,
  from_status TEXT NOT NULL DEFAULT '',
  to_status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  actor_id TEXT NOT NULL DEFAULT '',
  actor_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repair_status_logs_ticket ON repair_status_logs(ticket_id, created_at);

CREATE TABLE IF NOT EXISTS repair_quotes (
  id TEXT PRIMARY KEY,
  quote_no TEXT UNIQUE NOT NULL,
  ticket_id TEXT NOT NULL REFERENCES repair_tickets(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  approval_token TEXT UNIQUE NOT NULL,
  approval_code TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  fx_rate_at_txn NUMERIC NOT NULL DEFAULT 1 CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  labor_fee NUMERIC NOT NULL DEFAULT 0 CHECK (labor_fee >= 0),
  parts_estimate NUMERIC NOT NULL DEFAULT 0 CHECK (parts_estimate >= 0),
  total_amount NUMERIC NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  base_total_amount NUMERIC NOT NULL DEFAULT 0 CHECK (base_total_amount >= 0),
  summary_notes TEXT NOT NULL DEFAULT '',
  whatsapp_message TEXT NOT NULL DEFAULT '',
  whatsapp_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','expired','superseded')),
  response_channel TEXT NOT NULL DEFAULT '' CHECK (response_channel IN ('','whatsapp_link','whatsapp_reply','in_person','phone_call')),
  customer_note TEXT NOT NULL DEFAULT '',
  valid_until TEXT NOT NULL DEFAULT '',
  responded_at TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repair_quotes_ticket ON repair_quotes(ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_repair_quotes_branch_status ON repair_quotes(branch_id, status);

CREATE TABLE IF NOT EXISTS repair_parts_used (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES repair_tickets(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost_base NUMERIC NOT NULL DEFAULT 0 CHECK (unit_cost_base >= 0),
  unit_price_base NUMERIC NOT NULL DEFAULT 0 CHECK (unit_price_base >= 0),
  line_total_base NUMERIC NOT NULL DEFAULT 0 CHECK (line_total_base >= 0),
  status TEXT NOT NULL DEFAULT 'used' CHECK (status IN ('used','returned')),
  notes TEXT NOT NULL DEFAULT '',
  issued_by TEXT NOT NULL DEFAULT '',
  returned_by TEXT NOT NULL DEFAULT '',
  returned_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repair_parts_ticket ON repair_parts_used(ticket_id, status);

CREATE TABLE IF NOT EXISTS repair_custody_items (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES repair_tickets(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  item_type TEXT NOT NULL CHECK (item_type IN ('sim_card','sd_card','case_cover','charger','box','battery','other')),
  description TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  condition_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held','returned','lost')),
  received_by TEXT NOT NULL DEFAULT '',
  returned_by TEXT NOT NULL DEFAULT '',
  returned_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repair_custody_ticket ON repair_custody_items(ticket_id, status);

CREATE TABLE IF NOT EXISTS repair_payments (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES repair_tickets(id) ON DELETE RESTRICT,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  shift_id TEXT REFERENCES pos_shifts(id) ON DELETE SET NULL,
  source_ref TEXT NOT NULL DEFAULT '',
  payment_kind TEXT NOT NULL DEFAULT 'final' CHECK (payment_kind IN ('deposit','partial','final')),
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash','kuraimi','bank_transfer','card','wallet')),
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  amount NUMERIC NOT NULL CHECK (amount > 0),
  fx_rate_at_txn NUMERIC NOT NULL CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  base_amount NUMERIC NOT NULL CHECK (base_amount > 0),
  reference_no TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  received_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_repair_pay_source_ref ON repair_payments(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_repair_pay_ticket ON repair_payments(ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_repair_pay_shift ON repair_payments(shift_id);

CREATE TABLE IF NOT EXISTS repair_abandonment_notices (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES repair_tickets(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  notice_no INTEGER NOT NULL CHECK (notice_no > 0),
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','phone_call','sms')),
  message_text TEXT NOT NULL DEFAULT '',
  whatsapp_url TEXT NOT NULL DEFAULT '',
  sent_by TEXT NOT NULL DEFAULT '',
  sent_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repair_aband_ticket ON repair_abandonment_notices(ticket_id, sent_at);

CREATE TABLE IF NOT EXISTS customer_notes (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  channel TEXT NOT NULL DEFAULT 'note' CHECK (channel IN ('note','whatsapp','phone_call','in_store','followup')),
  note TEXT NOT NULL,
  followup_date TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customer_notes_cust ON customer_notes(customer_id, created_at);
