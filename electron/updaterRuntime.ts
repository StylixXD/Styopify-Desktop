import fs from 'node:fs';
import path from 'node:path';
import updaterPkg from 'electron-updater';
import {
  createInitialUpdaterState,
  GITHUB_LATEST_RELEASE_API,
  GITHUB_RELEASES_URL,
  detectPackageFormat,
  isNewerVersion,
  sanitizeReleaseNotes,
  sanitizeSafeReleaseUrl,
} from '../src/core/updaterLogic';
import type { AutoUpdateState } from '../src/core/types';

export interface AutoUpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowDowngrade: boolean;
  on: (event: string, listener: (...args: any[]) => void) => unknown;
  removeAllListeners?: (event?: string) => unknown;
  checkForUpdates: () => Promise<unknown>;
  downloadUpdate: () => Promise<unknown>;
  quitAndInstall: (isSilent?: boolean, isForceRunAfter?: boolean) => void;
}

export interface UpdaterControllerDeps {
  currentVersion: string;
  isPackaged: boolean;
  platform: NodeJS.Platform;
  exePath: string;
  env?: Record<string, string | undefined>;
  autoCheckEnabled?: boolean;
  hasWindowsUninstaller?: boolean;
  hasDebSystemMarker?: boolean;
  hasRpmSystemMarker?: boolean;
  autoUpdater?: AutoUpdaterLike;
  fetchImpl?: typeof fetch;
  onStateChange?: (state: AutoUpdateState) => void;
  onBeforeInstall?: () => void;
  openExternal?: (url: string) => Promise<void> | void;
  log?: (message: string) => void;
}

export interface UpdaterController {
  getState: () => AutoUpdateState;
  checkForUpdates: (options?: { manual?: boolean }) => Promise<AutoUpdateState>;
  downloadUpdate: () => Promise<AutoUpdateState>;
  quitAndInstall: () => { ok: boolean; error?: string };
  openReleasesPage: (candidateUrl?: string) => Promise<boolean>;
  setAutoCheckEnabled: (enabled: boolean) => void;
  scheduleStartupCheck: (delayMs?: number) => void;
  dispose: () => void;
}

export function detectRuntimePackageCapability(params: {
  isPackaged: boolean;
  platform: NodeJS.Platform;
  exePath: string;
  env?: Record<string, string | undefined>;
  hasWindowsUninstaller?: boolean;
  hasDebSystemMarker?: boolean;
  hasRpmSystemMarker?: boolean;
}) {
  let hasWindowsUninstaller = params.hasWindowsUninstaller;
  if (hasWindowsUninstaller === undefined && params.platform === 'win32' && params.isPackaged && params.exePath) {
    const exeDir = path.dirname(params.exePath);
    const uninstallCandidates = [
      path.join(exeDir, 'Uninstall Styopify.exe'),
      path.join(exeDir, 'uninstall.exe'),
    ];
    hasWindowsUninstaller = uninstallCandidates.some((p) => fs.existsSync(p));
  }

  let hasDeb = params.hasDebSystemMarker;
  let hasRpm = params.hasRpmSystemMarker;
  if (params.platform === 'linux' && params.isPackaged) {
    if (hasDeb === undefined) hasDeb = fs.existsSync('/etc/debian_version');
    if (hasRpm === undefined) hasRpm = fs.existsSync('/etc/redhat-release') || fs.existsSync('/etc/fedora-release');
  }

  return detectPackageFormat({
    isPackaged: params.isPackaged,
    platform: params.platform,
    exePath: params.exePath,
    env: params.env,
    hasWindowsUninstaller,
    hasDebSystemMarker: hasDeb,
    hasRpmSystemMarker: hasRpm,
  });
}

export function createUpdaterController(deps: UpdaterControllerDeps): UpdaterController {
  const capability = detectRuntimePackageCapability({
    isPackaged: deps.isPackaged,
    platform: deps.platform,
    exePath: deps.exePath,
    env: deps.env,
    hasWindowsUninstaller: deps.hasWindowsUninstaller,
    hasDebSystemMarker: deps.hasDebSystemMarker,
    hasRpmSystemMarker: deps.hasRpmSystemMarker,
  });

  let autoCheckEnabled = deps.autoCheckEnabled !== false;
  let startupTimer: ReturnType<typeof setTimeout> | null = null;
  let checkInFlight: Promise<AutoUpdateState> | null = null;

  let state: AutoUpdateState = createInitialUpdaterState({
    currentVersion: deps.currentVersion,
    packageFormat: capability.packageFormat,
    supportsAutoUpdate: capability.supportsAutoUpdate,
    reason: capability.reason,
  });

  const emit = (patch: Partial<AutoUpdateState>) => {
    state = { ...state, ...patch };
    deps.onStateChange?.(state);
    return state;
  };

  const nativeUpdater: AutoUpdaterLike | null =
    deps.isPackaged && capability.supportsAutoUpdate
      ? deps.autoUpdater || (updaterPkg.autoUpdater as unknown as AutoUpdaterLike)
      : null;

  if (nativeUpdater) {
    nativeUpdater.autoDownload = false;
    nativeUpdater.autoInstallOnAppQuit = false;
    nativeUpdater.allowDowngrade = false;

    nativeUpdater.on('checking-for-update', () => {
      emit({
        phase: 'checking',
        statusMessage: 'Checking GitHub Releases for updates...',
        errorMessage: null,
      });
    });

    nativeUpdater.on('update-available', (info: Record<string, unknown>) => {
      const version = String(info?.version || '').replace(/^v/i, '') || null;
      const notes = sanitizeReleaseNotes(info?.releaseNotes);
      const releaseUrl = version
        ? `${GITHUB_RELEASES_URL}/tag/v${encodeURIComponent(version)}`
        : GITHUB_RELEASES_URL;
      emit({
        phase: 'available',
        availableVersion: version,
        releaseDate: typeof info?.releaseDate === 'string' ? info.releaseDate : null,
        releaseName: typeof info?.releaseName === 'string' ? info.releaseName : version ? `v${version}` : null,
        releaseNotes: notes,
        releaseUrl: sanitizeSafeReleaseUrl(releaseUrl),
        downloadProgress: 0,
        statusMessage: version ? `Styopify v${version} is available.` : 'An update is available.',
        lastCheckedAt: new Date().toISOString(),
        errorMessage: null,
      });
    });

    nativeUpdater.on('update-not-available', (info?: Record<string, unknown>) => {
      const ver = String(info?.version || deps.currentVersion).replace(/^v/i, '');
      emit({
        phase: 'up-to-date',
        availableVersion: null,
        downloadProgress: 0,
        statusMessage: `You are running the latest version (v${ver}).`,
        lastCheckedAt: new Date().toISOString(),
        errorMessage: null,
      });
    });

    nativeUpdater.on('download-progress', (prog: Record<string, unknown>) => {
      const percent = Math.max(0, Math.min(100, Number(prog?.percent || 0)));
      emit({
        phase: 'downloading',
        downloadProgress: Number(percent.toFixed(1)),
        bytesPerSecond: Number(prog?.bytesPerSecond || 0),
        transferredBytes: Number(prog?.transferred || 0),
        totalBytes: Number(prog?.total || 0),
        statusMessage: state.availableVersion
          ? `Downloading v${state.availableVersion} (${Math.round(percent)}%)...`
          : `Downloading update (${Math.round(percent)}%)...`,
        errorMessage: null,
      });
    });

    nativeUpdater.on('update-downloaded', (info: Record<string, unknown>) => {
      const version = String(info?.version || state.availableVersion || '').replace(/^v/i, '') || null;
      emit({
        phase: 'downloaded',
        availableVersion: version,
        downloadProgress: 100,
        statusMessage: version
          ? `Update v${version} ready. Restart Styopify to install.`
          : 'Update ready. Restart Styopify to install.',
        errorMessage: null,
      });
    });

    nativeUpdater.on('error', (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err || 'Update check failed');
      const isMissingMetadata =
        /cannot find latest[^/\s]*\.yml|http(?:error)?:?\s*404|status\s*404|404\s+"method:\s*get/i.test(
          msg
        );
      if (isMissingMetadata && state.phase !== 'downloaded') {
        deps.log?.(`Auto-updater metadata absent on release; falling back to GitHub Releases API: ${msg}`);
        if (!checkInFlight) {
          void checkManualGitHubRelease();
        }
        return;
      }
      deps.log?.(`Auto-updater error: ${msg}`);
      emit({
        phase: 'error',
        statusMessage: 'Could not complete update check.',
        errorMessage: msg.slice(0, 260),
        lastCheckedAt: new Date().toISOString(),
      });
    });
  }

  const checkManualGitHubRelease = async (): Promise<AutoUpdateState> => {
    const fetchFn = deps.fetchImpl || globalThis.fetch;
    emit({
      phase: 'checking',
      statusMessage: 'Checking GitHub Releases...',
      errorMessage: null,
    });

    try {
      const res = await fetchFn(GITHUB_LATEST_RELEASE_API, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Styopify-Desktop/${deps.currentVersion}`,
        },
        signal: AbortSignal.timeout(8500),
      });
      if (!res.ok) {
        if (res.status === 404) {
          return emit({
            phase: 'up-to-date',
            availableVersion: null,
            statusMessage: `No published GitHub release newer than v${deps.currentVersion}.`,
            lastCheckedAt: new Date().toISOString(),
            errorMessage: null,
          });
        }
        throw new Error(`GitHub Releases check returned HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        tag_name?: string;
        name?: string;
        body?: string;
        html_url?: string;
        published_at?: string;
      };
      const tag = String(json.tag_name || '').replace(/^v/i, '');
      const notes = sanitizeReleaseNotes(json.body || '');
      const safeUrl = sanitizeSafeReleaseUrl(json.html_url);

      if (tag && isNewerVersion(tag, deps.currentVersion)) {
        return emit({
          phase: 'manual-available',
          availableVersion: tag,
          releaseName: json.name || `v${tag}`,
          releaseDate: json.published_at || null,
          releaseNotes: notes,
          releaseUrl: safeUrl,
          statusMessage: `Styopify v${tag} is available on GitHub Releases (${capability.reason})`,
          lastCheckedAt: new Date().toISOString(),
          errorMessage: null,
        });
      }

      return emit({
        phase: 'up-to-date',
        availableVersion: null,
        releaseNotes: notes,
        releaseUrl: safeUrl,
        statusMessage: `You are running the latest version (v${deps.currentVersion}).`,
        lastCheckedAt: new Date().toISOString(),
        errorMessage: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || 'Network error');
      return emit({
        phase: 'error',
        statusMessage: 'Could not reach GitHub Releases.',
        errorMessage: msg.slice(0, 260),
        lastCheckedAt: new Date().toISOString(),
      });
    }
  };

  const checkForUpdates = async (_options?: { manual?: boolean }): Promise<AutoUpdateState> => {
    if (state.phase === 'downloading' || state.phase === 'downloaded') {
      return state;
    }
    if (checkInFlight) return checkInFlight;

    checkInFlight = (async () => {
      if (nativeUpdater) {
        try {
          await nativeUpdater.checkForUpdates();
          return state;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err || 'Update check failed');
          const isMissingMetadata =
            /cannot find latest[^/\s]*\.yml|http(?:error)?:?\s*404|status\s*404|404\s+"method:\s*get/i.test(
              msg
            );
          if (isMissingMetadata) {
            return checkManualGitHubRelease();
          }
          if (state.phase !== 'error') {
            return emit({
              phase: 'error',
              statusMessage: 'Could not check for updates.',
              errorMessage: msg.slice(0, 260),
              lastCheckedAt: new Date().toISOString(),
            });
          }
          return state;
        }
      }
      return checkManualGitHubRelease();
    })();

    try {
      return await checkInFlight;
    } finally {
      checkInFlight = null;
    }
  };

  const downloadUpdate = async (): Promise<AutoUpdateState> => {
    if (!nativeUpdater) {
      await deps.openExternal?.(state.releaseUrl || GITHUB_RELEASES_URL);
      return state;
    }
    if (state.phase !== 'available' && state.phase !== 'error') {
      return state;
    }
    try {
      emit({
        phase: 'downloading',
        downloadProgress: 0,
        statusMessage: state.availableVersion
          ? `Starting download for v${state.availableVersion}...`
          : 'Downloading update...',
        errorMessage: null,
      });
      await nativeUpdater.downloadUpdate();
      return state;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || 'Download failed');
      return emit({
        phase: 'error',
        statusMessage: 'Failed to download update.',
        errorMessage: msg.slice(0, 260),
      });
    }
  };

  const quitAndInstall = (): { ok: boolean; error?: string } => {
    if (!nativeUpdater || state.phase !== 'downloaded') {
      return { ok: false, error: 'No downloaded update is ready to install.' };
    }
    deps.onBeforeInstall?.();
    nativeUpdater.quitAndInstall(false, true);
    return { ok: true };
  };

  const openReleasesPage = async (candidateUrl?: string): Promise<boolean> => {
    const safeUrl = sanitizeSafeReleaseUrl(candidateUrl || state.releaseUrl);
    await deps.openExternal?.(safeUrl);
    return true;
  };

  const setAutoCheckEnabled = (enabled: boolean) => {
    autoCheckEnabled = Boolean(enabled);
  };

  const scheduleStartupCheck = (delayMs = 6500) => {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (!deps.isPackaged || !autoCheckEnabled) {
      return;
    }
    startupTimer = setTimeout(() => {
      startupTimer = null;
      if (autoCheckEnabled) {
        void checkForUpdates({ manual: false });
      }
    }, Math.max(1000, delayMs));
    startupTimer.unref?.();
  };

  const dispose = () => {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    nativeUpdater?.removeAllListeners?.();
  };

  return {
    getState: () => state,
    checkForUpdates,
    downloadUpdate,
    quitAndInstall,
    openReleasesPage,
    setAutoCheckEnabled,
    scheduleStartupCheck,
    dispose,
  };
}
