-- Additive: existing MFM records and historical shifts remain unchanged.
CREATE TABLE IF NOT EXISTS cng_outlet_configurations (
  outlet_id TEXT PRIMARY KEY REFERENCES retail_outlets(id),
  supply_mode TEXT NOT NULL CHECK(supply_mode IN ('PIPELINE','CASCADE')),
  meters_json TEXT NOT NULL CHECK(json_valid(meters_json) AND json_type(meters_json)='array' AND json_array_length(meters_json)>0),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cng_shift_workstreams (
  operational_shift_id TEXT PRIMARY KEY REFERENCES operational_shifts(id),
  outlet_id TEXT NOT NULL REFERENCES retail_outlets(id),
  supply_mode TEXT NOT NULL CHECK(supply_mode IN ('PIPELINE','CASCADE')),
  meters_json TEXT NOT NULL CHECK(json_valid(meters_json) AND json_type(meters_json)='array' AND json_array_length(meters_json)>0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','COMPLETED')),
  evidence_json TEXT CHECK(evidence_json IS NULL OR json_valid(evidence_json)),
  net_sales_kg_milliunits INTEGER CHECK(net_sales_kg_milliunits IS NULL OR net_sales_kg_milliunits>=0),
  grid_intake_kg_milliunits INTEGER CHECK(grid_intake_kg_milliunits IS NULL OR grid_intake_kg_milliunits>=0),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at TEXT NOT NULL,
  CHECK(status!='COMPLETED' OR (evidence_json IS NOT NULL AND net_sales_kg_milliunits IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_cng_workstreams_outlet_status ON cng_shift_workstreams(outlet_id,status);
CREATE TRIGGER IF NOT EXISTS cng_workstream_insert_guard BEFORE INSERT ON cng_shift_workstreams
BEGIN
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM operational_shifts s JOIN operational_shift_product_prices p ON p.operational_shift_id=s.id AND p.outlet_id=s.outlet_id
 WHERE s.id=NEW.operational_shift_id AND s.outlet_id=NEW.outlet_id AND s.status='OPEN' AND p.product_category='CNG' AND p.unit='KG' AND p.price_paise_per_unit>0)
 OR EXISTS (SELECT 1 FROM cng_shift_logs WHERE operational_shift_id=NEW.operational_shift_id)
 OR EXISTS (SELECT 1 FROM shift_financial_reconciliations WHERE operational_shift_id=NEW.operational_shift_id)
 THEN RAISE(ABORT,'CNG_WORKSTREAM_ATTACH_NOT_ALLOWED') END;
END;
CREATE TRIGGER IF NOT EXISTS cng_workstream_update_guard BEFORE UPDATE ON cng_shift_workstreams
BEGIN
 SELECT CASE WHEN OLD.status!='PENDING' OR NEW.operational_shift_id!=OLD.operational_shift_id OR NEW.outlet_id!=OLD.outlet_id
 OR NEW.supply_mode!=OLD.supply_mode OR NEW.meters_json!=OLD.meters_json OR NEW.revision!=OLD.revision+1
 OR EXISTS (SELECT 1 FROM shift_financial_reconciliations WHERE operational_shift_id=OLD.operational_shift_id)
 OR NOT EXISTS (SELECT 1 FROM operational_shifts s WHERE s.id=OLD.operational_shift_id AND s.outlet_id=OLD.outlet_id AND
 (s.status='OPEN' OR (s.status='CLOSED' AND EXISTS (SELECT 1 FROM deferred_shift_finance d WHERE d.operational_shift_id=s.id AND d.outlet_id=s.outlet_id AND d.finance_status='PENDING'))))
 THEN RAISE(ABORT,'CNG_WORKSTREAM_LOCKED') END;
END;
CREATE TRIGGER IF NOT EXISTS cng_legacy_insert_guard BEFORE INSERT ON cng_shift_logs
WHEN EXISTS (SELECT 1 FROM cng_shift_workstreams WHERE operational_shift_id=NEW.operational_shift_id)
BEGIN SELECT RAISE(ABORT,'CNG_USE_CONFIGURED_WORKSTREAM'); END;
CREATE TRIGGER IF NOT EXISTS cng_legacy_update_guard BEFORE UPDATE ON cng_shift_logs
WHEN EXISTS (SELECT 1 FROM cng_shift_workstreams WHERE operational_shift_id=NEW.operational_shift_id)
BEGIN SELECT RAISE(ABORT,'CNG_USE_CONFIGURED_WORKSTREAM'); END;
CREATE TRIGGER IF NOT EXISTS cng_finance_pending_guard BEFORE INSERT ON shift_financial_reconciliations
WHEN EXISTS (SELECT 1 FROM cng_shift_workstreams WHERE operational_shift_id=NEW.operational_shift_id AND status!='COMPLETED')
BEGIN SELECT RAISE(ABORT,'INCOMPLETE_CNG_DATA'); END;
-- The legacy test reset does not inventory this evidence yet. Fail closed instead of deleting it.
CREATE TRIGGER IF NOT EXISTS cng_workstream_shift_delete_guard BEFORE DELETE ON operational_shifts
WHEN EXISTS (SELECT 1 FROM cng_shift_workstreams WHERE operational_shift_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'CNG_WORKSTREAM_PROTECTED'); END;
CREATE TRIGGER IF NOT EXISTS cng_config_audit_insert AFTER INSERT ON cng_outlet_configurations
BEGIN INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,created_at)
VALUES('aud-'||lower(hex(randomblob(16))),NEW.updated_by,'CNG_CONFIGURATION_CREATE','RETAIL_OUTLET',NEW.outlet_id,
json_object('mode',NEW.supply_mode,'meters',json(NEW.meters_json)),NEW.updated_at); END;
CREATE TRIGGER IF NOT EXISTS cng_config_audit_update AFTER UPDATE ON cng_outlet_configurations
BEGIN INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,created_at)
VALUES('aud-'||lower(hex(randomblob(16))),NEW.updated_by,'CNG_CONFIGURATION_UPDATE','RETAIL_OUTLET',NEW.outlet_id,
json_object('mode',OLD.supply_mode,'meters',json(OLD.meters_json)),json_object('mode',NEW.supply_mode,'meters',json(NEW.meters_json)),NEW.updated_at); END;
CREATE TRIGGER IF NOT EXISTS cng_workstream_audit_insert AFTER INSERT ON cng_shift_workstreams
BEGIN INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,new_value_json,created_at)
VALUES('aud-'||lower(hex(randomblob(16))),NEW.updated_by,'CNG_WORKSTREAM_ATTACH','OPERATIONAL_SHIFT',NEW.operational_shift_id,
json_object('mode',NEW.supply_mode,'meters',json(NEW.meters_json)),NEW.updated_at); END;
CREATE TRIGGER IF NOT EXISTS cng_workstream_audit_update AFTER UPDATE ON cng_shift_workstreams
BEGIN INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,created_at)
VALUES('aud-'||lower(hex(randomblob(16))),NEW.updated_by,CASE WHEN NEW.status='COMPLETED' THEN 'CNG_WORKSTREAM_COMPLETE' ELSE 'CNG_WORKSTREAM_SAVE' END,'OPERATIONAL_SHIFT',NEW.operational_shift_id,
json_object('status',OLD.status,'revision',OLD.revision,'evidence',json(OLD.evidence_json)),json_object('status',NEW.status,'revision',NEW.revision,'evidence',json(NEW.evidence_json),'salesKgMilliunits',NEW.net_sales_kg_milliunits),NEW.updated_at); END;
