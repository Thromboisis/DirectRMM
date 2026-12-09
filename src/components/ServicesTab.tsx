import React, { useMemo, useState } from 'react';
import { Play, RefreshCw, RotateCw, Search, Square } from 'lucide-react';
import type { WindowsServiceItem } from '../types/rmm';
import { isValidServiceName } from '../utils/validation';

interface ServicesTabProps {
  services: WindowsServiceItem[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onAction: (name: string, action: 'start' | 'stop' | 'restart') => void;
}

type StatusFilter = 'all' | 'Running' | 'Stopped';

export const ServicesTab: React.FC<ServicesTabProps> = ({
  services,
  loading,
  error,
  onRefresh,
  onAction,
}) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [validationError, setValidationError] = useState<string | null>(null);

  const counts = useMemo(() => {
    let running = 0;
    let stopped = 0;
    for (const s of services) {
      if (s.status === 'Running') running += 1;
      else if (s.status === 'Stopped') stopped += 1;
    }
    return { total: services.length, running, stopped };
  }, [services]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return services.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.displayName.toLowerCase().includes(q) ||
        s.startType.toLowerCase().includes(q)
      );
    });
  }, [services, query, statusFilter]);

  const handleServiceAction = (name: string, action: 'start' | 'stop' | 'restart') => {
    if (!isValidServiceName(name)) {
      setValidationError(`Blocked invalid service name "${name}" (must match ^[a-zA-Z0-9._-]+$).`);
      return;
    }
    setValidationError(null);
    onAction(name, action);
  };

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 border-b border-[#232D3F] bg-[#111827] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search services..."
              aria-label="Search Windows services"
              className="w-full rounded-md border border-[#232D3F] bg-[#0B0F17] pl-9 pr-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Filter services by status"
            className="inline-flex items-center rounded-md border border-[#232D3F] bg-[#0B0F17] p-0.5 text-xs"
          >
            {(
              [
                { id: 'all', label: `All (${counts.total})` },
                { id: 'Running', label: `Running (${counts.running})` },
                { id: 'Stopped', label: `Stopped (${counts.stopped})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`rounded px-2.5 py-1 font-medium tabular-nums whitespace-nowrap transition-colors cursor-pointer ${
                  statusFilter === opt.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#232D3F] bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50 whitespace-nowrap self-start sm:self-auto cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh Services
        </button>
      </div>

      {(error || validationError) && (
        <div
          role="alert"
          className="border-b border-red-900/60 bg-red-950/30 px-4 py-2 text-xs text-red-200"
        >
          {validationError || error}
        </div>
      )}

      {/* Services Data Grid */}
      <div className="flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="sticky top-0 z-10 bg-[#111827] border-b border-[#232D3F] text-xs font-medium text-slate-400">
            <tr>
              <th scope="col" className="py-2.5 pl-4 pr-3">Service Name</th>
              <th scope="col" className="py-2.5 px-3">Display Name</th>
              <th scope="col" className="py-2.5 px-3">Status</th>
              <th scope="col" className="py-2.5 px-3">Start Type</th>
              <th scope="col" className="py-2.5 pl-3 pr-4 text-right">Controls</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1D2636]">
            {loading && services.length === 0 ? (
              Array.from({ length: 8 }).map((_, i) => (
                <tr key={i} className="h-11">
                  <td className="pl-4 pr-3"><div className="h-3.5 w-28 rounded bg-slate-800/80 animate-pulse" /></td>
                  <td className="px-3"><div className="h-3.5 w-52 rounded bg-slate-800/80 animate-pulse" /></td>
                  <td className="px-3"><div className="h-3.5 w-16 rounded bg-slate-800/80 animate-pulse" /></td>
                  <td className="px-3"><div className="h-3.5 w-20 rounded bg-slate-800/80 animate-pulse" /></td>
                  <td className="pl-3 pr-4 text-right"><div className="ml-auto h-3.5 w-24 rounded bg-slate-800/80 animate-pulse" /></td>
                </tr>
              ))
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-12 text-center text-sm text-slate-400">
                  No Windows services match the current search or status filter.
                </td>
              </tr>
            ) : (
              filtered.map((svc) => {
                const isRunning = svc.status === 'Running';
                const statusColor = isRunning
                  ? 'text-emerald-400'
                  : svc.status === 'Stopped'
                    ? 'text-slate-400'
                    : 'text-amber-400';

                return (
                  <tr key={svc.name} className="h-11 hover:bg-[#131C2B] transition-colors">
                    <td className="py-2 pl-4 pr-3 font-mono text-xs font-medium text-slate-100 whitespace-nowrap">
                      {svc.name}
                    </td>
                    <td className="py-2 px-3 text-[13px] text-slate-300 max-w-md truncate">
                      {svc.displayName}
                    </td>
                    <td className={`py-2 px-3 text-xs font-medium whitespace-nowrap ${statusColor}`}>
                      {svc.status}
                    </td>
                    <td className="py-2 px-3 text-xs text-slate-400 whitespace-nowrap">
                      {svc.startType}
                    </td>
                    <td className="py-2 pl-3 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleServiceAction(svc.name, 'start')}
                          disabled={isRunning}
                          aria-label={`Start ${svc.name}`}
                          className="inline-flex items-center gap-1 rounded border border-[#232D3F] bg-[#0B0F17] px-2 py-1 text-xs font-medium text-emerald-400 hover:bg-emerald-950/50 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <Play className="h-3 w-3" aria-hidden="true" />
                          Start
                        </button>
                        <button
                          type="button"
                          onClick={() => handleServiceAction(svc.name, 'stop')}
                          disabled={!isRunning}
                          aria-label={`Stop ${svc.name}`}
                          className="inline-flex items-center gap-1 rounded border border-[#232D3F] bg-[#0B0F17] px-2 py-1 text-xs font-medium text-red-400 hover:bg-red-950/50 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <Square className="h-3 w-3" aria-hidden="true" />
                          Stop
                        </button>
                        <button
                          type="button"
                          onClick={() => handleServiceAction(svc.name, 'restart')}
                          aria-label={`Restart ${svc.name}`}
                          className="inline-flex items-center gap-1 rounded border border-[#232D3F] bg-[#0B0F17] px-2 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors cursor-pointer"
                        >
                          <RotateCw className="h-3 w-3" aria-hidden="true" />
                          Restart
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
