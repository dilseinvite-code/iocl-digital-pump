-- Explicitly deferred receipt workstream only. Historical shifts untouched.
CREATE TABLE IF NOT EXISTS deferred_shift_receipts (
  operational_shift_id TEXT PRIMARY KEY NOT NULL REFERENCES deferred_shift_finance(operational_shift_id),
  outlet_id TEXT NOT NULL REFERENCES retail_outlets(id),
  receipt_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (receipt_status IN ('PENDING','COMPLETED','FINALIZING')),
  claim_at TEXT,
  receipt_closed_at TEXT,
  receipt_closed_by_user_id TEXT REFERENCES users(id),
  CHECK ((receipt_status = 'PENDING' AND claim_at IS NULL AND receipt_closed_at IS NULL AND receipt_closed_by_user_id IS NULL)
      OR (receipt_status = 'FINALIZING' AND claim_at IS NOT NULL AND receipt_closed_at IS NULL AND receipt_closed_by_user_id IS NULL)
      OR (receipt_status = 'COMPLETED' AND claim_at IS NULL AND receipt_closed_at IS NOT NULL AND receipt_closed_by_user_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_deferred_shift_receipts_outlet_status ON deferred_shift_receipts(outlet_id,receipt_status);
