-- Opt-in publication metadata only; no outlet is published on migration.
CREATE TABLE IF NOT EXISTS public_fuel_settings (
  outlet_id TEXT PRIMARY KEY REFERENCES retail_outlets(id),
  public_id TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  version INTEGER NOT NULL CHECK(version>=1),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
