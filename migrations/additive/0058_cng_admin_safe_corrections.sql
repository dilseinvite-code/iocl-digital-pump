-- Immutable before-images; no operational rows are modified on migration.
CREATE TABLE cng_admin_corrections (
 id TEXT PRIMARY KEY,
 shift_id TEXT NOT NULL REFERENCES operational_shifts(id),
 outlet_id TEXT NOT NULL REFERENCES retail_outlets(id),
 revision INTEGER NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('ARCHIVE','REOPEN','RESTORE')),
 source_id TEXT REFERENCES cng_admin_corrections(id),
 reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 5 AND 500),
 actor_id TEXT NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL,
 before_status TEXT NOT NULL,
 before_mode TEXT NOT NULL,
 before_meters TEXT NOT NULL CHECK(json_valid(before_meters)),
 before_evidence TEXT CHECK(before_evidence IS NULL OR json_valid(before_evidence)),
 before_sales INTEGER,
 before_grid INTEGER,
 UNIQUE(shift_id,revision),
 CHECK((action='RESTORE')=(source_id IS NOT NULL))
);
CREATE TRIGGER cng_admin_correction_immutable_update BEFORE UPDATE ON cng_admin_corrections
BEGIN SELECT RAISE(ABORT,'CNG_CORRECTION_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER cng_admin_correction_immutable_delete BEFORE DELETE ON cng_admin_corrections
BEGIN SELECT RAISE(ABORT,'CNG_CORRECTION_HISTORY_IMMUTABLE'); END;
DROP TRIGGER IF EXISTS cng_workstream_update_guard;
CREATE TRIGGER cng_workstream_update_guard BEFORE UPDATE ON cng_shift_workstreams
BEGIN
 SELECT CASE WHEN (OLD.status!='PENDING' AND NOT EXISTS (
 SELECT 1 FROM cng_admin_corrections a
 WHERE a.shift_id=OLD.operational_shift_id AND a.outlet_id=OLD.outlet_id
 AND a.revision=OLD.revision AND a.actor_id=NEW.updated_by AND a.created_at=NEW.updated_at
 AND a.action IN ('ARCHIVE','REOPEN') AND NEW.status='PENDING'
 AND NEW.supply_mode=OLD.supply_mode AND NEW.meters_json=OLD.meters_json
 AND ((a.action='ARCHIVE' AND NEW.evidence_json IS NULL AND NEW.net_sales_kg_milliunits IS NULL AND NEW.grid_intake_kg_milliunits IS NULL)
 OR (a.action='REOPEN' AND NEW.evidence_json IS OLD.evidence_json AND NEW.net_sales_kg_milliunits IS OLD.net_sales_kg_milliunits AND NEW.grid_intake_kg_milliunits IS OLD.grid_intake_kg_milliunits))
 )) OR NEW.operational_shift_id!=OLD.operational_shift_id OR NEW.outlet_id!=OLD.outlet_id
 OR NEW.revision!=OLD.revision+1
 OR EXISTS (SELECT 1 FROM shift_financial_reconciliations WHERE operational_shift_id=OLD.operational_shift_id)
 OR NOT EXISTS (SELECT 1 FROM operational_shifts s WHERE s.id=OLD.operational_shift_id AND s.outlet_id=OLD.outlet_id AND
 (s.status='OPEN' OR (s.status='CLOSED' AND EXISTS (SELECT 1 FROM deferred_shift_finance d WHERE d.operational_shift_id=s.id AND d.outlet_id=s.outlet_id AND d.finance_status='PENDING'))))
 OR ((NEW.supply_mode!=OLD.supply_mode OR NEW.meters_json!=OLD.meters_json) AND NOT (
 OLD.evidence_json IS NULL AND OLD.net_sales_kg_milliunits IS NULL AND OLD.grid_intake_kg_milliunits IS NULL
 AND NEW.status='PENDING' AND NEW.evidence_json IS NULL AND NEW.net_sales_kg_milliunits IS NULL AND NEW.grid_intake_kg_milliunits IS NULL
 AND NOT EXISTS (SELECT 1 FROM cng_shift_logs WHERE operational_shift_id=OLD.operational_shift_id)
 AND EXISTS (SELECT 1 FROM cng_outlet_configurations c WHERE c.outlet_id=OLD.outlet_id AND c.supply_mode=NEW.supply_mode AND c.meters_json=NEW.meters_json)
 )) THEN RAISE(ABORT,'CNG_WORKSTREAM_LOCKED') END;
END;

-- One INSERT atomically captures the before-image, changes the workstream,
-- and records the audit event. Never reopens liquid or finalized finance.
CREATE TRIGGER cng_admin_correction_verify BEFORE INSERT ON cng_admin_corrections
BEGIN
 SELECT CASE WHEN NOT EXISTS (
 SELECT 1 FROM cng_shift_workstreams w JOIN operational_shifts s ON s.id=w.operational_shift_id AND s.outlet_id=w.outlet_id
 WHERE w.operational_shift_id=NEW.shift_id AND w.outlet_id=NEW.outlet_id AND w.revision=NEW.revision
 AND w.status=NEW.before_status AND w.supply_mode=NEW.before_mode AND w.meters_json=NEW.before_meters
 AND w.evidence_json IS NEW.before_evidence AND w.net_sales_kg_milliunits IS NEW.before_sales AND w.grid_intake_kg_milliunits IS NEW.before_grid
 AND (s.status='OPEN' OR (s.status='CLOSED' AND EXISTS(SELECT 1 FROM deferred_shift_finance f WHERE f.operational_shift_id=s.id AND f.finance_status='PENDING')))
 AND NOT EXISTS(SELECT 1 FROM shift_financial_reconciliations f WHERE f.operational_shift_id=s.id)
 AND NOT EXISTS(SELECT 1 FROM operational_shifts later
 WHERE later.outlet_id=s.outlet_id AND later.id<>s.id
 AND (later.business_date>s.business_date OR (later.business_date=s.business_date AND later.started_at>=s.started_at))
 AND (EXISTS(SELECT 1 FROM cng_shift_workstreams x WHERE x.operational_shift_id=later.id AND x.evidence_json IS NOT NULL)
 OR EXISTS(SELECT 1 FROM cng_shift_logs l WHERE l.operational_shift_id=later.id)))
 AND (
 (NEW.action='ARCHIVE' AND w.evidence_json IS NOT NULL)
 OR (NEW.action='REOPEN' AND w.status='COMPLETED' AND w.evidence_json IS NOT NULL)
 OR (NEW.action='RESTORE' AND w.status='PENDING' AND EXISTS(
 SELECT 1 FROM cng_admin_corrections a WHERE a.id=NEW.source_id AND a.shift_id=NEW.shift_id AND a.outlet_id=NEW.outlet_id
 AND a.action IN ('ARCHIVE','REOPEN') AND a.revision+1=w.revision
 AND a.before_mode=w.supply_mode AND a.before_meters=w.meters_json
 AND ((a.action='ARCHIVE' AND w.evidence_json IS NULL AND w.net_sales_kg_milliunits IS NULL AND w.grid_intake_kg_milliunits IS NULL)
 OR (a.action='REOPEN' AND w.evidence_json IS a.before_evidence AND w.net_sales_kg_milliunits IS a.before_sales AND w.grid_intake_kg_milliunits IS a.before_grid))
 ))
 ))
 THEN RAISE(ABORT,'CNG_CORRECTION_BLOCKED') END;
END;
CREATE TRIGGER cng_admin_correction_apply AFTER INSERT ON cng_admin_corrections
BEGIN
 UPDATE cng_shift_workstreams SET
 status=CASE WHEN NEW.action='RESTORE' THEN (SELECT before_status FROM cng_admin_corrections WHERE id=NEW.source_id) ELSE 'PENDING' END,
 evidence_json=CASE NEW.action WHEN 'RESTORE' THEN (SELECT before_evidence FROM cng_admin_corrections WHERE id=NEW.source_id) WHEN 'REOPEN' THEN NEW.before_evidence ELSE NULL END,
 net_sales_kg_milliunits=CASE NEW.action WHEN 'RESTORE' THEN (SELECT before_sales FROM cng_admin_corrections WHERE id=NEW.source_id) WHEN 'REOPEN' THEN NEW.before_sales ELSE NULL END,
 grid_intake_kg_milliunits=CASE NEW.action WHEN 'RESTORE' THEN (SELECT before_grid FROM cng_admin_corrections WHERE id=NEW.source_id) WHEN 'REOPEN' THEN NEW.before_grid ELSE NULL END,
 revision=revision+1,updated_by=NEW.actor_id,updated_at=NEW.created_at
 WHERE operational_shift_id=NEW.shift_id AND revision=NEW.revision;
 INSERT INTO audit_logs(id,user_id,action,entity_type,entity_id,old_value_json,new_value_json,created_at)
 VALUES('aud-'||NEW.id,NEW.actor_id,'CNG_ADMIN_'||NEW.action,'OPERATIONAL_SHIFT',NEW.shift_id,
 json_object('revision',NEW.revision,'status',NEW.before_status,'evidence',json(NEW.before_evidence),'salesKgMilliunits',NEW.before_sales),
 json_object('correctionId',NEW.id,'sourceId',NEW.source_id,'reason',NEW.reason),NEW.created_at);
END;
