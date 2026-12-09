import type { EndpointRecord } from '../types/rmm';
import { parseAddressBookImport } from './validation';

export const ADDRESS_BOOK_STORAGE_KEY = 'directrmm.address_book.v1';

// Deterministic default simulated endpoint credentials for immediate testing in preview
export const SIMULATED_AGENT_KEY = '7f3a9c4e1b8d206f5a4c8e91d3b70f2a';
export const SIMULATED_PASSWORD = 'Admin!Direct2026';
export const SIMULATED_FINGERPRINT =
  '4E:8A:1F:92:C0:3D:77:B5:19:E4:A2:6B:08:5F:D1:4C:90:2E:63:7A:B8:11:3C:E9:54:0D:8F:22:A7:C4:61:1B';

export function getDefaultEndpoints(): EndpointRecord[] {
  return [
    {
      id: 'ep-sim-workstation-01',
      nickname: 'WORKSTATION-01 (Simulated)',
      mode: 'simulated',
      hostname: 'ws01.lab-direct.duckdns.org',
      fallbackIp: '198.51.100.42',
      port: 9443,
      agentKey: SIMULATED_AGENT_KEY,
      fingerprint: SIMULATED_FINGERPRINT,
      password: SIMULATED_PASSWORD,
      lastSyncedAt: new Date(Date.now() - 4 * 60 * 1000).toISOString(),
    },
    {
      id: 'ep-prod-dc02',
      nickname: 'FILESERVER-PROD',
      mode: 'direct',
      hostname: 'fs01.corp-edge.example.net',
      fallbackIp: '203.0.113.88',
      port: 9443,
      agentKey: 'c1d2e3f4a5b60718293a4b5c6d7e8f90',
      fingerprint:
        'A9:14:7B:55:21:E0:9C:33:8F:42:6A:D1:0E:78:B4:5C:29:F1:83:6D:4A:07:E5:91:3B:C2:68:10:D4:7E:5F:9A',
      password: '',
    },
  ];
}

export function loadAddressBook(storage?: Pick<Storage, 'getItem'>): EndpointRecord[] {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!store) return getDefaultEndpoints();

  try {
    const raw = store.getItem(ADDRESS_BOOK_STORAGE_KEY);
    if (!raw) return getDefaultEndpoints();
    const res = parseAddressBookImport(raw);
    if (res.ok && res.endpoints.length > 0) {
      return res.endpoints;
    }
  } catch {
    // Fall back to defaults on storage read errors
  }
  return getDefaultEndpoints();
}

export function saveAddressBook(
  endpoints: EndpointRecord[],
  storage?: Pick<Storage, 'setItem'>
): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
  if (!store) return;
  try {
    store.setItem(ADDRESS_BOOK_STORAGE_KEY, JSON.stringify(endpoints));
  } catch {
    // Ignore quota errors
  }
}

export function serializeAddressBookBackup(endpoints: EndpointRecord[]): string {
  return JSON.stringify(
    {
      schema: 'directrmm.address_book.v1',
      exportedAt: new Date().toISOString(),
      endpoints,
    },
    null,
    2
  );
}

/**
 * Pure helper to update an endpoint's saved Last-Known Fallback IP upon receiving
 * an {"type": "ip_sync", "externalIp": "..."} push from the agent.
 */
export function applyIpSyncToEndpoints(
  endpoints: EndpointRecord[],
  endpointId: string,
  externalIp: string,
  syncedAtIso: string
): EndpointRecord[] {
  return endpoints.map((ep) =>
    ep.id === endpointId
      ? {
          ...ep,
          fallbackIp: externalIp,
          lastSyncedAt: syncedAtIso,
        }
      : ep
  );
}
