-- Requires both reviewed 0036 claims schema and additive payroll 0045.
CREATE TRIGGER IF NOT EXISTS payroll_provider_legacy_guard BEFORE INSERT ON payroll_records WHEN NEW.kind='PROVIDER' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM coco_expense_claims WHERE outlet_id=NEW.outlet_id AND claim_category='WAGES_INCENTIVES_MISC' AND approval_status<>'REJECTED' AND COALESCE(period_start,'0000-01-01')<=date(NEW.month||'-01','+1 month','-1 day') AND COALESCE(period_end,'9999-12-31')>=NEW.month||'-01') THEN RAISE(ABORT,'Provider claim requires legacy overlap review') END;
END;
CREATE TRIGGER IF NOT EXISTS payroll_legacy_insert_guard BEFORE INSERT ON coco_expense_claims WHEN NEW.claim_category='WAGES_INCENTIVES_MISC' AND NEW.approval_status<>'REJECTED' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payroll_records WHERE outlet_id=NEW.outlet_id AND kind='PROVIDER' AND COALESCE(NEW.period_start,'0000-01-01')<=date(month||'-01','+1 month','-1 day') AND COALESCE(NEW.period_end,'9999-12-31')>=month||'-01') THEN RAISE(ABORT,'Payroll claim already exists for period') END;
END;
CREATE TRIGGER IF NOT EXISTS payroll_legacy_update_guard BEFORE UPDATE ON coco_expense_claims WHEN NEW.claim_category='WAGES_INCENTIVES_MISC' AND NEW.approval_status<>'REJECTED' BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM payroll_records WHERE outlet_id=NEW.outlet_id AND kind='PROVIDER' AND COALESCE(NEW.period_start,'0000-01-01')<=date(month||'-01','+1 month','-1 day') AND COALESCE(NEW.period_end,'9999-12-31')>=month||'-01') THEN RAISE(ABORT,'Payroll claim already exists for period') END;
END;
