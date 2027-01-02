-- Additive outbound-attempt ledger; no operational records changed.
CREATE TABLE IF NOT EXISTS openbsp_alert_attempts (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL,
  report_date TEXT NOT NULL,
  month TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('RESERVED','ACCEPTED','UNKNOWN')),
  provider_id TEXT,
  compliance_count INTEGER NOT NULL,
  operations_count INTEGER NOT NULL,
  UNIQUE(outlet_id, report_date)
);
CREATE INDEX IF NOT EXISTS openbsp_alert_attempts_month ON openbsp_alert_attempts(month);
