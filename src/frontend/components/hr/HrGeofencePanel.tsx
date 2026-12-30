import React, { useState, useEffect, useCallback } from 'react';
import {
  MapPin,
  AlertTriangle,
  RefreshCw,
  Edit3,
  Save,
  X,
  Loader2,
} from 'lucide-react';
import { HrGeofencePolicy, RetailOutlet } from '../../../shared/types';
import { apiFetch } from '../../services/api';
import { getHrErrorMessage } from './hrUi';

interface HrGeofencePanelProps {
  outletId: string;
  canWriteGeofence: boolean;
  selectedOutlet?: RetailOutlet | null;
  showFeedback: (type: 'success' | 'error', message: string) => void;
  geofenceRefreshKey?: number;
}

export const HrGeofencePanel: React.FC<HrGeofencePanelProps> = ({
  outletId,
  canWriteGeofence,
  selectedOutlet,
  showFeedback,
  geofenceRefreshKey,
}) => {
  const [policy, setPolicy] = useState<HrGeofencePolicy | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isEditing, setIsEditing] = useState<boolean>(false);

  // Form state
  const [radiusMetres, setRadiusMetres] = useState<number>(100);
  const [maxAccuracyMetres, setMaxAccuracyMetres] = useState<number>(50);
  const [attendanceGeofenceRequired, setAttendanceGeofenceRequired] = useState<boolean>(true);
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setIsEditing(false);
    setError(null);
    setPolicy(null);
    setRadiusMetres(100);
    setMaxAccuracyMetres(50);
    setAttendanceGeofenceRequired(true);
    setStatus('ACTIVE');
  }, [outletId]);

  const fetchPolicy = useCallback(
    async (isRefresh = false) => {
      if (!outletId) return;
      if (isRefresh) setIsRefreshing(true);
      else setIsLoading(true);

      try {
        const res = await apiFetch<HrGeofencePolicy>(
          `/api/v1/outlets/${outletId}/hr/geofence-policy`
        );
        if (res.success && res.data) {
          setPolicy(res.data);
          setRadiusMetres(res.data.radiusMetres);
          setMaxAccuracyMetres(res.data.maxAccuracyMetres);
          setAttendanceGeofenceRequired(res.data.attendanceGeofenceRequired === 1);
          setStatus(res.data.status);
        } else {
          setPolicy(null);
          const code = res.error?.code || res.error;
          if (code !== 'HR_GEOFENCE_POLICY_NOT_FOUND') {
            showFeedback('error', getHrErrorMessage(res.error));
          }
        }
      } catch (err: any) {
        setPolicy(null);
        showFeedback('error', getHrErrorMessage(err));
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [outletId, showFeedback]
  );

  useEffect(() => {
    fetchPolicy();
  }, [fetchPolicy]);

  useEffect(() => {
    if (geofenceRefreshKey && geofenceRefreshKey > 0 && outletId) {
      fetchPolicy(true);
    }
  }, [geofenceRefreshKey, outletId, fetchPolicy]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const radius = Number(radiusMetres);
    const accuracy = Number(maxAccuracyMetres);

    if (isNaN(radius) || radius < 10 || radius > 10000) {
      setError('Radius must be between 10 and 10,000 metres.');
      return;
    }
    if (isNaN(accuracy) || accuracy < 1 || accuracy > 1000) {
      setError('Max accuracy must be between 1 and 1,000 metres.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiFetch<HrGeofencePolicy>(
        `/api/v1/outlets/${outletId}/hr/geofence-policy`,
        {
          method: 'PUT',
          body: JSON.stringify({
            radiusMetres: radius,
            maxAccuracyMetres: accuracy,
            attendanceGeofenceRequired,
            status,
          }),
        }
      );

      if (res.success && res.data) {
        setPolicy(res.data);
        setIsEditing(false);
        showFeedback('success', 'Geofence policy updated successfully.');
      } else {
        setError(getHrErrorMessage(res.error));
      }
    } catch (err: any) {
      setError(getHrErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const hasCoordinates = selectedOutlet?.latitude != null && selectedOutlet?.longitude != null;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-orange-50 border border-orange-200 text-[#C45E15]">
            <MapPin className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#17365D]">Outlet Geofence Policy</h3>
            <p className="text-xs text-slate-600">
              Set the allowed GPS radius and accuracy rules for attendance check-ins
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fetchPolicy(true)}
            disabled={isRefreshing}
            className="min-h-[40px] px-3 py-2 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg border border-slate-300 flex items-center gap-1.5 transition"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#17365D] ${isRefreshing ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>

          {canWriteGeofence && !isEditing && (
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className="min-h-[40px] px-4 py-2 bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold rounded-lg shadow-sm flex items-center gap-1.5 transition"
            >
              <Edit3 className="w-4 h-4" />
              <span>{policy ? 'Edit Policy' : 'Configure Policy'}</span>
            </button>
          )}
        </div>
      </div>

      {!hasCoordinates && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-amber-700" />
          <div className="space-y-1">
            <div className="font-bold">Outlet GPS Coordinates Not Set</div>
            <p className="text-amber-800">
              Latitude and longitude are not saved for this outlet yet. Attendance geofence checks cannot run until outlet coordinates are configured in Master Data.
            </p>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 shadow-sm">
          <Loader2 className="w-7 h-7 text-[#C45E15] animate-spin" />
          <span className="text-xs text-slate-600">Loading geofence policy…</span>
        </div>
      ) : isEditing ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <h3 className="text-sm font-bold text-[#17365D]">
              {policy ? 'Edit Geofence Policy' : 'Create Geofence Policy'}
            </h3>
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              aria-label="Cancel editing"
              className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSave} className="space-y-4 max-w-xl">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Geofence Radius (metres) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="number"
                  required
                  min={10}
                  max={10000}
                  value={radiusMetres}
                  onChange={(e) => setRadiusMetres(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                />
                <p className="text-[11px] text-slate-500 mt-1">Allowed range: 10–10,000 m</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Max GPS Accuracy (metres) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={1000}
                  value={maxAccuracyMetres}
                  onChange={(e) => setMaxAccuracyMetres(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                />
                <p className="text-[11px] text-slate-500 mt-1">Allowed range: 1–1,000 m</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Policy Status <span className="text-rose-600">*</span>
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}
                  className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#17365D]/15 focus:border-[#17365D]"
                >
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Inactive</option>
                </select>
              </div>

              <div className="flex items-center sm:pt-5">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={attendanceGeofenceRequired}
                    onChange={(e) => setAttendanceGeofenceRequired(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-[#C45E15] focus:ring-[#C45E15]"
                  />
                  <span className="text-xs font-semibold text-slate-800">
                    Block check-ins outside geofence
                  </span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="min-h-[40px] px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="min-h-[40px] px-5 py-2 bg-[#C45E15] hover:bg-[#a94f10] text-white text-xs font-semibold rounded-lg shadow-sm flex items-center gap-2 transition disabled:opacity-50"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>{isSubmitting ? 'Saving…' : 'Save Policy'}</span>
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-xs font-medium text-slate-500">Outlet Coordinates</div>
              <div className="text-sm tabular-nums font-bold text-[#17365D]">
                {hasCoordinates
                  ? `${selectedOutlet?.latitude}, ${selectedOutlet?.longitude}`
                  : 'Not Configured'}
              </div>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-xs font-medium text-slate-500">Geofence Radius</div>
              <div className="text-sm tabular-nums font-bold text-[#C45E15]">
                {policy ? `${policy.radiusMetres} metres` : '—'}
              </div>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-xs font-medium text-slate-500">Max GPS Accuracy</div>
              <div className="text-sm tabular-nums font-bold text-[#17365D]">
                {policy ? `${policy.maxAccuracyMetres} metres` : '—'}
              </div>
            </div>

            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-xs font-medium text-slate-500">Policy Status</div>
              <div>
                {policy ? (
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                      policy.status === 'ACTIVE'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {policy.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                  </span>
                ) : (
                  <span className="text-slate-500 text-xs">Not Configured</span>
                )}
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
            <div className="text-slate-600">
              <strong className="text-[#17365D]">Strict Enforcement:</strong>{' '}
              {policy?.attendanceGeofenceRequired === 1
                ? 'Enabled (outside check-ins blocked)'
                : 'Disabled (advisory only)'}
            </div>
            {policy && (
              <div className="text-slate-500 tabular-nums">
                Last Updated: {new Date(policy.updatedAt).toLocaleString()}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
