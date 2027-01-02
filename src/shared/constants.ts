export const ROLES = {
  ADMIN: 'ADMIN',
  STATE_OFFICE: 'STATE_OFFICE',
  DIVISIONAL_OFFICE: 'DIVISIONAL_OFFICE',
  DIVISIONAL_HEAD: 'DIVISIONAL_HEAD',
  DIVISIONAL_MANAGER: 'DIVISIONAL_MANAGER',
  BUSINESS_MANAGER: 'BUSINESS_MANAGER',
  FIELD_OFFICER: 'FIELD_OFFICER',
  DEALER: 'DEALER',
  CSP: 'CSP',
  DEALER_MANAGER: 'DEALER_MANAGER',
  CSP_MANAGER: 'CSP_MANAGER',
} as const;

export type RoleCode = keyof typeof ROLES;

// Manager roles are subordinate outlet-level roles, not new geographic scopes.
export const OUTLET_MANAGER_PARENT = { DEALER_MANAGER: ROLES.DEALER, CSP_MANAGER: ROLES.CSP } as const;
export type OutletManagerRole = keyof typeof OUTLET_MANAGER_PARENT;
export const isOutletManager = (role: string): role is OutletManagerRole =>
  Object.prototype.hasOwnProperty.call(OUTLET_MANAGER_PARENT, role);
export const hasOutletManagerRole = (roles: readonly string[]) => roles.some(isOutletManager);

// Divisional personnel are subordinate to the existing office role, not new geographic units.
export const DIVISIONAL_ROLE_PARENT = { DIVISIONAL_HEAD: ROLES.DIVISIONAL_OFFICE, DIVISIONAL_MANAGER: ROLES.DIVISIONAL_OFFICE } as const;
export type DivisionalPersonnelRole = keyof typeof DIVISIONAL_ROLE_PARENT;
export const isDivisionalPersonnel = (role: string): role is DivisionalPersonnelRole =>
  Object.prototype.hasOwnProperty.call(DIVISIONAL_ROLE_PARENT, role);
export const hasDivisionalPersonnelRole = (roles: readonly string[]) => roles.some(isDivisionalPersonnel);
export const SUBORDINATE_ROLE_PARENT = { ...OUTLET_MANAGER_PARENT, ...DIVISIONAL_ROLE_PARENT } as const;
export type SubordinateRole = keyof typeof SUBORDINATE_ROLE_PARENT;
export const isSubordinateRole = (role: string): role is SubordinateRole =>
  Object.prototype.hasOwnProperty.call(SUBORDINATE_ROLE_PARENT, role);
export const hasSubordinateRole = (roles: readonly string[]) => roles.some(isSubordinateRole);
export const requiredSubordinateScope = (roles: readonly string[]): 'OUTLET' | 'DIVISION' | null =>
  hasOutletManagerRole(roles) ? 'OUTLET' : hasDivisionalPersonnelRole(roles) ? 'DIVISION' : null;

export const SCOPE_LEVELS = {
  GLOBAL: 'GLOBAL',
  STATE: 'STATE',
  DIVISION: 'DIVISION',
  SALES_AREA: 'SALES_AREA',
  OUTLET: 'OUTLET',
} as const;

export type ScopeLevel = keyof typeof SCOPE_LEVELS;

export const PERMISSIONS = {
  USERS_READ: 'users.read',
  USERS_CREATE: 'users.create',
  USERS_UPDATE: 'users.update',

  HIERARCHY_READ: 'hierarchy.read',
  HIERARCHY_WRITE: 'hierarchy.write',

  OUTLETS_READ: 'outlets.read',
  OUTLETS_CREATE: 'outlets.create',
  OUTLETS_UPDATE: 'outlets.update',
  OUTLETS_SHIFT_MODE_MANAGE: 'outlets.shift_mode.manage',

  SCOPES_READ: 'scopes.read',
  SCOPES_ASSIGN: 'scopes.assign',

  DOCUMENTS_READ: 'documents.read',
  DOCUMENTS_WRITE: 'documents.write',

  AUDIT_READ: 'audit.read',

  // Phase 2A Hardened: Granular Products
  PRODUCTS_READ: 'products.read',
  PRODUCTS_MANAGE_GLOBAL: 'products.manage_global',
  OUTLET_PRODUCTS_READ: 'outlet_products.read',
  OUTLET_PRODUCTS_WRITE: 'outlet_products.write',

  // Phase 2A Hardened: Tanks
  TANKS_READ: 'tanks.read',
  TANKS_WRITE: 'tanks.write',

  // Phase 2A Hardened: Dispensers
  DISPENSERS_READ: 'dispensers.read',
  DISPENSERS_WRITE: 'dispensers.write',

  // Phase 2A Hardened: Nozzles
  NOZZLES_READ: 'nozzles.read',
  NOZZLES_WRITE: 'nozzles.write',

  // Phase 2A Hardened: Shift Templates
  SHIFT_TEMPLATES_READ: 'shift_templates.read',
  SHIFT_TEMPLATES_WRITE: 'shift_templates.write',

  // Phase 2A Hardened: Operational Shifts
  SHIFTS_READ: 'shifts.read',
  SHIFTS_OPEN: 'shifts.open',
  SHIFTS_CLOSE: 'shifts.close',

  // Phase 2A Hardened: Meter Readings
  METER_READINGS_READ: 'meter_readings.read',
  METER_READINGS_WRITE: 'meter_readings.write',

  // Phase 2B: Tank Stock, Calibration, Fuel Receipt & Reconciliation
  TANK_CALIBRATION_READ: 'tank_calibration.read',
  TANK_CALIBRATION_WRITE: 'tank_calibration.write',
  TANK_STOCK_READ: 'tank_stock.read',
  TANK_STOCK_WRITE: 'tank_stock.write',
  FUEL_RECEIPTS_READ: 'fuel_receipts.read',
  FUEL_RECEIPTS_WRITE: 'fuel_receipts.write',
  QUALITY_READ: 'quality.read',
  QUALITY_WRITE: 'quality.write',
  QUALITY_TOLERANCE_MANAGE: 'quality_tolerance.manage',
  STOCK_RECONCILIATION_READ: 'stock_reconciliation.read',

  // Phase 2C: Financial Reconciliation
  PRODUCT_PRICES_READ: 'product_prices.read',
  PRODUCT_PRICES_WRITE: 'product_prices.write',
  CREDIT_PARTIES_READ: 'credit_parties.read',
  CREDIT_PARTIES_WRITE: 'credit_parties.write',
  COLLECTIONS_READ: 'collections.read',
  COLLECTIONS_WRITE: 'collections.write',
  CASH_HANDOVER_READ: 'cash_handover.read',
  CASH_HANDOVER_WRITE: 'cash_handover.write',
  CASH_HANDOVER_ACKNOWLEDGE: 'cash_handover.acknowledge',
  BANK_DEPOSITS_READ: 'bank_deposits.read',
  BANK_DEPOSITS_WRITE: 'bank_deposits.write',
  BANK_DEPOSITS_VERIFY: 'bank_deposits.verify',
  FINANCIAL_RECONCILIATION_READ: 'financial_reconciliation.read',

  // Phase 3A-1: CNG Operations
  CNG_OPERATIONS_READ: 'cng_operations.read',
  CNG_OPERATIONS_WRITE: 'cng_operations.write',

  // Phase 3B-1: Lube Operations
  LUBE_OPERATIONS_READ: 'lube_operations.read',
  LUBE_INVENTORY_WRITE: 'lube_inventory.write',
  LUBE_SALES_WRITE: 'lube_sales.write',
  LUBE_PRICES_WRITE: 'lube_prices.write',

  // Phase 3C-1: Equipment Breakdowns
  EQUIPMENT_READ: 'equipment.read',
  EQUIPMENT_ASSETS_WRITE: 'equipment_assets.write',
  EQUIPMENT_TICKETS_CREATE: 'equipment_tickets.create',
  EQUIPMENT_TICKETS_MANAGE: 'equipment_tickets.manage',
  EQUIPMENT_TICKETS_SIGNOFF: 'equipment_tickets.signoff',

  // Phase 4A-1: Electricity & Sub-meters
  UTILITIES_READ: 'utilities.read',
  UTILITY_ACCOUNTS_WRITE: 'utilities.accounts.write',
  UTILITY_BILLS_WRITE: 'utilities.bills.write',
  UTILITY_PAYMENTS_WRITE: 'utilities.payments.write',
  UTILITY_SUB_METERS_WRITE: 'utilities.sub_meters.write',
  UTILITY_SUB_METER_READINGS_WRITE: 'utilities.sub_meter_readings.write',

  // Phase 4B-1: Municipal Taxes & Statutory Dues
  MUNICIPAL_TAXES_READ: 'municipal_taxes.read',
  MUNICIPAL_TAXES_WRITE: 'municipal_taxes.write',
  MUNICIPAL_TAX_PAYMENTS_WRITE: 'municipal_taxes.payments.write',

  // Phase 4C-1: NFR / Vendor Lease & Rent Management
  NFR_READ: 'nfr.read',
  NFR_MASTER_WRITE: 'nfr.master.write',
  NFR_LEASES_WRITE: 'nfr.leases.write',
  NFR_RENT_DUES_WRITE: 'nfr.rent_dues.write',
  NFR_RENT_PAYMENTS_WRITE: 'nfr.rent_payments.write',

  // Phase 5A-1: Workforce Master, Manpower Allocation & Shift Roster
  HR_READ: 'hr.read',
  PAYROLL_READ: 'payroll.read',
  PAYROLL_PREPARE: 'payroll.prepare',
  PAYROLL_PAYMENT_RECORD: 'payroll.payment.record',
  PAYROLL_RATES_MANAGE: 'payroll.rates.manage',
  PAYROLL_RATES_APPROVE: 'payroll.rates.approve',
  PAYROLL_CSP_VERIFY: 'payroll.csp.verify',
  PAYROLL_BUSINESS_REVIEW: 'payroll.business.review',
  PAYROLL_CFM_REVIEW: 'payroll.cfm.review',
  PAYROLL_FIELD_REVIEW: 'payroll.field.review',
  PAYROLL_DIVISION_REVIEW: 'payroll.division.review',
  PAYROLL_HEAD_APPROVE: 'payroll.head.approve',
  PAYROLL_STATE_APPROVE: 'payroll.state.approve',
  HR_STAFF_WRITE: 'hr.staff.write',
  HR_STAFF_CREATE: 'hr.staff.create',
  HR_MANPOWER_WRITE: 'hr.manpower.write',
  HR_ROSTER_WRITE: 'hr.roster.write',

  // Phase 5B-1: Attendance + Geofencing + Nozzle Assignment
  HR_ATTENDANCE_READ: 'hr.attendance.read',
  HR_ATTENDANCE_WRITE: 'hr.attendance.write',
  HR_GEOFENCE_WRITE: 'hr.geofence.write',
  HR_NOZZLE_ASSIGNMENT_WRITE: 'hr.nozzle_assignment.write',

  // Phase 5C-1: Uniform Management
  HR_UNIFORM_READ: 'hr.uniform.read',
  HR_UNIFORM_INVENTORY_WRITE: 'hr.uniform.inventory.write',
  HR_UNIFORM_ISSUE_WRITE: 'hr.uniform.issue.write',

  // Phase 2A: Org Masters (Department, Officer, Service Provider)
  ORG_MASTERS_READ: 'org.masters.read',
  ORG_MASTERS_WRITE: 'org.masters.write',

  // Phase 5A: HR Leave & Maker-Checker
  HR_LEAVE_READ: 'hr.leave.read',
  HR_LEAVE_REQUEST: 'hr.leave.request',
  HR_LEAVE_APPROVE: 'hr.leave.approve',

  // Phase 1: DG Daily Operations & Monthly Reporting
  DG_LOG_READ: 'dg_log.read',
  DG_LOG_WRITE: 'dg_log.write',
  REPORTS_READ: 'reports.read',
  REPORTS_GENERATE: 'reports.generate',
  // Backward compatibility aliases
  DG_OPERATIONS_READ: 'dg_log.read',
  DG_OPERATIONS_WRITE: 'dg_log.write',
} as const;

export type PermissionCode = typeof PERMISSIONS[keyof typeof PERMISSIONS];

export const COOKIE_NAME = 'iocl_session';
export const SESSION_DURATION_HOURS = 24;



// Explicit outlet-manager finance delegation. This is the narrow exception to
// parent-role inheritance; it grants no master-data or bank verification rights.
export const OUTLET_MANAGER_FINANCE_PERMISSION_CODES = [
  PERMISSIONS.FINANCIAL_RECONCILIATION_READ,
  PERMISSIONS.COLLECTIONS_READ, PERMISSIONS.COLLECTIONS_WRITE,
  PERMISSIONS.CASH_HANDOVER_READ, PERMISSIONS.CASH_HANDOVER_WRITE,
  PERMISSIONS.BANK_DEPOSITS_READ, PERMISSIONS.PRODUCT_PRICES_READ,
  PERMISSIONS.CREDIT_PARTIES_READ, PERMISSIONS.SHIFTS_CLOSE,
] as const;

// Explicit CSP-manager-only workforce delegation. Create employee profiles
// without granting the broad staff/designation update permission.
export const CSP_MANAGER_WORKFORCE_PERMISSION_CODES = [
  PERMISSIONS.HR_READ, PERMISSIONS.HR_STAFF_CREATE, PERMISSIONS.HR_ROSTER_WRITE,
] as const;

// Other manager grants remain limited to their parent's approved operational
// and reporting permissions. See migration 0049 for the finance exception.
export const OUTLET_MANAGER_PERMISSION_CODES = [
  PERMISSIONS.OUTLETS_READ, PERMISSIONS.HIERARCHY_READ, PERMISSIONS.DOCUMENTS_READ,
  PERMISSIONS.PRODUCTS_READ, PERMISSIONS.OUTLET_PRODUCTS_READ, PERMISSIONS.TANKS_READ,
  PERMISSIONS.DISPENSERS_READ, PERMISSIONS.NOZZLES_READ, PERMISSIONS.SHIFT_TEMPLATES_READ,
  PERMISSIONS.SHIFTS_READ, PERMISSIONS.SHIFTS_OPEN, PERMISSIONS.SHIFTS_CLOSE,
  PERMISSIONS.METER_READINGS_READ, PERMISSIONS.METER_READINGS_WRITE,
  PERMISSIONS.TANK_CALIBRATION_READ, PERMISSIONS.TANK_STOCK_READ, PERMISSIONS.TANK_STOCK_WRITE,
  PERMISSIONS.FUEL_RECEIPTS_READ, PERMISSIONS.FUEL_RECEIPTS_WRITE,
  PERMISSIONS.QUALITY_READ, PERMISSIONS.QUALITY_WRITE, PERMISSIONS.STOCK_RECONCILIATION_READ,
  PERMISSIONS.CNG_OPERATIONS_READ, PERMISSIONS.CNG_OPERATIONS_WRITE,
  PERMISSIONS.LUBE_OPERATIONS_READ, PERMISSIONS.LUBE_INVENTORY_WRITE, PERMISSIONS.LUBE_SALES_WRITE,
  PERMISSIONS.EQUIPMENT_READ, PERMISSIONS.EQUIPMENT_TICKETS_CREATE,
  PERMISSIONS.HR_ATTENDANCE_READ, PERMISSIONS.HR_ATTENDANCE_WRITE, PERMISSIONS.HR_NOZZLE_ASSIGNMENT_WRITE,
  PERMISSIONS.HR_UNIFORM_READ, PERMISSIONS.DG_LOG_READ, PERMISSIONS.DG_LOG_WRITE,
  PERMISSIONS.REPORTS_READ, PERMISSIONS.REPORTS_GENERATE,
  PERMISSIONS.PRODUCT_PRICES_READ, PERMISSIONS.CREDIT_PARTIES_READ, PERMISSIONS.COLLECTIONS_READ,
  PERMISSIONS.COLLECTIONS_WRITE, PERMISSIONS.CASH_HANDOVER_READ, PERMISSIONS.CASH_HANDOVER_WRITE,
  PERMISSIONS.BANK_DEPOSITS_READ, PERMISSIONS.FINANCIAL_RECONCILIATION_READ,
] as const;


// Default division personnel grants: parent intersection, read/report only.
export const DIVISIONAL_MANAGER_PERMISSION_CODES = [
  PERMISSIONS.OUTLETS_READ, PERMISSIONS.HIERARCHY_READ, PERMISSIONS.DOCUMENTS_READ,
  PERMISSIONS.PRODUCTS_READ, PERMISSIONS.OUTLET_PRODUCTS_READ, PERMISSIONS.TANKS_READ,
  PERMISSIONS.DISPENSERS_READ, PERMISSIONS.NOZZLES_READ, PERMISSIONS.SHIFT_TEMPLATES_READ,
  PERMISSIONS.SHIFTS_READ, PERMISSIONS.METER_READINGS_READ, PERMISSIONS.TANK_CALIBRATION_READ,
  PERMISSIONS.TANK_STOCK_READ, PERMISSIONS.FUEL_RECEIPTS_READ, PERMISSIONS.QUALITY_READ,
  PERMISSIONS.STOCK_RECONCILIATION_READ, PERMISSIONS.PRODUCT_PRICES_READ, PERMISSIONS.CREDIT_PARTIES_READ,
  PERMISSIONS.COLLECTIONS_READ, PERMISSIONS.CASH_HANDOVER_READ, PERMISSIONS.BANK_DEPOSITS_READ,
  PERMISSIONS.FINANCIAL_RECONCILIATION_READ, PERMISSIONS.CNG_OPERATIONS_READ, PERMISSIONS.LUBE_OPERATIONS_READ,
  PERMISSIONS.EQUIPMENT_READ, PERMISSIONS.UTILITIES_READ, PERMISSIONS.MUNICIPAL_TAXES_READ,
  PERMISSIONS.NFR_READ, PERMISSIONS.HR_READ, PERMISSIONS.HR_ATTENDANCE_READ,
  PERMISSIONS.HR_UNIFORM_READ, PERMISSIONS.HR_LEAVE_READ, PERMISSIONS.DG_LOG_READ,
  PERMISSIONS.REPORTS_READ, PERMISSIONS.REPORTS_GENERATE,
] as const;
export const DIVISIONAL_HEAD_PERMISSION_CODES = [
  ...DIVISIONAL_MANAGER_PERMISSION_CODES, PERMISSIONS.USERS_READ, PERMISSIONS.SCOPES_READ, PERMISSIONS.ORG_MASTERS_READ,
] as const;
