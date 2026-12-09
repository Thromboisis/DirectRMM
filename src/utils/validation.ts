import type { EndpointRecord } from '../types/rmm';

/**
 * Strict Windows service name regex required by specification.
 */
export const SERVICE_NAME_REGEX = /^[a-zA-Z0-9._-]+$/;

export function isValidServiceName(name: string): boolean {
  return typeof name === 'string' && name.length > 0 && SERVICE_NAME_REGEX.test(name);
}

const WINDOWS_DRIVE_RE = /^[A-Za-z]:\\/;
const INVALID_CHILD_CHARS_RE = /[<>:"/\\|?*\x00-\x1f]/;

/**
 * Strictly validates and normalizes a Windows filesystem path.
 * Blocks path traversal ('..'), UNC paths ('\\server\share'), null bytes,
 * and NTFS Alternate Data Streams (':stream').
 */
export function sanitizeWindowsPath(raw: string): { ok: true; path: string } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'string') {
    return { ok: false, error: 'Path cannot be empty.' };
  }
  if (raw.includes('\0')) {
    return { ok: false, error: 'Path contains null byte.' };
  }
  if (raw.startsWith('\\\\') || raw.startsWith('//')) {
    return { ok: false, error: 'UNC network paths are blocked.' };
  }

  let normalized = raw.trim().replace(/\//g, '\\');
  const rawSegments = normalized.split('\\');
  for (const seg of rawSegments) {
    if (seg === '..') {
      return { ok: false, error: "Path traversal ('..') is blocked." };
    }
  }

  if (/^[A-Za-z]:$/.test(normalized)) {
    normalized += '\\';
  }
  if (!WINDOWS_DRIVE_RE.test(normalized)) {
    return { ok: false, error: 'Path must begin with a valid Windows drive letter (e.g. C:\\).' };
  }

  // Block NTFS alternate data streams (colons after index 1)
  if (normalized.slice(2).includes(':')) {
    return { ok: false, error: 'NTFS alternate data streams are blocked.' };
  }

  const drive = normalized.slice(0, 2).toUpperCase();
  const restSegments = normalized
    .slice(2)
    .split('\\')
    .filter((s) => s.length > 0 && s !== '.');

  for (const seg of restSegments) {
    if (INVALID_CHILD_CHARS_RE.test(seg)) {
      return { ok: false, error: `Disallowed characters in path segment "${seg}".` };
    }
  }

  const cleaned = restSegments.length === 0 ? `${drive}\\` : `${drive}\\${restSegments.join('\\')}`;
  return { ok: true, path: cleaned };
}

/**
 * Validates a single child file or folder name before mkdir/upload.
 */
export function validateChildEntryName(name: string): { ok: true; name: string } | { ok: false; error: string } {
  const trimmed = name.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    return { ok: false, error: 'Name cannot be empty, "." or "..".' };
  }
  if (trimmed.includes('..')) {
    return { ok: false, error: 'Path traversal sequences are blocked.' };
  }
  if (INVALID_CHILD_CHARS_RE.test(trimmed)) {
    return { ok: false, error: 'Name contains characters invalid on Windows (\\ / : * ? " < > |).' };
  }
  return { ok: true, name: trimmed };
}

/**
 * Checks that childPath remains strictly inside parentDir (case-insensitive Windows semantics).
 */
export function isStrictlyInsideDirectory(parentDir: string, childPath: string): boolean {
  const p = sanitizeWindowsPath(parentDir);
  const c = sanitizeWindowsPath(childPath);
  if (!p.ok || !c.ok) return false;

  const pNorm = (p.path.endsWith('\\') ? p.path : `${p.path}\\`).toLowerCase();
  const cNorm = c.path.toLowerCase();
  return cNorm.startsWith(pNorm) && cNorm !== pNorm.slice(0, -1);
}

/**
 * Exponential backoff calculation after 3 failed authentication attempts.
 * Attempt 1-2: 0s, Attempt 3: 2s, Attempt 4: 4s, Attempt 5: 8s, ..., capped at 300s.
 */
export function calculateBackoffSeconds(failedAttempts: number): number {
  if (failedAttempts < 3) return 0;
  return Math.min(300, Math.pow(2, failedAttempts - 2));
}

export function validatePort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function isValidIpv4OrHost(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 253) return false;
  return /^[a-zA-Z0-9.-]+$/.test(trimmed);
}

/**
 * Validates and sanitizes an imported Address Book JSON payload.
 */
export function parseAddressBookImport(rawJson: string): { ok: true; endpoints: EndpointRecord[] } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in backup file.' };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { endpoints?: unknown }).endpoints)
      ? (parsed as { endpoints: unknown[] }).endpoints
      : null;

  if (!list) {
    return { ok: false, error: 'Backup must be a JSON array or object with an "endpoints" array.' };
  }

  const validated: EndpointRecord[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i] as Partial<EndpointRecord> | null;
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Entry #${i + 1} is not a valid object.` };
    }
    const nickname = typeof item.nickname === 'string' ? item.nickname.trim() : '';
    const hostname = typeof item.hostname === 'string' ? item.hostname.trim() : '';
    const fallbackIp = typeof item.fallbackIp === 'string' ? item.fallbackIp.trim() : '';
    const port = typeof item.port === 'number' ? item.port : 9443;
    const agentKey = typeof item.agentKey === 'string' ? item.agentKey.trim() : '';
    const fingerprint = typeof item.fingerprint === 'string' ? item.fingerprint.trim() : '';
    const password = typeof item.password === 'string' ? item.password : '';
    const mode = item.mode === 'simulated' ? 'simulated' : 'direct';

    if (!nickname) {
      return { ok: false, error: `Entry #${i + 1} is missing a nickname.` };
    }
    if (!hostname && !fallbackIp) {
      return { ok: false, error: `Entry "${nickname}" requires a Hostname/DDNS or Fallback IP.` };
    }
    if (!validatePort(port)) {
      return { ok: false, error: `Entry "${nickname}" has an invalid port (${port}).` };
    }

    validated.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `ep-${Date.now()}-${i}`,
      nickname,
      mode,
      hostname,
      fallbackIp,
      port,
      agentKey,
      fingerprint,
      password,
      lastSyncedAt: typeof item.lastSyncedAt === 'string' ? item.lastSyncedAt : undefined,
    });
  }

  return { ok: true, endpoints: validated };
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val < 10 && idx > 0 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
}
