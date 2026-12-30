import React, { useMemo, useState } from 'react';
import {
  EquipmentBreakdownTicket,
  EquipmentTarget,
  EquipmentTicketPriority,
  EquipmentTicketStatus,
  EquipmentType,
} from '../../../shared/types';
import {
  Plus,
  X,
  Clock,
  Wrench,
  ChevronRight,
  Search,
  Phone,
  RotateCcw,
} from 'lucide-react';
import {
  formatDowntime,
  formatEquipmentType,
  formatFailureCategory,
  formatPriority,
  formatTicketStatus,
  getPriorityBadgeClass,
  getStatusBadgeClass,
} from './equipmentUi';
import { EquipmentTicketCreateModal } from './EquipmentTicketCreateModal';
import { EquipmentTicketDetailPanel } from './EquipmentTicketDetailPanel';

interface EquipmentTicketsPanelProps {
  tickets: EquipmentBreakdownTicket[];
  loading: boolean;
  outletId: string;
  targets: EquipmentTarget[];
  canCreateTicket: boolean;
  canManage: boolean;
  canSignoff: boolean;
  filterStatus: string;
  filterPriority: string;
  filterEquipmentType: string;
  onFilterStatusChange: (status: string) => void;
  onFilterPriorityChange: (priority: string) => void;
  onFilterEquipmentTypeChange: (type: string) => void;
  onClearFilters: () => void;
  onRefreshData: () => void;
}

const QUICK_STATUS_CHIPS: { value: string; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'OPEN', label: 'Open' },
  { value: 'ASSIGNED', label: 'Assigned' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'RESOLVED', label: 'Awaiting Sign-off' },
  { value: 'CLOSED', label: 'Closed' },
];

export const EquipmentTicketsPanel: React.FC<EquipmentTicketsPanelProps> = ({
  tickets,
  loading,
  outletId,
  targets,
  canCreateTicket,
  canManage,
  canSignoff,
  filterStatus,
  filterPriority,
  filterEquipmentType,
  onFilterStatusChange,
  onFilterPriorityChange,
  onFilterEquipmentTypeChange,
  onClearFilters,
  onRefreshData,
}) => {
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const hasServerFilters = filterStatus !== '' || filterPriority !== '' || filterEquipmentType !== '';
  const hasAnyFilter = hasServerFilters || searchQuery.trim() !== '';

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tickets;
    return tickets.filter((t) => {
      return (
        t.equipmentLabelSnapshot.toLowerCase().includes(q) ||
        formatEquipmentType(t.equipmentTypeSnapshot).toLowerCase().includes(q) ||
        formatFailureCategory(t.failureCategory).toLowerCase().includes(q) ||
        (t.technicianName || '').toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q)
      );
    });
  }, [tickets, searchQuery]);

  const statusOptions: EquipmentTicketStatus[] = [
    'OPEN',
    'ASSIGNED',
    'IN_PROGRESS',
    'RESOLVED',
    'CLOSED',
    'CANCELLED',
  ];

  const priorityOptions: EquipmentTicketPriority[] = [
    'LOW',
    'MEDIUM',
    'HIGH',
    'CRITICAL',
  ];

  const equipmentTypeOptions: EquipmentType[] = [
    'DISPENSER',
    'ATG',
    'AIR_COMPRESSOR',
    'CNG_COMPRESSOR',
    'DG_SET',
    'OTHER',
  ];

  const handleResetAll = () => {
    setSearchQuery('');
    onClearFilters();
  };

  return (
    <div className="space-y-4">
      {/* Search, Quick Status Chips & Filters */}
      <div className="p-4 rounded-xl bg-white border border-[#E2E8F0] space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {QUICK_STATUS_CHIPS.map((chip) => {
            const active = filterStatus === chip.value;
            return (
              <button
                key={chip.value || 'ALL'}
                type="button"
                onClick={() => onFilterStatusChange(chip.value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#17365D] text-white border-[#17365D]'
                    : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9] hover:text-[#17365D]'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            {/* Search Box */}
            <div className="relative min-w-[210px] flex-1 max-w-xs">
              <Search className="absolute left-3 top-2.5 w-4 h-4 text-[#64748B]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search equipment, fault, technician..."
                className="w-full pl-9 pr-8 py-2 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#17365D] placeholder-[#64748B] focus:outline-none focus:bg-white focus:border-[#17365D] transition-colors"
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

            {/* Status Select (includes Cancelled) */}
            <select
              value={filterStatus}
              onChange={(e) => onFilterStatusChange(e.target.value)}
              aria-label="Filter by status"
              className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#17365D] focus:outline-none focus:bg-white focus:border-[#17365D]"
            >
              <option value="">All Statuses</option>
              {statusOptions.map((st) => (
                <option key={st} value={st}>
                  {formatTicketStatus(st)}
                </option>
              ))}
            </select>

            {/* Priority Select */}
            <select
              value={filterPriority}
              onChange={(e) => onFilterPriorityChange(e.target.value)}
              aria-label="Filter by priority"
              className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#17365D] focus:outline-none focus:bg-white focus:border-[#17365D]"
            >
              <option value="">All Priorities</option>
              {priorityOptions.map((pr) => (
                <option key={pr} value={pr}>
                  {formatPriority(pr)}
                </option>
              ))}
            </select>

            {/* Equipment Type Select */}
            <select
              value={filterEquipmentType}
              onChange={(e) => onFilterEquipmentTypeChange(e.target.value)}
              aria-label="Filter by equipment type"
              className="px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] text-xs text-[#17365D] focus:outline-none focus:bg-white focus:border-[#17365D]"
            >
              <option value="">All Equipment</option>
              {equipmentTypeOptions.map((tp) => (
                <option key={tp} value={tp}>
                  {formatEquipmentType(tp)}
                </option>
              ))}
            </select>

            {hasAnyFilter && (
              <button
                type="button"
                onClick={handleResetAll}
                className="px-3 py-2 rounded-lg bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] text-xs font-semibold flex items-center gap-1.5 border border-[#CBD5E1] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear filters</span>
              </button>
            )}
          </div>

          <span className="text-xs text-[#64748B] tabular-nums shrink-0">
            Showing {filteredTickets.length} {filteredTickets.length === 1 ? 'ticket' : 'tickets'}
          </span>
        </div>
      </div>

      {/* Tickets List Area */}
      {loading ? (
        <div className="p-12 text-center rounded-xl bg-white border border-[#E2E8F0]">
          <div className="w-7 h-7 rounded-full border-2 border-[#17365D] border-t-transparent animate-spin mx-auto mb-3" />
          <p className="text-xs text-[#64748B]">Loading breakdown tickets...</p>
        </div>
      ) : filteredTickets.length === 0 ? (
        <div className="p-12 text-center rounded-xl bg-white border border-[#E2E8F0]">
          <div className="w-11 h-11 rounded-xl bg-[#F1F5F9] border border-[#E2E8F0] flex items-center justify-center mx-auto mb-3 text-[#64748B]">
            <Wrench className="w-5 h-5" />
          </div>
          <h4 className="text-sm font-bold text-[#17365D] mb-1">
            {hasAnyFilter ? 'No Matching Breakdown Tickets' : 'No Breakdown Tickets Found'}
          </h4>
          <p className="text-xs text-[#64748B] max-w-md mx-auto">
            {hasAnyFilter
              ? 'Try changing your search or clearing the active status, priority, or equipment filters.'
              : 'No breakdown tickets are recorded for this outlet. Equipment condition must be verified separately.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {hasAnyFilter && (
              <button
                type="button"
                onClick={handleResetAll}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-[#17365D] bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-[#CBD5E1] cursor-pointer"
              >
                Clear filters
              </button>
            )}
            {canCreateTicket && !hasAnyFilter && (
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(true)}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#C45E15] hover:bg-[#A64F11] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Report Breakdown</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Desktop Table View */}
          <div className="hidden md:block rounded-xl bg-white border border-[#E2E8F0] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[#475569] text-xs font-semibold border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-3 px-4">Equipment / Target</th>
                    <th className="py-3 px-4">Priority</th>
                    <th className="py-3 px-4">Fault Category</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Reported At</th>
                    <th className="py-3 px-4">Technician</th>
                    <th className="py-3 px-4">Downtime</th>
                    <th className="py-3 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {filteredTickets.map((t) => (
                    <tr
                      key={t.id}
                      onClick={() => setSelectedTicketId(t.id)}
                      className="hover:bg-[#F8FAFC] cursor-pointer transition-colors group"
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#17365D] group-hover:text-[#C45E15] transition-colors">
                          {t.equipmentLabelSnapshot}
                        </div>
                        <div className="text-[11px] text-[#64748B] mt-0.5">
                          {formatEquipmentType(t.equipmentTypeSnapshot)}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${getPriorityBadgeClass(t.priority)}`}>
                          {t.priority.charAt(0) + t.priority.slice(1).toLowerCase()}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-[#334155]">
                        {formatFailureCategory(t.failureCategory)}
                      </td>

                      <td className="py-3 px-4">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-semibold ${getStatusBadgeClass(t.status)}`}>
                          {formatTicketStatus(t.status)}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-[#334155] tabular-nums whitespace-nowrap">
                        {new Date(t.breakdownAt).toLocaleString(undefined, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </td>

                      <td className="py-3 px-4">
                        {t.technicianName ? (
                          <div>
                            <div className="font-medium text-[#17365D]">{t.technicianName}</div>
                            {t.technicianPhone && (
                              <a
                                href={`tel:${t.technicianPhone}`}
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 text-[11px] text-[#2563EB] hover:underline mt-0.5 tabular-nums"
                              >
                                <Phone className="w-3 h-3" />
                                <span>{t.technicianPhone}</span>
                              </a>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#64748B] italic">Unassigned</span>
                        )}
                      </td>

                      <td className="py-3 px-4 font-semibold text-[#C45E15] tabular-nums whitespace-nowrap">
                        {formatDowntime(t.downtimeSeconds)}
                      </td>

                      <td className="py-3 px-4 text-right">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-[#475569] group-hover:text-[#17365D] group-hover:bg-[#E2E8F0]/70 transition-colors">
                          <span>Open</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Stacked Card View */}
          <div className="md:hidden space-y-2.5">
            {filteredTickets.map((t) => (
              <div
                key={t.id}
                onClick={() => setSelectedTicketId(t.id)}
                className="p-4 rounded-xl bg-white border border-[#E2E8F0] active:bg-[#F8FAFC] cursor-pointer transition-colors space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="font-bold text-[#17365D] text-sm truncate">
                      {t.equipmentLabelSnapshot}
                    </h4>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      {formatEquipmentType(t.equipmentTypeSnapshot)}
                    </p>
                  </div>
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0 ${getStatusBadgeClass(t.status)}`}>
                    {formatTicketStatus(t.status)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={`px-2 py-0.5 rounded-md font-semibold text-[11px] ${getPriorityBadgeClass(t.priority)}`}>
                    {t.priority.charAt(0) + t.priority.slice(1).toLowerCase()}
                  </span>
                  <span className="text-[#475569]">{formatFailureCategory(t.failureCategory)}</span>
                </div>

                {t.technicianName && (
                  <div className="text-xs text-[#334155]">
                    Technician: <span className="font-semibold text-[#17365D]">{t.technicianName}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#64748B]">
                  <div className="flex items-center gap-1.5 tabular-nums">
                    <Clock className="w-3.5 h-3.5" />
                    <span>
                      {new Date(t.breakdownAt).toLocaleString(undefined, {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>
                  {t.downtimeSeconds !== null && t.downtimeSeconds !== undefined && (
                    <span className="font-semibold text-[#C45E15] tabular-nums">
                      Downtime: {formatDowntime(t.downtimeSeconds)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Ticket Create Modal (used when triggered from empty state) */}
      {isCreateModalOpen && (
        <EquipmentTicketCreateModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          outletId={outletId}
          targets={targets}
          onTicketCreated={onRefreshData}
        />
      )}

      {/* Ticket Detail Drawer */}
      {selectedTicketId && (
        <EquipmentTicketDetailPanel
          isOpen={!!selectedTicketId}
          onClose={() => setSelectedTicketId(null)}
          ticketId={selectedTicketId}
          canManage={canManage}
          canSignoff={canSignoff}
          onTicketUpdated={onRefreshData}
        />
      )}
    </div>
  );
};
