-- Add two division-scoped subordinate roles without modifying existing role, user,
-- scope, hierarchy, or operational records. Default grants are a parent subset.
INSERT OR IGNORE INTO roles (id,code,name,description) VALUES
 ('role-divisional-head','DIVISIONAL_HEAD','Divisional Head','Subordinate to Divisional Office; assigned-division supervision'),
 ('role-divisional-manager','DIVISIONAL_MANAGER','Divisional Manager','Subordinate to Divisional Office; assigned-division review and reporting');

INSERT OR IGNORE INTO role_permissions (role_id,permission_id)
SELECT child.id, rp.permission_id
FROM roles parent
JOIN roles child ON child.code IN ('DIVISIONAL_HEAD','DIVISIONAL_MANAGER')
JOIN role_permissions rp ON rp.role_id=parent.id
JOIN permissions p ON p.id=rp.permission_id
WHERE parent.code='DIVISIONAL_OFFICE'
AND (p.code IN (
    'outlets.read',
    'hierarchy.read',
    'documents.read',
    'products.read',
    'outlet_products.read',
    'tanks.read',
    'dispensers.read',
    'nozzles.read',
    'shift_templates.read',
    'shifts.read',
    'meter_readings.read',
    'tank_calibration.read',
    'tank_stock.read',
    'fuel_receipts.read',
    'quality.read',
    'stock_reconciliation.read',
    'product_prices.read',
    'credit_parties.read',
    'collections.read',
    'cash_handover.read',
    'bank_deposits.read',
    'financial_reconciliation.read',
    'cng_operations.read',
    'lube_operations.read',
    'equipment.read',
    'utilities.read',
    'municipal_taxes.read',
    'nfr.read',
    'hr.read',
    'hr.attendance.read',
    'hr.uniform.read',
    'hr.leave.read',
    'dg_log.read',
    'reports.read',
    'reports.generate'
) OR (child.code='DIVISIONAL_HEAD' AND p.code IN ('users.read','scopes.read','org.masters.read')));
