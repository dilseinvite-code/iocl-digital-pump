import { WorkspaceCommandContext } from '../components/common/WorkspaceCommandContext';
import './adminModern.css';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { apiFetch } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { Product, ProductCategory, ProductUnit } from '../../shared/types';
import { PERMISSIONS } from '../../shared/constants';
import {
  Package,
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Edit2,
  RefreshCw,
  X,
  LayoutGrid,
  List,
  Droplets,
  Flame,
  Power,
  RotateCcw,
} from 'lucide-react';

interface CategoryPreset {
  code: string;
  category: string;
  name: string;
  unit: ProductUnit;
  hint: string;
}

const CATEGORY_PRESETS: CategoryPreset[] = [
  { code: 'MS', category: 'MS', name: 'Motor Spirit (Petrol)', unit: 'LITRE', hint: 'Standard petrol' },
  { code: 'HSD', category: 'HSD', name: 'High Speed Diesel', unit: 'LITRE', hint: 'Standard diesel' },
  { code: 'XP95', category: 'XP95', name: 'XP95 Premium Petrol', unit: 'LITRE', hint: '95 octane petrol' },
  { code: 'XP100', category: 'XP100', name: 'XP100 High-Octane Petrol', unit: 'LITRE', hint: '100 octane petrol' },
  { code: 'XTRAGREEN', category: 'XTRAGREEN', name: 'XtraGreen Diesel', unit: 'LITRE', hint: 'Additive diesel' },
  { code: 'CNG', category: 'CNG', name: 'Compressed Natural Gas', unit: 'KG', hint: 'Gas dispensed in kg' },
  { code: 'ADBLUE', category: 'ADBLUE', name: 'AdBlue (DEF)', unit: 'LITRE', hint: 'Exhaust fluid' },
];

const CATEGORY_LABELS: Record<string, string> = {
  MS: 'Petrol (MS)',
  XP95: 'Premium Petrol (XP95)',
  XP100: 'High-Octane Petrol (XP100)',
  HSD: 'Diesel (HSD)',
  XTRAGREEN: 'XtraGreen Diesel',
  CNG: 'Compressed Natural Gas',
  ADBLUE: 'AdBlue / DEF',
  EV: 'EV Charging',
};

type ViewMode = 'TABLE' | 'CARDS';
type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';
type UnitFilter = 'ALL' | ProductUnit;
type SortOption = 'CODE' | 'NAME' | 'CATEGORY' | 'UPDATED';

const VIEW_STORAGE_KEY = 'iocl_products_view_mode';

function getCategoryLabel(category: string): string {
  return CATEGORY_LABELS[category.toUpperCase()] || category;
}

function getUnitLabel(unit: ProductUnit): string {
  return unit === 'KG' ? 'Kilogram (kg)' : 'Litre (L)';
}

function getUnitShortLabel(unit: ProductUnit): string {
  return unit === 'KG' ? 'kg' : 'Litre';
}

function getCategoryAccentClass(category: string): string {
  const upper = category.toUpperCase();
  if (upper === 'MS' || upper === 'XP95' || upper === 'XP100') {
    return 'text-amber-800';
  }
  if (upper === 'HSD' || upper === 'XTRAGREEN') {
    return 'text-[#17365D]';
  }
  if (upper === 'CNG') {
    return 'text-emerald-800';
  }
  return 'text-slate-700';
}

function formatUpdatedDate(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getInitialViewMode(): ViewMode {
  try {
    const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (saved === 'TABLE' || saved === 'CARDS') return saved;
  } catch {
    // Ignore storage access issues
  }
  return 'TABLE';
}

export const ProductsPage: React.FC = () => {
  const { hasPermission, userCtx } = useAuth();
  const isGlobalAdmin = Boolean(userCtx?.roles.includes('ADMIN') && userCtx?.isGlobalScope === true);
  const canWrite = isGlobalAdmin && hasPermission(PERMISSIONS.PRODUCTS_MANAGE_GLOBAL);

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [unitFilter, setUnitFilter] = useState<UnitFilter>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('CODE');
  const [viewMode, setViewMode] = useState<ViewMode>(getInitialViewMode);

  // Create / Edit Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('MS');
  const [unit, setUnit] = useState<ProductUnit>('LITRE');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Deactivate Confirmation & Row Loading
  const [confirmDeactivate, setConfirmDeactivate] = useState<Product | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await apiFetch<Product[]>('/api/v1/products');
    if (res.success && res.data) {
      setProducts(res.data);
    } else {
      setError(res.error?.message || 'Could not load the product catalog. Please try again.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, viewMode);
    } catch {
      // Ignore storage access issues
    }
  }, [viewMode]);

  useEffect(() => {
    if (!successMsg) return;
    const timer = window.setTimeout(() => setSuccessMsg(null), 4000);
    return () => window.clearTimeout(timer);
  }, [successMsg]);

  useEffect(() => {
    if (!modalOpen && !confirmDeactivate) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmDeactivate && !togglingId) {
        setConfirmDeactivate(null);
      } else if (modalOpen && !modalSubmitting) {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, modalSubmitting, confirmDeactivate, togglingId]);

  const openCreateModal = () => {
    setEditingProduct(null);
    setCode('');
    setName('');
    setCategory('MS');
    setUnit('LITRE');
    setStatus('ACTIVE');
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setCode(p.code);
    setName(p.name);
    setCategory(p.category);
    setUnit(p.unit);
    setStatus(p.status);
    setModalError(null);
    setModalOpen(true);
  };

  const applyPreset = (preset: CategoryPreset) => {
    setCategory(preset.category);
    setUnit(preset.unit);
    if (!editingProduct) {
      setCode(preset.code);
      setName(preset.name);
    }
    setModalError(null);
  };

  const handleCategoryChange = (nextVal: string) => {
    const upper = nextVal.toUpperCase();
    setCategory(upper);
    if (!editingProduct) {
      if (upper === 'CNG') {
        setUnit('KG');
      } else if (upper === 'MS' || upper === 'HSD' || upper === 'XP95' || upper === 'XP100' || upper === 'XTRAGREEN' || upper === 'ADBLUE') {
        setUnit('LITRE');
      }
    }
  };

  const trimmedCode = code.trim().toUpperCase();
  const duplicateCodeProduct = useMemo(() => {
    if (editingProduct || !trimmedCode) return null;
    return products.find((p) => p.code.toUpperCase() === trimmedCode) || null;
  }, [editingProduct, trimmedCode, products]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalSubmitting) return;

    const cleanCode = code.trim().toUpperCase();
    const cleanName = name.trim();
    const cleanCategory = category.trim().toUpperCase();

    if (!editingProduct && !cleanCode) {
      setModalError('Please enter a short product code (for example, MS or HSD).');
      return;
    }
    if (duplicateCodeProduct) {
      setModalError(`Code "${cleanCode}" is already used by ${duplicateCodeProduct.name}. Please choose a different code.`);
      return;
    }
    if (cleanName.length < 2) {
      setModalError('Please enter a clear product name (at least 2 characters).');
      return;
    }
    if (!cleanCategory) {
      setModalError('Please choose or enter a category.');
      return;
    }

    setModalSubmitting(true);
    setModalError(null);

    try {
      const payload = {
        code: cleanCode,
        name: cleanName,
        category: cleanCategory,
        unit,
        status,
      };

      const res = editingProduct
        ? await apiFetch<Product>(`/api/v1/products/${editingProduct.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              name: payload.name,
              category: payload.category,
              ...(payload.unit !== editingProduct.unit ? { unit: payload.unit } : {}),
              status: payload.status,
            }),
          })
        : await apiFetch<Product>('/api/v1/products', {
            method: 'POST',
            body: JSON.stringify(payload),
          });

      if (res.success && res.data) {
        setModalOpen(false);
        setSuccessMsg(
          editingProduct
            ? `${payload.name} (${editingProduct.code}) updated.`
            : `${payload.name} (${payload.code}) added to the catalog.`
        );
        loadProducts();
      } else {
        setModalError(res.error?.message || 'Could not save product changes. Please try again.');
      }
    } finally {
      setModalSubmitting(false);
    }
  };

  const performStatusToggle = async (p: Product, nextStatus: 'ACTIVE' | 'INACTIVE') => {
    if (!canWrite || togglingId) return;
    setTogglingId(p.id);
    setError(null);
    const res = await apiFetch<Product>(`/api/v1/products/${p.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });

    if (res.success) {
      const updatedAt = res.data?.updatedAt || new Date().toISOString();
      setProducts((prev) =>
        prev.map((item) => (item.id === p.id ? { ...item, status: nextStatus, updatedAt } : item))
      );
      setConfirmDeactivate(null);
      setSuccessMsg(
        nextStatus === 'ACTIVE'
          ? `${p.name} (${p.code}) is now active.`
          : `${p.name} (${p.code}) has been deactivated.`
      );
    } else {
      setError(res.error?.message || 'Could not update product status.');
    }
    setTogglingId(null);
  };

  const handleStatusAction = (p: Product) => {
    if (!canWrite || togglingId) return;
    if (p.status === 'ACTIVE') {
      setConfirmDeactivate(p);
    } else {
      void performStatusToggle(p, 'ACTIVE');
    }
  };

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category))).sort((a, b) => a.localeCompare(b)),
    [products]
  );

  const metrics = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let litre = 0;
    let kg = 0;
    for (const p of products) {
      if (p.status === 'ACTIVE') active += 1;
      else inactive += 1;
      if (p.unit === 'KG') kg += 1;
      else litre += 1;
    }
    return { total: products.length, active, inactive, litre, kg };
  }, [products]);

  const hasActiveFilters = Boolean(
    search.trim() || categoryFilter !== 'ALL' || statusFilter !== 'ALL' || unitFilter !== 'ALL'
  );

  const clearFilters = () => {
    setSearch('');
    setCategoryFilter('ALL');
    setStatusFilter('ALL');
    setUnitFilter('ALL');
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      const catLabel = getCategoryLabel(p.category).toLowerCase();
      const unitLabel = getUnitLabel(p.unit).toLowerCase();
      const matchesSearch =
        !q ||
        p.code.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        catLabel.includes(q) ||
        unitLabel.includes(q);
      const matchesCategory = categoryFilter === 'ALL' || p.category === categoryFilter;
      const matchesStatus = statusFilter === 'ALL' || p.status === statusFilter;
      const matchesUnit = unitFilter === 'ALL' || p.unit === unitFilter;
      return matchesSearch && matchesCategory && matchesStatus && matchesUnit;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'NAME') return a.name.localeCompare(b.name);
      if (sortBy === 'CATEGORY') {
        const c = a.category.localeCompare(b.category);
        return c !== 0 ? c : a.code.localeCompare(b.code);
      }
      if (sortBy === 'UPDATED') {
        return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
      }
      return a.code.localeCompare(b.code);
    });
  }, [products, search, categoryFilter, statusFilter, unitFilter, sortBy]);

  return (
    <div className="admin-modern daily-command workspace-command pb-10 space-y-5">
      {/* Header */}
      <div className="workspace-command-heading flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[#E2E8F0]">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-[#17365D] tracking-tight">
            Product Catalog
          </h1>
          <p className="text-sm text-[#64748B] mt-1">
            Manage fuel and gas grades available across all IOCL retail outlets.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadProducts}
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 h-10 px-3 bg-white hover:bg-[#F1F5F9] text-[#334155] rounded-lg text-sm font-medium border border-[#CBD5E1] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            title="Refresh catalog"
            aria-label="Refresh product catalog"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 bg-[#17365D] hover:bg-[#0f2744] text-white rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add Product</span>
            </button>
          )}
        </div>
      </div>

      <WorkspaceCommandContext module="products" />

      {/* Read-only notice for non-global-admin viewers */}
      {!canWrite && !loading && (
        <p className="text-xs text-[#64748B]">
          Read-only view. Only global administrators can add, edit, or deactivate products in the catalog.
        </p>
      )}

      {/* Feedback Notifications */}
      {successMsg && (
        <div
          role="status"
          className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-sm flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-700 hover:text-emerald-900 p-1 rounded-md shrink-0"
            aria-label="Dismiss message"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="px-4 py-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 text-sm flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-700 hover:text-rose-900 p-1 rounded-md shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary Metrics (Interactive quick filters) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('ALL');
            setUnitFilter('ALL');
          }}
          className={`text-left bg-white rounded-xl p-4 border transition-colors ${
            statusFilter === 'ALL' && unitFilter === 'ALL'
              ? 'border-[#17365D] bg-[#F8FAFC]'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <span className="text-xs font-medium text-[#64748B] block">Total products</span>
          <span className="text-2xl font-bold text-[#17365D] tabular-nums mt-1 block">
            {loading ? '—' : metrics.total}
          </span>
          <span className="text-xs text-[#64748B] mt-0.5 block">
            {metrics.inactive > 0 ? `${metrics.inactive} inactive` : 'All in catalog'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'ACTIVE' ? 'ALL' : 'ACTIVE')}
          className={`text-left bg-white rounded-xl p-4 border transition-colors ${
            statusFilter === 'ACTIVE'
              ? 'border-emerald-700 bg-emerald-50/40'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <span className="text-xs font-medium text-[#64748B] block">Active</span>
          <span className="text-2xl font-bold text-emerald-800 tabular-nums mt-1 block">
            {loading ? '—' : metrics.active}
          </span>
          <span className="text-xs text-[#64748B] mt-0.5 block">Available for outlets</span>
        </button>

        <button
          type="button"
          onClick={() => setUnitFilter(unitFilter === 'LITRE' ? 'ALL' : 'LITRE')}
          className={`text-left bg-white rounded-xl p-4 border transition-colors ${
            unitFilter === 'LITRE'
              ? 'border-[#17365D] bg-[#F8FAFC]'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <span className="text-xs font-medium text-[#64748B] flex items-center gap-1.5">
            <Droplets className="w-3.5 h-3.5 text-[#17365D]" />
            Liquid fuels (Litre)
          </span>
          <span className="text-2xl font-bold text-[#17365D] tabular-nums mt-1 block">
            {loading ? '—' : metrics.litre}
          </span>
          <span className="text-xs text-[#64748B] mt-0.5 block">Petrol, diesel &amp; fluids</span>
        </button>

        <button
          type="button"
          onClick={() => setUnitFilter(unitFilter === 'KG' ? 'ALL' : 'KG')}
          className={`text-left bg-white rounded-xl p-4 border transition-colors ${
            unitFilter === 'KG'
              ? 'border-emerald-700 bg-emerald-50/40'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <span className="text-xs font-medium text-[#64748B] flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-emerald-700" />
            Gas products (kg)
          </span>
          <span className="text-2xl font-bold text-[#17365D] tabular-nums mt-1 block">
            {loading ? '—' : metrics.kg}
          </span>
          <span className="text-xs text-[#64748B] mt-0.5 block">CNG &amp; measured gas</span>
        </button>
      </div>

      {/* Search, Filter & View Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by code, name, category, or unit..."
            aria-label="Search products"
            className="w-full h-10 bg-white border border-[#CBD5E1] rounded-lg pl-9 pr-9 text-sm text-[#172B4D] placeholder:text-[#64748B] focus:outline-none focus:border-[#17365D]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#172B4D] p-1 rounded"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Status segmented control */}
          <div
            className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg border border-[#E2E8F0]"
            role="group"
            aria-label="Filter by status"
          >
            {(['ALL', 'ACTIVE', 'INACTIVE'] as StatusFilter[]).map((s) => {
              const label =
                s === 'ALL'
                  ? 'All'
                  : s === 'ACTIVE'
                  ? 'Active'
                  : `Inactive${metrics.inactive > 0 ? ` (${metrics.inactive})` : ''}`;
              const active = statusFilter === s;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatusFilter(s)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-[#17365D] shadow-sm'
                      : 'text-[#475569] hover:text-[#17365D]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
            className="h-10 bg-white border border-[#CBD5E1] rounded-lg px-3 text-sm text-[#334155] focus:outline-none focus:border-[#17365D]"
          >
            <option value="ALL">All categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {getCategoryLabel(cat)}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            aria-label="Sort products"
            className="h-10 bg-white border border-[#CBD5E1] rounded-lg px-3 text-sm text-[#334155] focus:outline-none focus:border-[#17365D]"
          >
            <option value="CODE">Sort: Code</option>
            <option value="NAME">Sort: Name</option>
            <option value="CATEGORY">Sort: Category</option>
            <option value="UPDATED">Sort: Recently updated</option>
          </select>

          {/* View mode toggle */}
          <div
            className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg border border-[#E2E8F0]"
            role="group"
            aria-label="Change view layout"
          >
            <button
              type="button"
              onClick={() => setViewMode('TABLE')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'TABLE'
                  ? 'bg-white text-[#17365D] shadow-sm'
                  : 'text-[#475569] hover:text-[#17365D]'
              }`}
              aria-pressed={viewMode === 'TABLE'}
              title="Table view"
            >
              <List className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Table</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('CARDS')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'CARDS'
                  ? 'bg-white text-[#17365D] shadow-sm'
                  : 'text-[#475569] hover:text-[#17365D]'
              }`}
              aria-pressed={viewMode === 'CARDS'}
              title="Card view"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cards</span>
            </button>
          </div>
        </div>
      </div>

      {/* Results meta bar */}
      {!loading && products.length > 0 && (
        <div className="flex items-center justify-between gap-3 text-xs text-[#64748B]">
          <span className="tabular-nums">
            Showing {filtered.length} of {products.length} {products.length === 1 ? 'product' : 'products'}
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 text-[#17365D] hover:underline font-medium"
            >
              <RotateCcw className="w-3 h-3" />
              Clear filters
            </button>
          )}
        </div>
      )}

      {/* Main Content */}
      {loading ? (
        viewMode === 'TABLE' ? (
          <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <div className="divide-y divide-[#E9EEF5]">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div key={idx} className="px-4 py-3.5 flex items-center gap-4 animate-pulse">
                  <div className="h-4 w-16 bg-slate-200 rounded" />
                  <div className="h-4 w-48 bg-slate-200 rounded flex-1 max-w-xs" />
                  <div className="h-4 w-28 bg-slate-200 rounded hidden sm:block" />
                  <div className="h-4 w-20 bg-slate-200 rounded hidden md:block" />
                  <div className="h-4 w-16 bg-slate-200 rounded" />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <div
                key={idx}
                className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-3 animate-pulse"
              >
                <div className="h-4 w-24 bg-slate-200 rounded" />
                <div className="h-5 w-44 bg-slate-200 rounded" />
                <div className="h-3 w-32 bg-slate-200 rounded" />
              </div>
            ))}
          </div>
        )
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center">
          <Package className="w-10 h-10 text-[#94A3B8] mx-auto mb-3" />
          <h2 className="text-base font-semibold text-[#17365D]">
            {hasActiveFilters ? 'No matching products' : 'No products in the catalog yet'}
          </h2>
          <p className="text-sm text-[#64748B] mt-1 max-w-md mx-auto">
            {hasActiveFilters
              ? 'Try another search term or reset your filters to view all products.'
              : 'Add your first fuel or gas grade so retail outlets can map tanks, dispensers, and prices.'}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-2 px-4 py-2 bg-white hover:bg-[#F1F5F9] text-[#17365D] border border-[#CBD5E1] rounded-lg text-sm font-medium"
              >
                <RotateCcw className="w-4 h-4" />
                Clear filters
              </button>
            ) : canWrite ? (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#17365D] hover:bg-[#0f2744] text-white rounded-lg text-sm font-semibold"
              >
                <Plus className="w-4 h-4" />
                Add First Product
              </button>
            ) : null}
          </div>
        </div>
      ) : viewMode === 'TABLE' ? (
        <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div
            className="admin-table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Product catalog table"
          >
            <table className="admin-data-table w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-[#475569]">
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Unit</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Last updated</th>
                  {canWrite && <th className="px-4 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const isActive = p.status === 'ACTIVE';
                  const isBusy = togglingId === p.id;
                  return (
                    <tr key={p.id}>
                      <td className="px-4 py-3">
                        <div className="flex flex-col min-w-[180px]">
                          <span className="font-semibold text-[#17365D]">{p.name}</span>
                          <span className="text-xs font-mono text-[#64748B] mt-0.5">{p.code}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`font-medium ${getCategoryAccentClass(p.category)}`}>
                          {getCategoryLabel(p.category)}
                        </span>
                        {getCategoryLabel(p.category) !== p.category && (
                          <span className="text-xs text-[#64748B] ml-1.5">· {p.category}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#334155] whitespace-nowrap">
                        {getUnitLabel(p.unit)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                            isActive ? 'text-emerald-800' : 'text-[#64748B]'
                          }`}
                        >
                          {isActive ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-[#64748B]" />
                          )}
                          <span>{isActive ? 'Active' : 'Inactive'}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#64748B] tabular-nums whitespace-nowrap">
                        {formatUpdatedDate(p.updatedAt)}
                      </td>
                      {canWrite && (
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-[#17365D] hover:bg-[#F1F5F9] rounded-md border border-[#E2E8F0] transition-colors"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleStatusAction(p)}
                              className={`inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md border transition-colors disabled:opacity-50 ${
                                isActive
                                  ? 'text-rose-800 border-rose-200 hover:bg-rose-50'
                                  : 'text-emerald-800 border-emerald-200 hover:bg-emerald-50'
                              }`}
                            >
                              <Power className="w-3.5 h-3.5" />
                              <span>{isBusy ? 'Saving...' : isActive ? 'Deactivate' : 'Activate'}</span>
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((p) => {
            const isActive = p.status === 'ACTIVE';
            const isBusy = togglingId === p.id;
            return (
              <div
                key={p.id}
                className="bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-xl p-5 flex flex-col justify-between transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs text-[#64748B]">
                    <span className="font-mono font-semibold text-[#17365D]">{p.code}</span>
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        isActive ? 'text-emerald-800' : 'text-[#64748B]'
                      }`}
                    >
                      {isActive ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-[#64748B]" />
                      )}
                      {isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  <h3 className="text-base font-bold text-[#17365D] mt-2 leading-snug">
                    {p.name}
                  </h3>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B] mt-2">
                    <span className={`font-medium ${getCategoryAccentClass(p.category)}`}>
                      {getCategoryLabel(p.category)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{getUnitLabel(p.unit)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">Updated {formatUpdatedDate(p.updatedAt)}</span>
                  </div>
                </div>

                {canWrite && (
                  <div className="mt-4 pt-3 border-t border-[#E9EEF5] flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleStatusAction(p)}
                      className={`inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-lg border transition-colors disabled:opacity-50 ${
                        isActive
                          ? 'text-rose-800 border-rose-200 hover:bg-rose-50'
                          : 'text-emerald-800 border-emerald-200 hover:bg-emerald-50'
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{isBusy ? 'Saving...' : isActive ? 'Deactivate' : 'Activate'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(p)}
                      className="inline-flex items-center gap-1.5 h-8 px-3 bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#17365D] rounded-lg text-xs font-semibold transition-colors"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Deactivate Confirmation Dialog */}
      {confirmDeactivate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={() => !togglingId && setConfirmDeactivate(null)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="deactivate-product-title"
            className="relative z-10 w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-6 shadow-xl"
          >
            <h2 id="deactivate-product-title" className="text-lg font-bold text-[#17365D]">
              Deactivate {confirmDeactivate.name}?
            </h2>
            <p className="text-sm text-[#475569] mt-2 leading-relaxed">
              Code <span className="font-mono font-semibold text-[#17365D]">{confirmDeactivate.code}</span> will be
              marked inactive. Existing outlet records and shift history remain safe, and you can reactivate it anytime.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(togglingId)}
                onClick={() => setConfirmDeactivate(null)}
                className="px-4 py-2 bg-white hover:bg-[#F1F5F9] text-[#334155] border border-[#CBD5E1] rounded-lg text-sm font-medium disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(togglingId)}
                onClick={() => void performStatusToggle(confirmDeactivate, 'INACTIVE')}
                className="inline-flex items-center gap-2 px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white rounded-lg text-sm font-semibold disabled:opacity-50"
              >
                {togglingId && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                <span>Deactivate Product</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={() => !modalSubmitting && setModalOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="product-modal-title"
            className="relative z-10 w-full max-w-lg bg-white border border-[#E2E8F0] rounded-xl p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="product-modal-title" className="text-lg font-bold text-[#17365D]">
                  {editingProduct ? `Edit ${editingProduct.name}` : 'Add Product'}
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  {editingProduct
                    ? `Code ${editingProduct.code} · Last updated ${formatUpdatedDate(editingProduct.updatedAt)}`
                    : 'Choose a common fuel preset or enter custom product details.'}
                </p>
              </div>
              <button
                type="button"
                disabled={modalSubmitting}
                onClick={() => setModalOpen(false)}
                className="text-[#64748B] hover:text-[#17365D] p-1 rounded-md shrink-0 disabled:opacity-50"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!editingProduct && (
              <div className="mt-4 pb-4 border-b border-[#E9EEF5]">
                <span className="text-xs font-medium text-[#475569] block mb-2">
                  Quick fill common grade
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {CATEGORY_PRESETS.map((preset) => {
                    const selected = code.trim().toUpperCase() === preset.code;
                    return (
                      <button
                        key={preset.code}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                          selected
                            ? 'bg-[#17365D] text-white border-[#17365D]'
                            : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:border-[#17365D] hover:text-[#17365D]'
                        }`}
                        title={`${preset.name} (${getUnitShortLabel(preset.unit)})`}
                      >
                        {preset.code}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {modalError && (
              <div
                role="alert"
                className="mt-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-900 text-xs flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-700 mt-0.5" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 mt-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="product-code" className="block text-xs font-semibold text-[#334155] mb-1">
                    Product code
                  </label>
                  <input
                    id="product-code"
                    type="text"
                    required
                    disabled={Boolean(editingProduct)}
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="e.g. MS, HSD, CNG"
                    className={`w-full h-10 bg-white border rounded-lg px-3 text-sm text-[#172B4D] font-mono focus:outline-none focus:border-[#17365D] disabled:bg-[#F1F5F9] disabled:text-[#64748B] ${
                      duplicateCodeProduct ? 'border-rose-400' : 'border-[#CBD5E1]'
                    }`}
                  />
                  {duplicateCodeProduct ? (
                    <span className="text-[11px] text-rose-700 mt-1 block">
                      Already used by {duplicateCodeProduct.name}.
                    </span>
                  ) : editingProduct ? (
                    <span className="text-[11px] text-[#64748B] mt-1 block">
                      Code cannot be changed after creation.
                    </span>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="product-category" className="block text-xs font-semibold text-[#334155] mb-1">
                    Category
                  </label>
                  <input
                    id="product-category"
                    type="text"
                    list="product-category-suggestions"
                    required
                    value={category}
                    onChange={(e) => handleCategoryChange(e.target.value)}
                    placeholder="e.g. MS, HSD, CNG"
                    className="w-full h-10 bg-white border border-[#CBD5E1] rounded-lg px-3 text-sm text-[#172B4D] font-mono focus:outline-none focus:border-[#17365D]"
                  />
                  <datalist id="product-category-suggestions">
                    {Object.keys(CATEGORY_LABELS).map((k) => (
                      <option key={k} value={k}>
                        {CATEGORY_LABELS[k]}
                      </option>
                    ))}
                  </datalist>
                </div>
              </div>

              <div>
                <label htmlFor="product-name" className="block text-xs font-semibold text-[#334155] mb-1">
                  Product name
                </label>
                <input
                  id="product-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Motor Spirit (Petrol)"
                  className="w-full h-10 bg-white border border-[#CBD5E1] rounded-lg px-3 text-sm text-[#172B4D] focus:outline-none focus:border-[#17365D]"
                />
              </div>

              <div>
                <span className="block text-xs font-semibold text-[#334155] mb-1.5">
                  Measurement unit
                </span>
                {editingProduct && <p className="text-xs text-slate-600 mb-2">Units cannot change for products linked to outlet setup or historical records.</p>}
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Measurement unit">
                  {(['LITRE', 'KG'] as ProductUnit[]).map((u) => {
                    const selected = unit === u;
                    return (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setUnit(u)}
                        className={`text-left px-3 py-2.5 rounded-lg border transition-colors ${
                          selected
                            ? 'bg-[#F0F4F8] border-[#17365D] text-[#17365D]'
                            : 'bg-white border-[#CBD5E1] text-[#475569] hover:border-[#94A3B8]'
                        }`}
                      >
                        <span className="text-sm font-semibold block">
                          {getUnitLabel(u)}
                        </span>
                        <span className="text-[11px] text-[#64748B] block mt-0.5">
                          {u === 'LITRE' ? 'Petrol, diesel, AdBlue' : 'CNG & compressed gas'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-[#334155] mb-1.5">
                  Status
                </span>
                <div className="inline-flex items-center p-1 bg-[#F1F5F9] rounded-lg border border-[#E2E8F0]">
                  {(['ACTIVE', 'INACTIVE'] as const).map((s) => {
                    const selected = status === s;
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStatus(s)}
                        className={`px-4 py-1.5 text-xs font-medium rounded-md transition-colors ${
                          selected
                            ? 'bg-white text-[#17365D] shadow-sm'
                            : 'text-[#475569] hover:text-[#17365D]'
                        }`}
                      >
                        {s === 'ACTIVE' ? 'Active' : 'Inactive'}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-4 mt-2 border-t border-[#E9EEF5] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={modalSubmitting}
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 bg-white hover:bg-[#F1F5F9] text-[#334155] border border-[#CBD5E1] rounded-lg text-sm font-medium disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalSubmitting || Boolean(duplicateCodeProduct)}
                  className="inline-flex items-center gap-2 px-5 py-2 bg-[#17365D] hover:bg-[#0f2744] text-white rounded-lg text-sm font-semibold disabled:opacity-50"
                >
                  {modalSubmitting && <RefreshCw className="w-4 h-4 animate-spin" />}
                  <span>{editingProduct ? 'Save Changes' : 'Add Product'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
