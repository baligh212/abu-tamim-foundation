-- Migration 005: Phase 4 customer file link to service desk
ALTER TABLE service_jobs ADD COLUMN customer_id TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_service_jobs_customer ON service_jobs(customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_customers_branch_phone ON customers(branch_id, phone);
