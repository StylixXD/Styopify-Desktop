import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface FfmpegRuntimeInfo {
  available: boolean;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  version: string | null;
  encoders: {
    libmp3lame: boolean;
    aac: boolean;
    libopus: boolean;
    flac: boolean;
    libvorbis: boolean;
  };
  checkedAt: number;
  diagnostic: string;
}

const SUCCESS_CACHE_TTL_MS = 5 * 60 * 1000;
const FAILURE_CACHE_TTL_MS = 15 * 1000;

let cachedRuntime: FfmpegRuntimeInfo | null = null;

export function resetFfmpegRuntimeCache(): void {
  cachedRuntime = null;
}

/**
 * Returns ordered candidate FFmpeg executable paths across Linux, macOS, and Windows,
 * including bundled Electron resources and common system install paths so desktop launchers
 * with minimal PATH still discover FFmpeg reliably.
 */
export function buildFfmpegCandidatePaths(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  resourcesPath?: string
): string[] {
  const candidates: string[] = [];
  const pathOps = platform === 'win32' ? path.win32 : path.posix;
  const exe = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

  if (env.FFMPEG_PATH && env.FFMPEG_PATH.trim()) {
    candidates.push(env.FFMPEG_PATH.trim());
  }

  if (resourcesPath) {
    candidates.push(
      pathOps.join(resourcesPath, 'bin', exe),
      pathOps.join(resourcesPath, 'ffmpeg', exe),
      pathOps.join(resourcesPath, exe)
    );
  }

  // Local workspace bundled binary if present
  if (platform === process.platform) {
    candidates.push(path.resolve(process.cwd(), 'bin', exe));
  }

  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || '';
    const programFiles = env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const userProfile = env.USERPROFILE || '';
    if (localAppData) {
      candidates.push(
        pathOps.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
        pathOps.join(localAppData, 'Programs', 'ffmpeg', 'bin', 'ffmpeg.exe')
      );
    }
    if (userProfile) {
      candidates.push(
        pathOps.join(userProfile, 'scoop', 'shims', 'ffmpeg.exe'),
        pathOps.join(userProfile, 'scoop', 'apps', 'ffmpeg', 'current', 'bin', 'ffmpeg.exe')
      );
    }
    candidates.push(
      'C:\\ffmpeg\\bin\\ffmpeg.exe',
      'C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe',
      pathOps.join(programFiles, 'ffmpeg', 'bin', 'ffmpeg.exe'),
      pathOps.join(programFilesX86, 'ffmpeg', 'bin', 'ffmpeg.exe')
    );
  } else {
    candidates.push(
      '/usr/bin/ffmpeg',
      '/usr/local/bin/ffmpeg',
      '/snap/bin/ffmpeg',
      '/opt/homebrew/bin/ffmpeg',
      '/opt/local/bin/ffmpeg'
    );
  }

  // Finally check bare executable name via PATH
  candidates.push(exe);

  return Array.from(new Set(candidates.filter(Boolean)));
}

function deriveFfprobePath(ffmpegPath: string): string | null {
  if (ffmpegPath === 'ffmpeg' || ffmpegPath === 'ffmpeg.exe') {
    return process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
  }
  const dir = path.dirname(ffmpegPath);
  const probeExe = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
  const sibling = path.join(dir, probeExe);
  if (fs.existsSync(sibling)) return sibling;
  return null;
}

async function probeCandidate(candidate: string): Promise<{
  ok: boolean;
  version: string | null;
  encoders: FfmpegRuntimeInfo['encoders'];
  error?: string;
}> {
  // For absolute paths, verify existence first to fail fast
  if (path.isAbsolute(candidate)) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
    } catch {
      if (process.platform !== 'win32' || !fs.existsSync(candidate)) {
        return {
          ok: false,
          version: null,
          encoders: { libmp3lame: false, aac: false, libopus: false, flac: false, libvorbis: false },
          error: 'Not found or not executable',
        };
      }
    }
  }

  try {
    const { stdout: verOut } = await execFileAsync(candidate, ['-version'], {
      timeout: 3500,
      shell: false,
      maxBuffer: 1024 * 1024,
    });
    const firstLine = (verOut || '').split(/\r?\n/)[0]?.trim() || 'ffmpeg';

    let encOut = '';
    try {
      const encRes = await execFileAsync(candidate, ['-hide_banner', '-encoders'], {
        timeout: 3500,
        shell: false,
        maxBuffer: 4 * 1024 * 1024,
      });
      encOut = encRes.stdout || '';
    } catch {
      encOut = '';
    }

    const hasEncoder = (name: string) => new RegExp(`\\b${name}\\b`).test(encOut);
    return {
      ok: true,
      version: firstLine,
      encoders: {
        libmp3lame: hasEncoder('libmp3lame'),
        aac: hasEncoder('aac'),
        libopus: hasEncoder('libopus'),
        flac: hasEncoder('flac'),
        libvorbis: hasEncoder('libvorbis'),
      },
    };
  } catch (err) {
    return {
      ok: false,
      version: null,
      encoders: { libmp3lame: false, aac: false, libopus: false, flac: false, libvorbis: false },
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function detectFfmpegRuntime(forceRefresh = false): Promise<FfmpegRuntimeInfo> {
  const now = Date.now();
  if (!forceRefresh && cachedRuntime) {
    const ttl = cachedRuntime.available ? SUCCESS_CACHE_TTL_MS : FAILURE_CACHE_TTL_MS;
    if (now - cachedRuntime.checkedAt < ttl) {
      return cachedRuntime;
    }
  }

  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = buildFfmpegCandidatePaths(process.platform, process.env, resourcesPath);

  for (const candidate of candidates) {
    const probe = await probeCandidate(candidate);
    if (probe.ok) {
      const info: FfmpegRuntimeInfo = {
        available: true,
        ffmpegPath: candidate,
        ffprobePath: deriveFfprobePath(candidate),
        version: probe.version,
        encoders: probe.encoders,
        checkedAt: now,
        diagnostic: `Found ${probe.version} at ${candidate}`,
      };
      cachedRuntime = info;
      return info;
    }
  }

  const missingInfo: FfmpegRuntimeInfo = {
    available: false,
    ffmpegPath: null,
    ffprobePath: null,
    version: null,
    encoders: {
      libmp3lame: false,
      aac: false,
      libopus: false,
      flac: false,
      libvorbis: false,
    },
    checkedAt: now,
    diagnostic: `FFmpeg not found in PATH or standard system paths (${candidates.slice(0, 5).join(', ')})`,
  };
  cachedRuntime = missingInfo;
  return missingInfo;
}

export type DownloadStrategy =
  | {
      mode: 'ffmpeg-mp3';
      ffmpegPath: string;
      codec: 'libmp3lame';
      outputExt: '.mp3';
      formatLabel: string;
    }
  | {
      mode: 'ffmpeg-aac';
      ffmpegPath: string;
      codec: 'aac';
      outputExt: '.m4a';
      formatLabel: string;
    }
  | {
      mode: 'ffmpeg-remux';
      ffmpegPath: string;
      outputExt: '.m4a' | '.opus' | '.flac' | '.mp3';
      formatLabel: string;
    }
  | {
      mode: 'direct-save';
      outputExt: '.m4a' | '.mp3' | '.flac' | '.ogg' | '.opus';
      formatLabel: string;
    }
  | {
      mode: 'unavailable';
      code: 'FFMPEG_MISSING' | 'ENCODER_UNAVAILABLE';
      reason: string;
    };

/**
 * Selects the safest and highest-compatibility download strategy based on actual FFmpeg
 * availability, compiled encoders, and whether the upstream stream is HLS or direct audio.
 */
export function selectDownloadStrategy(params: {
  runtime: FfmpegRuntimeInfo;
  mimeType?: string;
  isHls?: boolean;
  bitrateKbps: 320 | 246;
}): DownloadStrategy {
  const mime = (params.mimeType || '').toLowerCase();
  const rt = params.runtime;

  if (rt.available && rt.ffmpegPath) {
    if (rt.encoders.libmp3lame) {
      return {
        mode: 'ffmpeg-mp3',
        ffmpegPath: rt.ffmpegPath,
        codec: 'libmp3lame',
        outputExt: '.mp3',
        formatLabel: `MP3 ${params.bitrateKbps} kbps`,
      };
    }
    if (!params.isHls && (mime.includes('mp4') || mime.includes('aac') || mime.includes('m4a'))) {
      return {
        mode: 'ffmpeg-remux',
        ffmpegPath: rt.ffmpegPath,
        outputExt: '.m4a',
        formatLabel: 'M4A (Remuxed)',
      };
    }
    if (rt.encoders.aac) {
      return {
        mode: 'ffmpeg-aac',
        ffmpegPath: rt.ffmpegPath,
        codec: 'aac',
        outputExt: '.m4a',
        formatLabel: `M4A ${params.bitrateKbps} kbps`,
      };
    }
    if (!params.isHls) {
      return {
        mode: 'ffmpeg-remux',
        ffmpegPath: rt.ffmpegPath,
        outputExt: mime.includes('flac') ? '.flac' : mime.includes('webm') || mime.includes('opus') ? '.opus' : '.m4a',
        formatLabel: 'Original (Stream Copy)',
      };
    }
    return {
      mode: 'unavailable',
      code: 'ENCODER_UNAVAILABLE',
      reason: 'FFmpeg is installed but lacks libmp3lame and aac encoders needed for HLS stream conversion.',
    };
  }

  // FFmpeg is NOT installed on this host:
  // If the stream is a direct non-HLS audio file (MP4/M4A/MP3/FLAC/OGG/Opus), save directly without transcoding!
  if (!params.isHls) {
    if (mime.includes('mpeg') || mime.includes('mp3')) {
      return { mode: 'direct-save', outputExt: '.mp3', formatLabel: 'MP3 (Direct)' };
    }
    if (mime.includes('flac')) {
      return { mode: 'direct-save', outputExt: '.flac', formatLabel: 'FLAC (Direct)' };
    }
    if (mime.includes('ogg')) {
      return { mode: 'direct-save', outputExt: '.ogg', formatLabel: 'OGG (Direct)' };
    }
    if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac') || !mime) {
      return { mode: 'direct-save', outputExt: '.m4a', formatLabel: 'M4A (Direct)' };
    }
  }

  return {
    mode: 'unavailable',
    code: 'FFMPEG_MISSING',
    reason: 'FFmpeg is required to download and convert HLS streams, but no FFmpeg binary was found on this system.',
  };
}
