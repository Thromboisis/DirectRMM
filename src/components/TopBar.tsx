import React from 'react';
import { Menu, MonitorPlay, Power, LogOut } from 'lucide-react';
import type { ConnectedHostInfo, EndpointRecord, HostMetrics } from '../types/rmm';

interface TopBarProps {
  endpoint: EndpointRecord | null;
  connectedInfo: ConnectedHostInfo | null;
  metrics: HostMetrics | null;
  desktopActive: boolean;
  onOpenMobileSidebar: () => void;
  onToggleDesktop: () => void;
  onRequestReboot: () => void;
  onDisconnect: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  endpoint,
  connectedInfo,
  metrics,
  desktopActive,
  onOpenMobileSidebar,
  onToggleDesktop,
  onRequestReboot,
  onDisconnect,
}) => {
  const ramPercent =
    metrics && metrics.ramTotalMb > 0
      ? Math.round((metrics.ramUsedMb / metrics.ramTotalMb) * 100)
      : null;

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 min-h-14 px-4 py-2.5 bg-[#111827] border-b border-[#232D3F]">
      {/* Left: Mobile drawer button + Endpoint identity & live connection telemetry */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileSidebar}
          aria-label="Open address book"
          className="flex lg:hidden h-9 w-9 items-center justify-center rounded-md border border-[#232D3F] text-slate-300 hover:bg-slate-800 shrink-0 cursor-pointer"
        >
          <Menu className="h-4 w-4" />
        </button>

        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[15px] font-semibold text-slate-100 truncate">
              {endpoint ? endpoint.nickname : 'No Endpoint Selected'}
            </h1>
            {connectedInfo ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
                <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                Direct TLS Connected
              </span>
            ) : (
              <span className="text-xs text-slate-400 whitespace-nowrap">Disconnected</span>
            )}
          </div>

          {connectedInfo ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400 tabular-nums">
              <span className="font-mono text-slate-300">
                {connectedInfo.activeTarget}
                {connectedInfo.usedFallbackIp ? ' (Fallback IP)' : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span>{connectedInfo.os}</span>
              {metrics && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-300">
                    CPU {metrics.cpuPercent.toFixed(1)}%
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-300">
                    RAM {(metrics.ramUsedMb / 1024).toFixed(1)}/{(metrics.ramTotalMb / 1024).toFixed(0)} GB
                    {ramPercent !== null ? ` (${ramPercent}%)` : ''}
                  </span>
                </>
              )}
            </div>
          ) : endpoint ? (
            <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums truncate">
              <span>{endpoint.hostname || endpoint.fallbackIp}:{endpoint.port}</span>
              {endpoint.fallbackIp && endpoint.hostname && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Fallback {endpoint.fallbackIp}</span>
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {/* Right: Operational controls (visible when connected) */}
      {connectedInfo && (
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleDesktop}
            aria-pressed={desktopActive}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              desktopActive
                ? 'bg-blue-600 text-white hover:bg-blue-500'
                : 'border border-[#2D3B52] bg-[#161E2E] text-slate-200 hover:bg-slate-800'
            }`}
          >
            <MonitorPlay className="h-3.5 w-3.5" aria-hidden="true" />
            {desktopActive ? 'Remote Desktop: On' : 'Remote Desktop'}
          </button>

          <button
            type="button"
            onClick={onRequestReboot}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs font-medium text-red-300 hover:bg-red-950/80 hover:text-red-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Power className="h-3.5 w-3.5" aria-hidden="true" />
            Reboot
          </button>

          <button
            type="button"
            onClick={onDisconnect}
            aria-label="Disconnect session"
            title="Disconnect session"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#232D3F] bg-[#0B0F17] px-2.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Disconnect</span>
          </button>
        </div>
      )}
    </header>
  );
};
