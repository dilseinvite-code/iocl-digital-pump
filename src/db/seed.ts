import { AppDatabase } from './index';
import * as schema from './schema';
import bcrypt from 'bcryptjs';
import { ROLES, PERMISSIONS, OUTLET_MANAGER_PERMISSION_CODES, OUTLET_MANAGER_FINANCE_PERMISSION_CODES, CSP_MANAGER_WORKFORCE_PERMISSION_CODES, DIVISIONAL_HEAD_PERMISSION_CODES, DIVISIONAL_MANAGER_PERMISSION_CODES } from '../shared/constants';

const DEFAULT_DEMO_PASSWORD_HASH = bcrypt.hashSync('Password@123', 4);

export async function seedDatabase(db: AppDatabase) {
  const existingUsers = await db.select().from(schema.users);
  if (existingUsers.length > 0) {
    const requiredDemoEmails = [
      'admin@iocl.in',
      'wbso@iocl.in',
      'kolkatado@iocl.in',
      'fo.central@iocl.in',
      'dealer.parkstreet@iocl.in',
      'csp.parkstreet@iocl.in',
    ];
    const existingEmails = new Set(existingUsers.map(u => u.email));
    const missing = requiredDemoEmails.filter(e => !existingEmails.has(e));
    if (missing.length > 0) {
      console.warn(`⚠️ [Seed Warning] Local database has existing users but is missing required demo accounts: ${missing.join(', ')}. Development login may fail for these accounts.`);
    } else {
      console.log(`✅ [Seed Check] All required demo accounts verified in local database (${requiredDemoEmails.length} accounts present).`);
    }
    return; // Already seeded
  }

  const now = new Date().toISOString();
  const passwordHash = DEFAULT_DEMO_PASSWORD_HASH;

  // 1. Roles
  const rolesList = [
    { id: 'role-admin', code: ROLES.ADMIN, name: 'System Administrator', description: 'Full access across all organizational units and capabilities' },
    { id: 'role-so', code: ROLES.STATE_OFFICE, name: 'State Office Executive', description: 'State-level oversight, user scope management, and monitoring' },
    { id: 'role-do', code: ROLES.DIVISIONAL_OFFICE, name: 'Divisional Office Manager', description: 'Divisional operations management and outlet supervision' },
    { id: 'role-divisional-head', code: ROLES.DIVISIONAL_HEAD, name: 'Divisional Head', description: 'Subordinate to Divisional Office; assigned-division supervision' },
    { id: 'role-divisional-manager', code: ROLES.DIVISIONAL_MANAGER, name: 'Divisional Manager', description: 'Subordinate to Divisional Office; assigned-division review and reporting' },
    { id: 'role-bm', code: ROLES.BUSINESS_MANAGER, name: 'Business Manager', description: 'Regional business analytics and field officer supervision' },
    { id: 'role-fo', code: ROLES.FIELD_OFFICER, name: 'Field Officer', description: 'Field level inspection and retail outlet compliance manager' },
    { id: 'role-dealer', code: ROLES.DEALER, name: 'Retail Outlet Dealer', description: 'Outlet franchisee / owner with access to assigned outlet operations' },
    { id: 'role-csp', code: ROLES.CSP, name: 'Customer Service Provider', description: 'Outlet staff / attendant with operational data access' },
    { id: 'role-dealer-manager', code: ROLES.DEALER_MANAGER, name: 'Dealer Manager', description: 'Subordinate to Dealer; assigned-outlet operations' },
    { id: 'role-csp-manager', code: ROLES.CSP_MANAGER, name: 'CSP Manager', description: 'Subordinate to CSP; assigned-outlet operations' },
  ];
  await db.insert(schema.roles).values(rolesList).onConflictDoNothing();

  // 2. Permissions
  const permissionsList = [
    { id: 'perm-u-r', code: PERMISSIONS.USERS_READ, name: 'Read Users', description: 'View user profiles within scope' },
    { id: 'perm-u-c', code: PERMISSIONS.USERS_CREATE, name: 'Create Users', description: 'Provision new system users' },
    { id: 'perm-u-u', code: PERMISSIONS.USERS_UPDATE, name: 'Update Users', description: 'Modify user details and status' },

    { id: 'perm-h-r', code: PERMISSIONS.HIERARCHY_READ, name: 'Read Hierarchy', description: 'View state, division, sales area structures' },
    { id: 'perm-h-w', code: PERMISSIONS.HIERARCHY_WRITE, name: 'Write Hierarchy', description: 'Manage state, division, sales area structures' },

    { id: 'perm-o-r', code: PERMISSIONS.OUTLETS_READ, name: 'Read Outlets', description: 'View retail outlet records and master data' },
    { id: 'perm-o-c', code: PERMISSIONS.OUTLETS_CREATE, name: 'Create Outlets', description: 'Register new retail outlets' },
    { id: 'perm-o-u', code: PERMISSIONS.OUTLETS_UPDATE, name: 'Update Outlets', description: 'Modify outlet master details' },
    { id: 'perm-outlet-shift-mode-manage', code: PERMISSIONS.OUTLETS_SHIFT_MODE_MANAGE, name: 'Manage Pump Shift Modes', description: 'Enable or disable 24-hour operations for authorized retail outlets' },

    { id: 'perm-s-r', code: PERMISSIONS.SCOPES_READ, name: 'Read Scopes', description: 'View user scope assignments' },
    { id: 'perm-s-a', code: PERMISSIONS.SCOPES_ASSIGN, name: 'Assign Scopes', description: 'Modify user organizational scopes' },

    { id: 'perm-d-r', code: PERMISSIONS.DOCUMENTS_READ, name: 'Read Documents', description: 'View outlet documents' },
    { id: 'perm-d-w', code: PERMISSIONS.DOCUMENTS_WRITE, name: 'Write Documents', description: 'Upload and manage documents' },

    { id: 'perm-a-r', code: PERMISSIONS.AUDIT_READ, name: 'Read Audit Logs', description: 'View system audit trail' },

    // Phase 2A Hardened: Granular Products
    { id: 'perm-prod-r', code: PERMISSIONS.PRODUCTS_READ, name: 'Read Products', description: 'View master fuel products catalog' },
    { id: 'perm-prod-mg', code: PERMISSIONS.PRODUCTS_MANAGE_GLOBAL, name: 'Manage Global Products', description: 'Manage global products catalog' },
    { id: 'perm-oprod-r', code: PERMISSIONS.OUTLET_PRODUCTS_READ, name: 'Read Outlet Products', description: 'View outlet product assignments' },
    { id: 'perm-oprod-w', code: PERMISSIONS.OUTLET_PRODUCTS_WRITE, name: 'Write Outlet Products', description: 'Assign products to outlet' },

    // Phase 2A Hardened: Tanks
    { id: 'perm-tank-r', code: PERMISSIONS.TANKS_READ, name: 'Read Tanks', description: 'View underground storage tank master' },
    { id: 'perm-tank-w', code: PERMISSIONS.TANKS_WRITE, name: 'Write Tanks', description: 'Manage underground storage tanks' },

    // Phase 2A Hardened: Dispensers
    { id: 'perm-disp-r', code: PERMISSIONS.DISPENSERS_READ, name: 'Read Dispensers', description: 'View dispenser units master' },
    { id: 'perm-disp-w', code: PERMISSIONS.DISPENSERS_WRITE, name: 'Write Dispensers', description: 'Manage dispenser units' },

    // Phase 2A Hardened: Nozzles
    { id: 'perm-nozz-r', code: PERMISSIONS.NOZZLES_READ, name: 'Read Nozzles', description: 'View dispensing nozzles master' },
    { id: 'perm-nozz-w', code: PERMISSIONS.NOZZLES_WRITE, name: 'Write Nozzles', description: 'Manage dispensing nozzles' },

    // Phase 2A Hardened: Shift Templates
    { id: 'perm-stm-r', code: PERMISSIONS.SHIFT_TEMPLATES_READ, name: 'Read Shift Templates', description: 'View shift templates' },
    { id: 'perm-stm-w', code: PERMISSIONS.SHIFT_TEMPLATES_WRITE, name: 'Write Shift Templates', description: 'Configure shift templates' },

    // Phase 2A Hardened: Operational Shifts
    { id: 'perm-shf-r', code: PERMISSIONS.SHIFTS_READ, name: 'Read Shifts', description: 'View operational shifts' },
    { id: 'perm-shf-o', code: PERMISSIONS.SHIFTS_OPEN, name: 'Open Shifts', description: 'Open operational shifts' },
    { id: 'perm-shf-c', code: PERMISSIONS.SHIFTS_CLOSE, name: 'Close Shifts', description: 'Close operational shifts' },

    // Phase 2A Hardened: Meter Readings
    { id: 'perm-rdg-r', code: PERMISSIONS.METER_READINGS_READ, name: 'Read Meter Readings', description: 'View nozzle meter readings' },
    { id: 'perm-rdg-w', code: PERMISSIONS.METER_READINGS_WRITE, name: 'Write Meter Readings', description: 'Record meter readings and unavailability' },

    // Phase 2B: Tank Stock, Calibration, Fuel Receipts, Quality & Reconciliation
    { id: 'perm-tcal-r', code: PERMISSIONS.TANK_CALIBRATION_READ, name: 'Read Tank Calibration', description: 'View tank calibration charts and points' },
    { id: 'perm-tcal-w', code: PERMISSIONS.TANK_CALIBRATION_WRITE, name: 'Write Tank Calibration', description: 'Manage tank calibration charts and import data' },
    { id: 'perm-tstk-r', code: PERMISSIONS.TANK_STOCK_READ, name: 'Read Tank Stock', description: 'View tank physical dips and stock readings' },
    { id: 'perm-tstk-w', code: PERMISSIONS.TANK_STOCK_WRITE, name: 'Write Tank Stock', description: 'Record opening, closing, and ad-hoc tank dips' },
    { id: 'perm-rcpt-r', code: PERMISSIONS.FUEL_RECEIPTS_READ, name: 'Read Fuel Receipts', description: 'View tanker fuel receipts and delivery records' },
    { id: 'perm-rcpt-w', code: PERMISSIONS.FUEL_RECEIPTS_WRITE, name: 'Write Fuel Receipts', description: 'Record tanker delivery, decantation, and line measurements' },
    { id: 'perm-qual-r', code: PERMISSIONS.QUALITY_READ, name: 'Read Quality Parameters', description: 'View density and temperature quality records' },
    { id: 'perm-qual-w', code: PERMISSIONS.QUALITY_WRITE, name: 'Write Quality Parameters', description: 'Record fuel receipt density and temperature observations' },
    { id: 'perm-qtol-m', code: PERMISSIONS.QUALITY_TOLERANCE_MANAGE, name: 'Manage Quality Tolerances', description: 'Configure scope-based density and quality tolerance rules' },
    { id: 'perm-srec-r', code: PERMISSIONS.STOCK_RECONCILIATION_READ, name: 'Read Stock Reconciliation', description: 'View shift and product level stock reconciliation summaries' },

    // Phase 3A-1: CNG Operations
    { id: 'perm-cng-read', code: PERMISSIONS.CNG_OPERATIONS_READ, name: 'Read CNG Operations', description: 'View CNG operational logs and pressure readings' },
    { id: 'perm-cng-write', code: PERMISSIONS.CNG_OPERATIONS_WRITE, name: 'Write CNG Operations', description: 'Allows creating and managing CNG operational logs and pressure readings' },

    // Phase 3B-1: Lube Operations
    { id: 'perm-lube-read', code: PERMISSIONS.LUBE_OPERATIONS_READ, name: 'Read Lube Operations', description: 'View lube inventory, stock ledger, prices, and shift sales' },
    { id: 'perm-lube-inv-write', code: PERMISSIONS.LUBE_INVENTORY_WRITE, name: 'Write Lube Inventory', description: 'Manage lube SKU catalog, stock receipts, and inventory adjustments' },
    { id: 'perm-lube-sales-write', code: PERMISSIONS.LUBE_SALES_WRITE, name: 'Write Lube Shift Sales', description: 'Record and update shift lube sales' },
    { id: 'perm-lube-prices-write', code: PERMISSIONS.LUBE_PRICES_WRITE, name: 'Write Lube Prices', description: 'Configure lube selling price masters' },

    // Phase 3C-1: Equipment Breakdowns
    { id: 'perm-eq-r', code: PERMISSIONS.EQUIPMENT_READ, name: 'Read Equipment', description: 'View equipment assets and breakdown tickets' },
    { id: 'perm-eq-as-w', code: PERMISSIONS.EQUIPMENT_ASSETS_WRITE, name: 'Write Equipment Assets', description: 'Manage equipment assets' },
    { id: 'perm-eq-t-c', code: PERMISSIONS.EQUIPMENT_TICKETS_CREATE, name: 'Create Equipment Tickets', description: 'Create new breakdown tickets' },
    { id: 'perm-eq-t-m', code: PERMISSIONS.EQUIPMENT_TICKETS_MANAGE, name: 'Manage Equipment Tickets', description: 'Assign and resolve breakdown tickets' },
    { id: 'perm-eq-t-s', code: PERMISSIONS.EQUIPMENT_TICKETS_SIGNOFF, name: 'Signoff Equipment Tickets', description: 'Sign off and close breakdown tickets' },

    // Phase 5B-1: Attendance + Geofencing + Nozzle Assignment
    { id: 'perm-hr-att-r', code: PERMISSIONS.HR_ATTENDANCE_READ, name: 'Read Attendance', description: 'View staff attendance records and geofence logs' },
    { id: 'perm-hr-att-w', code: PERMISSIONS.HR_ATTENDANCE_WRITE, name: 'Write Attendance', description: 'Perform staff check-in and check-out operations' },
    { id: 'perm-hr-geo-w', code: PERMISSIONS.HR_GEOFENCE_WRITE, name: 'Write Geofence Policy', description: 'Configure outlet geofence policies and radius rules' },
    { id: 'perm-hr-nozz-w', code: PERMISSIONS.HR_NOZZLE_ASSIGNMENT_WRITE, name: 'Write Nozzle Assignments', description: 'Assign scheduled staff to operational nozzles' },

    // Phase 5C-1: Uniform Management
    { id: 'perm-hr-uniform-r', code: PERMISSIONS.HR_UNIFORM_READ, name: 'Read Uniforms', description: 'View uniform items, variants, stock ledger and issue history' },
    { id: 'perm-hr-uniform-inv-w', code: PERMISSIONS.HR_UNIFORM_INVENTORY_WRITE, name: 'Write Uniform Inventory', description: 'Manage uniform items, variants and stock transactions' },
    { id: 'perm-hr-uniform-issue-w', code: PERMISSIONS.HR_UNIFORM_ISSUE_WRITE, name: 'Write Uniform Issues', description: 'Issue, return and replace staff uniforms' },
    { id: 'perm-org-r', code: PERMISSIONS.ORG_MASTERS_READ, name: 'Read Org Masters', description: 'View departments, officers, officer postings and service providers' },
    { id: 'perm-org-w', code: PERMISSIONS.ORG_MASTERS_WRITE, name: 'Write Org Masters', description: 'Manage departments, officers, officer postings and service providers' },
    { id: 'perm-dg-r', code: PERMISSIONS.DG_OPERATIONS_READ, name: 'Read DG Operations', description: 'View DG set daily logs and reports' },
    { id: 'perm-dg-w', code: PERMISSIONS.DG_OPERATIONS_WRITE, name: 'Write DG Operations', description: 'Record and update DG set daily logs' },
    { id: 'perm-rep-r', code: PERMISSIONS.REPORTS_READ, name: 'Read Reports', description: 'View monthly operations and performance reports' },
    { id: 'perm-rep-g', code: PERMISSIONS.REPORTS_GENERATE, name: 'Generate Reports', description: 'Generate and export operations reports' },
  ];
  await db.insert(schema.permissions).values(permissionsList).onConflictDoNothing();

  // 3. Role Permissions Mapping
  const allPermissionsInDb = await db.select().from(schema.permissions);
  const adminRolePerms = allPermissionsInDb.map(p => ({ roleId: 'role-admin', permissionId: p.id }));

  const stateOfficePerms = [
    'perm-u-r', 'perm-u-c', 'perm-u-u',
    'perm-h-r', 'perm-o-r', 'perm-s-r', 'perm-s-a',
    'perm-d-r', 'perm-a-r',
    'perm-prod-r', 'perm-oprod-r', 'perm-tank-r', 'perm-disp-r', 'perm-nozz-r', 'perm-stm-r', 'perm-shf-r', 'perm-rdg-r',
    'perm-tcal-r', 'perm-tstk-r', 'perm-rcpt-r', 'perm-qual-r', 'perm-qtol-m', 'perm-srec-r',
    'perm-cng-read',
    'perm-lube-read',
    'perm-eq-r',
    'perm-hr-att-r',
    'perm-hr-uniform-r',
    'perm-org-r',
    'perm-dg-r', 'perm-rep-r', 'perm-rep-g',
  ].map(pId => ({ roleId: 'role-so', permissionId: pId }));

  const divOfficePerms = [
    'perm-u-r', 'perm-u-c', 'perm-u-u',
    'perm-h-r', 'perm-o-r', 'perm-o-u',
    'perm-s-r', 'perm-d-r', 'perm-d-w', 'perm-a-r',
    'perm-prod-r', 'perm-oprod-r', 'perm-tank-r', 'perm-disp-r', 'perm-nozz-r', 'perm-stm-r', 'perm-shf-r', 'perm-rdg-r',
    'perm-tcal-r', 'perm-tstk-r', 'perm-rcpt-r', 'perm-qual-r', 'perm-srec-r',
    'perm-cng-read',
    'perm-lube-read',
    'perm-eq-r', 'perm-eq-t-m', 'perm-eq-t-s',
    'perm-hr-att-r',
    'perm-hr-uniform-r',
    'perm-org-r',
    'perm-dg-r', 'perm-rep-r', 'perm-rep-g',
  ].map(pId => ({ roleId: 'role-do', permissionId: pId }));

  const bmPerms = [
    'perm-u-r', 'perm-h-r', 'perm-o-r', 'perm-s-r', 'perm-d-r', 'perm-a-r',
    'perm-prod-r', 'perm-oprod-r', 'perm-tank-r', 'perm-disp-r', 'perm-nozz-r', 'perm-stm-r', 'perm-shf-r', 'perm-rdg-r',
    'perm-tcal-r', 'perm-tstk-r', 'perm-rcpt-r', 'perm-qual-r', 'perm-srec-r',
    'perm-cng-read',
    'perm-lube-read',
    'perm-eq-r', 'perm-eq-as-w', 'perm-eq-t-m', 'perm-eq-t-s',
    'perm-hr-att-r', 'perm-hr-att-w', 'perm-hr-geo-w', 'perm-hr-nozz-w',
    'perm-hr-uniform-r', 'perm-hr-uniform-inv-w', 'perm-hr-uniform-issue-w',
    'perm-org-r',
    'perm-dg-r', 'perm-rep-r', 'perm-rep-g',
  ].map(pId => ({ roleId: 'role-bm', permissionId: pId }));

  const fieldOfficerPerms = [
    'perm-h-r', 'perm-o-r', 'perm-o-u', 'perm-d-r', 'perm-d-w',
    'perm-prod-r', 'perm-oprod-r', 'perm-tank-r', 'perm-disp-r', 'perm-nozz-r', 'perm-stm-r', 'perm-shf-r', 'perm-rdg-r',
    'perm-tcal-r', 'perm-tstk-r', 'perm-rcpt-r', 'perm-qual-r', 'perm-srec-r',
    'perm-cng-read',
    'perm-lube-read',
    'perm-eq-r', 'perm-eq-as-w', 'perm-eq-t-m', 'perm-eq-t-s',
    'perm-hr-att-r', 'perm-hr-att-w', 'perm-hr-geo-w', 'perm-hr-nozz-w',
    'perm-hr-uniform-r', 'perm-hr-uniform-inv-w', 'perm-hr-uniform-issue-w',
    'perm-org-r',
    'perm-dg-r', 'perm-rep-r', 'perm-rep-g',
  ].map(pId => ({ roleId: 'role-fo', permissionId: pId }));

  const dealerPerms = [
    'perm-o-r', 'perm-d-r', 'perm-d-w',
    'perm-prod-r', 'perm-oprod-r', 'perm-oprod-w',
    'perm-tank-r', 'perm-tank-w',
    'perm-disp-r', 'perm-disp-w',
    'perm-nozz-r', 'perm-nozz-w',
    'perm-stm-r', 'perm-stm-w',
    'perm-shf-r', 'perm-shf-o', 'perm-shf-c',
    'perm-rdg-r', 'perm-rdg-w',
    'perm-tcal-r', 'perm-tcal-w',
    'perm-tstk-r', 'perm-tstk-w',
    'perm-rcpt-r', 'perm-rcpt-w',
    'perm-qual-r', 'perm-qual-w',
    'perm-srec-r',
    'perm-cng-read', 'perm-cng-write',
    'perm-lube-read', 'perm-lube-inv-write', 'perm-lube-sales-write',
    'perm-eq-r', 'perm-eq-as-w', 'perm-eq-t-c',
    'perm-hr-att-r', 'perm-hr-att-w', 'perm-hr-nozz-w',
    'perm-hr-uniform-r', 'perm-hr-uniform-inv-w', 'perm-hr-uniform-issue-w',
    'perm-dg-r', 'perm-dg-w', 'perm-rep-r', 'perm-rep-g',
  ].map(pId => ({ roleId: 'role-dealer', permissionId: pId }));

  const cspPerms = [
    'perm-o-r', 'perm-d-r',
    'perm-prod-r', 'perm-oprod-r',
    'perm-tank-r',
    'perm-disp-r',
    'perm-nozz-r',
    'perm-stm-r',
    'perm-shf-r', 'perm-shf-o', 'perm-shf-c',
    'perm-rdg-r', 'perm-rdg-w',
    'perm-tcal-r',
    'perm-tstk-r', 'perm-tstk-w',
    'perm-rcpt-r', 'perm-rcpt-w',
    'perm-qual-r', 'perm-qual-w',
    'perm-srec-r',
    'perm-cng-read', 'perm-cng-write',
    'perm-lube-read', 'perm-lube-inv-write', 'perm-lube-sales-write',
    'perm-eq-r', 'perm-eq-as-w', 'perm-eq-t-c',
    'perm-hr-att-r', 'perm-hr-att-w', 'perm-hr-nozz-w',
    'perm-hr-uniform-r',
    'perm-dg-r', 'perm-dg-w', 'perm-rep-r',
  ].map(pId => ({ roleId: 'role-csp', permissionId: pId }));

  const managerPermissionIds = new Set(allPermissionsInDb.filter(p =>
    (OUTLET_MANAGER_PERMISSION_CODES as readonly string[]).includes(p.code)).map(p => p.id));
  const subordinate = (parent: typeof dealerPerms, roleId: string) =>
    parent.filter(p => managerPermissionIds.has(p.permissionId)).map(p => ({ roleId, permissionId: p.permissionId }));

  const managerFinanceGrants = ['role-dealer-manager', 'role-csp-manager'].flatMap(roleId =>
    allPermissionsInDb.filter(p => (OUTLET_MANAGER_FINANCE_PERMISSION_CODES as readonly string[]).includes(p.code))
      .map(p => ({ roleId, permissionId: p.id })));

  const cspManagerWorkforceGrants = (allPermissionsInDb.some(p=>p.code===PERMISSIONS.HR_STAFF_CREATE)?allPermissionsInDb:[]).filter(p => (CSP_MANAGER_WORKFORCE_PERMISSION_CODES as readonly string[]).includes(p.code)).map(p => ({roleId: 'role-csp-manager', permissionId: p.id}));

  const divisionSubordinate = (roleId: string, allowlist: readonly string[]) => {
    const allowed = new Set(allPermissionsInDb.filter(p => allowlist.includes(p.code)).map(p => p.id));
    return divOfficePerms.filter(p => allowed.has(p.permissionId)).map(p => ({ roleId, permissionId: p.permissionId }));
  };
  const payrollGrantCodes: Record<string,string[]> = {
    'role-so':['read','rates.manage','rates.approve','state.approve','payment.record'],
    'role-do':['read'],'role-bm':['read','business.review'],'role-fo':['read','field.review'],
    'role-divisional-head':['read','head.approve'],'role-divisional-manager':['read','division.review'],
    'role-csp':['read','prepare','csp.verify','payment.record'],'role-csp-manager':['read','prepare'],
  };
  const payrollGrants=Object.entries(payrollGrantCodes).flatMap(([roleId,codes])=>allPermissionsInDb.filter(p=>codes.some(code=>p.code==='payroll.'+code)).map(p=>({roleId,permissionId:p.id})));
  await db.insert(schema.rolePermissions).values([
    ...payrollGrants,
    ...managerFinanceGrants,
    ...cspManagerWorkforceGrants,
    ...divisionSubordinate('role-divisional-head', DIVISIONAL_HEAD_PERMISSION_CODES),
    ...divisionSubordinate('role-divisional-manager', DIVISIONAL_MANAGER_PERMISSION_CODES),
    ...subordinate(dealerPerms, 'role-dealer-manager'),
    ...subordinate(cspPerms, 'role-csp-manager'),
    ...adminRolePerms,
    ...stateOfficePerms,
    ...divOfficePerms,
    ...bmPerms,
    ...fieldOfficerPerms,
    ...dealerPerms,
    ...cspPerms,
  ]).onConflictDoNothing();

  // 4. Hierarchy (State -> Division -> Sales Area)
  const stateWb = { id: 'state-wb', code: 'WBSO', name: 'West Bengal State Office', status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const statePb = { id: 'state-pb', code: 'PPSO', name: 'Punjab State Office', status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  await db.insert(schema.states).values([stateWb, statePb]);

  const divKolkata = { id: 'div-kol', stateId: 'state-wb', code: 'KOL-DO', name: 'Kolkata Divisional Office', status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const divLudhiana = { id: 'div-ldh', stateId: 'state-pb', code: 'LDH-DO', name: 'Ludhiana Divisional Office', status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  await db.insert(schema.divisions).values([divKolkata, divLudhiana]);

  const saCentral = { id: 'sa-cen', divisionId: 'div-kol', code: 'KOL-CEN-SA', name: 'Kolkata Central Sales Area', status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const saNorth = { id: 'sa-nor', divisionId: 'div-kol', code: 'KOL-NOR-SA', name: 'Kolkata North Sales Area', status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const saLdhCentral = { id: 'sa-ldh-cen', divisionId: 'div-ldh', code: 'LDH-CEN-SA', name: 'Ludhiana Central Sales Area', status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  await db.insert(schema.salesAreas).values([saCentral, saNorth, saLdhCentral]);

  // 5. Retail Outlets
  const outlet1 = {
    id: 'ro-1001',
    roCode: 'RO-110023',
    name: 'Park Street IOCL Service Station',
    outletType: 'COCO' as const,
    stateId: 'state-wb',
    divisionId: 'div-kol',
    salesAreaId: 'sa-cen',
    address: '45 Park Street, Chowringhee',
    city: 'Kolkata',
    district: 'Kolkata',
    pincode: '700016',
    latitude: 22.5532,
    longitude: 88.3526,
    status: 'ACTIVE' as const,
    createdAt: now,
    updatedAt: now,
  };

  const outlet2 = {
    id: 'ro-1002',
    roCode: 'RO-110024',
    name: 'Salt Lake City Sector V Retail Outlet',
    outletType: 'CODO' as const,
    stateId: 'state-wb',
    divisionId: 'div-kol',
    salesAreaId: 'sa-nor',
    address: 'Block GP, Sector V, Salt Lake',
    city: 'Kolkata',
    district: 'North 24 Parganas',
    pincode: '700091',
    latitude: 22.5726,
    longitude: 88.4331,
    status: 'ACTIVE' as const,
    createdAt: now,
    updatedAt: now,
  };

  const outlet3 = {
    id: 'ro-1003',
    roCode: 'RO-110025',
    name: 'GT Road Ludhiana Fuel Outlet',
    outletType: 'A_SITE' as const,
    stateId: 'state-pb',
    divisionId: 'div-ldh',
    salesAreaId: 'sa-ldh-cen',
    address: '100 GT Road, Miller Ganj',
    city: 'Ludhiana',
    district: 'Ludhiana',
    pincode: '141003',
    latitude: 30.9010,
    longitude: 75.8573,
    status: 'ACTIVE' as const,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(schema.retailOutlets).values([outlet1, outlet2, outlet3]);

  // 6. Demo Users
  const userAdmin = { id: 'user-admin', empCode: 'IOCL-ADM-001', name: 'Rajesh Sharma', email: 'admin@iocl.in', phone: '9830000001', passwordHash, status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const userSO = { id: 'user-so', empCode: 'IOCL-SO-001', name: 'Ananya Roy', email: 'wbso@iocl.in', phone: '9830000002', passwordHash, status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const userDO = { id: 'user-do', empCode: 'IOCL-DO-001', name: 'Vikram Banerjee', email: 'kolkatado@iocl.in', phone: '9830000003', passwordHash, status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const userBM = { id: 'user-bm', empCode: 'IOCL-BM-001', name: 'Ramesh Krishnan', email: 'bm.kolkata@iocl.in', phone: '9830000007', passwordHash, status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const userFO = { id: 'user-fo', empCode: 'IOCL-FO-001', name: 'Subhashish Das', email: 'fo.central@iocl.in', phone: '9830000004', passwordHash, status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const userDealer = { id: 'user-dealer', empCode: 'IOCL-DLR-001', name: 'Pritam Mukherjee', email: 'dealer.parkstreet@iocl.in', phone: '9830000005', passwordHash, status: 'ACTIVE' as const, createdAt: now, updatedAt: now };
  const userCSP = { id: 'user-csp', empCode: 'IOCL-CSP-001', name: 'Rahul Sen', email: 'csp.parkstreet@iocl.in', phone: '9830000006', passwordHash, status: 'ACTIVE' as const, createdAt: now, updatedAt: now };

  await db.insert(schema.users).values([userAdmin, userSO, userDO, userBM, userFO, userDealer, userCSP]);

  // 7. Assign User Roles
  await db.insert(schema.userRoles).values([
    { userId: 'user-admin', roleId: 'role-admin' },
    { userId: 'user-so', roleId: 'role-so' },
    { userId: 'user-do', roleId: 'role-do' },
    { userId: 'user-bm', roleId: 'role-bm' },
    { userId: 'user-fo', roleId: 'role-fo' },
    { userId: 'user-dealer', roleId: 'role-dealer' },
    { userId: 'user-csp', roleId: 'role-csp' },
  ]);

  // 8. Assign User Scopes
  await db.insert(schema.userScopeAssignments).values([
    // Admin: Explicit GLOBAL scope
    { id: 'scope-admin', userId: 'user-admin', scopeLevel: 'GLOBAL', stateId: null, divisionId: null, salesAreaId: null, outletId: null, createdAt: now, createdBy: 'SYSTEM' },
    // State Office: STATE (WBSO)
    { id: 'scope-so', userId: 'user-so', scopeLevel: 'STATE', stateId: 'state-wb', divisionId: null, salesAreaId: null, outletId: null, createdAt: now, createdBy: 'SYSTEM' },
    // Divisional Office: DIVISION (Kolkata DO)
    { id: 'scope-do', userId: 'user-do', scopeLevel: 'DIVISION', stateId: null, divisionId: 'div-kol', salesAreaId: null, outletId: null, createdAt: now, createdBy: 'SYSTEM' },
    // Business Manager: DIVISION (Kolkata DO)
    { id: 'scope-bm', userId: 'user-bm', scopeLevel: 'DIVISION', stateId: null, divisionId: 'div-kol', salesAreaId: null, outletId: null, createdAt: now, createdBy: 'SYSTEM' },
    // Field Officer: SALES_AREA (Kolkata Central SA)
    { id: 'scope-fo', userId: 'user-fo', scopeLevel: 'SALES_AREA', stateId: null, divisionId: null, salesAreaId: 'sa-cen', outletId: null, createdAt: now, createdBy: 'SYSTEM' },
    // Dealer: OUTLET (Park Street Outlet RO-110023)
    { id: 'scope-dealer', userId: 'user-dealer', scopeLevel: 'OUTLET', stateId: null, divisionId: null, salesAreaId: null, outletId: 'ro-1001', createdAt: now, createdBy: 'SYSTEM' },
    // CSP: OUTLET (Park Street Outlet RO-110023)
    { id: 'scope-csp', userId: 'user-csp', scopeLevel: 'OUTLET', stateId: null, divisionId: null, salesAreaId: null, outletId: 'ro-1001', createdAt: now, createdBy: 'SYSTEM' },
  ]);

  // 9. Outlet User Assignments
  await db.insert(schema.outletUserAssignments).values([
    { id: 'oua-1', outletId: 'ro-1001', userId: 'user-dealer', assignmentType: 'DEALER', effectiveFrom: now, effectiveTo: null, isActive: true, createdAt: now, createdBy: 'SYSTEM' },
    { id: 'oua-2', outletId: 'ro-1001', userId: 'user-csp', assignmentType: 'CSP', effectiveFrom: now, effectiveTo: null, isActive: true, createdAt: now, createdBy: 'SYSTEM' },
  ]);

  // 10. Master Products Catalog
  const defaultProducts = [
    { id: 'prod-ms', code: 'MS', name: 'Motor Spirit (Petrol)', category: 'MS', unit: 'LITRE' as const, status: 'ACTIVE' as const, createdAt: now, updatedAt: now },
    { id: 'prod-hsd', code: 'HSD', name: 'High Speed Diesel', category: 'HSD', unit: 'LITRE' as const, status: 'ACTIVE' as const, createdAt: now, updatedAt: now },
    { id: 'prod-xp95', code: 'XP95', name: 'XP95 Premium Petrol', category: 'XP95', unit: 'LITRE' as const, status: 'ACTIVE' as const, createdAt: now, updatedAt: now },
    { id: 'prod-xtragreen', code: 'XTRAGREEN', name: 'XTRAGREEN Diesel', category: 'XTRAGREEN', unit: 'LITRE' as const, status: 'ACTIVE' as const, createdAt: now, updatedAt: now },
    { id: 'prod-cng', code: 'CNG', name: 'Compressed Natural Gas', category: 'CNG', unit: 'KG' as const, status: 'ACTIVE' as const, createdAt: now, updatedAt: now },
  ];
  await db.insert(schema.products).values(defaultProducts).onConflictDoNothing();

  // 11. Outlet Product Mapping (Park Street RO sells MS, HSD, XP95)
  await db.insert(schema.outletProducts).values([
    { id: 'op-ro1-ms', outletId: 'ro-1001', productId: 'prod-ms', status: 'ACTIVE' as const, createdAt: now, createdBy: 'user-admin' },
    { id: 'op-ro1-hsd', outletId: 'ro-1001', productId: 'prod-hsd', status: 'ACTIVE' as const, createdAt: now, createdBy: 'user-admin' },
    { id: 'op-ro1-xp95', outletId: 'ro-1001', productId: 'prod-xp95', status: 'ACTIVE' as const, createdAt: now, createdBy: 'user-admin' },
  ]);

  // 12. Underground Storage Tanks (Park Street RO)
  await db.insert(schema.tanks).values([
    {
      id: 'tank-ro1-1',
      outletId: 'ro-1001',
      tankNumber: 1,
      name: 'Tank 1 - MS (20 KL)',
      productId: 'prod-ms',
      capacityLitres: 20000,
      safeFillCapacityLitres: 19000,
      minimumOperatingLevelLitres: 1000,
      status: 'ACTIVE' as const,
      commissionedAt: '2023-01-15T00:00:00Z',
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'tank-ro1-2',
      outletId: 'ro-1001',
      tankNumber: 2,
      name: 'Tank 2 - HSD (25 KL)',
      productId: 'prod-hsd',
      capacityLitres: 25000,
      safeFillCapacityLitres: 23750,
      minimumOperatingLevelLitres: 1500,
      status: 'ACTIVE' as const,
      commissionedAt: '2023-01-15T00:00:00Z',
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'tank-ro1-3',
      outletId: 'ro-1001',
      tankNumber: 3,
      name: 'Tank 3 - XP95 (15 KL)',
      productId: 'prod-xp95',
      capacityLitres: 15000,
      safeFillCapacityLitres: 14250,
      minimumOperatingLevelLitres: 1000,
      status: 'ACTIVE' as const,
      commissionedAt: '2023-01-15T00:00:00Z',
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
  ]);

  // 13. Dispensers (Park Street RO)
  await db.insert(schema.dispensers).values([
    {
      id: 'disp-ro1-1',
      outletId: 'ro-1001',
      dispenserNumber: 1,
      name: 'Multi-Product Dispenser 01 (MPD-1)',
      manufacturer: 'Wayne Dresser',
      model: 'Helix 5000',
      serialNumber: 'WD-2023-01991',
      nozzleCapacity: 4,
      status: 'ACTIVE' as const,
      commissionedAt: '2023-01-20T00:00:00Z',
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'disp-ro1-2',
      outletId: 'ro-1001',
      dispenserNumber: 2,
      name: 'Multi-Product Dispenser 02 (MPD-2)',
      manufacturer: 'Gilbarco Veeder-Root',
      model: 'Horizon',
      serialNumber: 'GVR-2023-08812',
      nozzleCapacity: 4,
      status: 'ACTIVE' as const,
      commissionedAt: '2023-01-20T00:00:00Z',
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
  ]);

  // 14. Nozzles (Park Street RO)
  await db.insert(schema.nozzles).values([
    // Dispenser 1: Nozzle 1 (MS from Tank 1), Nozzle 2 (HSD from Tank 2)
    {
      id: 'nozz-ro1-1-1',
      outletId: 'ro-1001',
      dispenserId: 'disp-ro1-1',
      nozzleNumber: 1,
      productId: 'prod-ms',
      tankId: 'tank-ro1-1',
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'nozz-ro1-1-2',
      outletId: 'ro-1001',
      dispenserId: 'disp-ro1-1',
      nozzleNumber: 2,
      productId: 'prod-hsd',
      tankId: 'tank-ro1-2',
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    // Dispenser 2: Nozzle 1 (MS from Tank 1), Nozzle 2 (HSD from Tank 2)
    {
      id: 'nozz-ro1-2-1',
      outletId: 'ro-1001',
      dispenserId: 'disp-ro1-2',
      nozzleNumber: 1,
      productId: 'prod-ms',
      tankId: 'tank-ro1-1',
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'nozz-ro1-2-2',
      outletId: 'ro-1001',
      dispenserId: 'disp-ro1-2',
      nozzleNumber: 2,
      productId: 'prod-hsd',
      tankId: 'tank-ro1-2',
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
  ]);

  // 15. Global Shift Templates
  await db.insert(schema.globalShiftTemplates).values([
    {
      id: 'st-ro1-1',
      code: 'SHIFT_1',
      name: 'Shift 1 (Morning)',
      startTime: '06:00',
      endTime: '14:00',
      sequence: 1,
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'st-ro1-2',
      code: 'SHIFT_2',
      name: 'Shift 2 (Evening)',
      startTime: '14:00',
      endTime: '22:00',
      sequence: 2,
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'st-ro1-3',
      code: 'SHIFT_3',
      name: 'Shift 3 (Night Overnight)',
      startTime: '22:00',
      endTime: '06:00',
      sequence: 3,
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'st-ro1-gen',
      code: 'GENERAL',
      name: 'General Shift',
      startTime: '09:00',
      endTime: '18:00',
      sequence: 4,
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
  ]).onConflictDoNothing();

  // Legacy Shift Templates (for backwards compatibility fallback)
  await db.insert(schema.shiftTemplates).values([
    {
      id: 'st-ro1-1',
      outletId: 'ro-1001',
      code: 'SHIFT_1',
      name: 'Shift 1 (Morning)',
      startTime: '06:00',
      endTime: '14:00',
      sequence: 1,
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'st-ro1-2',
      outletId: 'ro-1001',
      code: 'SHIFT_2',
      name: 'Shift 2 (Evening)',
      startTime: '14:00',
      endTime: '22:00',
      sequence: 2,
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'st-ro1-3',
      outletId: 'ro-1001',
      code: 'SHIFT_3',
      name: 'Shift 3 (Night Overnight)',
      startTime: '22:00',
      endTime: '06:00',
      sequence: 3,
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
    {
      id: 'st-ro1-gen',
      outletId: 'ro-1001',
      code: 'GENERAL',
      name: 'General Shift',
      startTime: '09:00',
      endTime: '18:00',
      sequence: 4,
      status: 'ACTIVE' as const,
      createdAt: now,
      updatedAt: now,
      createdBy: 'user-admin',
    },
  ]).onConflictDoNothing();

  // Global HR Designations
  await db.insert(schema.globalHrDesignations).values([
    { id: 'gdesig-coco-manager', code: 'COCO_MANAGER', name: 'COCO Manager', skillCategory: 'SKILLED', status: 'ACTIVE' as const, notes: 'Canonical COCO Manager master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
    { id: 'gdesig-pump-manager', code: 'PUMP_MANAGER', name: 'Pump Manager', skillCategory: 'SKILLED', status: 'ACTIVE' as const, notes: 'Canonical Pump Manager master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
    { id: 'gdesig-forecourt-shift-supervisor', code: 'FORECOURT_SHIFT_SUPERVISOR', name: 'Forecourt Shift Supervisor', skillCategory: 'SKILLED', status: 'ACTIVE' as const, notes: 'Canonical Forecourt Shift Supervisor master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
    { id: 'gdesig-shift-supervisor', code: 'SHIFT_SUPERVISOR', name: 'Shift Supervisor', skillCategory: 'SKILLED', status: 'ACTIVE' as const, notes: 'Canonical Shift Supervisor master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
    { id: 'gdesig-cashier', code: 'CASHIER', name: 'Cashier', skillCategory: 'SKILLED', status: 'ACTIVE' as const, notes: 'Canonical Cashier master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
    { id: 'gdesig-accountant', code: 'ACCOUNTANT', name: 'Accountant', skillCategory: 'SKILLED', status: 'ACTIVE' as const, notes: 'Canonical Accountant master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
    { id: 'gdesig-customer-attendant', code: 'CUSTOMER_ATTENDANT', name: 'Customer Attendant', skillCategory: 'SEMI_SKILLED', status: 'ACTIVE' as const, notes: 'Canonical Customer Attendant master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
    { id: 'gdesig-air-tower-customer-attendant', code: 'AIR_TOWER_CUSTOMER_ATTENDANT', name: 'Air Tower Customer Attendant', skillCategory: 'UNSKILLED', status: 'ACTIVE' as const, notes: 'Canonical Air Tower Customer Attendant master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
    { id: 'gdesig-housekeeping', code: 'HOUSEKEEPING', name: 'House Keeping', skillCategory: 'UNSKILLED', status: 'ACTIVE' as const, notes: 'Canonical House Keeping master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
    { id: 'gdesig-security-marshal', code: 'SECURITY_MARSHAL', name: 'Security / Marshal', skillCategory: 'UNSKILLED', status: 'ACTIVE' as const, notes: 'Canonical Security / Marshal master role', createdBy: 'user-admin', createdAt: now, updatedAt: now },
  ]).onConflictDoNothing();

  // 16. Tank Calibration Charts (Park Street RO Tanks 1, 2, 3)
  await db.insert(schema.tankCalibrationCharts).values([
    {
      id: 'tcc-legacy-tank-ro1-1-r1',
      tankId: 'tank-ro1-1',
      revisionNumber: 1,
      status: 'ACTIVE' as const,
      chartUnitDip: 'MM' as const,
      chartUnitVolume: 'LITRES' as const,
      tankDiameterMmMilliunits: 2500000,
      tankLengthMmMilliunits: 4500000,
      maxDipMmMilliunits: 2500000,
      chartCapacityMilliunits: 20000000,
      sourceFileName: 'IOCL-T1-MS-20KL.csv',
      referenceDocument: 'REV-1-INITIAL',
      notes: 'Seeded initial active calibration chart for Tank 1 (MS 20 KL)',
      effectiveFrom: '2023-01-15',
      effectiveTo: null,
      approvedBy: 'user-admin',
      approvedAt: now,
      createdAt: now,
      createdBy: 'user-admin',
      updatedAt: now,
      updatedBy: 'user-admin',
    },
    {
      id: 'tcc-legacy-tank-ro1-2-r1',
      tankId: 'tank-ro1-2',
      revisionNumber: 1,
      status: 'ACTIVE' as const,
      chartUnitDip: 'MM' as const,
      chartUnitVolume: 'LITRES' as const,
      tankDiameterMmMilliunits: 2800000,
      tankLengthMmMilliunits: 4600000,
      maxDipMmMilliunits: 2800000,
      chartCapacityMilliunits: 25000000,
      sourceFileName: 'IOCL-T2-HSD-25KL.csv',
      referenceDocument: 'REV-1-INITIAL',
      notes: 'Seeded initial active calibration chart for Tank 2 (HSD 25 KL)',
      effectiveFrom: '2023-01-15',
      effectiveTo: null,
      approvedBy: 'user-admin',
      approvedAt: now,
      createdAt: now,
      createdBy: 'user-admin',
      updatedAt: now,
      updatedBy: 'user-admin',
    },
    {
      id: 'tcc-legacy-tank-ro1-3-r1',
      tankId: 'tank-ro1-3',
      revisionNumber: 1,
      status: 'ACTIVE' as const,
      chartUnitDip: 'MM' as const,
      chartUnitVolume: 'LITRES' as const,
      tankDiameterMmMilliunits: 2200000,
      tankLengthMmMilliunits: 4300000,
      maxDipMmMilliunits: 2200000,
      chartCapacityMilliunits: 15000000,
      sourceFileName: 'IOCL-T3-XP95-15KL.csv',
      referenceDocument: 'REV-1-INITIAL',
      notes: 'Seeded initial active calibration chart for Tank 3 (XP95 15 KL)',
      effectiveFrom: '2023-01-15',
      effectiveTo: null,
      approvedBy: 'user-admin',
      approvedAt: now,
      createdAt: now,
      createdBy: 'user-admin',
      updatedAt: now,
      updatedBy: 'user-admin',
    },
  ]).onConflictDoNothing();

  // Dip in mm (milliunits, 1000 = 1.000 mm), Volume in Litres (milliunits, 1000 = 1.000 L)
  const calibrationPointsData = [
    // Tank 1: 20 KL (0 to 2500 mm)
    { id: 'tcp-t1-000', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 0, volumeMilliunits: 0, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-250', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 250000, volumeMilliunits: 1200000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-500', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 500000, volumeMilliunits: 3100000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-750', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 750000, volumeMilliunits: 5600000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-1000', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 1000000, volumeMilliunits: 8500000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-1250', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 1250000, volumeMilliunits: 11500000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-1500', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 1500000, volumeMilliunits: 14400000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-1750', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 1750000, volumeMilliunits: 16900000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-2000', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 2000000, volumeMilliunits: 18800000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-2250', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 2250000, volumeMilliunits: 19700000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t1-2500', chartId: 'tcc-legacy-tank-ro1-1-r1', tankId: 'tank-ro1-1', dipMillimetresMilliunits: 2500000, volumeMilliunits: 20000000, createdAt: now, createdBy: 'user-admin' },

    // Tank 2: 25 KL (0 to 2800 mm)
    { id: 'tcp-t2-000', chartId: 'tcc-legacy-tank-ro1-2-r1', tankId: 'tank-ro1-2', dipMillimetresMilliunits: 0, volumeMilliunits: 0, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t2-500', chartId: 'tcc-legacy-tank-ro1-2-r1', tankId: 'tank-ro1-2', dipMillimetresMilliunits: 500000, volumeMilliunits: 3800000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t2-1000', chartId: 'tcc-legacy-tank-ro1-2-r1', tankId: 'tank-ro1-2', dipMillimetresMilliunits: 1000000, volumeMilliunits: 9500000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t2-1500', chartId: 'tcc-legacy-tank-ro1-2-r1', tankId: 'tank-ro1-2', dipMillimetresMilliunits: 1500000, volumeMilliunits: 15500000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t2-2000', chartId: 'tcc-legacy-tank-ro1-2-r1', tankId: 'tank-ro1-2', dipMillimetresMilliunits: 2000000, volumeMilliunits: 21200000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t2-2500', chartId: 'tcc-legacy-tank-ro1-2-r1', tankId: 'tank-ro1-2', dipMillimetresMilliunits: 2500000, volumeMilliunits: 24500000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t2-2800', chartId: 'tcc-legacy-tank-ro1-2-r1', tankId: 'tank-ro1-2', dipMillimetresMilliunits: 2800000, volumeMilliunits: 25000000, createdAt: now, createdBy: 'user-admin' },

    // Tank 3: 15 KL (0 to 2200 mm)
    { id: 'tcp-t3-000', chartId: 'tcc-legacy-tank-ro1-3-r1', tankId: 'tank-ro1-3', dipMillimetresMilliunits: 0, volumeMilliunits: 0, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t3-500', chartId: 'tcc-legacy-tank-ro1-3-r1', tankId: 'tank-ro1-3', dipMillimetresMilliunits: 500000, volumeMilliunits: 2500000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t3-1000', chartId: 'tcc-legacy-tank-ro1-3-r1', tankId: 'tank-ro1-3', dipMillimetresMilliunits: 1000000, volumeMilliunits: 6800000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t3-1500', chartId: 'tcc-legacy-tank-ro1-3-r1', tankId: 'tank-ro1-3', dipMillimetresMilliunits: 1500000, volumeMilliunits: 11200000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t3-2000', chartId: 'tcc-legacy-tank-ro1-3-r1', tankId: 'tank-ro1-3', dipMillimetresMilliunits: 2000000, volumeMilliunits: 14500000, createdAt: now, createdBy: 'user-admin' },
    { id: 'tcp-t3-2200', chartId: 'tcc-legacy-tank-ro1-3-r1', tankId: 'tank-ro1-3', dipMillimetresMilliunits: 2200000, volumeMilliunits: 15000000, createdAt: now, createdBy: 'user-admin' },
  ];
  await db.insert(schema.tankCalibrationPoints).values(calibrationPointsData);

  // 17. Quality Tolerance Settings
  await db.insert(schema.qualityToleranceSettings).values([
    // GLOBAL default density tolerance: +/- 3.000 kg/m3 (3000 milliunits)
    {
      id: 'qts-global-default',
      scopeType: 'GLOBAL' as const,
      scopeEntityId: null,
      productId: null,
      densityToleranceMilliunits: 3000,
      status: 'ACTIVE' as const,
      effectiveFrom: '2024-01-01',
      effectiveTo: '2027-12-31',
      createdAt: now,
      createdBy: 'user-admin',
    },
    // MS Product specific tolerance: +/- 2.500 kg/m3
    {
      id: 'qts-ms-global',
      scopeType: 'GLOBAL' as const,
      scopeEntityId: null,
      productId: 'prod-ms',
      densityToleranceMilliunits: 2500,
      status: 'ACTIVE' as const,
      effectiveFrom: '2024-01-01',
      effectiveTo: '2027-12-31',
      createdAt: now,
      createdBy: 'user-admin',
    },
  ]);

  // 18. Audit Log Initial Entry
  await db.insert(schema.auditLogs).values({
    id: 'audit-init-001',
    userId: 'user-admin',
    action: 'SYSTEM_SEED',
    entityType: 'SYSTEM',
    entityId: 'SYSTEM',
    oldValueJson: null,
    newValueJson: JSON.stringify({ message: 'IOCL Digital Outlet Manager database seeded successfully with Phase 1, 2A & 2B infrastructure' }),
    ipAddress: '127.0.0.1',
    userAgent: 'D1 Seeder Engine',
    createdAt: now,
  });

  // 19. Outlet Product Prices (Phase 2C - Required for shift opening)
  const priceData = [];
  const allOutlets = ['ro-1001', 'ro-1002', 'ro-1003'];
  const allProds = ['prod-ms', 'prod-hsd', 'prod-xp95', 'prod-xtragreen', 'prod-cng'];
  
  let pIdx = 1;
  for (const oId of allOutlets) {
    for (const pId of allProds) {
      priceData.push({
        id: `opp-seed-${pIdx++}`,
        outletId: oId,
        productId: pId,
        pricePaisePerUnit: 9500 + (pIdx * 10),
        effectiveFrom: '1900-01-01',
        status: 'ACTIVE' as const,
        createdAt: now,
        createdBy: 'user-admin',
      });
    }
  }
  await db.insert(schema.outletProductPrices).values(priceData).onConflictDoNothing();

  // 20. Equipment Assets (DG Sets, Compressors, ATGs)
  await db.insert(schema.equipmentAssets).values([
    {
      id: 'eq-ro1-dg1',
      outletId: 'ro-1001',
      assetCode: 'DG-01',
      equipmentType: 'DG_SET',
      name: 'Diesel Generator Set 1',
      manufacturer: 'Kirloskar Oil Engines',
      model: 'KG1-62.5WS',
      serialNumber: 'KOEL-DG-1001-01',
      status: 'ACTIVE',
      commissionedAt: '2023-01-15T00:00:00.000Z',
      notes: 'Primary backup DG set for Park Street RO',
      createdBy: 'user-admin',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'eq-ro2-dg1',
      outletId: 'ro-1002',
      assetCode: 'DG-01',
      equipmentType: 'DG_SET',
      name: 'Diesel Generator Set 1',
      manufacturer: 'Cummins India',
      model: 'C62D5P',
      serialNumber: 'CUM-DG-1002-01',
      status: 'ACTIVE',
      commissionedAt: '2023-03-20T00:00:00.000Z',
      notes: 'Backup DG set for Salt Lake RO',
      createdBy: 'user-admin',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'eq-ro3-dg1',
      outletId: 'ro-1003',
      assetCode: 'DG-01',
      equipmentType: 'DG_SET',
      name: 'Diesel Generator Set 1',
      manufacturer: 'Mahindra Powerol',
      model: 'MP-62.5',
      serialNumber: 'MAH-DG-1003-01',
      status: 'ACTIVE',
      commissionedAt: '2023-05-10T00:00:00.000Z',
      notes: 'Backup DG set for Howrah RO',
      createdBy: 'user-admin',
      createdAt: now,
      updatedAt: now,
    },
  ]).onConflictDoNothing();

  // 21. Seed Global Tank Calibration Template Headers (DRAFT until verified CSV points are imported & validated)
  await db.insert(schema.globalTankCalibrationTemplates).values([
    {
      id: 'gtct-std-20kl',
      code: 'STANDARD_20KL',
      name: 'Standard 20,000 Litre Tank Calibration Chart',
      nominalCapacityLitres: 20000,
      tankDiameterMmMilliunits: 2100000,
      tankLengthMmMilliunits: 6250000,
      maxDipMmMilliunits: 2100000,
      revisionNumber: 1,
      status: 'DRAFT',
      sourceFileName: 'iocl_standard_20kl_calibration.pdf',
      referenceDocument: 'IOCL-STD-TANK-20KL-REV1',
      notes: 'Official IOCL reference dimensions (Diameter 2100 mm, Length 6250 mm, Max Dip 2100 mm) for 20 KL horizontal cylindrical underground storage tanks. Import and validate complete dip-to-volume CSV data before approval.',
      createdBy: 'user-admin',
      createdAt: now,
      approvedBy: null,
      approvedAt: null,
      updatedAt: now,
    },
    {
      id: 'gtct-std-50kl',
      code: 'STANDARD_50KL',
      name: 'Standard 50,000 Litre Tank Calibration Chart',
      nominalCapacityLitres: 50000,
      tankDiameterMmMilliunits: 3000000,
      tankLengthMmMilliunits: 7500000,
      maxDipMmMilliunits: 3000000,
      revisionNumber: 1,
      status: 'DRAFT',
      sourceFileName: 'iocl_standard_50kl_calibration.pdf',
      referenceDocument: 'IOCL-STD-TANK-50KL-REV1',
      notes: 'Official IOCL reference dimensions (Diameter 3000 mm, Length 7500 mm, Max Dip 3000 mm) for 50 KL high-capacity underground storage tanks. Import and validate complete dip-to-volume CSV data before approval.',
      createdBy: 'user-admin',
      createdAt: now,
      approvedBy: null,
      approvedAt: null,
      updatedAt: now,
    },
  ]).onConflictDoNothing();
}

