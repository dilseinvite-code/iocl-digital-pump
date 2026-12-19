-- Allow explicit reconfiguration only before any CNG evidence has been saved.
-- No existing operational data is changed by this schema migration.
DROP TRIGGER IF EXISTS cng_workstream_update_guard;
CREATE TRIGGER cng_workstream_update_guard BEFORE UPDATE ON cng_shift_workstreams
BEGIN
 SELECT CASE WHEN OLD.status!='PENDING' OR NEW.operational_shift_id!=OLD.operational_shift_id OR NEW.outlet_id!=OLD.outlet_id
 OR NEW.revision!=OLD.revision+1
 OR EXISTS (SELECT 1 FROM shift_financial_reconciliations WHERE operational_shift_id=OLD.operational_shift_id)
 OR NOT EXISTS (SELECT 1 FROM operational_shifts s WHERE s.id=OLD.operational_shift_id AND s.outlet_id=OLD.outlet_id AND
 (s.status='OPEN' OR (s.status='CLOSED' AND EXISTS (SELECT 1 FROM deferred_shift_finance d WHERE d.operational_shift_id=s.id AND d.outlet_id=s.outlet_id AND d.finance_status='PENDING'))))
 OR ((NEW.supply_mode!=OLD.supply_mode OR NEW.meters_json!=OLD.meters_json) AND NOT (
 OLD.evidence_json IS NULL AND OLD.net_sales_kg_milliunits IS NULL AND OLD.grid_intake_kg_milliunits IS NULL
 AND NEW.status='PENDING' AND NEW.evidence_json IS NULL AND NEW.net_sales_kg_milliunits IS NULL AND NEW.grid_intake_kg_milliunits IS NULL
 AND EXISTS (SELECT 1 FROM operational_shifts s WHERE s.id=OLD.operational_shift_id AND s.outlet_id=OLD.outlet_id AND s.status='OPEN')
 AND NOT EXISTS (SELECT 1 FROM cng_shift_logs WHERE operational_shift_id=OLD.operational_shift_id)
 AND EXISTS (SELECT 1 FROM cng_outlet_configurations c WHERE c.outlet_id=OLD.outlet_id AND c.supply_mode=NEW.supply_mode AND c.meters_json=NEW.meters_json)
 )) THEN RAISE(ABORT,'CNG_WORKSTREAM_LOCKED') END;
END;
DROP TRIGGER IF EXISTS cng_workstream_audit_update;
CREATE TRIGGER cng_workstream_audit_update AFTER UPDATE ON cng_shift_workstreams
BEGIN INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,created_at)
VALUES('aud-'||lower(hex(randomblob(16))),NEW.updated_by,CASE WHEN NEW.supply_mode!=OLD.supply_mode OR NEW.meters_json!=OLD.meters_json THEN 'CNG_WORKSTREAM_RECONFIGURE' WHEN NEW.status='COMPLETED' THEN 'CNG_WORKSTREAM_COMPLETE' ELSE 'CNG_WORKSTREAM_SAVE' END,'OPERATIONAL_SHIFT',NEW.operational_shift_id,
json_object('status',OLD.status,'revision',OLD.revision,'mode',OLD.supply_mode,'meters',json(OLD.meters_json),'evidence',json(OLD.evidence_json)),json_object('status',NEW.status,'revision',NEW.revision,'mode',NEW.supply_mode,'meters',json(NEW.meters_json),'evidence',json(NEW.evidence_json),'salesKgMilliunits',NEW.net_sales_kg_milliunits),NEW.updated_at); END;
