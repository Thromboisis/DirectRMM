import React, { useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Monitor,
  Pencil,
  Plus,
  Server,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { EndpointRecord } from '../types/rmm';

interface SidebarProps {
  endpoints: EndpointRecord[];
  selectedId: string;
  connectedEndpointId: string | null;
  collapsed: boolean;
  mobileOpen: boolean;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onSelectEndpoint: (id: string) => void;
  onAddEndpoint: () => void;
  onEditEndpoint: (ep: EndpointRecord) => void;
  onDeleteEndpoint: (ep: EndpointRecord) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  endpoints,
  selectedId,
  connectedEndpointId,
  collapsed,
  mobileOpen,
  onToggleCollapse,
  onCloseMobile,
  onSelectEndpoint,
  onAddEndpoint,
  onEditEndpoint,
  onDeleteEndpoint,
  onExportBackup,
  onImportBackup,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportBackup(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const sidebarContent = (isMobileDrawer: boolean) => (
    <div className="flex h-full flex-col bg-[#111827] border-r border-[#232D3F]">
      {/* Brand Header */}
      <div className="flex h-14 items-center justify-between px-4 border-b border-[#232D3F]">
        {(!collapsed || isMobileDrawer) && (
          <div className="flex items-center gap-2.5 min-w-0">
            <Shield className="h-5 w-5 text-blue-500 shrink-0" aria-hidden="true" />
            <span className="text-[15px] font-bold tracking-tight text-slate-100 whitespace-nowrap truncate">
              DirectRMM
            </span>
          </div>
        )}
        {collapsed && !isMobileDrawer && (
          <Shield className="h-5 w-5 text-blue-500 mx-auto" aria-hidden="true" />
        )}
        {isMobileDrawer ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close address book"
            className="flex h-9 w-9 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition-colors shrink-0"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Address Book Heading & Add Button */}
      <div className="p-3 border-b border-[#232D3F]">
        {!collapsed || isMobileDrawer ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">
              Address Book · <span className="tabular-nums">{endpoints.length}</span>
            </span>
            <button
              type="button"
              onClick={onAddEndpoint}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Endpoint
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onAddEndpoint}
            aria-label="Add Endpoint"
            title="Add Endpoint"
            className="mx-auto flex h-9 w-9 items-center justify-center rounded-md bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Endpoint List */}
      <nav aria-label="Saved endpoints" className="flex-1 overflow-y-auto p-2 space-y-1">
        {endpoints.length === 0 ? (
          (!collapsed || isMobileDrawer) && (
            <div className="px-3 py-6 text-center text-xs text-slate-400">
              No endpoints saved yet. Add a Windows host or import a JSON backup.
            </div>
          )
        ) : (
          endpoints.map((ep) => {
            const isSelected = ep.id === selectedId;
            const isConnected = ep.id === connectedEndpointId;
            return (
              <div
                key={ep.id}
                className={`group rounded-md border transition-colors ${
                  isSelected
                    ? 'bg-[#172133] border-blue-500/40'
                    : 'bg-transparent border-transparent hover:bg-[#161E2E]'
                }`}
              >
                {collapsed && !isMobileDrawer ? (
                  <button
                    type="button"
                    onClick={() => onSelectEndpoint(ep.id)}
                    aria-label={`Select ${ep.nickname}`}
                    title={`${ep.nickname} (${ep.hostname || ep.fallbackIp}:${ep.port})`}
                    className="relative flex h-10 w-full items-center justify-center text-slate-300 hover:text-white cursor-pointer"
                  >
                    {ep.mode === 'simulated' ? (
                      <Monitor className="h-4 w-4" />
                    ) : (
                      <Server className="h-4 w-4" />
                    )}
                    {isConnected && (
                      <span
                        className="absolute right-2 top-2 h-2 w-2 rounded-full bg-emerald-500"
                        aria-label="Connected"
                      />
                    )}
                  </button>
                ) : (
                  <div className="flex items-start gap-2 p-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectEndpoint(ep.id);
                        if (isMobileDrawer) onCloseMobile();
                      }}
                      className="flex-1 text-left min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                    >
                      <div className="flex items-center gap-2">
                        {ep.mode === 'simulated' ? (
                          <Monitor className="h-3.5 w-3.5 text-blue-400 shrink-0" aria-hidden="true" />
                        ) : (
                          <Server className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        )}
                        <span className="text-[13px] font-semibold text-slate-100 truncate">
                          {ep.nickname}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-400 truncate tabular-nums">
                        {ep.hostname || ep.fallbackIp}:{ep.port}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 truncate tabular-nums">
                        {isConnected ? (
                          <span className="font-medium text-emerald-400">Connected</span>
                        ) : (
                          <span>{ep.mode === 'simulated' ? 'Local Sim' : 'Direct TLS'}</span>
                        )}
                        {ep.fallbackIp && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono truncate" title="Last-Known Fallback IP">
                              {ep.fallbackIp}
                            </span>
                          </>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => onEditEndpoint(ep)}
                        aria-label={`Edit ${ep.nickname}`}
                        title={`Edit ${ep.nickname}`}
                        className="flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-slate-800 hover:text-slate-100 transition-colors cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteEndpoint(ep)}
                        aria-label={`Delete ${ep.nickname}`}
                        title={`Delete ${ep.nickname}`}
                        className="flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-red-950/60 hover:text-red-400 transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </nav>

      {/* Local Backup Export / Import Footer */}
      <div className="p-3 border-t border-[#232D3F]">
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={handleFileChange}
          aria-label="Import address book JSON file"
        />
        {!collapsed || isMobileDrawer ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onExportBackup}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#232D3F] bg-[#0B0F17] px-2.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#232D3F] bg-[#0B0F17] px-2.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Import JSON
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={onExportBackup}
              aria-label="Export Address Book JSON"
              title="Export Address Book JSON"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#232D3F] text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Import Address Book JSON"
              title="Import Address Book JSON"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#232D3F] text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop collapsible sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-150 ${
          collapsed ? 'w-16' : 'w-[272px]'
        }`}
      >
        {sidebarContent(false)}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-[280px] max-w-[85vw] h-full">
            {sidebarContent(true)}
          </aside>
        </div>
      )}
    </>
  );
};
