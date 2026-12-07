-- Add only the narrowly scoped employee creation capability and CSP Manager
-- workforce grants. Existing staff, roster, account, scope and finance data remain untouched.
INSERT OR IGNORE INTO permissions (id, code, name, description)
VALUES ('perm-hr-staff-c', 'hr.staff.create', 'Add Employee', 'Create employee profiles within assigned outlet scope, no staff or designation updates');
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.code = 'CSP_MANAGER' AND p.code IN ('hr.read', 'hr.staff.create', 'hr.roster.write');
