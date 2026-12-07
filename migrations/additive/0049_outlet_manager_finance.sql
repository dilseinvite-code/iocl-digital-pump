-- Explicitly delegate assigned-outlet financial reconciliation to both manager
-- roles. Additive and idempotent; preserve parent roles, user overrides, scopes,
-- master data, existing financial records and all finalization validations.
INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r CROSS JOIN permissions p
WHERE r.code IN ('CSP_MANAGER', 'DEALER_MANAGER')
AND p.code IN (
  'financial_reconciliation.read',
  'collections.read',
  'collections.write',
  'cash_handover.read',
  'cash_handover.write',
  'bank_deposits.read',
  'product_prices.read',
  'credit_parties.read',
  'shifts.close'
);
