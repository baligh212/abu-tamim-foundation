-- Migration 006: Public RTL Storefront, Offline Sync & Conflict Resolution, AI Assistant Logs, Official Android Releases & Legacy Data Migration Jobs

CREATE TABLE IF NOT EXISTS storefront_listings (
  id TEXT PRIMARY KEY,
  product_id TEXT UNIQUE NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  slug TEXT UNIQUE NOT NULL,
  public_title TEXT NOT NULL,
  public_description TEXT NOT NULL DEFAULT '',
  badge_text TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  display_price_override NUMERIC NOT NULL DEFAULT 0 CHECK (display_price_override >= 0),
  featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0,1)),
  published INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 100,
  updated_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_storefront_listings_pub ON storefront_listings(published, featured, sort_order);

CREATE TABLE IF NOT EXISTS storefront_orders (
  id TEXT PRIMARY KEY,
  order_no TEXT UNIQUE NOT NULL,
  tracking_token TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  source_ref TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_whatsapp TEXT NOT NULL DEFAULT '',
  delivery_type TEXT NOT NULL DEFAULT 'pickup' CHECK (delivery_type IN ('pickup','delivery')),
  delivery_address TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'SAR' CHECK (currency IN ('SAR','YER','USD')),
  fx_rate_at_txn NUMERIC NOT NULL DEFAULT 1 CHECK (fx_rate_at_txn > 0),
  base_currency TEXT NOT NULL DEFAULT 'SAR' CHECK (base_currency IN ('SAR','YER','USD')),
  total_amount NUMERIC NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  base_total_amount NUMERIC NOT NULL DEFAULT 0 CHECK (base_total_amount >= 0),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','confirmed','preparing','ready','completed','cancelled')),
  whatsapp_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  handled_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_storefront_orders_source_ref ON storefront_orders(source_ref) WHERE source_ref <> '';
CREATE INDEX IF NOT EXISTS idx_storefront_orders_branch ON storefront_orders(branch_id, status, created_at);

CREATE TABLE IF NOT EXISTS storefront_order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES storefront_orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price NUMERIC NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC NOT NULL CHECK (line_total >= 0),
  base_line_total NUMERIC NOT NULL CHECK (base_line_total >= 0),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_storefront_order_items_ord ON storefront_order_items(order_id);

CREATE TABLE IF NOT EXISTS offline_sync_batches (
  id TEXT PRIMARY KEY,
  batch_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  device_id TEXT NOT NULL DEFAULT '',
  ops_count INTEGER NOT NULL DEFAULT 0 CHECK (ops_count >= 0),
  applied_count INTEGER NOT NULL DEFAULT 0 CHECK (applied_count >= 0),
  duplicate_count INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_count >= 0),
  conflict_count INTEGER NOT NULL DEFAULT 0 CHECK (conflict_count >= 0),
  status TEXT NOT NULL DEFAULT 'processed' CHECK (status IN ('processed','partial_conflicts')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_batches_branch ON offline_sync_batches(branch_id, created_at);

CREATE TABLE IF NOT EXISTS sync_conflicts (
  id TEXT PRIMARY KEY,
  conflict_no TEXT UNIQUE NOT NULL,
  batch_id TEXT REFERENCES offline_sync_batches(id) ON DELETE SET NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  client_key TEXT NOT NULL DEFAULT '',
  op_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  client_version TEXT NOT NULL DEFAULT '',
  server_version TEXT NOT NULL DEFAULT '',
  client_payload_json TEXT NOT NULL DEFAULT '{}',
  server_payload_json TEXT NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved_server','resolved_client','dismissed')),
  resolution_note TEXT NOT NULL DEFAULT '',
  resolved_by TEXT NOT NULL DEFAULT '',
  resolved_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_branch_status ON sync_conflicts(branch_id, status, created_at);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  intent TEXT NOT NULL DEFAULT 'general',
  prompt_text TEXT NOT NULL,
  response_text TEXT NOT NULL,
  context_json TEXT NOT NULL DEFAULT '{}',
  model_mode TEXT NOT NULL DEFAULT 'local_erp_engine' CHECK (model_mode IN ('local_erp_engine','gemini_api')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_conv_user ON ai_conversations(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_conv_branch ON ai_conversations(branch_id, created_at);

CREATE TABLE IF NOT EXISTS android_app_releases (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL DEFAULT 'com.abutamim.erp',
  version_code INTEGER UNIQUE NOT NULL CHECK (version_code > 0),
  version_name TEXT NOT NULL,
  min_supported_version_code INTEGER NOT NULL DEFAULT 1 CHECK (min_supported_version_code > 0),
  force_update INTEGER NOT NULL DEFAULT 0 CHECK (force_update IN (0,1)),
  download_url TEXT NOT NULL DEFAULT '',
  sha256 TEXT NOT NULL DEFAULT '',
  release_notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  published_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_android_releases_active ON android_app_releases(app_id, active, version_code);

CREATE TABLE IF NOT EXISTS data_migration_jobs (
  id TEXT PRIMARY KEY,
  job_no TEXT UNIQUE NOT NULL,
  branch_id TEXT NOT NULL DEFAULT '',
  source_system TEXT NOT NULL DEFAULT 'legacy_v33' CHECK (source_system IN ('legacy_v33','json_backup','csv_import')),
  mode TEXT NOT NULL DEFAULT 'dry_run' CHECK (mode IN ('dry_run','commit')),
  entity_scope TEXT NOT NULL DEFAULT 'all',
  total_records INTEGER NOT NULL DEFAULT 0 CHECK (total_records >= 0),
  imported_count INTEGER NOT NULL DEFAULT 0 CHECK (imported_count >= 0),
  skipped_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  report_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','failed')),
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_migration_jobs_dt ON data_migration_jobs(created_at);
