-- Migration 012: v6.10.5 cloud sync + cloud backup (existing free Neon PostgreSQL, no payment)
CREATE TABLE IF NOT EXISTS backup_chunks (
  snapshot_id TEXT NOT NULL REFERENCES backup_snapshots(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  data_b64 TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_backup_chunks_snapshot ON backup_chunks(snapshot_id, chunk_index);
INSERT INTO settings (key,value,updated_by,updated_at) VALUES
  ('cloud_sync_enabled','1','system',CURRENT_TIMESTAMP),
  ('cloud_backup_enabled','1','system',CURRENT_TIMESTAMP),
  ('backup_auto_enabled','1','system',CURRENT_TIMESTAMP)
ON CONFLICT (key) DO UPDATE SET value='1', updated_by='system', updated_at=CURRENT_TIMESTAMP;
