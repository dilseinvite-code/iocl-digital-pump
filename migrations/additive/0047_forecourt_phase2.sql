-- Additive presentation metadata and bulk request journal only.
CREATE TABLE IF NOT EXISTS forecourt_canvas_layouts (
  outlet_id TEXT PRIMARY KEY REFERENCES retail_outlets(id),
  nodes_json TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version >= 1),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS forecourt_bulk_duty_requests (
  outlet_id TEXT NOT NULL REFERENCES retail_outlets(id),
  request_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  assignment_ids_json TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (outlet_id, request_id)
);
