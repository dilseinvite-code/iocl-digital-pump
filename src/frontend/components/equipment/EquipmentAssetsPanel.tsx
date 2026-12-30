import React, { useState, useMemo } from 'react';
import { Plus, RotateCcw, Cpu, Edit2, Search, X } from 'lucide-react';
import { EquipmentAsset } from '../../../shared/types';
import { formatEquipmentType, getAssetStatusBadgeClass } from './equipmentUi';
import { EquipmentAssetModal } from './EquipmentAssetModal';

interface EquipmentAssetsPanelProps {
  outletId: string;
  assets: EquipmentAsset[];
  isLoading: boolean;
  canWriteAssets: boolean;
  onRefresh: () => void;
  onAssetSaved: (asset: EquipmentAsset) => void;
}

export const EquipmentAssetsPanel: React.FC<EquipmentAssetsPanelProps> = ({
  outletId,
  assets,
  isLoading,
  canWriteAssets,
  onRefresh,
  onAssetSaved,
}) => {
  const [selectedType, setSelectedType] = useState<string>('');
  const [selectedStatus, setSelectedStatus] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [assetToEdit, setAssetToEdit] = useState<EquipmentAsset | null>(null);

  const statusCounts = useMemo(() => {
    const counts = { ACTIVE: 0, MAINTENANCE: 0, INACTIVE: 0, DECOMMISSIONED: 0 };
    for (const a of assets) {
      if (a.status in counts) {
        counts[a.status as keyof typeof counts] += 1;
      }
    }
    return counts;
  }, [assets]);

  const filteredAssets = useMemo(() => {
    return assets.filter((asset) => {
      if (selectedType && asset.equipmentType !== selectedType) {
        return false;
      }
      if (selectedStatus && asset.status !== selectedStatus) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesCode = asset.assetCode.toLowerCase().includes(q);
        const matchesName = asset.name.toLowerCase().includes(q);
        const matchesSerial = asset.serialNumber?.toLowerCase().includes(q) || false;
        const matchesMfg = asset.manufacturer?.toLowerCase().includes(q) || false;
        if (!matchesCode && !matchesName && !matchesSerial && !matchesMfg) {
          return false;
        }
      }
      return true;
    });
  }, [assets, selectedType, selectedStatus, searchQuery]);

  const handleOpenCreate = () => {
    setAssetToEdit(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (asset: EquipmentAsset) => {
    setAssetToEdit(asset);
    setIsModalOpen(true);
  };

  const handleClearFilters = () => {
    setSelectedType('');
    setSelectedStatus('');
    setSearchQuery('');
  };

  const hasActiveFilters = Boolean(selectedType || selectedStatus || searchQuery);

  return (
    <div className="space-y-4">
      {/* Control Bar */}
      <div className="bg-white p-4 border border-[#E2E8F0] rounded-xl space-y-3">
        {/* Quick status filter chips */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { value: '', label: 'All Assets', count: assets.length },
            { value: 'ACTIVE', label: 'Active', count: statusCounts.ACTIVE },
            { value: 'MAINTENANCE', label: 'Maintenance', count: statusCounts.MAINTENANCE },
            { value: 'INACTIVE', label: 'Inactive', count: statusCounts.INACTIVE },
            { value: 'DECOMMISSIONED', label: 'Decommissioned', count: statusCounts.DECOMMISSIONED },
          ]
            .filter((chip) => chip.value === '' || chip.count > 0 || selectedStatus === chip.value)
            .map((chip) => {
              const active = selectedStatus === chip.value;
              return (
                <button
                  key={chip.value || 'ALL'}
                  type="button"
                  onClick={() => setSelectedStatus(chip.value)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#17365D] text-white border-[#17365D]'
                      : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9] hover:text-[#17365D]'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span className={`tabular-nums ${active ? 'text-amber-300' : 'text-[#64748B]'}`}>
                    {chip.count}
                  </span>
                </button>
              );
            })}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative min-w-[200px] flex-1 max-w-xs">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-[#64748B]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search code, name, serial, make..."
                className="w-full pl-9 pr-8 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-xs text-[#17365D] placeholder-[#64748B] focus:outline-none focus:bg-white focus:border-[#17365D] transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-2 text-[#64748B] hover:text-[#17365D]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <select
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value)}
              aria-label="Filter by asset type"
              className="px-3 py-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-xs text-[#17365D] focus:outline-none focus:bg-white focus:border-[#17365D]"
            >
              <option value="">All Asset Types</option>
              <option value="ATG">Auto Tank Gauge (ATG)</option>
              <option value="AIR_COMPRESSOR">Air Compressor</option>
              <option value="CNG_COMPRESSOR">CNG Compressor</option>
              <option value="DG_SET">DG Power Generator</option>
              <option value="OTHER">Other</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="px-3 py-2 bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] border border-[#CBD5E1] rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>

          {canWriteAssets && (
            <button
              type="button"
              onClick={handleOpenCreate}
              className="px-4 py-2 bg-[#C45E15] hover:bg-[#A64F11] text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Auxiliary Asset</span>
            </button>
          )}
        </div>
      </div>

      {/* Main List / Table */}
      {isLoading ? (
        <div className="p-12 flex flex-col items-center justify-center bg-white border border-[#E2E8F0] rounded-xl">
          <div className="w-7 h-7 border-2 border-[#17365D] border-t-transparent rounded-full animate-spin mb-3" />
          <p className="text-xs text-[#64748B]">Loading equipment assets...</p>
        </div>
      ) : filteredAssets.length === 0 ? (
        <div className="p-12 text-center bg-white border border-[#E2E8F0] rounded-xl">
          <div className="w-11 h-11 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center mx-auto mb-3 text-[#64748B]">
            <Cpu className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-bold text-[#17365D] mb-1">
            {hasActiveFilters ? 'No Matching Equipment Assets' : 'No Auxiliary Assets Registered'}
          </h3>
          <p className="text-xs text-[#64748B] max-w-sm mx-auto mb-4">
            {hasActiveFilters
              ? 'Try changing or clearing the active filters to see available assets.'
              : 'Register auxiliary equipment such as ATG consoles, Air Compressors, DG Sets, or CNG Compressors here.'}
          </p>
          {canWriteAssets && !hasActiveFilters && (
            <button
              type="button"
              onClick={handleOpenCreate}
              className="px-4 py-2 bg-[#C45E15] hover:bg-[#A64F11] text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Register First Asset</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Table View */}
          <div className="hidden md:block overflow-hidden bg-white border border-[#E2E8F0] rounded-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                    <th className="px-4 py-3">Asset Code</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Asset Name</th>
                    <th className="px-4 py-3">Make / Model</th>
                    <th className="px-4 py-3">Serial No</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Commissioned</th>
                    {canWriteAssets && <th className="px-4 py-3 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-xs">
                  {filteredAssets.map((asset) => {
                    const statusClass = getAssetStatusBadgeClass(asset.status);
                    return (
                      <tr key={asset.id} className="hover:bg-[#F8FAFC] transition-colors">
                        <td className="px-4 py-3 font-semibold text-[#17365D] tabular-nums whitespace-nowrap">
                          {asset.assetCode}
                        </td>
                        <td className="px-4 py-3 text-[#334155]">
                          {formatEquipmentType(asset.equipmentType)}
                        </td>
                        <td className="px-4 py-3 font-medium text-[#17365D] max-w-xs" title={asset.name}>
                          <div className="truncate">{asset.name}</div>
                          {asset.notes && (
                            <p className="text-[11px] font-normal text-[#64748B] truncate mt-0.5" title={asset.notes}>
                              {asset.notes}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[#475569]">
                          {asset.manufacturer || asset.model ? (
                            <span>
                              {asset.manufacturer || '—'} {asset.model ? `(${asset.model})` : ''}
                            </span>
                          ) : (
                            <span className="text-[#94A3B8]">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[#334155] tabular-nums">
                          {asset.serialNumber || <span className="text-[#94A3B8]">—</span>}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${statusClass}`}>
                            {asset.status.charAt(0) + asset.status.slice(1).toLowerCase()}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-[#475569] tabular-nums whitespace-nowrap">
                          {asset.commissionedAt ? (
                            new Date(asset.commissionedAt).toLocaleDateString()
                          ) : (
                            <span className="text-[#94A3B8]">—</span>
                          )}
                        </td>
                        {canWriteAssets && (
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(asset)}
                              className="px-2.5 py-1.5 bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#17365D] rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors border border-[#CBD5E1] cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Stacked Card View */}
          <div className="grid grid-cols-1 gap-2.5 md:hidden">
            {filteredAssets.map((asset) => {
              const statusClass = getAssetStatusBadgeClass(asset.status);
              return (
                <div
                  key={asset.id}
                  className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#17365D] tabular-nums">
                          {asset.assetCode}
                        </span>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${statusClass}`}>
                          {asset.status.charAt(0) + asset.status.slice(1).toLowerCase()}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-[#17365D] mt-1">{asset.name}</h4>
                    </div>

                    {canWriteAssets && (
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(asset)}
                        aria-label="Edit asset"
                        className="p-2 bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#17365D] rounded-lg border border-[#CBD5E1] cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs bg-[#F8FAFC] p-3 rounded-lg border border-[#E2E8F0]">
                    <div>
                      <span className="text-[11px] text-[#64748B] block">Type</span>
                      <span className="text-[#17365D] font-medium">
                        {formatEquipmentType(asset.equipmentType)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[#64748B] block">Serial No</span>
                      <span className="text-[#17365D] tabular-nums">{asset.serialNumber || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[#64748B] block">Make / Model</span>
                      <span className="text-[#334155]">
                        {asset.manufacturer || asset.model
                          ? `${asset.manufacturer || '—'} ${asset.model ? `(${asset.model})` : ''}`
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[#64748B] block">Commissioned</span>
                      <span className="text-[#334155] tabular-nums">
                        {asset.commissionedAt ? new Date(asset.commissionedAt).toLocaleDateString() : '—'}
                      </span>
                    </div>
                  </div>

                  {asset.notes && (
                    <p className="text-xs text-[#475569] bg-[#F8FAFC] px-3 py-2 rounded-lg border border-[#E2E8F0]">
                      {asset.notes}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {isModalOpen && (
        <EquipmentAssetModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          outletId={outletId}
          assetToEdit={assetToEdit}
          onAssetSaved={(savedAsset) => {
            onAssetSaved(savedAsset);
            onRefresh();
          }}
        />
      )}
    </div>
  );
};
