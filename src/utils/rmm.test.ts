import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSaltedPasswordHash,
  computeChallengeHmac,
  constantTimeEqual,
  formatFingerprint,
  generateAgentKey,
} from './crypto';
import {
  isValidServiceName,
  sanitizeWindowsPath,
  validateChildEntryName,
  isStrictlyInsideDirectory,
  calculateBackoffSeconds,
  parseAddressBookImport,
} from './validation';
import {
  applyIpSyncToEndpoints,
  getDefaultEndpoints,
  serializeAddressBookBackup,
} from './storage';

test('HMAC-SHA256 challenge-response matches valid password and rejects wrong password/nonce', async () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const password = 'Admin!Direct2026';
  const nonce = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

  const storedSaltedHash = await computeSaltedPasswordHash(salt, password);
  const clientHmac = await computeChallengeHmac(storedSaltedHash, nonce);
  const serverExpectedHmac = await computeChallengeHmac(storedSaltedHash, nonce);

  assert.equal(constantTimeEqual(clientHmac, serverExpectedHmac), true);

  const wrongPasswordHash = await computeSaltedPasswordHash(salt, 'WrongPassword!');
  const wrongHmac = await computeChallengeHmac(wrongPasswordHash, nonce);
  assert.equal(constantTimeEqual(wrongHmac, serverExpectedHmac), false);

  const replayedHmac = await computeChallengeHmac(storedSaltedHash, 'different-nonce');
  assert.equal(constantTimeEqual(replayedHmac, serverExpectedHmac), false);
});

test('generateAgentKey produces 32 lowercase hex characters and formatFingerprint formats pairs', () => {
  const key = generateAgentKey();
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal(formatFingerprint('a1b2c3d4'), 'A1:B2:C3:D4');
});

test('exponential backoff enforces delay only after 3rd failed attempt and caps at 300s', () => {
  assert.equal(calculateBackoffSeconds(0), 0);
  assert.equal(calculateBackoffSeconds(1), 0);
  assert.equal(calculateBackoffSeconds(2), 0);
  assert.equal(calculateBackoffSeconds(3), 2);
  assert.equal(calculateBackoffSeconds(4), 4);
  assert.equal(calculateBackoffSeconds(5), 8);
  assert.equal(calculateBackoffSeconds(6), 16);
  assert.equal(calculateBackoffSeconds(12), 300);
});

test('Windows service name validation strictly enforces ^[a-zA-Z0-9._-]+$', () => {
  assert.equal(isValidServiceName('Spooler'), true);
  assert.equal(isValidServiceName('DirectRMM.Agent_v1-prod'), true);
  assert.equal(isValidServiceName('wuauserv'), true);

  assert.equal(isValidServiceName('Spooler; calc.exe'), false);
  assert.equal(isValidServiceName('Spooler | Out-File'), false);
  assert.equal(isValidServiceName('$(whoami)'), false);
  assert.equal(isValidServiceName(''), false);
  assert.equal(isValidServiceName('my service'), false);
});

test('Windows path sanitization blocks traversal, UNC paths, ADS streams, and null bytes', () => {
  const ok1 = sanitizeWindowsPath('c:/Users/Admin/Documents');
  assert.equal(ok1.ok, true);
  if (ok1.ok) assert.equal(ok1.path, 'C:\\Users\\Admin\\Documents');

  const ok2 = sanitizeWindowsPath('D:');
  assert.equal(ok2.ok, true);
  if (ok2.ok) assert.equal(ok2.path, 'D:\\');

  assert.equal(sanitizeWindowsPath('C:\\Users\\..\\Windows\\System32').ok, false);
  assert.equal(sanitizeWindowsPath('\\\\192.168.1.10\\C$').ok, false);
  assert.equal(sanitizeWindowsPath('C:\\temp\\file.txt:hiddenstream').ok, false);
  assert.equal(sanitizeWindowsPath('C:\\temp\\a\0b').ok, false);
  assert.equal(sanitizeWindowsPath('/etc/passwd').ok, false);

  assert.equal(validateChildEntryName('Logs_2026').ok, true);
  assert.equal(validateChildEntryName('..\\evil').ok, false);
  assert.equal(validateChildEntryName('foo/bar').ok, false);

  assert.equal(isStrictlyInsideDirectory('C:\\Users\\Admin', 'C:\\Users\\Admin\\Notes.txt'), true);
  assert.equal(isStrictlyInsideDirectory('C:\\Users\\Admin', 'C:\\Users\\Admin'), false);
  assert.equal(isStrictlyInsideDirectory('C:\\Users\\Admin', 'C:\\Users\\Administrator\\x'), false);
});

test('Address Book backup export/import round-trips and IP sync updates fallback IP', () => {
  const defaults = getDefaultEndpoints();
  const backupJson = serializeAddressBookBackup(defaults);
  const imported = parseAddressBookImport(backupJson);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.equal(imported.endpoints.length, defaults.length);
    assert.equal(imported.endpoints[0].nickname, defaults[0].nickname);
  }

  const badImport = parseAddressBookImport('{"endpoints": [{"nickname": "NoHost", "port": 9443}]}');
  assert.equal(badImport.ok, false);

  const syncedAt = '2026-12-09T19:45:00.000Z';
  const updated = applyIpSyncToEndpoints(defaults, defaults[0].id, '198.51.100.99', syncedAt);
  assert.equal(updated[0].fallbackIp, '198.51.100.99');
  assert.equal(updated[0].lastSyncedAt, syncedAt);
  assert.equal(updated[1].fallbackIp, defaults[1].fallbackIp);
});
