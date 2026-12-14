import type { AutoUpdateState, PackageFormat } from './types';

export const GITHUB_OWNER = 'StylixXD';
export const GITHUB_REPO = 'Styopify-Desktop';
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
export const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function parseSemver(version: string | null | undefined): ParsedSemver | null {
  if (!version) return null;
  const cleaned = String(version).trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.').filter(Boolean) : [],
  };
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return String(a).localeCompare(String(b));
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ai = pa.prerelease[i];
    const bi = pb.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    const aNum = /^\d+$/.test(ai) ? Number(ai) : null;
    const bNum = /^\d+$/.test(bi) ? Number(bi) : null;
    if (aNum !== null && bNum !== null) {
      if (aNum !== bNum) return aNum > bNum ? 1 : -1;
    } else if (aNum !== null) {
      return -1;
    } else if (bNum !== null) {
      return 1;
    } else if (ai !== bi) {
      return ai > bi ? 1 : -1;
    }
  }
  return 0;
}

export function isNewerVersion(candidate: string | null | undefined, current: string | null | undefined): boolean {
  if (!candidate || !current) return false;
  const pCand = parseSemver(candidate);
  const pCurr = parseSemver(current);
  if (!pCand || !pCurr) return false;
  return compareSemver(candidate, current) > 0;
}

export function detectPackageFormat(params: {
  isPackaged: boolean;
  platform: NodeJS.Platform;
  exePath?: string;
  env?: Record<string, string | undefined>;
  hasWindowsUninstaller?: boolean;
  hasDebSystemMarker?: boolean;
  hasRpmSystemMarker?: boolean;
}): { packageFormat: PackageFormat; supportsAutoUpdate: boolean; reason: string } {
  const { isPackaged, platform, exePath = '', env = {} } = params;
  if (!isPackaged) {
    return {
      packageFormat: 'dev',
      supportsAutoUpdate: false,
      reason: 'Development build detected. Check GitHub Releases to download packaged desktop builds.',
    };
  }

  if (platform === 'linux') {
    if (env.APPIMAGE && env.APPIMAGE.trim()) {
      return {
        packageFormat: 'appimage',
        supportsAutoUpdate: true,
        reason: 'Linux AppImage supports in-app updates via GitHub Releases.',
      };
    }
    const lowerExe = exePath.toLowerCase();
    if (lowerExe.startsWith('/opt/styopify') || lowerExe.startsWith('/usr/')) {
      if (params.hasRpmSystemMarker && !params.hasDebSystemMarker) {
        return {
          packageFormat: 'rpm',
          supportsAutoUpdate: false,
          reason: 'RPM packages must be updated manually or via your system package manager.',
        };
      }
      return {
        packageFormat: 'deb',
        supportsAutoUpdate: false,
        reason: 'DEB packages cannot self-overwrite in place. Download the new package from GitHub Releases.',
      };
    }
    return {
      packageFormat: 'tar.gz',
      supportsAutoUpdate: false,
      reason: 'Archive (tar.gz) builds are updated by downloading the latest release from GitHub.',
    };
  }

  if (platform === 'win32') {
    if (env.PORTABLE_EXECUTABLE_DIR || params.hasWindowsUninstaller === false) {
      return {
        packageFormat: 'zip',
        supportsAutoUpdate: false,
        reason: 'Portable ZIP builds are updated manually from GitHub Releases.',
      };
    }
    return {
      packageFormat: 'nsis',
      supportsAutoUpdate: true,
      reason: 'Windows Installer supports automatic download and restart-to-install updates.',
    };
  }

  return {
    packageFormat: 'unknown',
    supportsAutoUpdate: false,
    reason: 'Download the latest release manually from GitHub Releases.',
  };
}

export function describePackageFormatLabel(format: PackageFormat): string {
  switch (format) {
    case 'nsis':
      return 'Windows Installer (Auto-update)';
    case 'zip':
      return 'Windows Portable ZIP (Manual update)';
    case 'appimage':
      return 'Linux AppImage (Auto-update)';
    case 'deb':
      return 'Linux DEB Package (Manual update)';
    case 'rpm':
      return 'Linux RPM Package (Manual update)';
    case 'tar.gz':
      return 'Linux Archive (Manual update)';
    case 'dev':
      return 'Development Mode';
    default:
      return 'Desktop Build';
  }
}

export function sanitizeReleaseNotes(raw: unknown): string {
  let text = '';
  if (typeof raw === 'string') {
    text = raw;
  } else if (Array.isArray(raw)) {
    text = raw
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return '';
        const item = entry as { version?: string; note?: string };
        const heading = item.version ? `v${item.version}` : '';
        const body = typeof item.note === 'string' ? item.note : '';
        return [heading, body].filter(Boolean).join('\n');
      })
      .filter(Boolean)
      .join('\n\n');
  }
  if (!text) return '';

  const cleaned = text
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned.length > 3500 ? `${cleaned.slice(0, 3497)}...` : cleaned;
}

export function extractChangelogSection(changelogMd: string, targetVersion: string): string {
  const cleanVer = targetVersion.trim().replace(/^v/i, '');
  if (!cleanVer || !changelogMd) return '';
  const escaped = cleanVer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const startMatch = changelogMd.match(new RegExp(`^##\\s+\\[?v?${escaped}\\]?.*$`, 'm'));
  if (!startMatch || startMatch.index === undefined) return '';
  const afterStart = changelogMd.slice(startMatch.index);
  const nextHeading = afterStart.slice(startMatch[0].length).search(/^##\s+/m);
  if (nextHeading < 0) return afterStart.trim();
  return afterStart.slice(0, startMatch[0].length + nextHeading).trim();
}

export function sanitizeSafeReleaseUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl) return GITHUB_RELEASES_URL;
  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname.toLowerCase() === 'github.com' ||
        parsed.hostname.toLowerCase().endsWith('.github.com'))
    ) {
      return parsed.toString();
    }
  } catch {
    // fallback below
  }
  return GITHUB_RELEASES_URL;
}

export function shouldShowUpdateNotification(
  state: AutoUpdateState | null | undefined,
  deferredVersion?: string | null
): boolean {
  if (!state) return false;
  if (state.phase === 'downloading' || state.phase === 'downloaded') return true;
  if (state.phase !== 'available' && state.phase !== 'manual-available') return false;
  if (!state.availableVersion) return false;
  return state.availableVersion.trim() !== String(deferredVersion || '').trim();
}

export function createInitialUpdaterState(params: {
  currentVersion: string;
  packageFormat: PackageFormat;
  supportsAutoUpdate: boolean;
  reason?: string;
}): AutoUpdateState {
  return {
    phase: 'idle',
    currentVersion: params.currentVersion,
    availableVersion: null,
    releaseDate: null,
    releaseName: null,
    releaseNotes: '',
    releaseUrl: GITHUB_RELEASES_URL,
    downloadProgress: 0,
    bytesPerSecond: 0,
    transferredBytes: 0,
    totalBytes: 0,
    packageFormat: params.packageFormat,
    supportsAutoUpdate: params.supportsAutoUpdate,
    statusMessage: params.reason || 'Up to date check ready.',
    lastCheckedAt: null,
    errorMessage: null,
  };
}
