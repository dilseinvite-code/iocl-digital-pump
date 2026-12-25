-- Additive sandbox-only delivery fence and audit receipt.
-- Contains no recipient numbers, message bodies, or API credentials.
CREATE TABLE IF NOT EXISTS whatsapp_sandbox_tests (
  run_id TEXT PRIMARY KEY NOT NULL,
  actor_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RESERVED','ACCEPTED','REJECTED','UNKNOWN')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  provider_message_id TEXT
);
