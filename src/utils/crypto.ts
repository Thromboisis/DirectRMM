/**
 * Pure Web Crypto API (isomorphic Browser & Node 22+) utilities for:
 * - Salted SHA-256 password verification hash
 * - HMAC-SHA256 challenge-response authentication
 * - Cryptographic 32-char Agent Key & 32-byte nonce generation
 */

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Generates n random bytes encoded as 2*n lowercase hexadecimal characters.
 */
export function generateRandomHex(byteLength: number): string {
  const buf = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

/**
 * Generates a 32-character cryptographic Agent Key (16 random bytes as hex).
 */
export function generateAgentKey(): string {
  return generateRandomHex(16);
}

/**
 * Computes hex(SHA-256(salt + password)), matching Go agent's ComputeSaltedSHA256.
 */
export async function computeSaltedPasswordHash(salt: string, password: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(`${salt}${password}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Computes hex(HMAC-SHA256(key = saltedPasswordHash, message = nonce)).
 */
export async function computeChallengeHmac(
  saltedPasswordHash: string,
  nonce: string
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(saltedPasswordHash),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(nonce));
  return bytesToHex(new Uint8Array(sig));
}

/**
 * Constant-time string comparison for fixed-length hex digests / agent keys.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Formats a 64-char hex SHA-256 hash into colon-separated uppercase pairs.
 */
export function formatFingerprint(rawHex: string): string {
  const clean = rawHex.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  if (clean.length === 0) return '';
  const pairs: string[] = [];
  for (let i = 0; i < clean.length; i += 2) {
    pairs.push(clean.slice(i, i + 2));
  }
  return pairs.join(':');
}
