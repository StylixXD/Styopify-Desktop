import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  compareSemver,
  detectPackageFormat,
  extractChangelogSection,
  isNewerVersion,
  sanitizeReleaseNotes,
  sanitizeSafeReleaseUrl,
  shouldShowUpdateNotification,
} from './updaterLogic';
import { createUpdaterController, type AutoUpdaterLike } from '../../electron/updaterRuntime';

class MockAutoUpdater extends EventEmitter implements AutoUpdaterLike {
  autoDownload = true;
  autoInstallOnAppQuit = true;
  allowDowngrade = true;
  checkCalls = 0;
  downloadCalls = 0;
  installCalls = 0;

  async checkForUpdates() {
    this.checkCalls += 1;
    this.emit('checking-for-update');
    this.emit('update-available', {
      version: '1.3.0',
      releaseDate: '2026-12-10T10:00:00Z',
      releaseNotes: '<p>Faster stream resolution &amp; <b>Discord Studio v2</b>.</p><script>alert(1)</script>',
    });
    return null;
  }

  async downloadUpdate() {
    this.downloadCalls += 1;
    this.emit('download-progress', {
      percent: 55.4,
      bytesPerSecond: 1024 * 512,
      transferred: 1024 * 512,
      total: 1024 * 1024,
    });
    this.emit('update-downloaded', { version: '1.3.0' });
    return null;
  }

  quitAndInstall() {
    this.installCalls += 1;
  }
}

test('semver parser and comparator handle tags and prereleases accurately', () => {
  assert.equal(compareSemver('v1.3.0', '1.2.1'), 1);
  assert.equal(compareSemver('1.3.0-beta.1', '1.3.0'), -1);
  assert.equal(compareSemver('1.3.0-beta.2', '1.3.0-beta.1'), 1);
  assert.equal(isNewerVersion('1.3.0', '1.2.1'), true);
  assert.equal(isNewerVersion('1.2.1', '1.2.1'), false);
  assert.equal(isNewerVersion('1.2.0', '1.2.1'), false);
});

test('detectPackageFormat restricts auto-update strictly to packaged NSIS & AppImage builds', () => {
  const dev = detectPackageFormat({ isPackaged: false, platform: 'win32' });
  assert.equal(dev.packageFormat, 'dev');
  assert.equal(dev.supportsAutoUpdate, false);

  const nsis = detectPackageFormat({
    isPackaged: true,
    platform: 'win32',
    exePath: 'C:\\Program Files\\Styopify\\Styopify.exe',
    hasWindowsUninstaller: true,
  });
  assert.equal(nsis.packageFormat, 'nsis');
  assert.equal(nsis.supportsAutoUpdate, true);

  const zipPortable = detectPackageFormat({
    isPackaged: true,
    platform: 'win32',
    exePath: 'D:\\Portable\\Styopify\\Styopify.exe',
    hasWindowsUninstaller: false,
  });
  assert.equal(zipPortable.packageFormat, 'zip');
  assert.equal(zipPortable.supportsAutoUpdate, false);

  const appImage = detectPackageFormat({
    isPackaged: true,
    platform: 'linux',
    env: { APPIMAGE: '/home/user/Applications/Styopify.AppImage' },
  });
  assert.equal(appImage.packageFormat, 'appimage');
  assert.equal(appImage.supportsAutoUpdate, true);

  const debPkg = detectPackageFormat({
    isPackaged: true,
    platform: 'linux',
    exePath: '/opt/Styopify/styopify',
    hasDebSystemMarker: true,
  });
  assert.equal(debPkg.packageFormat, 'deb');
  assert.equal(debPkg.supportsAutoUpdate, false);

  const rpmPkg = detectPackageFormat({
    isPackaged: true,
    platform: 'linux',
    exePath: '/opt/Styopify/styopify',
    hasDebSystemMarker: false,
    hasRpmSystemMarker: true,
  });
  assert.equal(rpmPkg.packageFormat, 'rpm');
  assert.equal(rpmPkg.supportsAutoUpdate, false);
});

test('sanitizeReleaseNotes strips scripts/HTML and extractChangelogSection extracts matching release body', () => {
  const clean = sanitizeReleaseNotes('<h2>Fixes</h2><ul><li>403 retry cap</li></ul><script>evil()</script>');
  assert.equal(clean.includes('<script>'), false);
  assert.equal(clean.includes('evil()'), false);
  assert.ok(clean.includes('- 403 retry cap'));

  const changelog = '# Changelog\n\n## [1.3.0] - 2026-12-10\n- New UI\n\n## [1.2.1] - 2026-12-03\n- Older\n';
  const section = extractChangelogSection(changelog, 'v1.3.0');
  assert.ok(section.includes('## [1.3.0]'));
  assert.ok(section.includes('- New UI'));
  assert.equal(section.includes('1.2.1'), false);

  assert.equal(sanitizeSafeReleaseUrl('javascript:alert(1)'), 'https://github.com/StylixXD/Styopify-Desktop/releases');
  assert.equal(
    sanitizeSafeReleaseUrl('https://github.com/StylixXD/Styopify-Desktop/releases/tag/v1.3.0'),
    'https://github.com/StylixXD/Styopify-Desktop/releases/tag/v1.3.0'
  );
});

test('createUpdaterController enforces user consent (autoDownload=false, autoInstallOnAppQuit=false) and install flow', async () => {
  const mock = new MockAutoUpdater();
  let beforeInstallCalled = false;
  const ctrl = createUpdaterController({
    currentVersion: '1.2.1',
    isPackaged: true,
    platform: 'win32',
    exePath: 'C:\\Program Files\\Styopify\\Styopify.exe',
    hasWindowsUninstaller: true,
    autoUpdater: mock,
    onBeforeInstall: () => {
      beforeInstallCalled = true;
    },
  });

  assert.equal(mock.autoDownload, false);
  assert.equal(mock.autoInstallOnAppQuit, false);

  const avail = await ctrl.checkForUpdates({ manual: true });
  assert.equal(avail.phase, 'available');
  assert.equal(avail.availableVersion, '1.3.0');
  assert.equal(avail.releaseNotes.includes('<script>'), false);
  assert.equal(mock.downloadCalls, 0);

  // Banner hides cleanly when user clicks Later on that exact version
  assert.equal(shouldShowUpdateNotification(avail, ''), true);
  assert.equal(shouldShowUpdateNotification(avail, '1.3.0'), false);

  const deniedEarlyInstall = ctrl.quitAndInstall();
  assert.equal(deniedEarlyInstall.ok, false);
  assert.equal(mock.installCalls, 0);

  const downloaded = await ctrl.downloadUpdate();
  assert.equal(downloaded.phase, 'downloaded');
  assert.equal(mock.downloadCalls, 1);
  assert.equal(downloaded.downloadProgress, 100);

  const installed = ctrl.quitAndInstall();
  assert.equal(installed.ok, true);
  assert.equal(beforeInstallCalled, true);
  assert.equal(mock.installCalls, 1);

  ctrl.dispose();
});

test('createUpdaterController uses safe GitHub Releases manual flow for Linux .deb/.tar.gz packages', async () => {
  const mock = new MockAutoUpdater();
  const opened: string[] = [];
  const ctrl = createUpdaterController({
    currentVersion: '1.2.1',
    isPackaged: true,
    platform: 'linux',
    exePath: '/opt/Styopify/styopify',
    hasDebSystemMarker: true,
    autoUpdater: mock,
    openExternal: (url) => {
      opened.push(url);
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v1.4.0',
          name: 'Styopify 1.4.0',
          body: '- Manual package release',
          html_url: 'https://github.com/StylixXD/Styopify-Desktop/releases/tag/v1.4.0',
          published_at: '2026-12-15T12:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });

  const res = await ctrl.checkForUpdates({ manual: true });
  assert.equal(res.phase, 'manual-available');
  assert.equal(res.supportsAutoUpdate, false);
  assert.equal(res.availableVersion, '1.4.0');
  assert.equal(mock.checkCalls, 0);

  // Clicking download opens the verified GitHub release page rather than crashing autoUpdater
  await ctrl.downloadUpdate();
  assert.equal(opened[0], 'https://github.com/StylixXD/Styopify-Desktop/releases/tag/v1.4.0');
  assert.equal(ctrl.quitAndInstall().ok, false);

  ctrl.dispose();
});

test('createUpdaterController falls back cleanly to GitHub Releases API when latest.yml returns HTTP 404', async () => {
  class MissingYmlUpdater extends EventEmitter implements AutoUpdaterLike {
    autoDownload = true;
    autoInstallOnAppQuit = true;
    allowDowngrade = true;
    async checkForUpdates() {
      const err = new Error(
        'Cannot find latest.yml in the latest release artifacts (https://github.com/StylixXD/Styopify-Desktop/releases/download/v1.2.1/latest.yml): HttpError: 404'
      );
      this.emit('error', err);
      throw err;
    }
    async downloadUpdate() {
      return null;
    }
    quitAndInstall() {}
  }

  const ctrl = createUpdaterController({
    currentVersion: '1.2.1',
    isPackaged: true,
    platform: 'win32',
    exePath: 'C:\\Program Files\\Styopify\\Styopify.exe',
    hasWindowsUninstaller: true,
    autoUpdater: new MissingYmlUpdater(),
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v1.2.1',
          name: 'Styopify v1.2.1',
          body: '- Release notes',
          html_url: 'https://github.com/StylixXD/Styopify-Desktop/releases/tag/v1.2.1',
          published_at: '2026-12-03T12:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });

  const result = await ctrl.checkForUpdates({ manual: true });
  assert.equal(result.phase, 'up-to-date');
  assert.equal(result.errorMessage, null);
  assert.equal(result.availableVersion, null);

  ctrl.dispose();
});
