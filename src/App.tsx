import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cog,
  FolderOpen,
  Globe,
  MonitorPlay,
  Terminal as TerminalIcon,
} from 'lucide-react';
import type {
  ConnectedHostInfo,
  DdnsConfig,
  DdnsStateSnapshot,
  DesktopFrame,
  DesktopInputEvent,
  EndpointRecord,
  FileEntry,
  HandshakeStage,
  HostMetrics,
  ServerEnvelope,
  ShellKind,
  WindowsServiceItem,
  WorkspaceTab,
} from './types/rmm';
import {
  applyIpSyncToEndpoints,
  loadAddressBook,
  saveAddressBook,
  serializeAddressBookBackup,
} from './utils/storage';
import { parseAddressBookImport } from './utils/validation';
import { DirectRmmClient } from './services/p2pClient';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { AuthPanel } from './components/AuthPanel';
import { ServicesTab } from './components/ServicesTab';
import { ShellTab } from './components/ShellTab';
import { FilesTab } from './components/FilesTab';
import { DdnsTab } from './components/DdnsTab';
import { RemoteDesktopView } from './components/RemoteDesktopView';
import { EndpointModal } from './components/EndpointModal';
import { RebootModal } from './components/RebootModal';

export default function App() {
  const [endpoints, setEndpoints] = useState<EndpointRecord[]>(() => loadAddressBook());
  const [selectedId, setSelectedId] = useState<string>(() => loadAddressBook()[0]?.id ?? '');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Modals & notifications
  const [endpointModalOpen, setEndpointModalOpen] = useState(false);
  const [editingEndpoint, setEditingEndpoint] = useState<EndpointRecord | null>(null);
  const [rebootModalOpen, setRebootModalOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  // Connection & handshake state
  const clientRef = useRef<DirectRmmClient | null>(null);
  const [connectedEndpointId, setConnectedEndpointId] = useState<string | null>(null);
  const [connectedInfo, setConnectedInfo] = useState<ConnectedHostInfo | null>(null);
  const [stage, setStage] = useState<HandshakeStage>('idle');
  const [stageDetail, setStageDetail] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [retryAfterSecs, setRetryAfterSecs] = useState(0);
  const [metrics, setMetrics] = useState<HostMetrics | null>(null);

  // Active workspace tabs & tab state
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('services');
  const [services, setServices] = useState<WindowsServiceItem[]>([]);
  const [servicesLoading, setServicesLoading] = useState(false);
  const [servicesError, setServicesError] = useState<string | null>(null);

  const [shellKind, setShellKind] = useState<ShellKind>('powershell');
  const shellWriterRef = useRef<((chunk: string) => void) | null>(null);
  const shellStartedRef = useRef(false);
  const pendingShellChunksRef = useRef<string[]>([]);

  const [drives, setDrives] = useState<string[]>(['C:\\']);
  const [currentPath, setCurrentPath] = useState('C:\\Users\\Administrator\\Documents');
  const [fileEntries, setFileEntries] = useState<FileEntry[]>([]);
  const [filesError, setFilesError] = useState<string | null>(null);

  const [ddnsState, setDdnsState] = useState<DdnsStateSnapshot | null>(null);

  const [desktopActive, setDesktopActive] = useState(false);
  const [desktopQuality, setDesktopQuality] = useState(70);
  const [desktopFrame, setDesktopFrame] = useState<DesktopFrame | null>(null);

  const selectedEndpoint = useMemo(
    () => endpoints.find((ep) => ep.id === selectedId) ?? null,
    [endpoints, selectedId]
  );

  // Persist Address Book to localStorage
  useEffect(() => {
    saveAddressBook(endpoints);
  }, [endpoints]);

  const showNotice = useCallback((tone: 'info' | 'error', text: string) => {
    setNotice({ tone, text });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const cleanupSession = useCallback(() => {
    if (clientRef.current) {
      clientRef.current.disconnect();
      clientRef.current = null;
    }
    setConnectedEndpointId(null);
    setConnectedInfo(null);
    setMetrics(null);
    setDesktopActive(false);
    setDesktopFrame(null);
    setServices([]);
    setFileEntries([]);
    setDdnsState(null);
    shellStartedRef.current = false;
    pendingShellChunksRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      if (clientRef.current) clientRef.current.disconnect();
    };
  }, []);

  const triggerDownloadFromBase64 = (fileName: string, b64: string) => {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleServerMessage = useCallback(
    (endpointId: string, msg: ServerEnvelope) => {
      switch (msg.type) {
        case 'metrics':
          setMetrics(msg.payload as HostMetrics);
          break;

        case 'ip_sync': {
          const newIp = msg.externalIp;
          if (newIp) {
            const nowIso = new Date().toISOString();
            setEndpoints((prev) => applyIpSyncToEndpoints(prev, endpointId, newIp, nowIso));
            setConnectedInfo((prev) => (prev ? { ...prev, externalIp: newIp, lastSync: nowIso } : prev));
            showNotice('info', `Two-way IP sync updated saved Fallback IP to ${newIp}.`);
          }
          break;
        }

        case 'services_list':
          setServices(Array.isArray(msg.payload) ? (msg.payload as WindowsServiceItem[]) : []);
          setServicesLoading(false);
          setServicesError(null);
          break;

        case 'shell_output': {
          const chunk = String((msg.payload as { data?: string })?.data ?? '');
          if (shellWriterRef.current) {
            shellWriterRef.current(chunk);
          } else {
            pendingShellChunksRef.current.push(chunk);
          }
          break;
        }

        case 'files_drives':
          if (Array.isArray(msg.payload) && msg.payload.length > 0) {
            setDrives(msg.payload as string[]);
          }
          break;

        case 'files_list': {
          const p = msg.payload as { path: string; entries: FileEntry[] };
          setCurrentPath(p.path);
          setFileEntries(p.entries);
          setFilesError(null);
          break;
        }

        case 'files_download': {
          const p = msg.payload as { name: string; contentBase64: string };
          triggerDownloadFromBase64(p.name, p.contentBase64);
          showNotice('info', `Downloaded ${p.name}.`);
          break;
        }

        case 'ddns_state':
          setDdnsState(msg.payload as DdnsStateSnapshot);
          break;

        case 'desktop_status': {
          const active = Boolean((msg.payload as { active?: boolean })?.active);
          setDesktopActive(active);
          if (!active) {
            setDesktopFrame(null);
          }
          break;
        }

        case 'desktop_frame':
          setDesktopFrame(msg.payload as DesktopFrame);
          break;

        case 'system_rebooting': {
          const text = String((msg.payload as { message?: string })?.message ?? 'Endpoint rebooting...');
          showNotice('info', text);
          setDesktopActive(false);
          break;
        }

        case 'error': {
          const p = msg.payload as { scope?: string; message?: string };
          const text = p.message || 'Endpoint returned an error.';
          if (p.scope === 'services') {
            setServicesError(text);
            setServicesLoading(false);
          } else if (p.scope === 'files') {
            setFilesError(text);
          } else {
            showNotice('error', text);
          }
          break;
        }
      }
    },
    [showNotice]
  );

  const handleConnect = useCallback(
    (agentKey: string, password: string) => {
      if (!selectedEndpoint) return;
      cleanupSession();
      setAuthError(null);
      setRetryAfterSecs(0);

      const endpointId = selectedEndpoint.id;
      const client = new DirectRmmClient(
        selectedEndpoint,
        { agentKey, password },
        {
          onStageChange: (nextStage, detail) => {
            setStage(nextStage);
            setStageDetail(detail ?? '');
          },
          onAuthenticated: (info) => {
            setConnectedEndpointId(endpointId);
            setConnectedInfo(info);
            setAuthError(null);
            setActiveTab('services');

            // Hydrate Services, Drives/Files, and DDNS status immediately after auth
            setServicesLoading(true);
            client.send({ type: 'services_list' });
            client.send({ type: 'files_drives' });
            client.send({ type: 'files_list', payload: { path: 'C:\\Users\\Administrator\\Documents' } });
            client.send({ type: 'ddns_get' });

            if (info.externalIp) {
              setEndpoints((prev) =>
                applyIpSyncToEndpoints(prev, endpointId, info.externalIp, info.lastSync)
              );
            }
          },
          onAuthError: (message, retrySecs) => {
            setAuthError(message);
            setRetryAfterSecs(retrySecs ?? 0);
          },
          onSilentDrop: (message) => {
            setAuthError(message);
            setRetryAfterSecs(0);
          },
          onMessage: (msg) => handleServerMessage(endpointId, msg),
          onDisconnect: (reason) => {
            cleanupSession();
            setStage('idle');
            showNotice('info', reason);
          },
        }
      );

      clientRef.current = client;
      void client.connect();
    },
    [selectedEndpoint, cleanupSession, handleServerMessage, showNotice]
  );

  // Support optional ?autostart=1 for automated checks on the simulated endpoint
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (autoStartedRef.current) return;
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' && selectedEndpoint?.mode === 'simulated') {
      autoStartedRef.current = true;
      handleConnect(selectedEndpoint.agentKey, selectedEndpoint.password);
    }
  }, [selectedEndpoint, handleConnect]);

  // Start interactive shell on demand when the Shell tab is opened
  useEffect(() => {
    if (activeTab === 'shell' && connectedEndpointId && !shellStartedRef.current) {
      shellStartedRef.current = true;
      clientRef.current?.send({ type: 'shell_start', payload: { kind: shellKind } });
    }
  }, [activeTab, connectedEndpointId, shellKind]);

  const registerShellWriter = useCallback((writer: ((chunk: string) => void) | null) => {
    shellWriterRef.current = writer;
    if (writer && pendingShellChunksRef.current.length > 0) {
      for (const chunk of pendingShellChunksRef.current) {
        writer(chunk);
      }
      pendingShellChunksRef.current = [];
    }
  }, []);

  const handleSelectEndpoint = (id: string) => {
    if (id === selectedId) return;
    cleanupSession();
    setStage('idle');
    setAuthError(null);
    setRetryAfterSecs(0);
    setSelectedId(id);
  };

  const handleSaveEndpoint = (record: EndpointRecord) => {
    setEndpoints((prev) => {
      const exists = prev.some((e) => e.id === record.id);
      return exists ? prev.map((e) => (e.id === record.id ? record : e)) : [...prev, record];
    });
    setSelectedId(record.id);
    showNotice('info', `Saved "${record.nickname}" to local Address Book.`);
  };

  const handleDeleteEndpoint = (ep: EndpointRecord) => {
    if (connectedEndpointId === ep.id) {
      cleanupSession();
      setStage('idle');
    }
    setEndpoints((prev) => {
      const remaining = prev.filter((item) => item.id !== ep.id);
      if (selectedId === ep.id) {
        setSelectedId(remaining[0]?.id ?? '');
      }
      return remaining;
    });
    showNotice('info', `Removed "${ep.nickname}" from Address Book.`);
  };

  const handleExportBackup = () => {
    const json = serializeAddressBookBackup(endpoints);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `directrmm-address-book-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showNotice('info', 'Exported Address Book JSON backup.');
  };

  const handleImportBackup = (jsonText: string) => {
    const res = parseAddressBookImport(jsonText);
    if (!res.ok) {
      showNotice('error', res.error);
      return;
    }
    cleanupSession();
    setStage('idle');
    setEndpoints(res.endpoints);
    setSelectedId(res.endpoints[0]?.id ?? '');
    showNotice('info', `Imported ${res.endpoints.length} endpoints into Address Book.`);
  };

  const handleToggleDesktop = () => {
    if (!clientRef.current) return;
    if (desktopActive) {
      clientRef.current.send({ type: 'desktop_stop' });
      setDesktopActive(false);
      setDesktopFrame(null);
      if (activeTab === 'desktop') setActiveTab('services');
    } else {
      clientRef.current.send({ type: 'desktop_start', payload: { quality: desktopQuality } });
      setDesktopActive(true);
      setActiveTab('desktop');
    }
  };

  const handleChangeDesktopQuality = (q: number) => {
    setDesktopQuality(q);
    if (desktopActive && clientRef.current) {
      clientRef.current.send({ type: 'desktop_start', payload: { quality: q } });
    }
  };

  const handleConfirmReboot = () => {
    setRebootModalOpen(false);
    clientRef.current?.send({ type: 'system_reboot' });
  };

  const isConnectedToSelected =
    Boolean(connectedEndpointId) &&
    connectedEndpointId === selectedId &&
    Boolean(connectedInfo);

  const tabs: Array<{ id: WorkspaceTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'services', label: 'Services', icon: Cog },
    { id: 'shell', label: 'Shell', icon: TerminalIcon },
    { id: 'files', label: 'Files', icon: FolderOpen },
    { id: 'ddns', label: 'DDNS & Sync', icon: Globe },
    ...(desktopActive ? [{ id: 'desktop' as const, label: 'Remote Desktop', icon: MonitorPlay }] : []),
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0B0F17] text-slate-100">
      <Sidebar
        endpoints={endpoints}
        selectedId={selectedId}
        connectedEndpointId={connectedEndpointId}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileSidebarOpen}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onSelectEndpoint={handleSelectEndpoint}
        onAddEndpoint={() => {
          setEditingEndpoint(null);
          setEndpointModalOpen(true);
        }}
        onEditEndpoint={(ep) => {
          setEditingEndpoint(ep);
          setEndpointModalOpen(true);
        }}
        onDeleteEndpoint={handleDeleteEndpoint}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
      />

      {/* Right Main Workspace */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        <TopBar
          endpoint={selectedEndpoint}
          connectedInfo={isConnectedToSelected ? connectedInfo : null}
          metrics={isConnectedToSelected ? metrics : null}
          desktopActive={desktopActive}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onToggleDesktop={handleToggleDesktop}
          onRequestReboot={() => setRebootModalOpen(true)}
          onDisconnect={() => {
            cleanupSession();
            setStage('idle');
          }}
        />

        {notice && (
          <div
            role="status"
            className={`px-4 py-2 text-xs border-b ${
              notice.tone === 'error'
                ? 'bg-red-950/40 border-red-900/60 text-red-200'
                : 'bg-blue-950/35 border-blue-900/50 text-blue-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* Workspace Body */}
        <main className="flex flex-1 flex-col min-h-0 overflow-hidden">
          {!selectedEndpoint ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <h2 className="text-base font-semibold text-slate-200">
                No Endpoint Selected
              </h2>
              <p className="mt-1 max-w-sm text-sm text-slate-400">
                Add a Windows PC to your local Address Book or import an existing JSON backup to connect directly over TLS.
              </p>
              <button
                type="button"
                onClick={() => {
                  setEditingEndpoint(null);
                  setEndpointModalOpen(true);
                }}
                className="mt-4 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 cursor-pointer"
              >
                Add Endpoint
              </button>
            </div>
          ) : !isConnectedToSelected ? (
            <div className="flex-1 overflow-y-auto">
              <AuthPanel
                endpoint={selectedEndpoint}
                stage={stage}
                stageDetail={stageDetail}
                errorMessage={authError}
                retryAfterSecs={retryAfterSecs}
                onConnect={handleConnect}
                onEditEndpoint={() => {
                  setEditingEndpoint(selectedEndpoint);
                  setEndpointModalOpen(true);
                }}
              />
            </div>
          ) : (
            <>
              {/* Workspace Tab Strip */}
              <div
                role="tablist"
                aria-label="Endpoint management tools"
                className="flex items-center gap-0.5 sm:gap-1 overflow-x-auto border-b border-[#232D3F] bg-[#0F1522] px-2 sm:px-4 shrink-0"
              >
                {tabs.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 sm:gap-2 border-b-2 px-2.5 sm:px-3.5 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        isActive
                          ? 'border-blue-500 text-slate-100'
                          : 'border-transparent text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Active Tab Panel */}
              <div className="flex-1 min-h-0 overflow-hidden">
                {activeTab === 'services' && (
                  <ServicesTab
                    services={services}
                    loading={servicesLoading}
                    error={servicesError}
                    onRefresh={() => {
                      setServicesLoading(true);
                      clientRef.current?.send({ type: 'services_list' });
                    }}
                    onAction={(name, action) => {
                      clientRef.current?.send({
                        type: 'service_action',
                        payload: { name, action },
                      });
                    }}
                  />
                )}

                {activeTab === 'shell' && (
                  <ShellTab
                    shellKind={shellKind}
                    onChangeShellKind={(nextKind) => {
                      setShellKind(nextKind);
                      shellStartedRef.current = true;
                      clientRef.current?.send({
                        type: 'shell_start',
                        payload: { kind: nextKind },
                      });
                    }}
                    onSendInput={(data) => {
                      clientRef.current?.send({
                        type: 'shell_input',
                        payload: { data },
                      });
                    }}
                    onRestartShell={(kind) => {
                      clientRef.current?.send({
                        type: 'shell_start',
                        payload: { kind },
                      });
                    }}
                    registerOutputWriter={registerShellWriter}
                  />
                )}

                {activeTab === 'files' && (
                  <FilesTab
                    drives={drives}
                    currentPath={currentPath}
                    entries={fileEntries}
                    error={filesError}
                    onNavigate={(path) => {
                      clientRef.current?.send({ type: 'files_list', payload: { path } });
                    }}
                    onCreateFolder={(parent, name) => {
                      clientRef.current?.send({ type: 'files_mkdir', payload: { parent, name } });
                    }}
                    onUploadFile={(parent, name, contentBase64) => {
                      clientRef.current?.send({
                        type: 'files_upload',
                        payload: { parent, name, contentBase64 },
                      });
                    }}
                    onDownloadFile={(path) => {
                      clientRef.current?.send({ type: 'files_download', payload: { path } });
                    }}
                    onDeleteEntry={(path, parent) => {
                      clientRef.current?.send({ type: 'files_delete', payload: { path, parent } });
                    }}
                  />
                )}

                {activeTab === 'ddns' && (
                  <DdnsTab
                    ddnsState={ddnsState}
                    savedFallbackIp={selectedEndpoint.fallbackIp}
                    onSaveConfig={(cfg: DdnsConfig) => {
                      clientRef.current?.send({ type: 'ddns_update', payload: cfg });
                    }}
                    onSyncIpNow={() => {
                      clientRef.current?.send({ type: 'ip_sync_now' });
                    }}
                  />
                )}

                {activeTab === 'desktop' && desktopActive && (
                  <RemoteDesktopView
                    frame={desktopFrame}
                    quality={desktopQuality}
                    onChangeQuality={handleChangeDesktopQuality}
                    onSendInput={(ev: DesktopInputEvent) => {
                      clientRef.current?.send({ type: 'desktop_input', payload: ev });
                    }}
                    onStopDesktop={handleToggleDesktop}
                  />
                )}
              </div>
            </>
          )}
        </main>
      </div>

      {/* Modals */}
      <EndpointModal
        open={endpointModalOpen}
        editingEndpoint={editingEndpoint}
        onClose={() => setEndpointModalOpen(false)}
        onSave={handleSaveEndpoint}
      />

      <RebootModal
        open={rebootModalOpen}
        hostname={connectedInfo?.hostname ?? selectedEndpoint?.nickname ?? 'Endpoint'}
        onCancel={() => setRebootModalOpen(false)}
        onConfirm={handleConfirmReboot}
      />
    </div>
  );
}
