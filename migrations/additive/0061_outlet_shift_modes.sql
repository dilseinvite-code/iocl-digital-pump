-- Additive configuration only. Existing shifts, readings and receipts remain unchanged.
CREATE TABLE IF NOT EXISTS outlet_shift_modes (
  outlet_id TEXT PRIMARY KEY REFERENCES retail_outlets(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('EASY_24H','ADVANCE_SHIFTS')),
  full_day_template_id TEXT REFERENCES global_shift_templates(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
