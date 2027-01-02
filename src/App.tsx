import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './frontend/context/AuthContext';
import { ActiveOutletProvider, useActiveOutlet } from './frontend/context/ActiveOutletContext';
import { ShiftWorkbenchProvider } from './frontend/context/ShiftWorkbenchContext';
import { LoginPage } from './frontend/pages/LoginPage';
const PublicFuelPage = lazy(() => import('./frontend/pages/PublicFuelPage').then(m => ({ default: m.PublicFuelPage })));
import { DashboardShell } from './frontend/components/layout/DashboardShell';
const DashboardPage = lazy(() => import('./frontend/pages/DashboardPage').then(m => ({ default: m.DashboardPage })));
const WhatsAppAlertsPage = lazy(() => import('./frontend/pages/WhatsAppAlertsPage').then(m => ({ default: m.WhatsAppAlertsPage })));
const NotificationsPage = lazy(() => import('./frontend/pages/NotificationsPage').then(m => ({ default: m.NotificationsPage })));
const OutletsPage = lazy(() => import('./frontend/pages/OutletsPage').then(m => ({ default: m.OutletsPage })));
const UsersPage = lazy(() => import('./frontend/pages/UsersPage').then(m => ({ default: m.UsersPage })));
const ScopesPage = lazy(() => import('./frontend/pages/ScopesPage').then(m => ({ default: m.ScopesPage })));
const HierarchyPage = lazy(() => import('./frontend/pages/HierarchyPage').then(m => ({ default: m.HierarchyPage })));
const RbacPage = lazy(() => import('./frontend/pages/RbacPage').then(m => ({ default: m.RbacPage })));
const AuditPage = lazy(() => import('./frontend/pages/AuditPage').then(m => ({ default: m.AuditPage })));
const DocumentsPage = lazy(() => import('./frontend/pages/DocumentsPage').then(m => ({ default: m.DocumentsPage })));
const ProductsPage = lazy(() => import('./frontend/pages/ProductsPage').then(m => ({ default: m.ProductsPage })));
const PumpInfrastructurePage = lazy(() => import('./frontend/pages/PumpInfrastructurePage').then(m => ({ default: m.PumpInfrastructurePage })));
const IndependentFuelReceiptPage = lazy(() => import('./frontend/pages/IndependentFuelReceiptPage').then(m => ({ default: m.IndependentFuelReceiptPage })));
const StockOperationsPage = lazy(() => import('./frontend/pages/StockOperationsPage').then(m => ({ default: m.StockOperationsPage })));
const CngOperationsPage = lazy(() => import('./frontend/pages/CngOperationsPage').then(m => ({ default: m.CngOperationsPage })));
const FinancialOperationsPage = lazy(() => import('./frontend/pages/FinancialOperationsPage').then(m => ({ default: m.FinancialOperationsPage })));
const LubeOperationsPage = lazy(() => import('./frontend/pages/LubeOperationsPage').then(m => ({ default: m.LubeOperationsPage })));
const EquipmentOperationsPage = lazy(() => import('./frontend/pages/EquipmentOperationsPage').then(m => ({ default: m.EquipmentOperationsPage })));
const UtilitiesOperationsPage = lazy(() => import('./frontend/pages/UtilitiesOperationsPage').then(m => ({ default: m.UtilitiesOperationsPage })));
const MunicipalTaxesPage = lazy(() => import('./frontend/pages/MunicipalTaxesPage').then(m => ({ default: m.MunicipalTaxesPage })));
const NfrOperationsPage = lazy(() => import('./frontend/pages/NfrOperationsPage').then(m => ({ default: m.NfrOperationsPage })));
const PayrollPage = lazy(() => import('./frontend/pages/PayrollPage').then(m => ({ default: m.PayrollPage })));
const WorkforceOperationsPage = lazy(() => import('./frontend/pages/WorkforceOperationsPage').then(m => ({ default: m.WorkforceOperationsPage })));
const OrganizationMastersPage = lazy(() => import('./frontend/pages/OrganizationMastersPage').then(m => ({ default: m.OrganizationMastersPage })));
const ReportsPage = lazy(() => import('./frontend/pages/ReportsPage').then(m => ({ default: m.ReportsPage })));
const DsrReportsPage = lazy(() => import('./frontend/pages/DsrReportsPage').then(m => ({ default: m.DsrReportsPage })));
const BusinessDateProgressPage = lazy(() => import('./frontend/pages/BusinessDateProgressPage').then(m => ({ default: m.BusinessDateProgressPage })));
const DailyOperationsPage = lazy(() => import('./frontend/pages/DailyOperationsPage').then(m => ({ default: m.DailyOperationsPage })));
import { PERMISSIONS } from './shared/constants';

const ROUTE_TAB_MAP: Record<string, string> = {
  '/dashboard': 'dashboard',
  '/notifications': 'notifications',
  '/whatsapp-alerts': 'whatsapp-alerts',
  '/daily-operations': 'daily-ops',
  '/business-date-progress': 'date-progress',
  '/outlets': 'outlets',
  '/products': 'products',
  '/pump-infrastructure': 'pump-infra',
  // Old bookmarks remain functional and open the unified Daily Operations page.
  '/shifts': 'daily-ops',
  '/workforce': 'hr-workforce',
  '/payroll': 'payroll',
  '/stock': 'stock-ops',
  '/fuel-receipts': 'fuel-receipts',
  '/independent-fuel-receipts': 'independent-fuel-receipts',
  '/cng': 'cng-ops',
  '/lube': 'lube-ops',
  '/equipment': 'equipment-ops',
  '/utilities': 'utilities-ops',
  '/municipal-taxes': 'municipal-taxes',
  '/nfr': 'nfr-ops',
  '/financials': 'financials',
  '/reports': 'reports',
  '/dsr-reports': 'dsr-reports',
  '/users': 'users',
  '/scopes': 'scopes',
  '/hierarchy': 'hierarchy',
  '/organization': 'org-masters',
  '/rbac': 'rbac',
  '/audit': 'audit',
  '/documents': 'documents',
};

const TAB_ROUTE_MAP: Record<string, string> = Object.entries(ROUTE_TAB_MAP).reduce(
  (acc, [path, tab]) => {
    // Keep /daily-operations canonical; /shifts is a backward-compatible alias.
    if (!acc[tab]) acc[tab] = path;
    return acc;
  },
  {} as Record<string, string>
);

function getTabFromLocation(): string {
  if (typeof window === 'undefined') return 'dashboard';
  const path = window.location.pathname;
  return ROUTE_TAB_MAP[path] || 'dashboard';
}

function OutletScopedPage({children}: {children: React.ReactNode}) {
  const {activeOutletId, activeOutlet, loading, outletLoadError, refreshAccessibleOutlets} = useActiveOutlet();
  if(loading) return <p role="status" className="p-5 text-sm text-slate-600">Loading accessible outlets…</p>;
  if(outletLoadError) return <section role="alert" className="mx-auto max-w-3xl rounded-xl border border-red-200 bg-white p-5 shadow-sm">
    <h2 className="font-semibold text-red-800">Failed to load accessible retail outlets</h2>
    <p className="mt-2 text-sm text-slate-600">{outletLoadError}</p>
    <button type="button" onClick={()=>void refreshAccessibleOutlets()} className="mt-4 rounded-lg bg-[#17365D] px-4 py-2 text-sm font-semibold text-white">Retry</button>
  </section>;
  if(!activeOutletId || activeOutlet?.id !== activeOutletId) return <p className="p-5 text-sm text-slate-600">Select an accessible active outlet.</p>;
  return <React.Fragment key={activeOutletId}>{children}</React.Fragment>;
}

function MainAppContent() {
  const { userCtx, loading, hasPermission } = useAuth();
  const [activeTab, setActiveTab] = useState<string>(getTabFromLocation);

  useEffect(() => {
    const handlePopState = () => {
      setActiveTab(getTabFromLocation());
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('popstate', handlePopState);
      return () => window.removeEventListener('popstate', handlePopState);
    }
  }, []);

  const handleSetActiveTab = useCallback((tab: string) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      const targetPath = TAB_ROUTE_MAP[tab] || '/dashboard';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  }, []);

  // Enforce RBAC navigation check for direct deep links
  useEffect(() => {
    if (!userCtx) return;
    const tabToPermMap: Record<string, any> = {
      'daily-ops': PERMISSIONS.SHIFTS_READ,
      'date-progress': PERMISSIONS.SHIFTS_READ,
      outlets: PERMISSIONS.OUTLETS_READ,
      products: PERMISSIONS.PRODUCTS_READ,
      'pump-infra': PERMISSIONS.TANKS_READ,
      'hr-workforce': PERMISSIONS.HR_READ,
      payroll: PERMISSIONS.PAYROLL_READ,
      'stock-ops': PERMISSIONS.TANK_STOCK_READ,
      'fuel-receipts': PERMISSIONS.TANK_STOCK_READ,
      'independent-fuel-receipts': PERMISSIONS.FUEL_RECEIPTS_READ,
      'cng-ops': PERMISSIONS.CNG_OPERATIONS_READ,
      'lube-ops': PERMISSIONS.LUBE_OPERATIONS_READ,
      'equipment-ops': PERMISSIONS.EQUIPMENT_READ,
      'utilities-ops': PERMISSIONS.UTILITIES_READ,
      'municipal-taxes': PERMISSIONS.MUNICIPAL_TAXES_READ,
      'nfr-ops': PERMISSIONS.NFR_READ,
      financials: PERMISSIONS.FINANCIAL_RECONCILIATION_READ,
      reports: PERMISSIONS.REPORTS_READ,
      'dsr-reports': PERMISSIONS.REPORTS_READ,
      users: PERMISSIONS.USERS_READ,
      scopes: PERMISSIONS.SCOPES_READ,
      hierarchy: PERMISSIONS.HIERARCHY_READ,
      'org-masters': PERMISSIONS.ORG_MASTERS_READ,
      audit: PERMISSIONS.AUDIT_READ,
      documents: PERMISSIONS.DOCUMENTS_READ,
      'whatsapp-alerts': PERMISSIONS.DOCUMENTS_READ,
    };

    const requiredPerm = tabToPermMap[activeTab];
    if ((requiredPerm && !hasPermission(requiredPerm)) || (activeTab === 'dsr-reports' && !hasPermission(PERMISSIONS.SHIFTS_READ)) || (activeTab === 'fuel-receipts' && (!hasPermission(PERMISSIONS.FUEL_RECEIPTS_READ) || !hasPermission(PERMISSIONS.SHIFTS_READ)))) {
      handleSetActiveTab('dashboard');
    }
  }, [activeTab, userCtx, hasPermission]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-orange-500 to-amber-600 flex items-center justify-center text-white font-extrabold text-2xl shadow-xl shadow-orange-500/20 animate-pulse mb-4">
          IOC
        </div>
        <div className="text-sm font-bold text-white tracking-wide">
          IOCL <span className="text-orange-500">Digital Outlet Manager</span>
        </div>
        <div className="text-xs text-slate-400 font-mono mt-1">
          Authenticating Worker Session...
        </div>
      </div>
    );
  }

  if (!userCtx) {
    return <LoginPage />;
  }

  return (
    <ActiveOutletProvider key={userCtx.user.id}>
      <ShiftWorkbenchProvider onNavigate={handleSetActiveTab}>
      <DashboardShell activeTab={activeTab} setActiveTab={handleSetActiveTab}>
        <Suspense fallback={<div role="status" className="p-5 text-sm text-slate-600">Loading workspace…</div>}>
        {activeTab === 'dashboard' && <DashboardPage onNavigate={handleSetActiveTab} />}
        {activeTab === 'notifications' && <NotificationsPage onNavigate={handleSetActiveTab} />}
        {activeTab === 'whatsapp-alerts' && hasPermission(PERMISSIONS.DOCUMENTS_READ) && <WhatsAppAlertsPage />}
        {activeTab === 'date-progress' && <OutletScopedPage><BusinessDateProgressPage onNavigate={handleSetActiveTab}/></OutletScopedPage>}
        {activeTab === 'daily-ops' && <OutletScopedPage><DailyOperationsPage onNavigate={handleSetActiveTab} /></OutletScopedPage>}
        {activeTab === 'outlets' && <OutletsPage />}
        {activeTab === 'products' && <ProductsPage />}
        {activeTab === 'pump-infra' && <PumpInfrastructurePage />}
        {activeTab === 'hr-workforce' && <WorkforceOperationsPage />}
        {activeTab === 'payroll' && <PayrollPage />}
        {activeTab === 'stock-ops' && <OutletScopedPage><StockOperationsPage /></OutletScopedPage>}
        {activeTab === 'independent-fuel-receipts' && <OutletScopedPage><IndependentFuelReceiptPage /></OutletScopedPage>}
        {activeTab === 'fuel-receipts' && <OutletScopedPage><StockOperationsPage receiptOnly /></OutletScopedPage>}
        {activeTab === 'cng-ops' && <OutletScopedPage><CngOperationsPage /></OutletScopedPage>}
        {activeTab === 'lube-ops' && <OutletScopedPage><LubeOperationsPage /></OutletScopedPage>}
        {activeTab === 'equipment-ops' && <EquipmentOperationsPage />}
        {activeTab === 'utilities-ops' && <UtilitiesOperationsPage />}
        {activeTab === 'municipal-taxes' && <MunicipalTaxesPage />}
        {activeTab === 'nfr-ops' && <OutletScopedPage><NfrOperationsPage /></OutletScopedPage>}
        {activeTab === 'financials' && <OutletScopedPage><FinancialOperationsPage /></OutletScopedPage>}
        {activeTab === 'reports' && <ReportsPage />}
        {activeTab === 'dsr-reports' && <OutletScopedPage><DsrReportsPage /></OutletScopedPage>}
        {activeTab === 'users' && <UsersPage />}
        {activeTab === 'scopes' && <ScopesPage />}
        {activeTab === 'hierarchy' && <HierarchyPage />}
        {activeTab === 'org-masters' && <OrganizationMastersPage />}
        {activeTab === 'rbac' && <RbacPage />}
        {activeTab === 'audit' && <AuditPage />}
        {activeTab === 'documents' && <OutletScopedPage><DocumentsPage /></OutletScopedPage>}
        </Suspense>
      </DashboardShell>
      </ShiftWorkbenchProvider>
    </ActiveOutletProvider>
  );
}

export default function App() {
  if (typeof window !== 'undefined' && /^\/fuel(?:\/[^/]+)?\/?$/.test(window.location.pathname)) return <PublicFuelPage />;
  return (
    <AuthProvider>
      <MainAppContent />
    </AuthProvider>
  );
}
