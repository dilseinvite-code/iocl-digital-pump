-- Additive, no backfill of employee earnings and no change to historical claims.
CREATE TABLE IF NOT EXISTS payroll_wage_rates (
 id TEXT PRIMARY KEY, state_id TEXT NOT NULL REFERENCES states(id), skill_category TEXT NOT NULL CHECK(skill_category IN ('HIGHLY_SKILLED','SKILLED','SEMI_SKILLED','UNSKILLED','SECURITY_DGR')),
 effective_from TEXT NOT NULL, central_daily_paise INTEGER NOT NULL CHECK(central_daily_paise>0), state_daily_paise INTEGER NOT NULL CHECK(state_daily_paise>0),
 source_reference TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('DRAFT','APPROVED','REJECTED')) DEFAULT 'DRAFT',
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL, decided_by TEXT REFERENCES users(id), decided_at TEXT, decision_note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS payroll_active_rate_date ON payroll_wage_rates(state_id,skill_category,effective_from) WHERE status IN ('DRAFT','APPROVED');
CREATE TABLE IF NOT EXISTS payroll_records (
 id TEXT PRIMARY KEY, outlet_id TEXT NOT NULL REFERENCES retail_outlets(id), month TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('EMPLOYEE','PROVIDER')),
 subject_id TEXT NOT NULL, subject_name TEXT NOT NULL, staff_id TEXT REFERENCES hr_staff(id), provider_id TEXT REFERENCES service_providers(id),
 skill_category TEXT, wage_paise INTEGER NOT NULL CHECK(wage_paise>=0), misc_paise INTEGER NOT NULL CHECK(misc_paise>=0), incentive_paise INTEGER NOT NULL CHECK(incentive_paise>=0),
 deduction_paise INTEGER NOT NULL CHECK(deduction_paise>=0), statutory_paise INTEGER NOT NULL CHECK(statutory_paise>=0), fixed_paise INTEGER NOT NULL CHECK(fixed_paise>=0),
 net_paise INTEGER NOT NULL CHECK(net_paise>=0), basis_json TEXT NOT NULL, remarks TEXT NOT NULL,
 stage TEXT NOT NULL DEFAULT 'DRAFT' CHECK(stage IN ('DRAFT','CSP','FIELD','DIVISIONAL_MANAGER','DIVISIONAL_HEAD','STATE_OFFICE','APPROVED','RETURNED','REJECTED')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0), created_by TEXT NOT NULL REFERENCES users(id), last_actor_id TEXT NOT NULL REFERENCES users(id), last_actor_role TEXT NOT NULL,
 stage_since TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_action TEXT NOT NULL, last_note TEXT NOT NULL DEFAULT '',
 CHECK((kind='EMPLOYEE' AND staff_id=subject_id AND provider_id IS NULL AND fixed_paise=0 AND net_paise=wage_paise+misc_paise+incentive_paise-deduction_paise) OR
       (kind='PROVIDER' AND provider_id=subject_id AND staff_id IS NULL AND deduction_paise=0 AND net_paise=wage_paise+statutory_paise+misc_paise+incentive_paise+fixed_paise)),
 UNIQUE(outlet_id,month,kind,subject_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS payroll_one_provider_claim_per_month ON payroll_records(outlet_id,month) WHERE kind='PROVIDER';
CREATE INDEX IF NOT EXISTS payroll_outlet_month ON payroll_records(outlet_id,month,stage);
CREATE TABLE IF NOT EXISTS payroll_events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, record_id TEXT NOT NULL REFERENCES payroll_records(id) ON DELETE RESTRICT,
 version INTEGER NOT NULL, stage TEXT NOT NULL, action TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES users(id), actor_role TEXT NOT NULL,
 actor_name TEXT NOT NULL, recorded_at TEXT NOT NULL, stage_since TEXT NOT NULL, remarks TEXT NOT NULL, snapshot_json TEXT NOT NULL,
 UNIQUE(record_id,version)
);
CREATE TRIGGER IF NOT EXISTS payroll_record_created AFTER INSERT ON payroll_records BEGIN
 INSERT INTO payroll_events(record_id,version,stage,action,actor_id,actor_role,actor_name,recorded_at,stage_since,remarks,snapshot_json)
 SELECT NEW.id,NEW.version,NEW.stage,NEW.last_action,NEW.last_actor_id,NEW.last_actor_role,COALESCE((SELECT name FROM users WHERE id=NEW.last_actor_id),NEW.last_actor_id),NEW.updated_at,NEW.stage_since,NEW.last_note,
 json_object('wagePaise',NEW.wage_paise,'miscPaise',NEW.misc_paise,'incentivePaise',NEW.incentive_paise,'deductionPaise',NEW.deduction_paise,'statutoryPaise',NEW.statutory_paise,'fixedPaise',NEW.fixed_paise,'netPaise',NEW.net_paise,'basis',json(NEW.basis_json),'remarks',NEW.remarks);
END;
CREATE TRIGGER IF NOT EXISTS payroll_record_changed AFTER UPDATE ON payroll_records WHEN NEW.version=OLD.version+1 BEGIN
 INSERT INTO payroll_events(record_id,version,stage,action,actor_id,actor_role,actor_name,recorded_at,stage_since,remarks,snapshot_json)
 SELECT NEW.id,NEW.version,NEW.stage,NEW.last_action,NEW.last_actor_id,NEW.last_actor_role,COALESCE((SELECT name FROM users WHERE id=NEW.last_actor_id),NEW.last_actor_id),NEW.updated_at,NEW.stage_since,NEW.last_note,
 json_object('wagePaise',NEW.wage_paise,'miscPaise',NEW.misc_paise,'incentivePaise',NEW.incentive_paise,'deductionPaise',NEW.deduction_paise,'statutoryPaise',NEW.statutory_paise,'fixedPaise',NEW.fixed_paise,'netPaise',NEW.net_paise,'basis',json(NEW.basis_json),'remarks',NEW.remarks);
END;
CREATE TABLE IF NOT EXISTS payroll_payments (
 id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES payroll_records(id) ON DELETE RESTRICT, amount_paise INTEGER NOT NULL CHECK(amount_paise>0),
 payment_date TEXT NOT NULL, reference TEXT NOT NULL, evidence_document_id TEXT NOT NULL REFERENCES documents(id), recorded_by TEXT NOT NULL REFERENCES users(id),
 recorded_at TEXT NOT NULL, UNIQUE(record_id,reference)
);
CREATE TRIGGER IF NOT EXISTS payroll_payment_guard BEFORE INSERT ON payroll_payments BEGIN
 SELECT CASE WHEN (SELECT kind FROM payroll_records WHERE id=NEW.record_id)='PROVIDER' AND (SELECT stage FROM payroll_records WHERE id=NEW.record_id)<>'APPROVED' THEN RAISE(ABORT,'Provider claim requires final approval') END;
 SELECT CASE WHEN NEW.amount_paise+COALESCE((SELECT SUM(amount_paise) FROM payroll_payments WHERE record_id=NEW.record_id),0)>(SELECT net_paise FROM payroll_records WHERE id=NEW.record_id) THEN RAISE(ABORT,'Payment exceeds recorded amount') END;
END;
CREATE TRIGGER IF NOT EXISTS payroll_no_reduce_below_paid BEFORE UPDATE ON payroll_records BEGIN
 SELECT CASE WHEN NEW.net_paise<COALESCE((SELECT SUM(amount_paise) FROM payroll_payments WHERE record_id=NEW.id),0) THEN RAISE(ABORT,'Recorded payments exceed revised amount') END;
END;
INSERT OR IGNORE INTO permissions(id,code,name,description) VALUES
 ('perm-payroll-r','payroll.read','Read payroll','View scoped wage and provider claim records'),
 ('perm-payroll-rate','payroll.rates.manage','Prepare wage rates','Prepare effective-date wage rate proposals'),
 ('perm-payroll-rate-a','payroll.rates.approve','Approve wage rates','Independently certify wage rate proposals'),
 ('perm-payroll-make','payroll.prepare','Prepare payroll','Create and correct scoped employee wages and provider claims'),
 ('perm-payroll-csp','payroll.csp.verify','Verify payroll','Review and submit service provider wage statements'),
 ('perm-payroll-fo','payroll.field.review','Field review payroll','Verify manpower and attendance'),
 ('perm-payroll-dm','payroll.division.review','Division review payroll','Check division payroll calculations'),
 ('perm-payroll-dh','payroll.head.approve','Head approve payroll','Divisional Head approval'),
 ('perm-payroll-so','payroll.state.approve','State approve payroll','Final State Office authorization'),
 ('perm-payroll-pay','payroll.payment.record','Record payroll payments','Record evidence of actual payment; does not initiate funds transfer');
INSERT OR IGNORE INTO role_permissions(role_id,permission_id)
SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE
 (r.code IN ('ADMIN','STATE_OFFICE','DIVISIONAL_OFFICE','DIVISIONAL_HEAD','DIVISIONAL_MANAGER','BUSINESS_MANAGER','FIELD_OFFICER','CSP','CSP_MANAGER') AND p.code='payroll.read')
 OR (r.code IN ('ADMIN','STATE_OFFICE') AND p.code='payroll.rates.manage')
 OR (r.code='STATE_OFFICE' AND p.code IN ('payroll.rates.approve','payroll.state.approve','payroll.payment.record'))
 OR (r.code IN ('CSP_MANAGER','CSP') AND p.code='payroll.prepare')
 OR (r.code='CSP' AND p.code IN ('payroll.csp.verify','payroll.payment.record'))
 OR (r.code='FIELD_OFFICER' AND p.code='payroll.field.review')
 OR (r.code='DIVISIONAL_MANAGER' AND p.code='payroll.division.review')
 OR (r.code='DIVISIONAL_HEAD' AND p.code='payroll.head.approve');

CREATE TRIGGER IF NOT EXISTS payroll_provider_legacy_guard BEFORE INSERT ON payroll_records WHEN NEW.kind='PROVIDER' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM coco_expense_claims WHERE outlet_id=NEW.outlet_id AND claim_category='WAGES_INCENTIVES_MISC' AND approval_status<>'REJECTED' AND COALESCE(period_start,'0000-01-01')<=date(NEW.month||'-01','+1 month','-1 day') AND COALESCE(period_end,'9999-12-31')>=NEW.month||'-01') THEN RAISE(ABORT,'Provider claim requires legacy overlap review') END;
END;
CREATE TRIGGER IF NOT EXISTS payroll_legacy_insert_guard BEFORE INSERT ON coco_expense_claims WHEN NEW.claim_category='WAGES_INCENTIVES_MISC' AND NEW.approval_status<>'REJECTED' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payroll_records WHERE outlet_id=NEW.outlet_id AND kind='PROVIDER' AND COALESCE(NEW.period_start,'0000-01-01')<=date(month||'-01','+1 month','-1 day') AND COALESCE(NEW.period_end,'9999-12-31')>=month||'-01') THEN RAISE(ABORT,'Payroll claim already exists for period') END;
END;
CREATE TRIGGER IF NOT EXISTS payroll_legacy_update_guard BEFORE UPDATE ON coco_expense_claims WHEN NEW.claim_category='WAGES_INCENTIVES_MISC' AND NEW.approval_status<>'REJECTED' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payroll_records WHERE outlet_id=NEW.outlet_id AND kind='PROVIDER' AND COALESCE(NEW.period_start,'0000-01-01')<=date(month||'-01','+1 month','-1 day') AND COALESCE(NEW.period_end,'9999-12-31')>=month||'-01') THEN RAISE(ABORT,'Payroll claim already exists for period') END;
END;
