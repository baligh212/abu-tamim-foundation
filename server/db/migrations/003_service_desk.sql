-- Migration 003: Service desk (hardware repair + software programming), branch-isolated
CREATE TABLE IF NOT EXISTS service_jobs (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  job_no TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('hardware','software')),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','diagnosing','awaiting_approval','in_progress','quality_check','ready','delivered','cancelled')),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  device_brand TEXT NOT NULL DEFAULT '',
  device_model TEXT NOT NULL DEFAULT '',
  imei TEXT NOT NULL DEFAULT '',
  issue TEXT NOT NULL,
  accessories TEXT NOT NULL DEFAULT '',
  ownership_proof INTEGER NOT NULL DEFAULT 0,
  customer_consent INTEGER NOT NULL DEFAULT 0,
  backup_choice TEXT NOT NULL DEFAULT '' CHECK (backup_choice IN ('','backup','no_backup')),
  data_loss_ack INTEGER NOT NULL DEFAULT 0,
  estimated_amount REAL,
  estimate_currency TEXT NOT NULL DEFAULT '' CHECK (estimate_currency IN ('','YER','SAR','USD')),
  received_by TEXT NOT NULL DEFAULT '',
  assigned_to TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS service_job_events (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES service_jobs(id),
  branch_id TEXT NOT NULL,
  from_status TEXT NOT NULL DEFAULT '',
  to_status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_service_jobs_branch_status ON service_jobs(branch_id,status);
CREATE INDEX IF NOT EXISTS idx_service_events_job ON service_job_events(job_id,created_at);
