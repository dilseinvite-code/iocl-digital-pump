-- Additive split claim ledgers; existing payroll and payments remain unchanged.
CREATE TABLE IF NOT EXISTS payroll_provider_claims (
 id TEXT PRIMARY KEY, outlet_id TEXT NOT NULL REFERENCES retail_outlets(id), month TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('WAGES_MISC','INCENTIVE')),
 subject_id TEXT NOT NULL, subject_name TEXT NOT NULL, staff_id TEXT REFERENCES hr_staff(id), provider_id TEXT REFERENCES service_providers(id),
 skill_category TEXT, wage_paise INTEGER NOT NULL CHECK(wage_paise>=0), misc_paise INTEGER NOT NULL CHECK(misc_paise>=0), incentive_paise INTEGER NOT NULL CHECK(incentive_paise>=0),
 deduction_paise INTEGER NOT NULL CHECK(deduction_paise>=0), statutory_paise INTEGER NOT NULL CHECK(statutory_paise>=0), fixed_paise INTEGER NOT NULL CHECK(fixed_paise>=0),
 net_paise INTEGER NOT NULL CHECK(net_paise>=0), basis_json TEXT NOT NULL, remarks TEXT NOT NULL,
 stage TEXT NOT NULL DEFAULT 'DRAFT' CHECK(stage IN ('DRAFT','CSP','BUSINESS_MANAGER','DIVISIONAL_MANAGER','CHIEF_FINANCE_MANAGER','DIVISIONAL_HEAD','APPROVED','RETURNED')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0), created_by TEXT NOT NULL REFERENCES users(id), last_actor_id TEXT NOT NULL REFERENCES users(id), last_actor_role TEXT NOT NULL,
 stage_since TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_action TEXT NOT NULL, last_note TEXT NOT NULL DEFAULT '',
 CHECK(provider_id IS NOT NULL AND provider_id=subject_id AND staff_id IS NULL AND deduction_paise=0),
 CHECK((kind='WAGES_MISC' AND incentive_paise=0 AND net_paise=wage_paise+statutory_paise+misc_paise+fixed_paise) OR (kind='INCENTIVE' AND wage_paise=0 AND statutory_paise=0 AND misc_paise=0 AND fixed_paise=0 AND net_paise=incentive_paise)),
 CHECK(kind='INCENTIVE' OR stage<>'CHIEF_FINANCE_MANAGER'),
 UNIQUE(outlet_id,month,kind)
);
CREATE INDEX IF NOT EXISTS payroll_split_outlet_month ON payroll_provider_claims(outlet_id,month,stage);
CREATE TABLE IF NOT EXISTS payroll_provider_claim_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, record_id TEXT NOT NULL REFERENCES payroll_provider_claims(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL, stage TEXT NOT NULL, action TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES users(id), actor_role TEXT NOT NULL,
 actor_name TEXT NOT NULL, recorded_at TEXT NOT NULL, stage_since TEXT NOT NULL, remarks TEXT NOT NULL, snapshot_json TEXT NOT NULL,
 UNIQUE(record_id,version)
);
CREATE TRIGGER IF NOT EXISTS payroll_split_created AFTER INSERT ON payroll_provider_claims BEGIN
 INSERT INTO payroll_provider_claim_events(record_id,version,stage,action,actor_id,actor_role,actor_name,recorded_at,stage_since,remarks,snapshot_json)
 SELECT NEW.id,NEW.version,NEW.stage,NEW.last_action,NEW.last_actor_id,NEW.last_actor_role,COALESCE((SELECT name FROM users WHERE id=NEW.last_actor_id),NEW.last_actor_id),NEW.updated_at,NEW.stage_since,NEW.last_note,
 json_object('wagePaise',NEW.wage_paise,'miscPaise',NEW.misc_paise,'incentivePaise',NEW.incentive_paise,'deductionPaise',NEW.deduction_paise,'statutoryPaise',NEW.statutory_paise,'fixedPaise',NEW.fixed_paise,'netPaise',NEW.net_paise,'basis',json(NEW.basis_json),'remarks',NEW.remarks);
END;
CREATE TRIGGER IF NOT EXISTS payroll_split_changed AFTER UPDATE ON payroll_provider_claims WHEN NEW.version=OLD.version+1 BEGIN
 INSERT INTO payroll_provider_claim_events(record_id,version,stage,action,actor_id,actor_role,actor_name,recorded_at,stage_since,remarks,snapshot_json)
 SELECT NEW.id,NEW.version,NEW.stage,NEW.last_action,NEW.last_actor_id,NEW.last_actor_role,COALESCE((SELECT name FROM users WHERE id=NEW.last_actor_id),NEW.last_actor_id),NEW.updated_at,NEW.stage_since,NEW.last_note,
 json_object('wagePaise',NEW.wage_paise,'miscPaise',NEW.misc_paise,'incentivePaise',NEW.incentive_paise,'deductionPaise',NEW.deduction_paise,'statutoryPaise',NEW.statutory_paise,'fixedPaise',NEW.fixed_paise,'netPaise',NEW.net_paise,'basis',json(NEW.basis_json),'remarks',NEW.remarks);
END;
CREATE TABLE IF NOT EXISTS payroll_provider_claim_payments (
 id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES payroll_provider_claims(id) ON DELETE RESTRICT, amount_paise INTEGER NOT NULL CHECK(amount_paise>0),
 payment_date TEXT NOT NULL, reference TEXT NOT NULL, evidence_document_id TEXT NOT NULL REFERENCES documents(id), recorded_by TEXT NOT NULL REFERENCES users(id),
 recorded_at TEXT NOT NULL, UNIQUE(record_id,reference)
);
CREATE TRIGGER IF NOT EXISTS payroll_split_payment_guard BEFORE INSERT ON payroll_provider_claim_payments BEGIN
 SELECT CASE WHEN (SELECT stage FROM payroll_provider_claims WHERE id=NEW.record_id)<>'APPROVED' THEN RAISE(ABORT,'Provider claim requires final approval') END;
 SELECT CASE WHEN NEW.amount_paise+COALESCE((SELECT SUM(amount_paise) FROM payroll_provider_claim_payments WHERE record_id=NEW.record_id),0)>(SELECT net_paise FROM payroll_provider_claims WHERE id=NEW.record_id) THEN RAISE(ABORT,'Payment exceeds recorded amount') END;
END;
CREATE TRIGGER IF NOT EXISTS payroll_split_no_reduce_below_paid BEFORE UPDATE ON payroll_provider_claims BEGIN
 SELECT CASE WHEN NEW.net_paise<COALESCE((SELECT SUM(amount_paise) FROM payroll_provider_claim_payments WHERE record_id=NEW.id),0) THEN RAISE(ABORT,'Recorded payments exceed revised amount') END;
END;
-- Reject overlap with previous combined provider records; legacy records are never rewritten.
CREATE TRIGGER IF NOT EXISTS payroll_split_no_combined BEFORE INSERT ON payroll_provider_claims BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payroll_records WHERE outlet_id=NEW.outlet_id AND month=NEW.month AND kind='PROVIDER') THEN RAISE(ABORT,'Provider claim requires legacy overlap review') END;
END;
CREATE TRIGGER IF NOT EXISTS payroll_combined_no_split BEFORE INSERT ON payroll_records WHEN NEW.kind='PROVIDER' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payroll_provider_claims WHERE outlet_id=NEW.outlet_id AND month=NEW.month) THEN RAISE(ABORT,'Provider claim requires legacy overlap review') END;
END;
INSERT OR IGNORE INTO permissions(id,code,name,description) VALUES
 ('perm-payroll-bm-review','payroll.business.review','Business Manager claim review','Review scoped split provider claims'),
 ('perm-payroll-cfm-review','payroll.cfm.review','Chief Finance Manager incentive review','Explicit grant only to designated State Office officer; review incentive claims in scope');
INSERT OR IGNORE INTO role_permissions(role_id,permission_id)
 SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE r.code='BUSINESS_MANAGER' AND p.code='payroll.business.review';
