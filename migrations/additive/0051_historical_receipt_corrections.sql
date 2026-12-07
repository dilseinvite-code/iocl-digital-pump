-- Additive, explicitly authorized receipt-only corrections. No existing shift or entry changes.
CREATE TABLE IF NOT EXISTS historical_receipt_corrections (
  id TEXT PRIMARY KEY NOT NULL,
  operational_shift_id TEXT NOT NULL REFERENCES operational_shifts(id),
  outlet_id TEXT NOT NULL REFERENCES retail_outlets(id),
  business_date TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 10 AND 500),
  authorized_at TEXT NOT NULL,
  authorized_by_user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','FINALIZING','COMPLETED')),
  claim_at TEXT,
  baseline_json TEXT NOT NULL,
  approval_json TEXT,
  approved_at TEXT,
  approved_by_user_id TEXT REFERENCES users(id),
  CHECK ((status='PENDING' AND claim_at IS NULL AND approval_json IS NULL AND approved_at IS NULL AND approved_by_user_id IS NULL)
    OR (status='FINALIZING' AND claim_at IS NOT NULL AND approval_json IS NULL AND approved_at IS NULL AND approved_by_user_id IS NULL)
    OR (status='COMPLETED' AND claim_at IS NULL AND approval_json IS NOT NULL AND approved_at IS NOT NULL AND approved_by_user_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_historical_receipt_active ON historical_receipt_corrections(operational_shift_id) WHERE status IN ('PENDING','FINALIZING');
CREATE INDEX IF NOT EXISTS idx_historical_receipt_outlet ON historical_receipt_corrections(outlet_id,status,operational_shift_id);
