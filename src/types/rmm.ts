export type EndpointMode = 'simulated' | 'direct';

export type DdnsProvider = 'none' | 'cloudflare' | 'duckdns';

export interface DdnsConfig {
  enabled: boolean;
  provider: DdnsProvider;
  intervalMinutes: number;
  cloudflareZoneId?: string;
  cloudflareApiToken?: string;
  cloudflareRecordName?: string;
  duckdnsDomain?: string;
  duckdnsToken?: string;
}

export interface EndpointRecord {
  id: string;
  nickname: string;
  mode: EndpointMode;
  hostname: string;
  fallbackIp: string;
  port: number;
  agentKey: string;
  fingerprint: string;
  password: string;
  lastSyncedAt?: string;
}

export interface HostMetrics {
  cpuPercent: number;
  ramUsedMb: number;
  ramTotalMb: number;
  timestamp: string;
}

export interface ConnectedHostInfo {
  hostname: string;
  os: string;
  fingerprint: string;
  externalIp: string;
  activeTarget: string;
  usedFallbackIp: boolean;
  ddnsState: string;
  lastSync: string;
}

export type ServiceStatus = 'Running' | 'Stopped' | 'Paused' | 'StartPending' | 'StopPending';
export type ServiceStartType = 'Automatic' | 'Manual' | 'Disabled' | 'Boot' | 'System';

export interface WindowsServiceItem {
  name: string;
  displayName: string;
  status: ServiceStatus;
  startType: ServiceStartType;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modifiedAt: string;
}

export type ShellKind = 'powershell' | 'cmd';

export interface DdnsStateSnapshot {
  config: DdnsConfig;
  externalIp: string;
  lastSync: string;
  status: string;
}

export interface DesktopFrame {
  width: number;
  height: number;
  format: string;
  dataBase64: string;
}

export interface DesktopInputEvent {
  kind: 'mousemove' | 'mousedown' | 'mouseup' | 'wheel' | 'keydown' | 'keyup';
  x: number;
  y: number;
  button?: number;
  deltaY?: number;
  key?: string;
  keyCode?: number;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

export type HandshakeStage =
  | 'idle'
  | 'connecting_primary'
  | 'connecting_fallback'
  | 'silent_key_gate'
  | 'challenge_hmac'
  | 'connected'
  | 'silent_dropped'
  | 'auth_failed'
  | 'rebooting';

export interface ServerEnvelope {
  type:
    | 'auth_challenge'
    | 'auth_ok'
    | 'auth_error'
    | 'metrics'
    | 'ip_sync'
    | 'services_list'
    | 'shell_output'
    | 'files_drives'
    | 'files_list'
    | 'files_download'
    | 'ddns_state'
    | 'desktop_status'
    | 'desktop_frame'
    | 'system_rebooting'
    | 'error';
  externalIp?: string;
  payload?: unknown;
}

export type WorkspaceTab = 'services' | 'shell' | 'files' | 'ddns' | 'desktop';
