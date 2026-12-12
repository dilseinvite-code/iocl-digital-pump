-- Independent receipt document register, no updates to existing operational records.
CREATE TABLE IF NOT EXISTS independent_fuel_receipts (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES retail_outlets(id),
  invoice_number TEXT NOT NULL,
  arrival_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','REVIEWED')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  tanks_json TEXT NOT NULL CHECK(json_valid(tanks_json)),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  CHECK((status='DRAFT' AND reviewed_by IS NULL AND reviewed_at IS NULL) OR (status='REVIEWED' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_independent_receipt_invoice ON independent_fuel_receipts(outlet_id, invoice_number COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_independent_receipt_outlet_date ON independent_fuel_receipts(outlet_id,arrival_date,status);
