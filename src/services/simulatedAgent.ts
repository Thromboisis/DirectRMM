import type {
  DdnsConfig,
  DesktopFrame,
  DesktopInputEvent,
  FileEntry,
  ServerEnvelope,
  ShellKind,
  WindowsServiceItem,
} from '../types/rmm';
import {
  computeChallengeHmac,
  computeSaltedPasswordHash,
  constantTimeEqual,
  generateRandomHex,
} from '../utils/crypto';
import {
  SIMULATED_AGENT_KEY,
  SIMULATED_FINGERPRINT,
  SIMULATED_PASSWORD,
} from '../utils/storage';
import {
  calculateBackoffSeconds,
  isStrictlyInsideDirectory,
  isValidServiceName,
  sanitizeWindowsPath,
  validateChildEntryName,
} from '../utils/validation';

interface VirtualNode {
  name: string;
  isDir: boolean;
  contentBase64?: string;
  size: number;
  modifiedAt: string;
}

const INITIAL_SERVICES: WindowsServiceItem[] = [
  { name: 'DirectRMMAgent', displayName: 'DirectRMM Windows Endpoint Agent', status: 'Running', startType: 'Automatic' },
  { name: 'Spooler', displayName: 'Print Spooler', status: 'Running', startType: 'Automatic' },
  { name: 'wuauserv', displayName: 'Windows Update', status: 'Stopped', startType: 'Manual' },
  { name: 'WinDefend', displayName: 'Microsoft Defender Antivirus Service', status: 'Running', startType: 'Automatic' },
  { name: 'W32Time', displayName: 'Windows Time', status: 'Running', startType: 'Automatic' },
  { name: 'Dnscache', displayName: 'DNS Client', status: 'Running', startType: 'Automatic' },
  { name: 'EventLog', displayName: 'Windows Event Log', status: 'Running', startType: 'Automatic' },
  { name: 'LanmanServer', displayName: 'Server (SMB File Sharing)', status: 'Running', startType: 'Automatic' },
  { name: 'TermService', displayName: 'Remote Desktop Services', status: 'Stopped', startType: 'Manual' },
  { name: 'WinRM', displayName: 'Windows Remote Management (WS-Management)', status: 'Running', startType: 'Automatic' },
  { name: 'BITS', displayName: 'Background Intelligent Transfer Service', status: 'Running', startType: 'Manual' },
  { name: 'Dhcp', displayName: 'DHCP Client', status: 'Running', startType: 'Automatic' },
  { name: 'MpsSvc', displayName: 'Windows Defender Firewall', status: 'Running', startType: 'Automatic' },
  { name: 'BFE', displayName: 'Base Filtering Engine', status: 'Running', startType: 'Automatic' },
  { name: 'Schedule', displayName: 'Task Scheduler', status: 'Running', startType: 'Automatic' },
  { name: 'VSS', displayName: 'Volume Shadow Copy', status: 'Stopped', startType: 'Manual' },
  { name: 'SysMain', displayName: 'SysMain (Superfetch)', status: 'Running', startType: 'Automatic' },
  { name: 'WSearch', displayName: 'Windows Search', status: 'Stopped', startType: 'Disabled' },
  { name: 'RemoteRegistry', displayName: 'Remote Registry', status: 'Stopped', startType: 'Disabled' },
  { name: 'PlugPlay', displayName: 'Plug and Play', status: 'Running', startType: 'Manual' },
];

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function createInitialFs(): Map<string, VirtualNode> {
  const now = new Date(Date.now() - 3600_000).toISOString();
  const earlier = new Date(Date.now() - 86400_000 * 3).toISOString();
  const map = new Map<string, VirtualNode>();

  const addDir = (p: string) => {
    const parts = p.split('\\').filter(Boolean);
    map.set(p.toLowerCase(), {
      name: parts[parts.length - 1] ?? p,
      isDir: true,
      size: 0,
      modifiedAt: earlier,
    });
  };
  const addFile = (p: string, content: string, modifiedAt = now) => {
    const parts = p.split('\\').filter(Boolean);
    const b64 = utf8ToBase64(content);
    map.set(p.toLowerCase(), {
      name: parts[parts.length - 1],
      isDir: false,
      contentBase64: b64,
      size: new TextEncoder().encode(content).length,
      modifiedAt,
    });
  };

  addDir('C:\\');
  addDir('C:\\Program Files');
  addDir('C:\\Program Files\\DirectRMM');
  addFile(
    'C:\\Program Files\\DirectRMM\\config.json',
    JSON.stringify(
      {
        port: 9443,
        agentKey: SIMULATED_AGENT_KEY,
        ddns: { enabled: true, provider: 'duckdns', duckdnsDomain: 'ws01.lab-direct' },
      },
      null,
      2
    )
  );
  addFile('C:\\Program Files\\DirectRMM\\agent.log', '[2026-12-09 11:00:02] DirectRMMAgent LocalSystem service started on :9443\n[2026-12-09 11:35:00] IP sync check OK -> 198.51.100.42\n');

  addDir('C:\\Users');
  addDir('C:\\Users\\Administrator');
  addDir('C:\\Users\\Administrator\\Documents');
  addFile('C:\\Users\\Administrator\\Documents\\maintenance-notes.txt', 'Q4 Patch Window Checklist:\r\n- Verify Windows Defender definitions\r\n- Restart Print Spooler after driver update\r\n- Confirm DuckDNS failover IP sync\r\n');
  addFile('C:\\Users\\Administrator\\Documents\\firewall-rules.ps1', 'New-NetFirewallRule -DisplayName "DirectRMM TLS" -Direction Inbound -Protocol TCP -LocalPort 9443 -Action Allow\r\n');
  addDir('C:\\Users\\Administrator\\Desktop');
  addFile('C:\\Users\\Administrator\\Desktop\\README-Admin.txt', 'DirectRMM local workstation console.\r\n');

  addDir('C:\\Windows');
  addDir('C:\\Windows\\System32');
  addDir('C:\\Windows\\System32\\drivers');
  addFile('C:\\Windows\\System32\\drivers\\hosts', '127.0.0.1 localhost\r\n::1 localhost\r\n');

  addDir('D:\\');
  addDir('D:\\Backups');
  addFile('D:\\Backups\\system-state-2026-12-01.log', 'Backup verified: 0 errors, 14.2 GB archived.\r\n', earlier);
  addFile('D:\\Backups\\iis-config-export.xml', '<configuration><system.webServer><httpCompression /></system.webServer></configuration>\r\n', earlier);

  return map;
}

// Persistent simulated agent state across reconnects within the browser session
class SimulatedEndpointHost {
  readonly salt = '9b4f21c8e7a03d6512c8b4f0a19e37d2';
  readonly agentKey = SIMULATED_AGENT_KEY;
  readonly password = SIMULATED_PASSWORD;
  readonly fingerprint = SIMULATED_FINGERPRINT;

  failedAttempts = 0;
  lockedUntilMs = 0;

  services: WindowsServiceItem[] = INITIAL_SERVICES.map((s) => ({ ...s }));
  fs: Map<string, VirtualNode> = createInitialFs();
  externalIp = '198.51.100.42';
  ipSyncCounter = 0;
  lastSync = new Date(Date.now() - 4 * 60 * 1000).toISOString();
  ddnsConfig: DdnsConfig = {
    enabled: true,
    provider: 'duckdns',
    intervalMinutes: 5,
    duckdnsDomain: 'ws01.lab-direct',
    duckdnsToken: 'dck-sim-92f4-81a0-directrmm',
    cloudflareZoneId: '',
    cloudflareApiToken: '',
    cloudflareRecordName: '',
  };
  ddnsStatus = 'Updated duckdns -> 198.51.100.42';

  // Interactive Session 1 Desktop state
  desktopState = {
    cursorX: 0.52,
    cursorY: 0.44,
    startMenuOpen: false,
    notepadFocused: true,
    notepadText:
      'DirectRMM Session 1 Interactive Console\n' +
      '----------------------------------------\n' +
      'Click inside this window and type to test\n' +
      'real-time keyboard forwarding over WebSocket.\n' +
      'Click the Windows Start icon below to toggle menu.\n\n> ',
    notepadScroll: 0,
    lastClickRipple: { x: 0, y: 0, at: 0 },
    cpuHistory: [18, 22, 19, 25, 29, 24, 21, 27, 23, 20, 26, 24, 22, 19, 23, 25],
  };

  resetBackoff() {
    this.failedAttempts = 0;
    this.lockedUntilMs = 0;
  }
}

export const simulatedHost = new SimulatedEndpointHost();

export class SimulatedSession {
  private onMessage: (msg: ServerEnvelope) => void;
  private onSilentDrop: () => void;
  private active = true;
  private authenticated = false;
  private pendingNonce = '';
  private metricsTimer: ReturnType<typeof setInterval> | null = null;
  private ipSyncTimer: ReturnType<typeof setInterval> | null = null;
  private desktopTimer: ReturnType<typeof setInterval> | null = null;
  private desktopCanvas: HTMLCanvasElement | null = null;
  private desktopQuality = 70;

  private shellKind: ShellKind = 'powershell';
  private shellCwd = 'C:\\Users\\Administrator';
  private shellLineBuffer = '';

  constructor(
    private presentedAgentKey: string,
    onMessage: (msg: ServerEnvelope) => void,
    onSilentDrop: () => void
  ) {
    this.onMessage = onMessage;
    this.onSilentDrop = onSilentDrop;
    void this.beginHandshake();
  }

  private async beginHandshake() {
    // Simulate slight TLS handshake latency
    await new Promise((r) => setTimeout(r, 180));
    if (!this.active) return;

    // 1. Silent Key-Gated Handshake (Stealth Mode)
    if (!constantTimeEqual(this.presentedAgentKey, simulatedHost.agentKey)) {
      this.active = false;
      this.onSilentDrop();
      return;
    }

    // Check exponential backoff lockout
    const now = Date.now();
    if (simulatedHost.lockedUntilMs > now) {
      const secs = Math.ceil((simulatedHost.lockedUntilMs - now) / 1000);
      this.emit({
        type: 'auth_error',
        payload: {
          message: `Too many failed attempts. Retry in ${secs} seconds.`,
          failedAttempts: simulatedHost.failedAttempts,
          retryAfterSecs: secs,
        },
      });
      this.close();
      return;
    }

    // 2. Issue 32-byte cryptographic nonce challenge
    this.pendingNonce = generateRandomHex(32);
    this.emit({
      type: 'auth_challenge',
      payload: {
        nonce: this.pendingNonce,
        salt: simulatedHost.salt,
        fingerprint: simulatedHost.fingerprint,
      },
    });
  }

  private emit(msg: ServerEnvelope) {
    if (!this.active) return;
    this.onMessage(msg);
  }

  async send(envelope: { type: string; payload?: unknown }) {
    if (!this.active) return;

    if (!this.authenticated) {
      if (envelope.type !== 'auth_response') return;
      const clientHmac = String((envelope.payload as { hmac?: string })?.hmac ?? '').toLowerCase();
      const storedSalted = await computeSaltedPasswordHash(
        simulatedHost.salt,
        simulatedHost.password
      );
      const expected = await computeChallengeHmac(storedSalted, this.pendingNonce);

      if (!constantTimeEqual(clientHmac, expected)) {
        simulatedHost.failedAttempts += 1;
        const backoffSecs = calculateBackoffSeconds(simulatedHost.failedAttempts);
        if (backoffSecs > 0) {
          simulatedHost.lockedUntilMs = Date.now() + backoffSecs * 1000;
        }
        this.emit({
          type: 'auth_error',
          payload: {
            message:
              backoffSecs > 0
                ? `Invalid password HMAC response. Exponential backoff active (${backoffSecs}s).`
                : `Invalid password HMAC response (attempt ${simulatedHost.failedAttempts}/3 before backoff).`,
            failedAttempts: simulatedHost.failedAttempts,
            retryAfterSecs: backoffSecs,
          },
        });
        this.close();
        return;
      }

      simulatedHost.resetBackoff();
      this.authenticated = true;
      this.emit({
        type: 'auth_ok',
        payload: {
          hostname: 'WORKSTATION-01',
          os: 'Windows 11 Pro 24H2 (x64)',
          fingerprint: simulatedHost.fingerprint,
          externalIp: simulatedHost.externalIp,
          ddnsState: simulatedHost.ddnsStatus,
          lastSync: simulatedHost.lastSync,
        },
      });
      this.startTelemetryLoops();
      return;
    }

    switch (envelope.type) {
      case 'services_list':
        this.emit({
          type: 'services_list',
          payload: simulatedHost.services.map((s) => ({ ...s })),
        });
        break;

      case 'service_action': {
        const { name, action } = (envelope.payload ?? {}) as { name?: string; action?: string };
        if (!name || !isValidServiceName(name)) {
          this.emit({
            type: 'error',
            payload: {
              scope: 'services',
              message: `Rejected invalid service name "${name ?? ''}": must match ^[a-zA-Z0-9._-]+$.`,
            },
          });
          return;
        }
        const svc = simulatedHost.services.find((s) => s.name === name);
        if (!svc) {
          this.emit({
            type: 'error',
            payload: { scope: 'services', message: `Service "${name}" not found.` },
          });
          return;
        }
        if (action === 'start' || action === 'restart') {
          svc.status = 'Running';
        } else if (action === 'stop') {
          svc.status = 'Stopped';
        }
        this.emit({
          type: 'services_list',
          payload: simulatedHost.services.map((s) => ({ ...s })),
        });
        break;
      }

      case 'shell_start': {
        const kind = ((envelope.payload as { kind?: ShellKind })?.kind ?? 'powershell') as ShellKind;
        this.shellKind = kind;
        this.shellLineBuffer = '';
        const banner =
          kind === 'powershell'
            ? `Windows PowerShell 5.1 (DirectRMM LocalSystem Session)\r\nType 'help', 'whoami', 'Get-Service', 'dir', 'ipconfig', or 'systeminfo'.\r\n\r\n${this.promptString()}`
            : `Microsoft Windows [Version 10.0.26100.2454]\r\n(c) Microsoft Corporation. All rights reserved.\r\n\r\n${this.promptString()}`;
        this.emit({
          type: 'shell_output',
          payload: { stream: 'stdout', data: banner },
        });
        break;
      }

      case 'shell_input': {
        const data = String((envelope.payload as { data?: string })?.data ?? '');
        this.handleShellInput(data);
        break;
      }

      case 'files_drives':
        this.emit({ type: 'files_drives', payload: ['C:\\', 'D:\\'] });
        break;

      case 'files_list': {
        const rawPath = String((envelope.payload as { path?: string })?.path ?? 'C:\\');
        this.emitDirectoryList(rawPath);
        break;
      }

      case 'files_mkdir': {
        const { parent, name } = (envelope.payload ?? {}) as { parent?: string; name?: string };
        const pRes = sanitizeWindowsPath(parent ?? '');
        if (!pRes.ok) {
          this.emit({ type: 'error', payload: { scope: 'files', message: pRes.error } });
          return;
        }
        const nRes = validateChildEntryName(name ?? '');
        if (!nRes.ok) {
          this.emit({ type: 'error', payload: { scope: 'files', message: nRes.error } });
          return;
        }
        const full = pRes.path.endsWith('\\') ? `${pRes.path}${nRes.name}` : `${pRes.path}\\${nRes.name}`;
        if (!isStrictlyInsideDirectory(pRes.path, full)) {
          this.emit({ type: 'error', payload: { scope: 'files', message: 'Path escapes parent directory.' } });
          return;
        }
        if (simulatedHost.fs.has(full.toLowerCase())) {
          this.emit({ type: 'error', payload: { scope: 'files', message: `Folder "${nRes.name}" already exists.` } });
          return;
        }
        simulatedHost.fs.set(full.toLowerCase(), {
          name: nRes.name,
          isDir: true,
          size: 0,
          modifiedAt: new Date().toISOString(),
        });
        this.emitDirectoryList(pRes.path);
        break;
      }

      case 'files_upload': {
        const { parent, name, contentBase64 } = (envelope.payload ?? {}) as {
          parent?: string;
          name?: string;
          contentBase64?: string;
        };
        const pRes = sanitizeWindowsPath(parent ?? '');
        if (!pRes.ok) {
          this.emit({ type: 'error', payload: { scope: 'files', message: pRes.error } });
          return;
        }
        const nRes = validateChildEntryName(name ?? '');
        if (!nRes.ok) {
          this.emit({ type: 'error', payload: { scope: 'files', message: nRes.error } });
          return;
        }
        const full = pRes.path.endsWith('\\') ? `${pRes.path}${nRes.name}` : `${pRes.path}\\${nRes.name}`;
        if (!isStrictlyInsideDirectory(pRes.path, full)) {
          this.emit({ type: 'error', payload: { scope: 'files', message: 'Upload target escapes parent directory.' } });
          return;
        }
        const b64 = contentBase64 ?? '';
        const byteSize = Math.floor((b64.length * 3) / 4);
        simulatedHost.fs.set(full.toLowerCase(), {
          name: nRes.name,
          isDir: false,
          contentBase64: b64,
          size: byteSize,
          modifiedAt: new Date().toISOString(),
        });
        this.emitDirectoryList(pRes.path);
        break;
      }

      case 'files_download': {
        const rawPath = String((envelope.payload as { path?: string })?.path ?? '');
        const pRes = sanitizeWindowsPath(rawPath);
        if (!pRes.ok) {
          this.emit({ type: 'error', payload: { scope: 'files', message: pRes.error } });
          return;
        }
        const node = simulatedHost.fs.get(pRes.path.toLowerCase());
        if (!node || node.isDir) {
          this.emit({ type: 'error', payload: { scope: 'files', message: 'File not found or is a directory.' } });
          return;
        }
        this.emit({
          type: 'files_download',
          payload: {
            name: node.name,
            contentBase64: node.contentBase64 ?? '',
            size: node.size,
          },
        });
        break;
      }

      case 'files_delete': {
        const { path: targetPath, parent } = (envelope.payload ?? {}) as { path?: string; parent?: string };
        const pRes = sanitizeWindowsPath(targetPath ?? '');
        if (!pRes.ok) {
          this.emit({ type: 'error', payload: { scope: 'files', message: pRes.error } });
          return;
        }
        if (/^[A-Za-z]:\\$/.test(pRes.path)) {
          this.emit({ type: 'error', payload: { scope: 'files', message: 'Cannot delete a drive root.' } });
          return;
        }
        const prefix = pRes.path.toLowerCase();
        for (const key of Array.from(simulatedHost.fs.keys())) {
          if (key === prefix || key.startsWith(`${prefix}\\`)) {
            simulatedHost.fs.delete(key);
          }
        }
        this.emitDirectoryList(parent ?? 'C:\\');
        break;
      }

      case 'ddns_get':
        this.emit({
          type: 'ddns_state',
          payload: {
            config: { ...simulatedHost.ddnsConfig },
            externalIp: simulatedHost.externalIp,
            lastSync: simulatedHost.lastSync,
            status: simulatedHost.ddnsStatus,
          },
        });
        break;

      case 'ddns_update': {
        const next = envelope.payload as DdnsConfig;
        simulatedHost.ddnsConfig = { ...next };
        simulatedHost.lastSync = new Date().toISOString();
        simulatedHost.ddnsStatus =
          next.enabled && next.provider !== 'none'
            ? `Updated ${next.provider} -> ${simulatedHost.externalIp}`
            : 'DDNS disabled (IP sync active)';
        this.emit({
          type: 'ddns_state',
          payload: {
            config: { ...simulatedHost.ddnsConfig },
            externalIp: simulatedHost.externalIp,
            lastSync: simulatedHost.lastSync,
            status: simulatedHost.ddnsStatus,
          },
        });
        this.emit({ type: 'ip_sync', externalIp: simulatedHost.externalIp });
        break;
      }

      case 'ip_sync_now': {
        // Simulate an ISP DHCP lease change on manual sync so two-way fallback IP sync is visibly demonstrable
        simulatedHost.ipSyncCounter += 1;
        const nextOctet = 42 + (simulatedHost.ipSyncCounter % 200);
        simulatedHost.externalIp = `198.51.100.${nextOctet}`;
        simulatedHost.lastSync = new Date().toISOString();
        simulatedHost.ddnsStatus =
          simulatedHost.ddnsConfig.enabled && simulatedHost.ddnsConfig.provider !== 'none'
            ? `Updated ${simulatedHost.ddnsConfig.provider} -> ${simulatedHost.externalIp}`
            : `Synced external IP ${simulatedHost.externalIp}`;

        this.emit({ type: 'ip_sync', externalIp: simulatedHost.externalIp });
        this.emit({
          type: 'ddns_state',
          payload: {
            config: { ...simulatedHost.ddnsConfig },
            externalIp: simulatedHost.externalIp,
            lastSync: simulatedHost.lastSync,
            status: simulatedHost.ddnsStatus,
          },
        });
        break;
      }

      case 'desktop_start': {
        const q = Number((envelope.payload as { quality?: number })?.quality ?? 70);
        this.desktopQuality = Math.max(30, Math.min(95, q));
        this.startDesktopStream();
        this.emit({ type: 'desktop_status', payload: { active: true } });
        break;
      }

      case 'desktop_stop':
        this.stopDesktopStream();
        this.emit({ type: 'desktop_status', payload: { active: false } });
        break;

      case 'desktop_input':
        this.handleDesktopInput(envelope.payload as DesktopInputEvent);
        break;

      case 'system_reboot':
        this.stopDesktopStream();
        this.emit({
          type: 'system_rebooting',
          payload: { message: 'shutdown.exe /r /t 2 initiated on WORKSTATION-01.' },
        });
        setTimeout(() => this.close(), 1200);
        break;
    }
  }

  private startTelemetryLoops() {
    const pushMetrics = () => {
      const cpu = Math.round((14 + Math.random() * 24) * 10) / 10;
      const ramUsed = Math.round(9800 + Math.random() * 1400);
      simulatedHost.desktopState.cpuHistory.push(cpu);
      if (simulatedHost.desktopState.cpuHistory.length > 24) {
        simulatedHost.desktopState.cpuHistory.shift();
      }
      this.emit({
        type: 'metrics',
        payload: {
          cpuPercent: cpu,
          ramUsedMb: ramUsed,
          ramTotalMb: 32768,
          timestamp: new Date().toISOString(),
        },
      });
    };

    pushMetrics();
    this.metricsTimer = setInterval(pushMetrics, 3000);
    this.ipSyncTimer = setInterval(() => {
      simulatedHost.lastSync = new Date().toISOString();
      this.emit({ type: 'ip_sync', externalIp: simulatedHost.externalIp });
    }, 5 * 60 * 1000);
  }

  private promptString(): string {
    return this.shellKind === 'powershell' ? `PS ${this.shellCwd}> ` : `${this.shellCwd}>`;
  }

  private handleShellInput(data: string) {
    for (const ch of data) {
      if (ch === '\r' || ch === '\n') {
        this.emit({ type: 'shell_output', payload: { stream: 'stdout', data: '\r\n' } });
        const cmd = this.shellLineBuffer.trim();
        this.shellLineBuffer = '';
        if (cmd) {
          const out = this.executeSimulatedCommand(cmd);
          if (out) {
            this.emit({ type: 'shell_output', payload: { stream: 'stdout', data: out } });
          }
        }
        this.emit({
          type: 'shell_output',
          payload: { stream: 'stdout', data: this.promptString() },
        });
      } else if (ch === '\x7f' || ch === '\b') {
        if (this.shellLineBuffer.length > 0) {
          this.shellLineBuffer = this.shellLineBuffer.slice(0, -1);
          this.emit({ type: 'shell_output', payload: { stream: 'stdout', data: '\b \b' } });
        }
      } else if (ch === '\x03') {
        this.shellLineBuffer = '';
        this.emit({
          type: 'shell_output',
          payload: { stream: 'stdout', data: `^C\r\n${this.promptString()}` },
        });
      } else if (ch >= ' ') {
        this.shellLineBuffer += ch;
        this.emit({ type: 'shell_output', payload: { stream: 'stdout', data: ch } });
      }
    }
  }

  private executeSimulatedCommand(raw: string): string {
    const parts = raw.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const argStr = raw.slice(parts[0].length).trim();

    switch (cmd) {
      case 'help':
        return (
          'Available simulated commands:\r\n' +
          '  whoami        Show current Windows security context\r\n' +
          '  hostname      Display machine hostname\r\n' +
          '  pwd / cd      Print or change working directory\r\n' +
          '  dir / ls      List files in current directory\r\n' +
          '  Get-Service   List Windows services and live statuses\r\n' +
          '  ipconfig      Display network adapter and external IP info\r\n' +
          '  systeminfo    Display Windows OS and hardware summary\r\n' +
          '  ver           Show Windows version\r\n' +
          '  cls / clear   Clear terminal screen\r\n\r\n'
        );
      case 'whoami':
        return 'nt authority\\system (LocalSystem Service)\r\n\r\n';
      case 'hostname':
        return 'WORKSTATION-01\r\n\r\n';
      case 'ver':
        return 'Microsoft Windows [Version 10.0.26100.2454]\r\n\r\n';
      case 'pwd':
        return `${this.shellCwd}\r\n\r\n`;
      case 'echo':
        return `${argStr}\r\n\r\n`;
      case 'cls':
      case 'clear':
        return '\x1b[2J\x1b[H';
      case 'ipconfig':
        return (
          'Windows IP Configuration\r\n\r\n' +
          'Ethernet adapter Ethernet0:\r\n' +
          '   Connection-specific DNS Suffix  . : corp.local\r\n' +
          '   IPv4 Address. . . . . . . . . . . : 192.168.1.44\r\n' +
          '   Subnet Mask . . . . . . . . . . . : 255.255.255.0\r\n' +
          '   Default Gateway . . . . . . . . . : 192.168.1.1\r\n' +
          `   Detected External IP (ipify)  . . : ${simulatedHost.externalIp}\r\n\r\n`
        );
      case 'systeminfo':
        return (
          'Host Name:                 WORKSTATION-01\r\n' +
          'OS Name:                   Microsoft Windows 11 Pro\r\n' +
          'OS Version:                10.0.26100 N/A Build 26100\r\n' +
          'System Type:               x64-based PC\r\n' +
          'Total Physical Memory:     32,768 MB\r\n' +
          'DirectRMM Agent Port:      9443 (TLS 1.3 WebSocket)\r\n\r\n'
        );
      case 'get-service': {
        const filter = argStr.toLowerCase();
        const rows = simulatedHost.services
          .filter((s) => !filter || s.name.toLowerCase().includes(filter) || s.displayName.toLowerCase().includes(filter))
          .slice(0, 14)
          .map(
            (s) =>
              `${s.status.padEnd(10)} ${s.name.padEnd(20)} ${s.displayName}`
          )
          .join('\r\n');
        return `Status     Name                 DisplayName\r\n------     ----                 -----------\r\n${rows}\r\n\r\n`;
      }
      case 'dir':
      case 'ls': {
        const entries = this.getDirectoryEntries(this.shellCwd);
        if (entries.length === 0) return 'Directory is empty.\r\n\r\n';
        const lines = entries
          .map((e) => `${e.isDir ? '<DIR>   ' : String(e.size).padStart(8)}  ${e.name}`)
          .join('\r\n');
        return ` Directory of ${this.shellCwd}\r\n\r\n${lines}\r\n\r\n`;
      }
      case 'cd': {
        if (!argStr) return `${this.shellCwd}\r\n\r\n`;
        if (argStr === '..') {
          const partsCwd = this.shellCwd.split('\\').filter(Boolean);
          if (partsCwd.length > 1) {
            partsCwd.pop();
            this.shellCwd = partsCwd.length === 1 ? `${partsCwd[0]}\\` : partsCwd.join('\\');
          }
          return '';
        }
        const candidate = /^[A-Za-z]:/.test(argStr)
          ? argStr
          : this.shellCwd.endsWith('\\')
            ? `${this.shellCwd}${argStr}`
            : `${this.shellCwd}\\${argStr}`;
        const sanitized = sanitizeWindowsPath(candidate);
        if (!sanitized.ok) return `Set-Location: ${sanitized.error}\r\n\r\n`;
        const node = simulatedHost.fs.get(sanitized.path.toLowerCase());
        if (!node || !node.isDir) {
          return `Set-Location: Cannot find path '${sanitized.path}' because it does not exist.\r\n\r\n`;
        }
        this.shellCwd = sanitized.path;
        return '';
      }
      default:
        return `'${parts[0]}' is not recognized in simulated mode. Type 'help' for supported commands.\r\n\r\n`;
    }
  }

  private getDirectoryEntries(dirPath: string): FileEntry[] {
    const dirNorm = dirPath.endsWith('\\') ? dirPath : `${dirPath}\\`;
    const prefix = dirNorm.toLowerCase();
    const out: FileEntry[] = [];

    for (const [key, node] of simulatedHost.fs.entries()) {
      if (!key.startsWith(prefix) || key === prefix.slice(0, -1)) continue;
      const remainder = key.slice(prefix.length);
      if (!remainder || remainder.includes('\\')) continue;
      out.push({
        name: node.name,
        path: `${dirNorm}${node.name}`,
        isDir: node.isDir,
        size: node.size,
        modifiedAt: node.modifiedAt,
      });
    }

    return out.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
  }

  private emitDirectoryList(rawPath: string) {
    const res = sanitizeWindowsPath(rawPath);
    if (!res.ok) {
      this.emit({ type: 'error', payload: { scope: 'files', message: res.error } });
      return;
    }
    const dirNode = simulatedHost.fs.get(res.path.toLowerCase());
    if (!dirNode || !dirNode.isDir) {
      this.emit({
        type: 'error',
        payload: { scope: 'files', message: `Directory "${res.path}" does not exist.` },
      });
      return;
    }
    this.emit({
      type: 'files_list',
      payload: {
        path: res.path,
        entries: this.getDirectoryEntries(res.path),
      },
    });
  }

  private startDesktopStream() {
    this.stopDesktopStream();
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    this.desktopCanvas = canvas;

    const renderAndEmit = () => {
      if (!this.active || !this.desktopCanvas) return;
      const frame = this.renderSimulatedWindowsDesktop(this.desktopCanvas);
      this.emit({ type: 'desktop_frame', payload: frame });
    };

    renderAndEmit();
    this.desktopTimer = setInterval(renderAndEmit, 125); // ~8 FPS smooth simulated capture
  }

  private stopDesktopStream() {
    if (this.desktopTimer) {
      clearInterval(this.desktopTimer);
      this.desktopTimer = null;
    }
    this.desktopCanvas = null;
  }

  private handleDesktopInput(ev: DesktopInputEvent) {
    const st = simulatedHost.desktopState;
    if (typeof ev.x === 'number' && typeof ev.y === 'number') {
      st.cursorX = Math.max(0, Math.min(1, ev.x));
      st.cursorY = Math.max(0, Math.min(1, ev.y));
    }

    if (ev.kind === 'mousedown') {
      st.lastClickRipple = { x: st.cursorX, y: st.cursorY, at: Date.now() };
      const px = st.cursorX * 1280;
      const py = st.cursorY * 720;

      // Start button hit box (bottom-left taskbar)
      if (px >= 14 && px <= 58 && py >= 674 && py <= 716) {
        st.startMenuOpen = !st.startMenuOpen;
      } else {
        st.startMenuOpen = false;
        // Notepad window hit box
        st.notepadFocused = px >= 72 && px <= 712 && py >= 68 && py <= 568;
      }
    } else if (ev.kind === 'wheel') {
      st.notepadScroll = Math.max(0, Math.min(10, st.notepadScroll + (ev.deltaY && ev.deltaY > 0 ? 1 : -1)));
    } else if (ev.kind === 'keydown' && st.notepadFocused && ev.key) {
      if (ev.key === 'Backspace') {
        st.notepadText = st.notepadText.slice(0, -1);
      } else if (ev.key === 'Enter') {
        st.notepadText += '\n';
      } else if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey) {
        st.notepadText += ev.key;
      }
    }

    // Push immediate frame for low-latency feedback
    if (this.desktopCanvas) {
      this.emit({
        type: 'desktop_frame',
        payload: this.renderSimulatedWindowsDesktop(this.desktopCanvas),
      });
    }
  }

  private renderSimulatedWindowsDesktop(canvas: HTMLCanvasElement): DesktopFrame {
    const ctx = canvas.getContext('2d')!;
    const w = canvas.width;
    const h = canvas.height;
    const st = simulatedHost.desktopState;

    // 1. Clean Windows 11 dark slate bloom wallpaper
    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, '#0c1729');
    bgGrad.addColorStop(0.55, '#132743');
    bgGrad.addColorStop(1, '#09111f');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle geometric desktop ribbon
    ctx.fillStyle = 'rgba(59, 130, 246, 0.14)';
    ctx.beginPath();
    ctx.ellipse(w * 0.72, h * 0.36, 420, 190, -0.25, 0, Math.PI * 2);
    ctx.fill();

    // 2. Notepad Window (left)
    const nx = 72;
    const ny = 68;
    const nw = 640;
    const nh = 500;
    ctx.fillStyle = '#141a24';
    ctx.strokeStyle = st.notepadFocused ? '#3b82f6' : '#2c3749';
    ctx.lineWidth = 2;
    ctx.fillRect(nx, ny, nw, nh);
    ctx.strokeRect(nx, ny, nw, nh);

    // Notepad Titlebar
    ctx.fillStyle = '#1b2432';
    ctx.fillRect(nx + 1, ny + 1, nw - 2, 36);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('maintenance-notes.txt — Notepad (Session 1)', nx + 16, ny + 23);

    // Window controls
    ctx.fillStyle = '#64748b';
    ctx.fillRect(nx + nw - 84, ny + 18, 10, 2);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(nx + nw - 56, ny + 13, 10, 10);
    ctx.fillStyle = '#ef4444';
    ctx.font = '600 14px sans-serif';
    ctx.fillText('×', nx + nw - 26, ny + 23);

    // Notepad text area
    ctx.fillStyle = '#0f141d';
    ctx.fillRect(nx + 2, ny + 38, nw - 4, nh - 40);
    ctx.fillStyle = '#d1fae5';
    ctx.font = '14px "JetBrains Mono", monospace';
    const lines = st.notepadText.split('\n').slice(st.notepadScroll, st.notepadScroll + 20);
    lines.forEach((line, idx) => {
      const displayLine =
        idx === lines.length - 1 && st.notepadFocused && Math.floor(Date.now() / 500) % 2 === 0
          ? `${line}_`
          : line;
      ctx.fillText(displayLine.slice(0, 68), nx + 18, ny + 68 + idx * 21);
    });

    // 3. Task Manager Performance Window (right)
    const tx = 744;
    const ty = 104;
    const tw = 472;
    const th = 392;
    ctx.fillStyle = '#141a24';
    ctx.strokeStyle = '#2c3749';
    ctx.lineWidth = 1.5;
    ctx.fillRect(tx, ty, tw, th);
    ctx.strokeRect(tx, ty, tw, th);

    ctx.fillStyle = '#1b2432';
    ctx.fillRect(tx + 1, ty + 1, tw - 2, 34);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Task Manager — CPU & DirectRMM Session 1', tx + 14, ty + 22);

    // Live CPU chart
    const gx = tx + 20;
    const gy = ty + 62;
    const gw = tw - 40;
    const gh = 160;
    ctx.fillStyle = '#0b1018';
    ctx.fillRect(gx, gy, gw, gh);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(gx, gy + (gh / 4) * i);
      ctx.lineTo(gx + gw, gy + (gh / 4) * i);
      ctx.stroke();
    }

    const hist = st.cpuHistory;
    if (hist.length > 1) {
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      hist.forEach((val, idx) => {
        const px = gx + (idx / (hist.length - 1)) * gw;
        const py = gy + gh - (Math.min(100, val) / 100) * gh;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    const latestCpu = hist[hist.length - 1] ?? 21;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px "JetBrains Mono", monospace';
    ctx.fillText(`CPU Utilization : ${latestCpu.toFixed(1)}%`, tx + 20, ty + 258);
    ctx.fillText(`Active Session  : Console Session 1 (winsta0\\default)`, tx + 20, ty + 284);
    ctx.fillText(`Agent Transport : Direct TLS WebSocket :9443`, tx + 20, ty + 310);
    ctx.fillText(`External IP     : ${simulatedHost.externalIp}`, tx + 20, ty + 336);
    ctx.fillText(`Quality Setting : JPEG ${this.desktopQuality}%`, tx + 20, ty + 362);

    // 4. Taskbar
    ctx.fillStyle = 'rgba(11, 15, 23, 0.94)';
    ctx.fillRect(0, h - 46, w, 46);
    ctx.strokeStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(0, h - 46);
    ctx.lineTo(w, h - 46);
    ctx.stroke();

    // Start button
    ctx.fillStyle = st.startMenuOpen ? '#2563eb' : '#1e293b';
    ctx.fillRect(14, h - 38, 40, 30);
    ctx.fillStyle = '#60a5fa';
    ctx.fillRect(24, h - 30, 8, 6);
    ctx.fillRect(34, h - 30, 8, 6);
    ctx.fillRect(24, h - 22, 8, 6);
    ctx.fillRect(34, h - 22, 8, 6);

    // Taskbar active pills
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(68, h - 38, 178, 30);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('maintenance-notes.txt', 82, h - 19);

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(256, h - 38, 140, 30);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('Task Manager', 274, h - 19);

    // System tray clock
    const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '12px "JetBrains Mono", monospace';
    ctx.fillText(nowStr, w - 92, h - 19);

    // Optional Start Menu Popup
    if (st.startMenuOpen) {
      ctx.fillStyle = '#111827';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.5;
      ctx.fillRect(14, h - 310, 260, 256);
      ctx.strokeRect(14, h - 310, 260, 256);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('WORKSTATION-01', 30, h - 280);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px "Plus Jakarta Sans", sans-serif';
      const menuItems = [
        'PowerShell (Admin)',
        'Services.msc',
        'Event Viewer',
        'DirectRMM Agent Status',
        'Windows Security',
      ];
      menuItems.forEach((label, idx) => {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(label, 30, h - 242 + idx * 34);
      });
    }

    // 5. Click ripple & remote cursor
    const rippleAge = Date.now() - st.lastClickRipple.at;
    if (rippleAge < 350) {
      const alpha = 1 - rippleAge / 350;
      ctx.strokeStyle = `rgba(59, 130, 246, ${alpha.toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(st.lastClickRipple.x * w, st.lastClickRipple.y * h, 6 + rippleAge * 0.05, 0, Math.PI * 2);
      ctx.stroke();
    }

    const cx = st.cursorX * w;
    const cy = st.cursorY * h;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy + 16);
    ctx.lineTo(cx + 5, cy + 12);
    ctx.lineTo(cx + 11, cy + 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const dataUrl = canvas.toDataURL('image/jpeg', this.desktopQuality / 100);
    const base64 = dataUrl.split(',')[1] ?? '';

    return {
      width: w,
      height: h,
      format: 'image/jpeg',
      dataBase64: base64,
    };
  }

  close() {
    this.active = false;
    if (this.metricsTimer) clearInterval(this.metricsTimer);
    if (this.ipSyncTimer) clearInterval(this.ipSyncTimer);
    this.stopDesktopStream();
  }
}
