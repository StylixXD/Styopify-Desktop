import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPathConfined,
  isPrivateOrLoopbackHost,
  validateSafeExternalUrl,
  stripSecretsDeep,
  auditModulePermissions,
} from './securityLogic';

test('path confinement blocks directory traversal and sibling prefix bypasses', () => {
  assert.equal(isPathConfined('/app/library', '/app/library/song.flac'), true);
  assert.equal(isPathConfined('/app/library', '/app/library-evil/song.flac'), false);
  assert.equal(isPathConfined('/app/library', '/etc/passwd'), false);
});

test('SSRF validation blocks loopback, metadata, private IPs, and unlisted hosts', () => {
  assert.equal(isPrivateOrLoopbackHost('127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackHost('169.254.169.254'), true);
  assert.equal(isPrivateOrLoopbackHost('192.168.1.40'), true);
  assert.equal(isPrivateOrLoopbackHost('10.0.0.5'), true);
  assert.equal(isPrivateOrLoopbackHost('localhost'), true);
  assert.equal(isPrivateOrLoopbackHost('lrclib.net'), false);

  assert.equal(validateSafeExternalUrl('https://lrclib.net/api/search?q=test', ['lrclib.net']).ok, true);
  assert.equal(validateSafeExternalUrl('http://127.0.0.1:3000/api/settings', ['lrclib.net']).ok, false);
  assert.equal(validateSafeExternalUrl('file:///etc/passwd', ['lrclib.net']).ok, false);
  assert.equal(validateSafeExternalUrl('https://evil.example.com/steal', ['lrclib.net']).ok, false);
});

test('backup secret stripping removes tokens, cookies, and passwords deeply', () => {
  const payload = {
    theme: 'dark',
    integrations: {
      lastfm: { username: 'listener', api_key: 'SECRET_123', sessionToken: 'TOK_ABC' },
      discord: { enabled: true, cookie: 'PRIVATE' },
    },
    password: 'hidden',
  };
  const clean = stripSecretsDeep(payload) as Record<string, unknown>;
  assert.equal(clean.theme, 'dark');
  assert.equal('password' in clean, false);
  const integrations = clean.integrations as Record<string, Record<string, unknown>>;
  assert.equal(integrations.lastfm.username, 'listener');
  assert.equal('api_key' in integrations.lastfm, false);
  assert.equal('sessionToken' in integrations.lastfm, false);
  assert.equal('cookie' in integrations.discord, false);
});

test('module sandbox rejects filesystem, token, and shell capabilities', () => {
  const okAudit = auditModulePermissions(['ui.visualizer', 'audio.read_fft']);
  assert.equal(okAudit.safe, true);
  assert.equal(okAudit.allowed.length, 2);

  const badAudit = auditModulePermissions(['ui.visualizer', 'filesystem.arbitrary', 'accounts.tokens', 'os.shell']);
  assert.equal(badAudit.safe, false);
  assert.deepEqual(badAudit.rejected, ['filesystem.arbitrary', 'accounts.tokens', 'os.shell']);
});
