-- Migration 008: v6.9.0 Upgrades (Used-Phone Purchase Vouchers, Media Attachments, In-App Notifications, HR Commissions/Advances/Attendance)
CREATE TABLE IF NOT EXISTS used_phone_purchases (
  id TEXT PRIMARY KEY,
  voucher_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  imei_unit_id TEXT REFERENCES imei_units(id) ON DELETE SET NULL,
  linked_sale_id TEXT REFERENCES sales_invoices(id) ON DELETE SET NULL,
  purchase_kind TEXT NOT NULL DEFAULT 'buy' CHECK (purchase_kind IN ('buy','trade_in')),
  seller_name TEXT NOT NULL,
  seller_phone TEXT NOT NULL DEFAULT '',
  seller_national_id TEXT NOT NULL DEFAULT '',
  imei1 TEXT NOT NULL,
  device_condition TEXT NOT NULL DEFAULT 'used_good',
  battery_health_pct INTEGER NOT NULL DEFAULT 85 CHECK (battery_health_pct >= 0 AND battery_health_pct <= 100),
  inspection_json TEXT NOT NULL DEFAULT '{}',
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  amount NUMERIC NOT NULL DEFAULT 0 CHECK (amount >= 0),
  fx_rate_at_txn NUMERIC NOT NULL DEFAULT 1 CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  base_amount NUMERIC NOT NULL DEFAULT 0 CHECK (base_amount >= 0),
  payment_method TEXT NOT NULL DEFAULT 'cash',
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_used_purchases_branch_dt ON used_phone_purchases(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_used_purchases_imei ON used_phone_purchases(imei1);

CREATE TABLE IF NOT EXISTS media_attachments (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT '',
  entity_type TEXT NOT NULL CHECK (entity_type IN ('product','repair_ticket','used_purchase')),
  entity_id TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
  file_name TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  data_b64 TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  uploaded_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_entity ON media_attachments(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS in_app_notifications (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT '',
  target_role TEXT NOT NULL DEFAULT '',
  target_user_id TEXT NOT NULL DEFAULT '',
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','medium','high')),
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0,1)),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inapp_notif_branch ON in_app_notifications(branch_id, is_read, created_at);

CREATE TABLE IF NOT EXISTS staff_commissions (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_name TEXT NOT NULL DEFAULT '',
  period_month TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'sale' CHECK (source_type IN ('sale','repair','bonus','manual')),
  source_id TEXT NOT NULL DEFAULT '',
  base_currency TEXT NOT NULL DEFAULT 'SAR',
  amount_base NUMERIC NOT NULL DEFAULT 0 CHECK (amount_base >= 0),
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','cancelled')),
  payroll_run_id TEXT REFERENCES payroll_runs(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_commissions_branch_mo ON staff_commissions(branch_id, period_month, status);

CREATE TABLE IF NOT EXISTS staff_advances (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_name TEXT NOT NULL DEFAULT '',
  period_month TEXT NOT NULL,
  base_currency TEXT NOT NULL DEFAULT 'SAR',
  amount_base NUMERIC NOT NULL DEFAULT 0 CHECK (amount_base > 0),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','deducted','cancelled')),
  payroll_run_id TEXT REFERENCES payroll_runs(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_advances_branch_mo ON staff_advances(branch_id, period_month, status);

CREATE TABLE IF NOT EXISTS staff_attendance (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_name TEXT NOT NULL DEFAULT '',
  work_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present','late','absent','leave')),
  check_in_at TEXT NOT NULL DEFAULT '',
  check_out_at TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(user_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_attendance_branch_dt ON staff_attendance(branch_id, work_date);
