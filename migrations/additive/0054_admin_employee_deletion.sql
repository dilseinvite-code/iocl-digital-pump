-- The original blanket prohibition remains the default. Only an audited,
-- one-use permission in the same transaction may remove an unused staff row.
-- No workforce, operational or finance data is modified by this migration.
CREATE TABLE IF NOT EXISTS hr_staff_admin_deletion_permits (
  staff_id TEXT PRIMARY KEY NOT NULL REFERENCES hr_staff(id) ON DELETE CASCADE,
  audit_id TEXT NOT NULL UNIQUE REFERENCES audit_logs(id) ON DELETE RESTRICT
);

CREATE TRIGGER IF NOT EXISTS trg_hr_staff_delete_authorized_only
BEFORE DELETE ON hr_staff
WHEN NOT EXISTS (
  SELECT 1 FROM hr_staff_admin_deletion_permits p
  JOIN audit_logs a ON a.id=p.audit_id
  JOIN users u ON u.id=a.user_id
  JOIN user_roles ur ON ur.user_id=u.id
  JOIN roles r ON r.id=ur.role_id AND r.code='ADMIN'
  JOIN user_scope_assignments s ON s.user_id=u.id AND s.scope_level='GLOBAL'
  WHERE p.staff_id=OLD.id AND u.status='ACTIVE'
    AND a.action='HR_STAFF_DELETE' AND a.entity_type='HR_STAFF' AND a.entity_id=OLD.id
    AND json_extract(a.old_value_json,'$.code')=OLD.employee_code
    AND json_extract(a.old_value_json,'$.outletId')=OLD.outlet_id
) OR EXISTS (SELECT 1 FROM forecourt_staff_contacts WHERE staff_id=OLD.id)
  OR EXISTS (SELECT 1 FROM hr_attendance_records WHERE staff_id=OLD.id)
  OR EXISTS (SELECT 1 FROM hr_leave_requests WHERE staff_id=OLD.id)
  OR EXISTS (SELECT 1 FROM hr_nozzle_assignments WHERE staff_id=OLD.id)
  OR EXISTS (SELECT 1 FROM hr_roster_assignments WHERE staff_id=OLD.id)
  OR EXISTS (SELECT 1 FROM hr_uniform_issues WHERE staff_id=OLD.id)
  OR EXISTS (SELECT 1 FROM payroll_records WHERE staff_id=OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'HR_STAFF_DELETE_FORBIDDEN');
END;

-- Install protection first: partial migration cannot leave staff unprotected.
DROP TRIGGER IF EXISTS trg_hr_staff_delete_forbidden;
