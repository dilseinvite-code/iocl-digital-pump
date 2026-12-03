-- Optional additive metadata only; never rebuild or alter operational tables.
CREATE TABLE IF NOT EXISTS forecourt_layouts (
  outlet_id TEXT PRIMARY KEY REFERENCES retail_outlets(id),
  dispenser_order_json TEXT NOT NULL,
  columns_count INTEGER NOT NULL CHECK(columns_count BETWEEN 1 AND 4),
  version INTEGER NOT NULL CHECK(version >= 1),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS forecourt_staff_contacts (
  staff_id TEXT PRIMARY KEY REFERENCES hr_staff(id),
  outlet_id TEXT NOT NULL REFERENCES retail_outlets(id),
  mobile TEXT,
  emergency_relationship TEXT,
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS forecourt_build_requests (
  outlet_id TEXT NOT NULL REFERENCES retail_outlets(id),
  request_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  dispenser_id TEXT NOT NULL REFERENCES dispensers(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (outlet_id, request_id)
);
