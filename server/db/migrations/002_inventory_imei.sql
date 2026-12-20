-- Migration 002: Inventory Catalog, 5 Phone Conditions, Branch Stock, IMEI Units & Timeline, Stock Movements, Suppliers & Purchases, Branch Transfers with Scan Confirmation, Barcode Stocktakes

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  product_type TEXT NOT NULL DEFAULT 'phone' CHECK (product_type IN ('phone','accessory','spare_part','service_item')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  sku TEXT UNIQUE NOT NULL,
  barcode TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  product_type TEXT NOT NULL DEFAULT 'phone' CHECK (product_type IN ('phone','accessory','spare_part','service_item')),
  is_serialized INTEGER NOT NULL DEFAULT 1 CHECK (is_serialized IN (0,1)),
  brand TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  storage TEXT NOT NULL DEFAULT '',
  ram TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  network_spec TEXT NOT NULL DEFAULT '',
  default_condition TEXT NOT NULL DEFAULT 'new_sealed' CHECK (default_condition IN ('new_sealed','new_open_box','used_excellent','used_good','refurbished')),
  battery_health_pct INTEGER NOT NULL DEFAULT 100 CHECK (battery_health_pct >= 0 AND battery_health_pct <= 100),
  specs_json TEXT NOT NULL DEFAULT '{}',
  price_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (price_currency IN ('SAR','YER','USD')),
  cost_price NUMERIC NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  retail_price NUMERIC NOT NULL DEFAULT 0 CHECK (retail_price >= 0),
  wholesale_price NUMERIC NOT NULL DEFAULT 0 CHECK (wholesale_price >= 0),
  min_sell_price NUMERIC NOT NULL DEFAULT 0 CHECK (min_sell_price >= 0),
  warranty_days INTEGER NOT NULL DEFAULT 0 CHECK (warranty_days >= 0),
  min_stock_alert INTEGER NOT NULL DEFAULT 2 CHECK (min_stock_alert >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode_uniq ON products(barcode) WHERE barcode <> '';
CREATE INDEX IF NOT EXISTS idx_products_cat ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_brand_model ON products(brand, model);
CREATE INDEX IF NOT EXISTS idx_products_type ON products(product_type, active);

CREATE TABLE IF NOT EXISTS branch_stock (
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  qty_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (qty_on_hand >= 0),
  qty_reserved INTEGER NOT NULL DEFAULT 0 CHECK (qty_reserved >= 0),
  qty_in_transit INTEGER NOT NULL DEFAULT 0 CHECK (qty_in_transit >= 0),
  reorder_level INTEGER NOT NULL DEFAULT 2 CHECK (reorder_level >= 0),
  avg_cost_base NUMERIC NOT NULL DEFAULT 0 CHECK (avg_cost_base >= 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (branch_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_branch_stock_product ON branch_stock(product_id);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  contact_person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT 'عدن',
  address TEXT NOT NULL DEFAULT '',
  default_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (default_currency IN ('SAR','YER','USD')),
  payment_terms_days INTEGER NOT NULL DEFAULT 0 CHECK (payment_terms_days >= 0),
  balance_base NUMERIC NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers(name);

CREATE TABLE IF NOT EXISTS purchase_invoices (
  id TEXT PRIMARY KEY,
  invoice_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  supplier_invoice_no TEXT NOT NULL DEFAULT '',
  source_ref TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','posted','cancelled')),
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  fx_rate_at_txn NUMERIC NOT NULL CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  subtotal NUMERIC NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount NUMERIC NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  shipping_cost NUMERIC NOT NULL DEFAULT 0 CHECK (shipping_cost >= 0),
  total_amount NUMERIC NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  base_total_amount NUMERIC NOT NULL DEFAULT 0 CHECK (base_total_amount >= 0),
  paid_amount NUMERIC NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  base_paid_amount NUMERIC NOT NULL DEFAULT 0 CHECK (base_paid_amount >= 0),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid','partial','paid')),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  posted_by TEXT NOT NULL DEFAULT '',
  posted_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_source_ref ON purchase_invoices(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_purchase_branch_dt ON purchase_invoices(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_purchase_supplier ON purchase_invoices(supplier_id);

CREATE TABLE IF NOT EXISTS purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  qty INTEGER NOT NULL CHECK (qty > 0),
  condition TEXT NOT NULL DEFAULT 'new_sealed' CHECK (condition IN ('new_sealed','new_open_box','used_excellent','used_good','refurbished')),
  unit_cost NUMERIC NOT NULL CHECK (unit_cost >= 0),
  line_total NUMERIC NOT NULL CHECK (line_total >= 0),
  base_unit_cost NUMERIC NOT NULL CHECK (base_unit_cost >= 0),
  base_line_total NUMERIC NOT NULL CHECK (base_line_total >= 0),
  imeis_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchase_items_po ON purchase_items(purchase_id);

CREATE TABLE IF NOT EXISTS imei_units (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  imei1 TEXT UNIQUE NOT NULL,
  imei2 TEXT NOT NULL DEFAULT '',
  serial_no TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT 'new_sealed' CHECK (condition IN ('new_sealed','new_open_box','used_excellent','used_good','refurbished')),
  battery_health_pct INTEGER NOT NULL DEFAULT 100 CHECK (battery_health_pct >= 0 AND battery_health_pct <= 100),
  cosmetic_notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','in_transit','reserved','sold','in_repair','returned','missing','damaged','written_off')),
  cost_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (cost_currency IN ('SAR','YER','USD')),
  cost_amount NUMERIC NOT NULL DEFAULT 0 CHECK (cost_amount >= 0),
  fx_rate_at_txn NUMERIC NOT NULL DEFAULT 1 CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  base_cost_amount NUMERIC NOT NULL DEFAULT 0 CHECK (base_cost_amount >= 0),
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  purchase_id TEXT REFERENCES purchase_invoices(id) ON DELETE SET NULL,
  warranty_days INTEGER NOT NULL DEFAULT 0 CHECK (warranty_days >= 0),
  sold_at TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_imei_units_imei2_uniq ON imei_units(imei2) WHERE imei2 <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_imei_units_serial_uniq ON imei_units(serial_no) WHERE serial_no <> '';
CREATE INDEX IF NOT EXISTS idx_imei_units_branch_status ON imei_units(branch_id, status);
CREATE INDEX IF NOT EXISTS idx_imei_units_product ON imei_units(product_id, branch_id);

CREATE TABLE IF NOT EXISTS imei_timeline (
  id TEXT PRIMARY KEY,
  imei_unit_id TEXT NOT NULL REFERENCES imei_units(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'received_purchase','stock_in','condition_changed','status_changed',
    'transfer_dispatched','transfer_received','transfer_cancelled',
    'stocktake_verified','stocktake_missing','sold','returned','repair_in','repair_out','note'
  )),
  from_branch_id TEXT NOT NULL DEFAULT '',
  to_branch_id TEXT NOT NULL DEFAULT '',
  from_status TEXT NOT NULL DEFAULT '',
  to_status TEXT NOT NULL DEFAULT '',
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  actor_id TEXT NOT NULL DEFAULT '',
  actor_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_imei_timeline_unit ON imei_timeline(imei_unit_id, created_at);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  imei_unit_id TEXT REFERENCES imei_units(id) ON DELETE SET NULL,
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'opening_balance','purchase_in','transfer_out','transfer_in',
    'adjustment_in','adjustment_out','stocktake_gain','stocktake_loss',
    'sale_out','return_in'
  )),
  qty_delta INTEGER NOT NULL CHECK (qty_delta <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  unit_cost NUMERIC NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  fx_rate_at_txn NUMERIC NOT NULL DEFAULT 1 CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  base_unit_cost NUMERIC NOT NULL DEFAULT 0 CHECK (base_unit_cost >= 0),
  base_total_cost NUMERIC NOT NULL DEFAULT 0 CHECK (base_total_cost >= 0),
  source_ref TEXT NOT NULL DEFAULT '',
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  actor_id TEXT NOT NULL DEFAULT '',
  actor_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_movements_source_ref ON stock_movements(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_stock_movements_branch_dt ON stock_movements(branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id, branch_id);

CREATE TABLE IF NOT EXISTS stock_transfers (
  id TEXT PRIMARY KEY,
  transfer_no TEXT UNIQUE NOT NULL,
  from_branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  to_branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  source_ref TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit','received','received_discrepancy','cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  dispatched_by TEXT NOT NULL DEFAULT '',
  dispatched_at TEXT NOT NULL,
  received_by TEXT NOT NULL DEFAULT '',
  received_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (from_branch_id <> to_branch_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transfers_source_ref ON stock_transfers(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_transfers_from ON stock_transfers(from_branch_id, status);
CREATE INDEX IF NOT EXISTS idx_transfers_to ON stock_transfers(to_branch_id, status);

CREATE TABLE IF NOT EXISTS stock_transfer_items (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  imei_unit_id TEXT REFERENCES imei_units(id) ON DELETE RESTRICT,
  expected_qty INTEGER NOT NULL CHECK (expected_qty > 0),
  scanned_qty INTEGER NOT NULL DEFAULT 0 CHECK (scanned_qty >= 0),
  received_qty INTEGER NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  unit_cost_base NUMERIC NOT NULL DEFAULT 0 CHECK (unit_cost_base >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transfer_items_tr ON stock_transfer_items(transfer_id);

CREATE TABLE IF NOT EXISTS stock_transfer_scans (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  transfer_item_id TEXT NOT NULL REFERENCES stock_transfer_items(id) ON DELETE CASCADE,
  scanned_code TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  scanned_by TEXT NOT NULL DEFAULT '',
  scanned_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transfer_scans_tr ON stock_transfer_scans(transfer_id);

CREATE TABLE IF NOT EXISTS stocktake_sessions (
  id TEXT PRIMARY KEY,
  session_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  scope TEXT NOT NULL DEFAULT 'full' CHECK (scope IN ('full','category')),
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  opened_by TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT '',
  approved_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stocktake_branch ON stocktake_sessions(branch_id, status);

CREATE TABLE IF NOT EXISTS stocktake_lines (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES stocktake_sessions(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  expected_qty INTEGER NOT NULL DEFAULT 0 CHECK (expected_qty >= 0),
  counted_qty INTEGER NOT NULL DEFAULT 0 CHECK (counted_qty >= 0),
  expected_imeis_json TEXT NOT NULL DEFAULT '[]',
  scanned_imeis_json TEXT NOT NULL DEFAULT '[]',
  unit_cost_base NUMERIC NOT NULL DEFAULT 0 CHECK (unit_cost_base >= 0),
  updated_at TEXT NOT NULL,
  UNIQUE(session_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_stocktake_lines_sess ON stocktake_lines(session_id);

CREATE TABLE IF NOT EXISTS stocktake_scans (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES stocktake_sessions(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  imei_unit_id TEXT REFERENCES imei_units(id) ON DELETE SET NULL,
  scanned_code TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  match_status TEXT NOT NULL DEFAULT 'matched' CHECK (match_status IN ('matched','unexpected','duplicate')),
  scanned_by TEXT NOT NULL DEFAULT '',
  scanned_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stocktake_scans_sess ON stocktake_scans(session_id, scanned_at);
