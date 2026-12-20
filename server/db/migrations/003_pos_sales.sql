-- Migration 003: POS Sales, Held Carts, Split Multi-Currency Payments, Credit & Installments, Returns & Exchanges, Warranties, Dual-PIN Shifts

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  national_id TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  credit_limit_base NUMERIC NOT NULL DEFAULT 0 CHECK (credit_limit_base >= 0),
  balance_base NUMERIC NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customers_branch ON customers(branch_id, active);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);

CREATE TABLE IF NOT EXISTS pos_shifts (
  id TEXT PRIMARY KEY,
  shift_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  opened_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  opened_by_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  fx_usd_to_sar NUMERIC NOT NULL DEFAULT 3.75 CHECK (fx_usd_to_sar > 0),
  fx_sar_to_yer NUMERIC NOT NULL DEFAULT 530 CHECK (fx_sar_to_yer > 0),
  opening_cash_sar NUMERIC NOT NULL DEFAULT 0 CHECK (opening_cash_sar >= 0),
  opening_cash_yer NUMERIC NOT NULL DEFAULT 0 CHECK (opening_cash_yer >= 0),
  opening_cash_usd NUMERIC NOT NULL DEFAULT 0 CHECK (opening_cash_usd >= 0),
  opening_total_base NUMERIC NOT NULL DEFAULT 0 CHECK (opening_total_base >= 0),
  expected_cash_sar NUMERIC NOT NULL DEFAULT 0,
  expected_cash_yer NUMERIC NOT NULL DEFAULT 0,
  expected_cash_usd NUMERIC NOT NULL DEFAULT 0,
  expected_total_base NUMERIC NOT NULL DEFAULT 0,
  closing_cash_sar NUMERIC NOT NULL DEFAULT 0,
  closing_cash_yer NUMERIC NOT NULL DEFAULT 0,
  closing_cash_usd NUMERIC NOT NULL DEFAULT 0,
  closing_total_base NUMERIC NOT NULL DEFAULT 0,
  variance_base NUMERIC NOT NULL DEFAULT 0,
  dual_pin_verified INTEGER NOT NULL DEFAULT 0 CHECK (dual_pin_verified IN (0,1)),
  closed_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  closed_by_name TEXT NOT NULL DEFAULT '',
  handover_to_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
  handover_to_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  opened_at TEXT NOT NULL,
  closed_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pos_shifts_branch_status ON pos_shifts(branch_id, status);
CREATE INDEX IF NOT EXISTS idx_pos_shifts_opener ON pos_shifts(opened_by, status);

CREATE TABLE IF NOT EXISTS held_carts (
  id TEXT PRIMARY KEY,
  hold_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  shift_id TEXT REFERENCES pos_shifts(id) ON DELETE SET NULL,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  discount_pct NUMERIC NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
  items_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'held' CHECK (status IN ('held','resumed','cancelled')),
  held_by TEXT NOT NULL DEFAULT '',
  held_by_name TEXT NOT NULL DEFAULT '',
  resumed_sale_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_held_carts_branch_status ON held_carts(branch_id, status);

CREATE TABLE IF NOT EXISTS sales_invoices (
  id TEXT PRIMARY KEY,
  invoice_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  shift_id TEXT NOT NULL REFERENCES pos_shifts(id) ON DELETE RESTRICT,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT 'عميل نقدي',
  customer_phone TEXT NOT NULL DEFAULT '',
  source_ref TEXT NOT NULL DEFAULT '',
  sale_type TEXT NOT NULL DEFAULT 'cash' CHECK (sale_type IN ('cash','credit','installment','exchange')),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','partial_return','returned','voided')),
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  fx_rate_at_txn NUMERIC NOT NULL CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  subtotal NUMERIC NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_pct NUMERIC NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100),
  discount_amount NUMERIC NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  total_amount NUMERIC NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  base_total_amount NUMERIC NOT NULL DEFAULT 0 CHECK (base_total_amount >= 0),
  paid_base_amount NUMERIC NOT NULL DEFAULT 0 CHECK (paid_base_amount >= 0),
  change_base_amount NUMERIC NOT NULL DEFAULT 0 CHECK (change_base_amount >= 0),
  due_base_amount NUMERIC NOT NULL DEFAULT 0 CHECK (due_base_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid','partial','unpaid')),
  discount_approved_by TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  sold_by TEXT NOT NULL DEFAULT '',
  sold_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_source_ref ON sales_invoices(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_sales_branch_dt ON sales_invoices(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_shift ON sales_invoices(shift_id);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales_invoices(customer_id);

CREATE TABLE IF NOT EXISTS sales_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  imei_unit_id TEXT REFERENCES imei_units(id) ON DELETE RESTRICT,
  imei1 TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL CHECK (qty > 0),
  returned_qty INTEGER NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  unit_price NUMERIC NOT NULL CHECK (unit_price >= 0),
  discount_amount NUMERIC NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  line_total NUMERIC NOT NULL CHECK (line_total >= 0),
  base_unit_price NUMERIC NOT NULL CHECK (base_unit_price >= 0),
  base_line_total NUMERIC NOT NULL CHECK (base_line_total >= 0),
  unit_cost_base NUMERIC NOT NULL DEFAULT 0 CHECK (unit_cost_base >= 0),
  warranty_days INTEGER NOT NULL DEFAULT 0 CHECK (warranty_days >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_items_sale ON sales_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sales_items_imei ON sales_items(imei_unit_id);

CREATE TABLE IF NOT EXISTS sales_payments (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales_invoices(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  shift_id TEXT NOT NULL REFERENCES pos_shifts(id) ON DELETE RESTRICT,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash','kuraimi','bank_transfer','card','wallet','credit_note')),
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  amount NUMERIC NOT NULL CHECK (amount > 0),
  fx_rate_at_txn NUMERIC NOT NULL CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  base_amount NUMERIC NOT NULL CHECK (base_amount > 0),
  reference_no TEXT NOT NULL DEFAULT '',
  received_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_payments_sale ON sales_payments(sale_id);
CREATE INDEX IF NOT EXISTS idx_sales_payments_shift ON sales_payments(shift_id);

CREATE TABLE IF NOT EXISTS installment_plans (
  id TEXT PRIMARY KEY,
  plan_no TEXT UNIQUE NOT NULL,
  sale_id TEXT UNIQUE NOT NULL REFERENCES sales_invoices(id) ON DELETE RESTRICT,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  principal_base NUMERIC NOT NULL CHECK (principal_base > 0),
  down_payment_base NUMERIC NOT NULL DEFAULT 0 CHECK (down_payment_base >= 0),
  remaining_base NUMERIC NOT NULL DEFAULT 0 CHECK (remaining_base >= 0),
  installment_count INTEGER NOT NULL CHECK (installment_count > 0),
  interval_days INTEGER NOT NULL DEFAULT 30 CHECK (interval_days > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paid','defaulted','cancelled')),
  next_due_date TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_installment_plans_branch ON installment_plans(branch_id, status);
CREATE INDEX IF NOT EXISTS idx_installment_plans_customer ON installment_plans(customer_id);

CREATE TABLE IF NOT EXISTS installment_schedules (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
  installment_no INTEGER NOT NULL CHECK (installment_no > 0),
  due_date TEXT NOT NULL,
  due_amount_base NUMERIC NOT NULL CHECK (due_amount_base > 0),
  paid_amount_base NUMERIC NOT NULL DEFAULT 0 CHECK (paid_amount_base >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','partial','paid','overdue')),
  paid_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(plan_id, installment_no)
);
CREATE INDEX IF NOT EXISTS idx_installment_schedules_plan ON installment_schedules(plan_id, status);

CREATE TABLE IF NOT EXISTS installment_payments (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES installment_plans(id) ON DELETE RESTRICT,
  schedule_id TEXT REFERENCES installment_schedules(id) ON DELETE SET NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  shift_id TEXT REFERENCES pos_shifts(id) ON DELETE SET NULL,
  source_ref TEXT NOT NULL DEFAULT '',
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_inst_pay_source_ref ON installment_payments(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_inst_pay_plan ON installment_payments(plan_id, created_at);

CREATE TABLE IF NOT EXISTS warranties (
  id TEXT PRIMARY KEY,
  warranty_no TEXT UNIQUE NOT NULL,
  verification_code TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  sale_id TEXT NOT NULL REFERENCES sales_invoices(id) ON DELETE RESTRICT,
  sale_item_id TEXT NOT NULL REFERENCES sales_items(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  imei_unit_id TEXT REFERENCES imei_units(id) ON DELETE SET NULL,
  imei1 TEXT NOT NULL DEFAULT '',
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  warranty_days INTEGER NOT NULL CHECK (warranty_days > 0),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','voided','claimed','replaced')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_warranties_branch ON warranties(branch_id, status);
CREATE INDEX IF NOT EXISTS idx_warranties_imei ON warranties(imei1);
CREATE INDEX IF NOT EXISTS idx_warranties_sale ON warranties(sale_id);

CREATE TABLE IF NOT EXISTS sales_returns (
  id TEXT PRIMARY KEY,
  return_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  shift_id TEXT NOT NULL REFERENCES pos_shifts(id) ON DELETE RESTRICT,
  original_sale_id TEXT NOT NULL REFERENCES sales_invoices(id) ON DELETE RESTRICT,
  replacement_sale_id TEXT REFERENCES sales_invoices(id) ON DELETE SET NULL,
  source_ref TEXT NOT NULL DEFAULT '',
  return_type TEXT NOT NULL DEFAULT 'return' CHECK (return_type IN ('return','exchange')),
  reason TEXT NOT NULL DEFAULT '',
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  return_total_base NUMERIC NOT NULL DEFAULT 0 CHECK (return_total_base >= 0),
  replacement_total_base NUMERIC NOT NULL DEFAULT 0 CHECK (replacement_total_base >= 0),
  net_settlement_base NUMERIC NOT NULL DEFAULT 0,
  refund_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (refund_currency IN ('SAR','YER','USD')),
  refund_amount NUMERIC NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  refund_fx_rate NUMERIC NOT NULL DEFAULT 1 CHECK (refund_fx_rate > 0),
  refund_method TEXT NOT NULL DEFAULT 'cash' CHECK (refund_method IN ('cash','kuraimi','bank_transfer','credit_balance','none')),
  approved_by TEXT NOT NULL DEFAULT '',
  processed_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_returns_source_ref ON sales_returns(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_sales_returns_branch ON sales_returns(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_returns_sale ON sales_returns(original_sale_id);

CREATE TABLE IF NOT EXISTS sales_return_items (
  id TEXT PRIMARY KEY,
  return_id TEXT NOT NULL REFERENCES sales_returns(id) ON DELETE CASCADE,
  sale_item_id TEXT NOT NULL REFERENCES sales_items(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  imei_unit_id TEXT REFERENCES imei_units(id) ON DELETE SET NULL,
  imei1 TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL CHECK (qty > 0),
  restock_status TEXT NOT NULL DEFAULT 'in_stock' CHECK (restock_status IN ('in_stock','damaged','in_repair')),
  refund_unit_base NUMERIC NOT NULL CHECK (refund_unit_base >= 0),
  refund_total_base NUMERIC NOT NULL CHECK (refund_total_base >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sales_return_items_ret ON sales_return_items(return_id);
