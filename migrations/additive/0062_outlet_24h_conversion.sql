-- Add only classification and policy enforcement. Never change existing shift IDs,
-- dates, templates, recorded times, stock, nozzle readings, receipts or finance.
INSERT OR IGNORE INTO permissions(id,code,name,description)
VALUES ('perm-outlet-shift-mode-manage','outlets.shift_mode.manage','Manage Pump Shift Modes','Enable or disable 24-hour operations for authorized retail outlets');
INSERT OR IGNORE INTO role_permissions(role_id,permission_id)
SELECT r.id,p.id FROM roles r,permissions p WHERE r.code='ADMIN' AND p.code='outlets.shift_mode.manage';

CREATE TABLE IF NOT EXISTS outlet_24h_shift_records (
  shift_id TEXT PRIMARY KEY NOT NULL REFERENCES operational_shifts(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK(source IN ('LEGACY_GENERAL','FULL_DAY')),
  classified_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_operational_shifts_outlet_date ON operational_shifts(outlet_id,business_date);

-- The policy is checked in the same transaction as opening an operational shift,
-- including concurrent opens and changes of outlet configuration.
CREATE TRIGGER IF NOT EXISTS outlet_24h_open_guard
BEFORE INSERT ON operational_shifts
WHEN NEW.status='OPEN'
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM operational_shifts s JOIN outlet_24h_shift_records h ON h.shift_id=s.id
    WHERE s.outlet_id=NEW.outlet_id AND s.business_date=NEW.business_date
  ) THEN RAISE(ABORT,'FULL_DAY_ALREADY_RECORDED') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM outlet_shift_modes m WHERE m.outlet_id=NEW.outlet_id AND m.mode='EASY_24H'
  ) AND EXISTS (
    SELECT 1 FROM operational_shifts s WHERE s.outlet_id=NEW.outlet_id AND s.business_date=NEW.business_date
  ) THEN RAISE(ABORT,'FULL_DAY_ALREADY_RECORDED') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM outlet_shift_modes m WHERE m.outlet_id=NEW.outlet_id AND m.mode='EASY_24H'
      AND (m.full_day_template_id IS NULL OR m.full_day_template_id<>NEW.shift_template_id
        OR NOT EXISTS (SELECT 1 FROM global_shift_templates t WHERE t.id=NEW.shift_template_id AND t.status='ACTIVE'
          AND (t.start_time=t.end_time OR ((CAST(substr(t.end_time,1,2) AS INTEGER)*60+CAST(substr(t.end_time,4,2) AS INTEGER)
            -CAST(substr(t.start_time,1,2) AS INTEGER)*60-CAST(substr(t.start_time,4,2) AS INTEGER)+1440)%1440)=1439)))
  ) THEN RAISE(ABORT,'FULL_DAY_TEMPLATE_REQUIRED') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM outlet_shift_modes m WHERE m.outlet_id=NEW.outlet_id AND m.mode='ADVANCE_SHIFTS'
  ) AND EXISTS (
    SELECT 1 FROM global_shift_templates t WHERE t.id=NEW.shift_template_id
      AND (t.start_time=t.end_time OR ((CAST(substr(t.end_time,1,2) AS INTEGER)*60+CAST(substr(t.end_time,4,2) AS INTEGER)
        -CAST(substr(t.start_time,1,2) AS INTEGER)*60-CAST(substr(t.start_time,4,2) AS INTEGER)+1440)%1440)=1439)
  ) THEN RAISE(ABORT,'SHIFT_WISE_TEMPLATE_REQUIRED') END;
END;

CREATE TRIGGER IF NOT EXISTS outlet_24h_record_open
AFTER INSERT ON operational_shifts
WHEN NEW.status='OPEN' AND EXISTS (
  SELECT 1 FROM outlet_shift_modes m WHERE m.outlet_id=NEW.outlet_id AND m.mode='EASY_24H'
)
BEGIN
  INSERT INTO outlet_24h_shift_records(shift_id,source,classified_at) VALUES(NEW.id,'FULL_DAY',NEW.created_at);
END;
