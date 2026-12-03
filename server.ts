import express from 'express';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {
  ARTWORK_CACHE_DIR,
  DATA_DIR,
  findExistingTrackForImport,
  generateId,
  getAllDownloads,
  getAllPlaylists,
  getAllTracks,
  getAudioPresets,
  getDb,
  getIntegrations,
  getListeningStats,
  getModules,
  getPlaybackState,
  getScrobbleQueueStats,
  getSettings,
  getWatchedFolders,
  importPlaylistItemsTransactional,
  LIBRARY_ROOT,
  mapTrackRow,
  rebuildTrackFts,
  savePlaybackState,
  saveSettingsPatch,
} from './src/server/db';
import {
  cancelActiveScan,
  importLocalPaths,
  indexAudioFile,
  MIME_BY_EXT as SCANNER_MIME_BY_EXT,
  resolveAuthorizedTrackFilePath,
  scanLocalLibrary,
  scanState,
  stopAllFolderWatchers,
  SUPPORTED_EXTENSIONS,
  syncFolderWatchers,
} from './src/server/libraryScanner';
import { detectFfmpegRuntime } from './src/server/ffmpegRuntime';
import {
  buildAutoRadioSearchQuery,
  rankLocalAutoRadioCandidates,
  rankOnlineAutoRadioCandidates,
} from './src/core/autoRadio';
import { buildLocalTasteProfile } from './src/core/localTasteEngine';
import {
  isStreamUrlExpired,
  redactSensitiveUrl,
} from './src/core/errorHandling';
import {
  cancelOrDeleteDownloadJob,
  enqueueDownloadJobDetailed,
  retryDownloadJob,
} from './src/server/downloadManager';
import crypto from 'node:crypto';
import {
  auditModulePermissions,
  escapeHtmlScriptJson,
  isPathConfined,
  isSameOriginRequest,
  MEDIA_STREAM_HOSTS,
  stripSecretsDeep,
  validateSafeExternalUrl,
} from './src/core/securityLogic';
import { cleanOnlineTrackForDisplay, mergeUnifiedOnlineResults, sanitizeDisplayLabel } from './src/core/unifiedSearchLogic';
import { parseSpotifyUrl, parseYouTubeVideoId } from './src/core/spotdlLogic';
import { searchSettings } from './src/core/settingsSearch';
import {
  DEFAULT_AUDIO_CONFIG,
  DEFAULT_SETTINGS,
  type AppSettings,
  type BackupSummary,
  type RichPresenceState,
} from './src/core/types';
import {
  fetchYtMusicBrowse,
  fetchYtMusicHome,
  fetchYtMusicSuggestions,
  resolveYtMusicAudioStream,
  searchYtMusic,
} from './src/server/providers/innertube';
import {
  fetchJioSaavnTrending,
  searchJioSaavn,
} from './src/server/providers/jiosaavn';
import { searchMonochrome } from './src/server/providers/monochrome';
import {
  clearLyricsCache,
  fetchMultiProviderLyrics,
  fetchWikipediaArtistBio,
  getLyricsCacheStats,
  translateLyricsLines,
} from './src/server/providers/lyricsProviders';
import { discordRpcClient, renderDiscordActivity } from './src/server/providers/discordRpc';
import { getMoodById, MOOD_AND_MOMENTS } from './src/core/moodCatalog';
import { classifyRecordingVersion, rankRecordingCandidates } from './src/core/recordingMatcher';
import {
  getCachedHealthResults,
  runLiveHealthProbes,
} from './src/server/providers/healthCheck';
import { spawn } from 'node:child_process';
import {
  buildOAuthAuthorizeUrl,
  connectAppleMusicToken,
  disconnectOAuthAccount,
  dispatchAudioscrobblerEvent,
  flushPendingScrobbles,
  getAllOAuthStatuses,
  handleOAuthCallback,
  resolveRedirectBaseUrl,
  syncConnectedAccountPlaylists,
  type SupportedAccountProvider,
} from './src/server/providers/accounts';
import {
  detectSpotdlTools,
  downloadSpotdlTrackToLibrary,
  resolveSpotdlInput,
  resolveSpotdlPlayableStream,
  resolveTrackOriginalArtwork,
} from './src/server/providers/spotdl';
import {
  detectAudioMimeFromMagic,
  markMonochromeRateLimited,
} from './src/server/providers/monochrome';
import { findBestSoundCloudStream } from './src/server/providers/soundcloud';
import {
  clearYouTubeCookies,
  getYouTubeCookiesStatus,
  saveYouTubeCookies,
} from './src/server/providers/youtubeCookies';

const PORT = 3000;
const STREAM_CACHE_DIR = path.join(DATA_DIR, 'stream-cache');
fs.mkdirSync(STREAM_CACHE_DIR, { recursive: true });

interface ProxyFallbackSource {
  url: string;
  mimeType: string;
  userAgent?: string;
  isHls?: boolean;
}

interface StreamProxyEntry {
  url: string;
  mimeType: string;
  transcodeKbps?: 320 | 246;
  userAgent?: string;
  isHls?: boolean;
  fallbackSources?: ProxyFallbackSource[];
  trackHint?: { title?: string; artist?: string; durationSec?: number };
  expiresAt: number;
}

interface ActiveProgressiveCache {
  tmpPath: string;
  filePath: string;
  metaPath: string;
  mimeType: string;
  totalSize: number; // 0 if unknown (e.g. HLS live remux)
  bytesWritten: number;
  done: boolean;
  error: Error | null;
  emitter: EventEmitter;
  headersReady: Promise<void>;
}

const streamProxyTokens = new Map<string, StreamProxyEntry>();
const activeProgressiveCaches = new Map<string, ActiveProgressiveCache>();

function pruneStreamCache(maxBytes = 250 * 1024 * 1024, maxFiles = 30) {
  try {
    const entries = fs
      .readdirSync(STREAM_CACHE_DIR)
      .filter((f) => f.endsWith('.audio'))
      .map((f) => {
        const full = path.join(STREAM_CACHE_DIR, f);
        const st = fs.statSync(full);
        return { full, meta: full.replace(/\.audio$/, '.json'), size: st.size, mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => a.mtimeMs - b.mtimeMs);

    let total = entries.reduce((sum, e) => sum + e.size, 0);
    while (entries.length > maxFiles || total > maxBytes) {
      const oldest = entries.shift();
      if (!oldest) break;
      total -= oldest.size;
      try {
        fs.unlinkSync(oldest.full);
      } catch {
        // ignore
      }
      try {
        fs.unlinkSync(oldest.meta);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore cache pruning errors
  }
}

function getCachedStreamInfo(url: string): { filePath: string; mimeType: string; size: number } | null {
  const hash = crypto.createHash('sha256').update(url).digest('hex').slice(0, 32);
  const filePath = path.join(STREAM_CACHE_DIR, `${hash}.audio`);
  const metaPath = path.join(STREAM_CACHE_DIR, `${hash}.json`);
  if (!fs.existsSync(filePath) || !fs.existsSync(metaPath)) return null;
  try {
    const st = fs.statSync(filePath);
    if (st.size < 1024) return null;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { mimeType?: string };
    const now = new Date();
    try {
      fs.utimesSync(filePath, now, now);
    } catch {
      // ignore
    }
    return { filePath, mimeType: meta.mimeType || 'audio/mp4', size: st.size };
  } catch {
    return null;
  }
}

function startProgressiveCacheDownload(
  url: string,
  fallbackMime: string,
  userAgent: string,
  isHls = false
): ActiveProgressiveCache {
  const existing = activeProgressiveCaches.get(url);
  if (existing) return existing;

  const hash = crypto.createHash('sha256').update(url).digest('hex').slice(0, 32);
  const filePath = path.join(STREAM_CACHE_DIR, `${hash}.audio`);
  const metaPath = path.join(STREAM_CACHE_DIR, `${hash}.json`);
  const tmpPath = path.join(STREAM_CACHE_DIR, `${hash}.${Date.now()}.tmp`);
  const emitter = new EventEmitter();
  emitter.setMaxListeners(40);

  let resolveHeaders!: () => void;
  let rejectHeaders!: (err: Error) => void;
  const headersReady = new Promise<void>((resolve, reject) => {
    resolveHeaders = resolve;
    rejectHeaders = reject;
  });
  // Prevent unhandled rejection warnings if headersReady fails after caller left
  headersReady.catch(() => {});

  const dl: ActiveProgressiveCache = {
    tmpPath,
    filePath,
    metaPath,
    mimeType: isHls ? 'audio/mpeg' : fallbackMime,
    totalSize: 0,
    bytesWritten: 0,
    done: false,
    error: null,
    emitter,
    headersReady,
  };

  activeProgressiveCaches.set(url, dl);

  const cleanupTmp = () => {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  };

  if (isHls || url.includes('.m3u8')) {
    const out = fs.createWriteStream(tmpPath);
    let headersResolved = false;
    const ff = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-user_agent',
        userAgent,
        '-i',
        url,
        '-vn',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '256k',
        '-f',
        'mp3',
        'pipe:1',
      ],
      { shell: false }
    );

    const firstByteTimer = setTimeout(() => {
      if (!headersResolved) {
        if (!ff.killed) ff.kill('SIGKILL');
        const err = new Error('HLS_FIRST_BYTE_TIMEOUT');
        dl.error = err;
        dl.done = true;
        out.destroy();
        cleanupTmp();
        activeProgressiveCaches.delete(url);
        rejectHeaders(err);
        emitter.emit('progress');
      }
    }, 15000);

    ff.stdout.on('data', (chunk: Buffer) => {
      out.write(chunk, () => {
        dl.bytesWritten += chunk.length;
        if (!headersResolved && dl.bytesWritten >= 4096) {
          headersResolved = true;
          clearTimeout(firstByteTimer);
          resolveHeaders();
        }
        emitter.emit('progress');
      });
    });

    ff.on('error', (err) => {
      clearTimeout(firstByteTimer);
      dl.error = err;
      dl.done = true;
      out.destroy();
      cleanupTmp();
      activeProgressiveCaches.delete(url);
      if (!headersResolved) rejectHeaders(err);
      emitter.emit('progress');
    });

    ff.on('close', (code) => {
      clearTimeout(firstByteTimer);
      out.end(() => {
        if (code === 0 && fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 2048) {
          const st = fs.statSync(tmpPath);
          dl.totalSize = st.size;
          dl.bytesWritten = st.size;
          try {
            fs.renameSync(tmpPath, filePath);
            fs.writeFileSync(metaPath, JSON.stringify({ mimeType: 'audio/mpeg', size: st.size }), 'utf8');
            pruneStreamCache();
          } catch {
            // ignore
          }
          dl.done = true;
          if (!headersResolved) {
            headersResolved = true;
            resolveHeaders();
          }
          activeProgressiveCaches.delete(url);
          emitter.emit('progress');
        } else {
          const err = new Error(`HLS_EXIT_${code}`);
          dl.error = err;
          dl.done = true;
          cleanupTmp();
          activeProgressiveCaches.delete(url);
          if (!headersResolved) rejectHeaders(err);
          emitter.emit('progress');
        }
      });
    });

    return dl;
  }

  // Direct HTTP progressive stream-through with 15s connect/first-byte timeout ONLY (no whole-file timeout!)
  void (async () => {
    const connectController = new AbortController();
    const connectTimer = setTimeout(() => connectController.abort(), 15000);
    let headersResolved = false;
    let out: fs.WriteStream | null = null;
    try {
      let res = await fetch(url, {
        headers: { 'User-Agent': userAgent },
        signal: connectController.signal,
      });
      if (res.status === 429) {
        clearTimeout(connectTimer);
        const retryAfterSec = Number.parseFloat(res.headers.get('retry-after') || '');
        const waitMs = Number.isFinite(retryAfterSec)
          ? Math.max(1200, Math.min(4500, Math.round(retryAfterSec * 1000)))
          : 2500;
        await new Promise((r) => setTimeout(r, waitMs));
        const retryController = new AbortController();
        const retryTimer = setTimeout(() => retryController.abort(), 15000);
        try {
          res = await fetch(url, {
            headers: { 'User-Agent': userAgent },
            signal: retryController.signal,
          });
        } finally {
          clearTimeout(retryTimer);
        }
      } else {
        clearTimeout(connectTimer);
      }

      if (res.status === 429) {
        if (url.includes('tracks.monochrome.st')) {
          markMonochromeRateLimited(8_000);
        }
        throw new Error('HTTP_429');
      }
      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }
      const rawCt = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (rawCt.includes('text/html') || rawCt.includes('application/json') || rawCt.includes('text/plain')) {
        throw new Error('NON_AUDIO_CONTENT');
      }
      const totalLen = Number.parseInt(res.headers.get('content-length') || '0', 10);
      dl.totalSize = Number.isFinite(totalLen) && totalLen > 0 ? totalLen : 0;

      if (!res.body) throw new Error('EMPTY_BODY');
      out = fs.createWriteStream(tmpPath);
      const reader = res.body.getReader();
      let headBuf: Buffer | null = null;
      const isGenericBinary = !rawCt || rawCt === 'application/octet-stream' || rawCt === 'binary/octet-stream';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        if (!headBuf) {
          headBuf = chunk.subarray(0, 32);
          dl.mimeType = detectAudioMimeFromMagic(headBuf, isGenericBinary ? fallbackMime : rawCt);
        }
        await new Promise<void>((resolve, reject) => {
          out!.write(chunk, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });
        dl.bytesWritten += chunk.length;
        if (!headersResolved && dl.bytesWritten >= 1024) {
          headersResolved = true;
          resolveHeaders();
        }
        emitter.emit('progress');
      }

      await new Promise<void>((resolve, reject) => {
        out!.end(() => resolve());
        out!.on('error', reject);
      });

      const st = fs.statSync(tmpPath);
      if (st.size < 1024) {
        throw new Error('AUDIO_TOO_SMALL');
      }
      dl.totalSize = st.size;
      dl.bytesWritten = st.size;
      fs.renameSync(tmpPath, filePath);
      fs.writeFileSync(metaPath, JSON.stringify({ mimeType: dl.mimeType, size: st.size }), 'utf8');
      pruneStreamCache();
      dl.done = true;
      if (!headersResolved) {
        headersResolved = true;
        resolveHeaders();
      }
      activeProgressiveCaches.delete(url);
      emitter.emit('progress');
    } catch (err) {
      clearTimeout(connectTimer);
      out?.destroy();
      cleanupTmp();
      const errorObj = err instanceof Error ? err : new Error(String(err));
      dl.error = errorObj;
      dl.done = true;
      activeProgressiveCaches.delete(url);
      if (!headersResolved) rejectHeaders(errorObj);
      emitter.emit('progress');
    }
  })();

  return dl;
}

async function serveProgressiveDownload(
  req: express.Request,
  res: express.Response,
  dl: ActiveProgressiveCache
): Promise<void> {
  await dl.headersReady;
  if (dl.error && dl.bytesWritten === 0) {
    throw dl.error;
  }

  const total = dl.totalSize;
  const range = req.headers.range;
  let start = 0;
  let end = total > 0 ? total - 1 : Number.MAX_SAFE_INTEGER;

  res.setHeader('Content-Type', dl.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=3600');

  if (total > 0) {
    res.setHeader('Accept-Ranges', 'bytes');
    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      start = match && match[1] ? Number.parseInt(match[1], 10) : 0;
      end = match && match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
    } else {
      res.status(200);
      res.setHeader('Content-Length', String(total));
    }
  } else {
    // Live HLS remux where final byte size isn't known yet — stream immediately as 200 OK
    res.status(200);
  }

  let closed = false;
  req.on('close', () => {
    closed = true;
  });

  let pos = start;
  const readBuf = Buffer.allocUnsafe(64 * 1024);

  const openReadFd = (): number | null => {
    const p = dl.done && fs.existsSync(dl.filePath) ? dl.filePath : dl.tmpPath;
    if (!fs.existsSync(p)) return null;
    try {
      return fs.openSync(p, 'r');
    } catch {
      return null;
    }
  };

  let fd = openReadFd();
  try {
    while (!closed && pos <= end) {
      const available = dl.bytesWritten;
      if (pos < available) {
        if (fd === null) fd = openReadFd();
        if (fd === null) break;
        const maxToRead = Math.min(readBuf.length, available - pos, end - pos + 1);
        const bytesRead = fs.readSync(fd, readBuf, 0, maxToRead, pos);
        if (bytesRead > 0) {
          pos += bytesRead;
          const ok = res.write(Buffer.from(readBuf.subarray(0, bytesRead)));
          if (!ok && !closed) {
            await new Promise<void>((r) => res.once('drain', r));
          }
          continue;
        }
      }
      if (dl.done) {
        // Re-check final renamed file if needed
        if (pos < dl.bytesWritten) {
          if (fd !== null) {
            try {
              fs.closeSync(fd);
            } catch {
              // ignore
            }
            fd = openReadFd();
          }
          continue;
        }
        break;
      }
      await new Promise<void>((resolve) => {
        const onProgress = () => {
          cleanup();
          resolve();
        };
        const onClose = () => {
          cleanup();
          resolve();
        };
        const cleanup = () => {
          dl.emitter.off('progress', onProgress);
          req.off('close', onClose);
        };
        dl.emitter.once('progress', onProgress);
        req.once('close', onClose);
      });
    }
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    if (!res.writableEnded) {
      res.end();
    }
  }
}

function serveCachedAudioFile(
  req: express.Request,
  res: express.Response,
  cached: { filePath: string; mimeType: string; size: number }
) {
  const total = cached.size;
  const range = req.headers.range;
  res.setHeader('Content-Type', cached.mimeType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');

  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const start = match && match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match && match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(cached.filePath, { start, end }).pipe(res);
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', String(total));
  fs.createReadStream(cached.filePath).pipe(res);
}

function registerProxyStream(
  url: string,
  mimeType = 'audio/mp4',
  transcodeKbps?: 320 | 246,
  userAgent?: string,
  options?: {
    isHls?: boolean;
    fallbackSources?: ProxyFallbackSource[];
    trackHint?: { title?: string; artist?: string; durationSec?: number };
  }
): string {
  const now = Date.now();
  for (const [k, v] of streamProxyTokens.entries()) {
    if (v.expiresAt < now) streamProxyTokens.delete(k);
  }
  const token = crypto.randomBytes(16).toString('hex');
  streamProxyTokens.set(token, {
    url,
    mimeType,
    transcodeKbps,
    userAgent,
    isHls: options?.isHls,
    fallbackSources: options?.fallbackSources,
    trackHint: options?.trackHint,
    expiresAt: now + 2 * 60 * 60 * 1000,
  });
  return `/api/providers/stream-proxy?token=${token}`;
}
const ALLOWED_UPLOAD_EXT = SUPPORTED_EXTENSIONS;
const MIME_BY_EXT: Record<string, string> = SCANNER_MIME_BY_EXT;

const uploadDir = path.join(LIBRARY_ROOT, 'imported');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    // Preserve Unicode filenames cleanly while stripping path separators and control characters
    const safeStem = path
      .basename(file.originalname, ext)
      .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_')
      .trim()
      .slice(0, 80) || 'audio';
    cb(null, `${Date.now()}_${safeStem}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 200 * 1024 * 1024, files: 100 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_UPLOAD_EXT.has(ext)) {
      cb(new Error(`UNSUPPORTED_FORMAT: Unsupported audio format (${ext || 'unknown'})`));
      return;
    }
    cb(null, true);
  },
});

export async function startServer(options?: {
  port?: number;
  host?: string;
  distDir?: string;
}): Promise<{ port: number; host: string; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  // Security headers, Same-Origin protection, and per-session local API token enforcement
  const localApiToken =
    process.env.STYOPIFY_LOCAL_TOKEN?.trim() || process.env.MOCHY_LOCAL_TOKEN?.trim() || '';
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();

  function isValidLocalToken(candidate: string | undefined): boolean {
    if (!localApiToken) return true;
    if (!candidate) return false;
    const expected = Buffer.from(localApiToken, 'utf8');
    const provided = Buffer.from(candidate, 'utf8');
    if (expected.length !== provided.length) return false;
    return crypto.timingSafeEqual(expected, provided);
  }

  function checkRateLimit(key: string, maxPerMin: number): boolean {
    const now = Date.now();
    const cur = rateBuckets.get(key);
    if (!cur || cur.resetAt < now) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (cur.count >= maxPerMin) return false;
    cur.count++;
    return true;
  }

  app.use('/api', (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    const isSensitiveRead =
      req.path.startsWith('/backup') ||
      req.path.startsWith('/oauth') ||
      req.path.startsWith('/providers/youtube-cookies');
    const tokenHeader = req.get('x-styopify-token') || req.get('x-mochy-token');

    if (isMutating) {
      const origin = req.get('origin');
      const host = req.get('x-forwarded-host') || req.get('host');
      const referer = req.get('referer');
      if (!isSameOriginRequest(origin, host, referer)) {
        res.status(403).json({ error: 'Cross-origin mutating API request rejected.' });
        return;
      }
      if (!isValidLocalToken(tokenHeader)) {
        res.status(401).json({ error: 'Missing or invalid local API token.' });
        return;
      }
    } else if (isSensitiveRead && !isValidLocalToken(tokenHeader)) {
      res.status(401).json({ error: 'Missing or invalid local API token.' });
      return;
    }
    next();
  });

  // Live Zero-Key Rich Presence / Now Playing broadcast state
  let livePresence: RichPresenceState = {
    enabled: true,
    isPlaying: false,
    title: '',
    artist: '',
    album: '',
    artworkUrl: '',
    durationSec: 0,
    positionSec: 0,
    updatedAt: new Date().toISOString(),
    localEndpoint: '/api/presence/now-playing',
    nativeIpcAvailable: discordRpcClient.getStatus().available,
  };

  // Initialize SQLite and scan local library-media on startup
  const db = getDb();
  await scanLocalLibrary();

  // Background retry worker for queued offline scrobbles every 3 minutes
  setInterval(() => {
    void flushPendingScrobbles(db).catch(() => {});
  }, 180_000).unref();

  // --- Bootstrap state ---
  app.get('/api/bootstrap', (_req, res) => {
    res.json({
      tracks: getAllTracks(db),
      playlists: getAllPlaylists(db),
      downloads: getAllDownloads(db),
      settings: getSettings(db),
      playbackState: getPlaybackState(db),
      presets: getAudioPresets(db),
      modules: getModules(db),
      folders: getWatchedFolders(db),
      integrations: getIntegrations(db),
      stats: getListeningStats(db),
      scanProgress: scanState,
      platform: {
        runtime: 'desktop-web-bridge',
        os: process.platform,
        arch: process.arch,
        sqliteEngine: 'node:sqlite (WAL + FTS5)',
        audioEngine: 'Web Audio API Dual-Deck Crossfade + 10-Band DSP',
        dataDir: DATA_DIR,
      },
    });
  });

  // --- Audio Streaming with HTTP Range Support (local files + persisted online/imported playlist tracks) ---
  app.get('/api/audio/:trackId', async (req, res) => {
    const row = db
      .prepare('SELECT id, title, artist, duration_sec, file_path, format, source_type, external_id, provider_id FROM tracks WHERE id = ?')
      .get(req.params.trackId) as
      | {
          id: string;
          title: string;
          artist: string;
          duration_sec: number;
          file_path: string;
          format: string;
          source_type: string;
          external_id: string;
          provider_id: string;
        }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Track not found' });
      return;
    }

    if (row.source_type === 'online') {
      const localMatch = findExistingTrackForImport(
        db,
        {
          title: row.title,
          artist: row.artist,
          durationSec: row.duration_sec || undefined,
          videoId: row.external_id || undefined,
        },
        { preferLocalOnly: true }
      );
      if (localMatch && localMatch.track.sourceType === 'local' && !localMatch.fileMissingOnDisk) {
        res.redirect(307, `/api/audio/${encodeURIComponent(localMatch.track.id)}`);
        return;
      }
      try {
        const settings = getSettings(db);
        let resolvedStream = await resolveSpotdlPlayableStream(db, {
          title: row.title,
          artist: row.artist,
          durationSec: row.duration_sec || undefined,
          videoId: row.external_id || undefined,
          targetBitrate: settings.streamBitrateKbps ?? 320,
        });
        // If cached external_id failed, retry cleanly by verified title + artist matching
        if ((!resolvedStream.ok || !resolvedStream.upstreamUrl) && row.external_id) {
          resolvedStream = await resolveSpotdlPlayableStream(db, {
            title: row.title,
            artist: row.artist,
            durationSec: row.duration_sec || undefined,
            targetBitrate: settings.streamBitrateKbps ?? 320,
          });
        }
        if (!resolvedStream.ok || !resolvedStream.upstreamUrl) {
          res.status(502).json({ error: resolvedStream.error || 'Unable to stream this track right now.' });
          return;
        }
        const proxiedUrl = registerProxyStream(
          resolvedStream.upstreamUrl,
          resolvedStream.mimeType || 'audio/mp4',
          resolvedStream.transcodeKbps,
          resolvedStream.userAgent,
          {
            isHls: resolvedStream.isHls,
            fallbackSources: resolvedStream.fallbackSources,
            trackHint: { title: row.title, artist: row.artist, durationSec: row.duration_sec || undefined },
          }
        );
        res.redirect(307, proxiedUrl);
        return;
      } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to stream track' });
        return;
      }
    }

    const resolved = resolveAuthorizedTrackFilePath(row.file_path, db);
    if (!resolved) {
      res.status(403).json({
        code: 'FILE_PERMISSION_DENIED',
        error: 'Access denied outside authorized local library folders.',
      });
      return;
    }
    if (!fs.existsSync(resolved)) {
      db.prepare('UPDATE tracks SET missing = 1 WHERE id = ?').run(req.params.trackId);
      res.status(404).json({ error: 'Audio file is missing from disk' });
      return;
    }

    const stat = fs.statSync(resolved);
    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=3600');

    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (!match) {
        res.status(416).end();
        return;
      }
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start >= stat.size || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Content-Length', end - start + 1);
      fs.createReadStream(resolved, { start, end }).pipe(res);
    } else {
      res.setHeader('Content-Length', stat.size);
      fs.createReadStream(resolved).pipe(res);
    }
  });

  // --- Cached Embedded Artwork Serving (confined) ---
  app.get('/api/artwork/:filename', (req, res) => {
    const safeName = path.basename(req.params.filename);
    const resolved = path.resolve(ARTWORK_CACHE_DIR, safeName);
    if (!isPathConfined(ARTWORK_CACHE_DIR, resolved, path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    res.sendFile(resolved);
  });

  // --- Library Scan & File Import ---
  app.get('/api/library/scan-status', (_req, res) => {
    res.json(scanState);
  });

  app.post('/api/library/scan', async (_req, res) => {
    const progress = await scanLocalLibrary();
    res.json({ progress, tracks: getAllTracks(db), folders: getWatchedFolders(db) });
  });

  app.post('/api/library/scan/cancel', (_req, res) => {
    cancelActiveScan();
    res.json({ cancelled: true });
  });

  app.post('/api/library/import', upload.array('files', 100), async (req, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ code: 'IMPORT_FAILED', error: 'No supported audio files provided.' });
      return;
    }
    const importedIds: string[] = [];
    let addedCount = 0;
    let duplicateCount = 0;
    const errors: string[] = [];
    for (const file of files) {
      try {
        const result = await indexAudioFile(file.path);
        importedIds.push(result.trackId);
        if (result.status === 'duplicate') duplicateCount++;
        else addedCount++;
      } catch (err) {
        errors.push(`${file.originalname}: ${err instanceof Error ? err.message : 'Failed to index'}`);
      }
    }
    res.json({
      importedCount: importedIds.length,
      addedCount,
      duplicateCount,
      failedCount: errors.length,
      importedIds,
      errors,
      tracks: getAllTracks(db),
      folders: getWatchedFolders(db),
    });
  });

  app.post('/api/library/import-paths', async (req, res) => {
    const body = (req.body || {}) as {
      paths?: unknown;
      mode?: 'in-place' | 'copy';
      watchFolder?: boolean;
    };
    const paths = Array.isArray(body.paths)
      ? body.paths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).slice(0, 500)
      : [];
    if (paths.length === 0) {
      res.status(400).json({ code: 'IMPORT_FAILED', error: 'No local file or folder paths provided.' });
      return;
    }
    const mode: 'in-place' | 'copy' = body.mode === 'copy' ? 'copy' : 'in-place';
    const report = await importLocalPaths(paths, { mode, watchFolder: body.watchFolder !== false }, db);
    res.json({
      ...report,
      tracks: getAllTracks(db),
      folders: getWatchedFolders(db),
    });
  });

  app.delete('/api/folders/:folderId', (req, res) => {
    const row = db
      .prepare('SELECT id, path FROM watched_folders WHERE id = ?')
      .get(req.params.folderId) as { id: string; path: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Folder not found.' });
      return;
    }
    if (path.resolve(row.path) === path.resolve(LIBRARY_ROOT)) {
      res.status(400).json({ error: 'Cannot remove the default managed library folder.' });
      return;
    }
    db.prepare('DELETE FROM watched_folders WHERE id = ?').run(req.params.folderId);
    syncFolderWatchers(db);
    res.json({ folders: getWatchedFolders(db) });
  });

  app.patch('/api/folders/:folderId', (req, res) => {
    const { watchEnabled } = req.body as { watchEnabled?: boolean };
    db.prepare('UPDATE watched_folders SET watch_enabled = ? WHERE id = ?').run(
      watchEnabled ? 1 : 0,
      req.params.folderId
    );
    syncFolderWatchers(db);
    res.json({ folders: getWatchedFolders(db) });
  });

  // --- Track Metadata, Likes, Lyrics, Delete ---
  app.patch('/api/tracks/:id', (req, res) => {
    const { title, artist, album, genre, year, liked, lyricsRaw, lyricsProvider, lyricsOffsetMs } = req.body as Partial<{
      title: string;
      artist: string;
      album: string;
      genre: string;
      year: number | null;
      liked: boolean;
      lyricsRaw: string;
      lyricsProvider: string;
      lyricsOffsetMs: number;
    }>;

    const existing = db.prepare('SELECT * FROM tracks WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Track not found' });
      return;
    }

    db.prepare(
      `UPDATE tracks
       SET title = ?, artist = ?, album = ?, genre = ?, year = ?, liked = ?,
           lyrics_raw = ?, lyrics_provider = ?, lyrics_offset_ms = ?
       WHERE id = ?`
    ).run(
      title !== undefined ? String(title).trim() || String(existing.title) : String(existing.title),
      artist !== undefined ? String(artist).trim() || String(existing.artist) : String(existing.artist),
      album !== undefined ? String(album).trim() || String(existing.album) : String(existing.album),
      genre !== undefined ? String(genre).trim() || String(existing.genre) : String(existing.genre),
      year !== undefined ? year : existing.year === null || existing.year === undefined ? null : Number(existing.year),
      liked !== undefined ? (liked ? 1 : 0) : Number(existing.liked || 0),
      lyricsRaw !== undefined ? String(lyricsRaw) : String(existing.lyrics_raw || ''),
      lyricsProvider !== undefined ? String(lyricsProvider) : String(existing.lyrics_provider || 'Local LRC'),
      lyricsOffsetMs !== undefined
        ? Math.max(-5000, Math.min(5000, Number(lyricsOffsetMs)))
        : Number(existing.lyrics_offset_ms || 0),
      req.params.id
    );

    rebuildTrackFts(db, req.params.id);
    const updated = db.prepare('SELECT * FROM tracks WHERE id = ?').get(req.params.id) as Record<string, unknown>;
    res.json({ track: mapTrackRow(updated) });
  });

  app.get('/api/tracks/:id/export', (req, res) => {
    const row = db
      .prepare('SELECT file_path, title FROM tracks WHERE id = ?')
      .get(req.params.id) as { file_path: string; title: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Track not found' });
      return;
    }
    const resolved = resolveAuthorizedTrackFilePath(row.file_path, db);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Local file unavailable for export' });
      return;
    }
    res.download(resolved, path.basename(resolved));
  });

  // --- Genre-Based Auto Radio Continuation (Verified Metadata + Playable Catalog Matching) ---
  app.post('/api/radio/next', async (req, res) => {
    const body = (req.body || {}) as {
      seed?: {
        id: string;
        title: string;
        artist: string;
        album?: string;
        genre?: string;
        durationSec?: number;
      };
      recentTrackIds?: string[];
      recentTitles?: string[];
    };
    const seed = body.seed;
    if (!seed || !seed.title) {
      res.status(400).json({ ok: false, error: 'Seed track metadata is required for Auto Radio.' });
      return;
    }

    const recentIds = Array.isArray(body.recentTrackIds) ? body.recentTrackIds : [];
    const recentTitles = Array.isArray(body.recentTitles) ? body.recentTitles : [];
    const allLocal = getAllTracks(db);
    const historyRows = db
      .prepare(
        'SELECT id, track_id, played_at, listened_sec, completed FROM listening_history ORDER BY played_at DESC LIMIT 250'
      )
      .all() as Array<{
      id: number;
      track_id: string;
      played_at: string;
      listened_sec: number;
      completed: number;
    }>;
    const tasteProfile = buildLocalTasteProfile({
      tracks: allLocal,
      events: historyRows.map((r) => ({
        id: r.id,
        trackId: r.track_id,
        playedAt: r.played_at,
        listenedSec: Number(r.listened_sec) || 0,
        completed: Boolean(r.completed),
      })),
      playlists: getAllPlaylists(db),
    });
    const localRanked = rankLocalAutoRadioCandidates(seed, allLocal, recentIds, tasteProfile);

    const settings = getSettings(db);
    // If offline or a strong verified genre match exists in the local library, prefer it
    if (!settings.onlineProvidersEnabled || (localRanked[0] && localRanked[0].score >= 65)) {
      if (localRanked[0]) {
        res.json({
          ok: true,
          source: 'local',
          reason: localRanked[0].reason,
          track: localRanked[0].candidate,
        });
        return;
      }
      if (!settings.onlineProvidersEnabled) {
        res.json({
          ok: false,
          source: 'none',
          error: 'No matching local tracks available for Auto Radio while offline.',
        });
        return;
      }
    }

    const query = buildAutoRadioSearchQuery(seed);
    const [ytRes, saavnRes] = await Promise.allSettled([
      searchYtMusic(query, 'songs'),
      searchJioSaavn(query, 10),
    ]);
    const rawOnline = [
      ...(saavnRes.status === 'fulfilled' ? saavnRes.value.items : []),
      ...(ytRes.status === 'fulfilled' ? ytRes.value.items : []),
    ];

    const onlineRanked = rankOnlineAutoRadioCandidates(seed, rawOnline, recentIds, recentTitles);
    if (onlineRanked[0]) {
      res.json({
        ok: true,
        source: 'online',
        reason: onlineRanked[0].reason,
        item: onlineRanked[0].candidate,
        query,
      });
      return;
    }

    if (localRanked[0]) {
      res.json({
        ok: true,
        source: 'local',
        reason: localRanked[0].reason,
        track: localRanked[0].candidate,
      });
      return;
    }

    res.json({
      ok: false,
      source: 'none',
      error: 'No similar playable track found for Auto Radio.',
    });
  });

  // --- Real Multi-Provider Lyrics Fallback Chain (Upstream Parity, Identity-First, SSRF-Protected) ---
  app.post('/api/lyrics/fetch', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({
        error: 'Online providers are disabled in Privacy settings. Enable Online Providers to query upstream lyrics services.',
      });
      return;
    }
    const { title, artist, album, durationSec, videoId, isrc, forceRefresh } = req.body as {
      title?: string;
      artist?: string;
      album?: string;
      durationSec?: number;
      videoId?: string;
      isrc?: string;
      forceRefresh?: boolean;
    };
    if (!String(title || '').trim() && !String(artist || '').trim()) {
      res.status(400).json({ error: 'Track title or artist is required' });
      return;
    }

    const lookup = await fetchMultiProviderLyrics({
      title: String(title || '').trim(),
      artist: String(artist || '').trim(),
      album: album ? String(album).trim() : undefined,
      durationSec: durationSec ? Number(durationSec) : undefined,
      videoId: videoId ? String(videoId).trim() : undefined,
      isrc: isrc ? String(isrc).trim() : undefined,
      providerOrder: settings.lyricsProviderOrder,
      enabledProviders: settings.lyricsEnabledProviders,
      preferWordSync: settings.lyricsPreferWordSync !== false,
      preferOriginalLang: settings.lyricsPreferOriginalLang !== false,
      forceRefresh: Boolean(forceRefresh),
    });

    if (!lookup.ok || !lookup.result) {
      res.status(404).json({
        error: lookup.error || 'No lyrics matched across enabled upstream providers.',
        attempts: lookup.attempts,
      });
      return;
    }

    res.json(lookup.result);
  });

  app.post('/api/lyrics/clear-cache', (_req, res) => {
    const cleared = clearLyricsCache();
    res.json({ ok: true, cleared, stats: getLyricsCacheStats() });
  });

  app.post('/api/lyrics/translate', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({ error: 'Online providers are disabled in Privacy settings.' });
      return;
    }
    const { lines, targetLang } = req.body as { lines?: string[]; targetLang?: string };
    if (!Array.isArray(lines) || lines.length === 0) {
      res.status(400).json({ error: 'Lyrics lines are required' });
      return;
    }
    const out = await translateLyricsLines(lines.map(String), String(targetLang || settings.lyricsTranslationLang || 'en'));
    if (!out.ok) {
      res.status(502).json({ error: out.error || 'Translation unavailable' });
      return;
    }
    res.json(out);
  });

  // --- Mood & Moments Collections ---
  app.get('/api/search/moods', (_req, res) => {
    const allTracks = getAllTracks(db);
    const moods = MOOD_AND_MOMENTS.map((mood) => {
      const matched = allTracks.filter((t) => {
        const hay = `${t.title} ${t.artist} ${t.album} ${t.genre}`.toLowerCase();
        return mood.keywords.some((kw) => hay.includes(kw));
      });
      const fallbackArt = allTracks.filter((t) => Boolean(t.artworkUrl)).slice(0, 3);
      const artSource = matched.filter((t) => Boolean(t.artworkUrl)).slice(0, 2);
      const previewArtworks = (artSource.length > 0 ? artSource : fallbackArt)
        .map((t) => t.artworkUrl)
        .filter(Boolean)
        .slice(0, 2);
      return {
        ...mood,
        localTrackCount: matched.length,
        previewArtworks,
      };
    });
    res.json({ moods });
  });

  app.get('/api/search/moods/:moodId', async (req, res) => {
    const mood = getMoodById(req.params.moodId);
    if (!mood) {
      res.status(404).json({ error: 'Mood collection not found' });
      return;
    }
    const settings = getSettings(db);
    const allTracks = getAllTracks(db);
    const localTracks = allTracks.filter((t) => {
      const hay = `${t.title} ${t.artist} ${t.album} ${t.genre}`.toLowerCase();
      return mood.keywords.some((kw) => hay.includes(kw));
    });

    let onlineItems: ReturnType<typeof cleanOnlineTrackForDisplay>[] = [];
    if (settings.onlineProvidersEnabled) {
      const [ytRes, saavnRes] = await Promise.all([
        searchYtMusic(mood.searchQuery, 'songs').catch(() => ({ items: [] })),
        searchJioSaavn(mood.searchQuery, 10).catch(() => ({ items: [] })),
      ]);
      onlineItems = mergeUnifiedOnlineResults([ytRes.items, saavnRes.items], 24);
    }

    res.json({
      mood,
      localTracks: localTracks.slice(0, 30),
      onlineItems,
    });
  });

  // --- Real Online Discovery Feed (YouTube Music InnerTube + JioSaavn Trending) ---
  app.get('/api/discover/feed', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.json({
        offlineMode: true,
        sections: [],
        fetchedAt: null,
        message: 'Online providers are disabled in Privacy settings. Enable Online Providers to load live YouTube Music & JioSaavn feeds.',
      });
      return;
    }

    const tab = String(req.query.tab || 'home');
    const browseId =
      tab === 'charts'
        ? 'FEmusic_charts'
        : tab === 'explore'
          ? 'FEmusic_explore'
          : 'FEmusic_home';

    const [ytFeed, saavnFeed] = await Promise.all([
      fetchYtMusicHome(browseId),
      tab === 'home' ? fetchJioSaavnTrending() : Promise.resolve({ section: null as null, error: undefined }),
    ]);

    const sections = [...ytFeed.sections];
    if (saavnFeed.section) {
      sections.push({
        ...saavnFeed.section,
        title: 'Trending Worldwide',
        subtitle: 'Popular right now',
      });
    }

    const sanitizedSections = sections.map((sec) => ({
      ...sec,
      title: sanitizeDisplayLabel(sec.title, 'Recommended'),
      subtitle: sec.subtitle ? sanitizeDisplayLabel(sec.subtitle, '') : undefined,
      items: sec.items.map(cleanOnlineTrackForDisplay),
    }));

    res.json({
      offlineMode: false,
      tab,
      sections: sanitizedSections,
      fetchedAt: ytFeed.fetchedAt,
      errors: [ytFeed.error, saavnFeed.error].filter(Boolean),
    });
  });

  // --- Single Unified Automatic Search (Local + Live Catalog + URL Detection, Zero Provider Labels) ---
  app.get('/api/search/unified', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const settings = getSettings(db);
    const historyRows = db
      .prepare('SELECT query, searched_at FROM search_history ORDER BY searched_at DESC LIMIT 12')
      .all() as Array<{ query: string; searched_at: string }>;

    if (!q) {
      res.json({
        query: '',
        inputKind: 'query',
        localTracks: [],
        onlineItems: [],
        playlists: [],
        suggestions: [],
        history: historyRows,
      });
      return;
    }

    if (req.query.save === '1') {
      db.prepare(
        `INSERT INTO search_history (query, searched_at) VALUES (?, ?)
         ON CONFLICT(query) DO UPDATE SET searched_at = excluded.searched_at`
      ).run(q, new Date().toISOString());
    }

    const likePattern = `%${q}%`;
    const localRows = db
      .prepare(
        `SELECT * FROM tracks
         WHERE title LIKE ? OR artist LIKE ? OR album LIKE ? OR genre LIKE ? OR lyrics_raw LIKE ?
         ORDER BY play_count DESC, title ASC
         LIMIT 25`
      )
      .all(likePattern, likePattern, likePattern, likePattern, likePattern) as Array<Record<string, unknown>>;

    const playlists = getAllPlaylists(db).filter(
      (pl) =>
        pl.name.toLowerCase().includes(q.toLowerCase()) ||
        pl.description.toLowerCase().includes(q.toLowerCase())
    );

    let onlineItems: ReturnType<typeof cleanOnlineTrackForDisplay>[] = [];
    let suggestions: string[] = [];
    let inputKind: 'query' | 'spotify-url' | 'youtube-url' = 'query';
    let collectionTitle: string | undefined;
    let collectionSubtitle: string | undefined;

    if (settings.onlineProvidersEnabled) {
      if (parseSpotifyUrl(q) || parseYouTubeVideoId(q)) {
        const resolved = await resolveSpotdlInput(q);
        inputKind = resolved.inputKind;
        collectionTitle = sanitizeDisplayLabel(resolved.collectionTitle, 'Resolved Link');
        collectionSubtitle = sanitizeDisplayLabel(resolved.collectionSubtitle, '');
        onlineItems = resolved.items.map(cleanOnlineTrackForDisplay);
      } else if (q.length >= 2) {
        const showAlternates =
          req.query.alternates === '1'
            ? true
            : req.query.alternates === '0'
              ? false
              : Boolean(settings.showAlternateVersions);
        const preferOriginal = settings.preferOriginalStudio !== false;
        const [ytSongs, ytVideos, saavnRes, sugg] = await Promise.all([
          searchYtMusic(q, 'songs').catch(() => ({ items: [] })),
          searchYtMusic(q, 'videos').catch(() => ({ items: [] })),
          searchJioSaavn(q, 10).catch(() => ({ items: [] })),
          fetchYtMusicSuggestions(q).catch(() => []),
        ]);
        const merged = mergeUnifiedOnlineResults([ytSongs.items, saavnRes.items, ytVideos.items.slice(0, 6)], 30);
        const rankedRes = rankRecordingCandidates(
          { title: q, artist: '' },
          merged.map((item) => ({
            ...item,
            mediaType: item.kind === 'video' ? ('video' as const) : ('audio' as const),
          })),
          {
            preferOriginalStudio: preferOriginal,
            includeAlternateVersions: true,
          }
        );
        const annotated = rankedRes.ranked.map((r) => ({
          ...r.candidate,
          versionKind: r.versionKind,
          matchConfidence: r.confidence,
          matchScore: Math.round(r.score),
        }));
        onlineItems = showAlternates
          ? annotated
          : annotated.filter((item) => {
              const k = item.versionKind || classifyRecordingVersion(item.title, item.artist, q);
              return k === 'studio' || k === 'remaster' || k === 'official-video';
            });
        if (onlineItems.length === 0) onlineItems = annotated;
        suggestions = sugg.slice(0, 6);
      }
    }

    res.json({
      query: q,
      inputKind,
      collectionTitle,
      collectionSubtitle,
      localTracks: localRows.map(mapTrackRow),
      onlineItems,
      playlists,
      suggestions,
      history: historyRows,
    });
  });

  // --- Download Manager Endpoints (320 / 246 kbps MP3 Queue + Cover Art + Auto-Index) ---
  app.get('/api/downloads', (_req, res) => {
    res.json({
      downloads: getAllDownloads(db),
      tracks: getAllTracks(db),
    });
  });

  app.post('/api/downloads', (req, res) => {
    if (!checkRateLimit(`dl:${req.ip}`, 25)) {
      res.status(429).json({ error: 'Too many download requests. Please wait a moment.' });
      return;
    }
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({ error: 'Online discovery & downloads are currently paused in Privacy settings.' });
      return;
    }
    const body = req.body as {
      title?: string;
      artist?: string;
      album?: string;
      artworkUrl?: string;
      bitrateKbps?: 320 | 246;
      durationSec?: number;
      videoId?: string;
      spotifyId?: string;
      sourceUrl?: string;
      isrc?: string;
      encryptedMediaUrl?: string;
      provider?: string;
    };
    if (!String(body.title || '').trim()) {
      res.status(400).json({ error: 'Track title is required.' });
      return;
    }
    const defaultBitrate: 320 | 246 = settings.streamBitrateKbps === 246 ? 246 : 320;
    const outcome = enqueueDownloadJobDetailed(db, {
      title: String(body.title).trim(),
      artist: String(body.artist || 'Unknown Artist').trim(),
      album: body.album ? String(body.album).trim() : 'Downloads',
      artworkUrl: body.artworkUrl ? String(body.artworkUrl) : '',
      bitrateKbps: body.bitrateKbps === 246 ? 246 : body.bitrateKbps === 320 ? 320 : defaultBitrate,
      durationSec: Number(body.durationSec || 210),
      videoId: body.videoId,
      spotifyId: body.spotifyId,
      sourceUrl: body.sourceUrl,
      isrc: body.isrc,
      encryptedMediaUrl: body.encryptedMediaUrl,
      provider: body.provider,
    });
    res.status(outcome.deduplicated ? 200 : 201).json({
      job: outcome.job,
      deduplicated: outcome.deduplicated,
      reason: outcome.reason,
      existingTrackId: outcome.existingTrackId,
      downloads: getAllDownloads(db),
    });
  });

  app.post('/api/downloads/:id/retry', (req, res) => {
    const job = retryDownloadJob(db, req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Download job not found' });
      return;
    }
    res.json({ job, downloads: getAllDownloads(db) });
  });

  app.delete('/api/downloads/:id', (req, res) => {
    cancelOrDeleteDownloadJob(db, req.params.id);
    res.json({ downloads: getAllDownloads(db) });
  });

  // --- Zero-Key Rich Presence & Official Local Discord IPC Broadcast ---
  app.get('/api/presence/now-playing', async (req, res) => {
    const origin = req.get('origin');
    if (origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    const baseUrl = resolveRedirectBaseUrl(req.get('host'), req.protocol);
    const settings = getSettings(db);
    let ipc = discordRpcClient.getStatus();
    const shouldProbe =
      req.query.probe === '1' ||
      (settings.discordPresenceEnabled && !ipc.connected && ipc.available);
    if (shouldProbe) {
      ipc = await discordRpcClient.probe(settings.discordConfig);
      if (
        req.query.probe === '1' &&
        settings.discordPresenceEnabled &&
        ipc.connected &&
        livePresence.title &&
        (livePresence.isPlaying || !settings.discordConfig?.clearOnPause)
      ) {
        const rendered = renderDiscordActivity(
          {
            title: livePresence.title,
            artist: livePresence.artist,
            album: livePresence.album,
            artworkUrl: livePresence.artworkUrl,
            durationSec: livePresence.durationSec,
            positionSec: livePresence.positionSec,
            isPlaying: livePresence.isPlaying,
          },
          settings.discordConfig
        );
        ipc = await discordRpcClient.setActivity(rendered, {
          enabled: true,
          isPlaying: livePresence.isPlaying,
          config: settings.discordConfig,
        });
      }
    }
    res.json({
      ...livePresence,
      localEndpoint: `${baseUrl}/api/presence/now-playing`,
      nativeIpcAvailable: ipc.available,
      ipcConnected: ipc.connected,
      ipcTransport: ipc.transport,
      ipcError: ipc.lastError,
      ipcErrorCode: ipc.errorCode,
      clientIdConfigured: ipc.clientIdConfigured,
    });
  });

  app.post('/api/presence/update', async (req, res) => {
    const body = (req.body || {}) as Partial<RichPresenceState> & {
      discordConfig?: AppSettings['discordConfig'];
    };
    const settings = getSettings(db);
    const cfg = body.discordConfig || settings.discordConfig;
    const enabled = body.enabled !== undefined ? Boolean(body.enabled) : livePresence.enabled;
    const isPlaying = body.isPlaying !== undefined ? Boolean(body.isPlaying) : livePresence.isPlaying;
    const title = body.title !== undefined ? String(body.title).slice(0, 160) : livePresence.title;
    const artist = body.artist !== undefined ? String(body.artist).slice(0, 160) : livePresence.artist;
    const album = body.album !== undefined ? String(body.album).slice(0, 160) : livePresence.album;
    const artworkUrl = body.artworkUrl !== undefined ? String(body.artworkUrl).slice(0, 400) : livePresence.artworkUrl;
    const durationSec = body.durationSec !== undefined ? Number(body.durationSec) || 0 : livePresence.durationSec;
    const positionSec = body.positionSec !== undefined ? Number(body.positionSec) || 0 : livePresence.positionSec;

    const rendered = renderDiscordActivity(
      { title, artist, album, artworkUrl, durationSec, positionSec, isPlaying },
      cfg
    );
    let ipcStatus;
    if (enabled && !title.trim() && !isPlaying) {
      // No active track loaded yet — probe local Discord IPC cleanly without showing "Unknown Track"
      discordRpcClient.clearActivity();
      ipcStatus = await discordRpcClient.probe(cfg);
    } else {
      ipcStatus = await discordRpcClient.setActivity(rendered, {
        enabled,
        isPlaying,
        config: cfg,
      });
    }

    livePresence = {
      ...livePresence,
      enabled,
      isPlaying,
      title,
      artist,
      album,
      artworkUrl,
      durationSec,
      positionSec,
      updatedAt: new Date().toISOString(),
      nativeIpcAvailable: ipcStatus.available,
      ipcConnected: ipcStatus.connected,
      ipcTransport: ipcStatus.transport,
      ipcError: ipcStatus.lastError,
      ipcErrorCode: ipcStatus.errorCode,
      clientIdConfigured: ipcStatus.clientIdConfigured,
      activityType: rendered.activityType,
      activityName: rendered.activityName,
      details: rendered.details,
      stateText: rendered.stateText,
      largeImageText: rendered.largeImageText,
      smallImageText: rendered.smallImageText,
      button1Label: rendered.buttons[0]?.label,
      button1Url: rendered.buttons[0]?.url,
      button2Label: rendered.buttons[1]?.label,
      button2Url: rendered.buttons[1]?.url,
    };
    res.json(livePresence);
  });

  app.post('/api/presence/disconnect', (_req, res) => {
    discordRpcClient.clearActivity();
    discordRpcClient.disconnect();
    const ipc = discordRpcClient.getStatus();
    livePresence = {
      ...livePresence,
      enabled: false,
      ipcConnected: false,
      nativeIpcAvailable: ipc.available,
      ipcTransport: ipc.transport,
      ipcError: null,
      ipcErrorCode: null,
      clientIdConfigured: ipc.clientIdConfigured,
      updatedAt: new Date().toISOString(),
    };
    res.json(livePresence);
  });

  // --- Persist Online Track in SQLite (so imported playlists & session resume restore cleanly) ---
  app.post('/api/tracks/online', (req, res) => {
    const body = req.body as {
      id?: string;
      title?: string;
      artist?: string;
      album?: string;
      durationSec?: number;
      artworkUrl?: string;
      format?: string;
      bitrate?: number;
      externalId?: string;
      providerId?: string;
      lyricsRaw?: string;
    };
    const title = String(body.title || '').trim();
    const artist = String(body.artist || 'Unknown Artist').trim();
    if (!title) {
      res.status(400).json({ error: 'Track title is required' });
      return;
    }
    const id = String(body.id || '').trim() || generateId('online');
    const virtualPath = `online://${id}`;
    const now = new Date().toISOString();
    const existing = db.prepare('SELECT id FROM tracks WHERE id = ? OR file_path = ?').get(id, virtualPath) as
      | { id: string }
      | undefined;

    if (existing) {
      db.prepare(
        `UPDATE tracks
         SET title = ?, artist = ?, album = ?, duration_sec = ?, artwork_url = ?, format = ?, bitrate = ?,
             external_id = COALESCE(NULLIF(?, ''), external_id),
             lyrics_raw = CASE WHEN ? != '' THEN ? ELSE lyrics_raw END,
             last_played_at = ?
         WHERE id = ?`
      ).run(
        title,
        artist,
        String(body.album || 'Single'),
        Number(body.durationSec || 0),
        String(body.artworkUrl || ''),
        String(body.format || '320 kbps'),
        Number(body.bitrate || 320000),
        String(body.externalId || ''),
        String(body.lyricsRaw || ''),
        String(body.lyricsRaw || ''),
        now,
        existing.id
      );
      rebuildTrackFts(db, existing.id);
      const updated = db.prepare('SELECT * FROM tracks WHERE id = ?').get(existing.id) as Record<string, unknown>;
      res.json({ track: mapTrackRow(updated), tracks: getAllTracks(db) });
      return;
    }

    db.prepare(
      `INSERT INTO tracks
        (id, title, artist, album, genre, year, duration_sec, file_path, format, sample_rate, bitrate, file_size,
         artwork_url, accent_color, liked, play_count, added_at, last_played_at, lyrics_raw, lyrics_provider,
         lyrics_offset_ms, source_type, missing, stream_url, external_id, provider_id)
       VALUES (?, ?, ?, ?, 'Music', NULL, ?, ?, ?, 44100, ?, 0, ?, '#e4e4e7', 0, 0, ?, ?, ?, 'Synced', 0, 'online', 0, '', ?, ?)`
    ).run(
      id,
      title,
      artist,
      String(body.album || 'Single'),
      Number(body.durationSec || 0),
      virtualPath,
      String(body.format || '320 kbps'),
      Number(body.bitrate || 320000),
      String(body.artworkUrl || ''),
      now,
      now,
      String(body.lyricsRaw || ''),
      String(body.externalId || ''),
      String(body.providerId || 'catalog')
    );
    rebuildTrackFts(db, id);
    const inserted = db.prepare('SELECT * FROM tracks WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ track: mapTrackRow(inserted), tracks: getAllTracks(db) });
  });

  let artworkEnrichRunning = false;
  const enrichTrackArtworks = async (targetTrackIds?: string[], maxImmediate = 0) => {
    const queryRows = targetTrackIds && targetTrackIds.length > 0
      ? (targetTrackIds
          .map((tid) =>
            db
              .prepare(
                `SELECT id, title, artist, artwork_url, external_id FROM tracks WHERE id = ?`
              )
              .get(tid) as
              | { id: string; title: string; artist: string; artwork_url: string; external_id: string }
              | undefined
          )
          .filter(Boolean) as Array<{
          id: string;
          title: string;
          artist: string;
          artwork_url: string;
          external_id: string;
        }>)
      : (db
          .prepare(
            `SELECT id, title, artist, artwork_url, external_id
             FROM tracks
             WHERE source_type = 'online'
               AND (artwork_url = '' OR artwork_url LIKE '%mosaic.scdn.co%')
             ORDER BY added_at DESC
             LIMIT 250`
          )
          .all() as Array<{
          id: string;
          title: string;
          artist: string;
          artwork_url: string;
          external_id: string;
        }>);

    const needsArt = queryRows.filter(
      (r) => !r.artwork_url || r.artwork_url.includes('mosaic.scdn.co')
    );
    if (needsArt.length === 0) return;

    const updateArtStmt = db.prepare(
      `UPDATE tracks
       SET artwork_url = CASE WHEN ? != '' THEN ? ELSE artwork_url END,
           external_id = CASE WHEN external_id = '' AND ? != '' THEN ? ELSE external_id END
       WHERE id = ?`
    );

    const processSlice = async (
      batch: Array<{ id: string; title: string; artist: string }>,
      concurrency = 4
    ) => {
      for (let i = 0; i < batch.length; i += concurrency) {
        const chunk = batch.slice(i, i + concurrency);
        await Promise.all(
          chunk.map(async (row) => {
            try {
              const found = await resolveTrackOriginalArtwork(row.title, row.artist);
              if (found.artworkUrl || found.matchedVideoId) {
                updateArtStmt.run(
                  found.artworkUrl || '',
                  found.artworkUrl || '',
                  found.matchedVideoId || '',
                  found.matchedVideoId || '',
                  row.id
                );
              }
            } catch {
              // Ignore per-track artwork lookup failures
            }
          })
        );
      }
    };

    if (maxImmediate > 0) {
      await processSlice(needsArt.slice(0, maxImmediate), 4);
      const rest = needsArt.slice(maxImmediate);
      if (rest.length > 0) {
        void (async () => {
          if (artworkEnrichRunning) return;
          artworkEnrichRunning = true;
          try {
            await processSlice(rest, 3);
          } finally {
            artworkEnrichRunning = false;
          }
        })();
      }
      return;
    }

    if (artworkEnrichRunning) return;
    artworkEnrichRunning = true;
    try {
      await processSlice(needsArt, 3);
    } finally {
      artworkEnrichRunning = false;
    }
  };

  // Repair any legacy imported tracks that received a playlist mosaic cover on startup
  setTimeout(() => {
    void enrichTrackArtworks();
  }, 2500);

  app.post('/api/tracks/enrich-artwork', async (_req, res) => {
    void enrichTrackArtworks();
    res.json({ ok: true, tracks: getAllTracks(db) });
  });

  // --- Keyless Playlist URL Importer (Transactional, Deduplicated, Per-Song Artwork) ---
  app.post('/api/playlists/import-url', async (req, res) => {
    const { url, queueDownloads = false, bitrateKbps } = req.body as {
      url?: string;
      queueDownloads?: boolean;
      bitrateKbps?: 320 | 246;
    };
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl) {
      res.status(400).json({ error: 'Paste a public playlist or album URL to import.' });
      return;
    }
    const resolved = await resolveSpotdlInput(cleanUrl);
    if (!resolved.ok || resolved.items.length === 0) {
      res.status(422).json({ error: resolved.error || 'Could not read tracks from that URL.' });
      return;
    }

    const plName = sanitizeDisplayLabel(resolved.collectionTitle, 'Imported Playlist');
    const itemsToImport = resolved.items.slice(0, 500);
    const spParsed = parseSpotifyUrl(cleanUrl);
    const ytSingleId = parseYouTubeVideoId(cleanUrl);

    const txResult = importPlaylistItemsTransactional(db, {
      playlistName: plName,
      playlistArtworkUrl: resolved.artworkUrl || itemsToImport.find((i) => i.artworkUrl)?.artworkUrl || '',
      items: itemsToImport.map((item) => ({
        id: item.id,
        title: sanitizeDisplayLabel(item.title, item.title),
        artist: sanitizeDisplayLabel(item.artist, 'Unknown Artist'),
        album: sanitizeDisplayLabel(item.album, plName),
        durationSec: item.durationSec,
        artworkUrl: item.artworkUrl,
        videoId: item.videoId || (itemsToImport.length === 1 && ytSingleId ? ytSingleId : undefined),
        spotifyId:
          item.id?.startsWith('sp-trk-')
            ? item.id.slice('sp-trk-'.length)
            : itemsToImport.length === 1 && spParsed?.type === 'track'
              ? spParsed.id
              : undefined,
        sourceUrl: itemsToImport.length === 1 ? cleanUrl : undefined,
        provider: item.provider,
        encryptedMediaUrl: item.encryptedMediaUrl,
      })),
    });

    if (txResult.needsArtworkIds.length > 0) {
      await Promise.race([
        enrichTrackArtworks(txResult.needsArtworkIds, 12),
        new Promise((r) => setTimeout(r, 4500)),
      ]);
    }

    const settings = getSettings(db);
    const defaultBitrate: 320 | 246 = bitrateKbps === 246 || settings.streamBitrateKbps === 246 ? 246 : 320;
    let queuedDownloads = 0;
    if (queueDownloads) {
      for (const item of itemsToImport) {
        if (!item.streamable) continue;
        const outcome = enqueueDownloadJobDetailed(db, {
          title: sanitizeDisplayLabel(item.title, item.title),
          artist: sanitizeDisplayLabel(item.artist, 'Unknown Artist'),
          album: sanitizeDisplayLabel(item.album, plName),
          artworkUrl: item.artworkUrl && !item.artworkUrl.includes('mosaic.scdn.co') ? item.artworkUrl : '',
          bitrateKbps: defaultBitrate,
          durationSec: item.durationSec || 210,
          videoId: item.videoId,
          spotifyId: item.id?.startsWith('sp-trk-') ? item.id.slice('sp-trk-'.length) : undefined,
          sourceUrl: itemsToImport.length === 1 ? cleanUrl : undefined,
          encryptedMediaUrl: item.encryptedMediaUrl,
          provider: item.provider,
        });
        if (!outcome.deduplicated) {
          queuedDownloads++;
        }
      }
    }

    res.status(201).json({
      ok: true,
      playlistId: txResult.playlistId,
      playlistName: txResult.playlistName,
      trackCount: txResult.trackIds.length,
      addedCount: txResult.addedCount,
      alreadyInLibraryCount: txResult.alreadyInLibraryCount,
      failedCount: txResult.failedCount,
      matchedLocalCount: txResult.matchedLocalCount,
      queuedDownloads,
      note: resolved.truncatedAt100Note,
      playlists: getAllPlaylists(db),
      tracks: getAllTracks(db),
      downloads: getAllDownloads(db),
    });
  });

  // --- M3U / CSV / JSON File Playlist Importer (Transactional & Deduplicated) ---
  app.post('/api/playlists/import-entries', async (req, res) => {
    const { name, entries } = req.body as {
      name?: string;
      description?: string;
      entries?: Array<{ title?: string; artist?: string; album?: string }>;
    };
    const plName = String(name || '').trim() || 'Imported Playlist';
    const list = Array.isArray(entries) ? entries.slice(0, 500) : [];
    if (list.length === 0) {
      res.status(400).json({ error: 'No songs found in the imported playlist file.' });
      return;
    }

    const txResult = importPlaylistItemsTransactional(db, {
      playlistName: plName,
      items: list.map((entry) => ({
        title: String(entry.title || '').trim(),
        artist: String(entry.artist || 'Unknown Artist').trim(),
        album: String(entry.album || plName).trim(),
        provider: 'import',
      })),
    });

    if (txResult.needsArtworkIds.length > 0) {
      await Promise.race([
        enrichTrackArtworks(txResult.needsArtworkIds, 12),
        new Promise((r) => setTimeout(r, 4000)),
      ]);
    }

    res.status(201).json({
      ok: true,
      playlistId: txResult.playlistId,
      playlistName: txResult.playlistName,
      trackCount: txResult.trackIds.length,
      addedCount: txResult.addedCount,
      alreadyInLibraryCount: txResult.alreadyInLibraryCount,
      failedCount: txResult.failedCount,
      playlists: getAllPlaylists(db),
      tracks: getAllTracks(db),
    });
  });

  // --- Queue All Songs in a Playlist into Styopify's Download Manager ---
  app.post('/api/playlists/:id/download', (req, res) => {
    const playlist = getAllPlaylists(db).find((p) => p.id === req.params.id);
    if (!playlist) {
      res.status(404).json({ error: 'Playlist not found.' });
      return;
    }
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({ error: 'Online downloads are currently disabled in Privacy settings.' });
      return;
    }
    const tracksById = new Map(getAllTracks(db).map((t) => [t.id, t]));
    const defaultBitrate: 320 | 246 = settings.streamBitrateKbps === 246 ? 246 : 320;
    let queuedCount = 0;
    let skippedLocalCount = 0;

    for (const trackId of playlist.trackIds) {
      const tr = tracksById.get(trackId);
      if (!tr) continue;
      if (tr.sourceType === 'local' && !tr.missing) {
        skippedLocalCount++;
        continue;
      }

      const outcome = enqueueDownloadJobDetailed(db, {
        title: tr.title,
        artist: tr.artist,
        album: tr.album || playlist.name,
        artworkUrl: tr.artworkUrl && !tr.artworkUrl.includes('mosaic.scdn.co') ? tr.artworkUrl : '',
        bitrateKbps: defaultBitrate,
        durationSec: tr.durationSec || 210,
        videoId: tr.externalId,
      });
      if (outcome.reason === 'already-in-library') {
        skippedLocalCount++;
      } else if (!outcome.deduplicated) {
        queuedCount++;
      }
    }

    res.status(201).json({
      ok: true,
      playlistName: playlist.name,
      queuedCount,
      skippedLocalCount,
      downloads: getAllDownloads(db),
    });
  });

  // --- Real Online Multi-Source Search (YouTube Music InnerTube / JioSaavn / Monochrome) ---
  app.get('/api/providers/search', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({ error: 'Enable Online Providers to search live upstream catalogs.' });
      return;
    }
    const q = String(req.query.q || '').trim();
    const source = String(req.query.source || 'ytmusic');
    const filter = String(req.query.filter || 'all') as 'all' | 'songs' | 'videos' | 'albums' | 'artists' | 'playlists';
    if (!q) {
      res.json({ source, items: [] });
      return;
    }

    if (source === 'jiosaavn') {
      const result = await searchJioSaavn(q, 18);
      res.json({ source, items: result.items, error: result.error });
      return;
    }

    if (source === 'monochrome') {
      const result = await searchMonochrome(q, 15);
      res.json({ source, items: result.items, server: result.server, error: result.error });
      return;
    }

    const result = await searchYtMusic(q, filter);
    res.json({ source: 'ytmusic', items: result.items, error: result.error });
  });

  app.get('/api/providers/suggestions', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.json({ suggestions: [] });
      return;
    }
    const q = String(req.query.q || '').trim();
    const suggestions = q ? await fetchYtMusicSuggestions(q) : [];
    res.json({ suggestions });
  });

  app.get('/api/providers/ytmusic/browse/:browseId', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({ error: 'Online providers are disabled in Privacy settings.' });
      return;
    }
    const detail = await fetchYtMusicBrowse(req.params.browseId);
    res.json(detail);
  });

  // --- SpotDL Status, URL/Query Resolver & 320/246 kbps Library Saver ---
  app.get('/api/spotdl/status', async (_req, res) => {
    const tools = await detectSpotdlTools();
    const settings = getSettings(db);
    res.json({
      tools,
      youtubeCookies: getYouTubeCookiesStatus(db),
      defaultBitrateKbps: settings.streamBitrateKbps || 320,
    });
  });

  app.post('/api/spotdl/resolve', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({ error: 'Online providers are disabled in Privacy settings. Enable Online Providers to use SpotDL.' });
      return;
    }
    const { input } = req.body as { input?: string };
    const result = await resolveSpotdlInput(String(input || ''));
    if (!result.ok) {
      res.status(422).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/spotdl/download', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({ error: 'Online providers are disabled in Privacy settings.' });
      return;
    }
    const { title, artist, album, videoId, encryptedMediaUrl, provider, targetBitrate } = req.body as {
      title?: string;
      artist?: string;
      album?: string;
      videoId?: string;
      encryptedMediaUrl?: string;
      provider?: string;
      targetBitrate?: 320 | 246 | 'original';
    };
    if (!String(title || '').trim()) {
      res.status(400).json({ error: 'Track title is required.' });
      return;
    }
    const result = await downloadSpotdlTrackToLibrary(db, {
      title: String(title || '').trim(),
      artist: String(artist || 'Unknown Artist').trim(),
      album: album ? String(album).trim() : undefined,
      videoId,
      encryptedMediaUrl,
      provider,
      targetBitrate: targetBitrate ?? settings.streamBitrateKbps ?? 320,
    });
    if (!result.ok) {
      res.status(502).json(result);
      return;
    }
    res.json({
      ...result,
      tracks: getAllTracks(db),
      folders: getWatchedFolders(db),
    });
  });

  // --- Optional Encrypted YouTube Cookies Integration (Never returns raw cookie values) ---
  app.get('/api/providers/youtube-cookies/status', (_req, res) => {
    res.json(getYouTubeCookiesStatus(db));
  });

  app.post('/api/providers/youtube-cookies', (req, res) => {
    const { cookiesText } = req.body as { cookiesText?: string };
    const saved = saveYouTubeCookies(db, String(cookiesText || ''));
    if (!saved.ok) {
      res.status(400).json(saved);
      return;
    }
    res.json(saved);
  });

  app.delete('/api/providers/youtube-cookies', (_req, res) => {
    const status = clearYouTubeCookies(db);
    res.json({ ok: true, status });
  });

  app.post('/api/providers/youtube-cookies/test', async (_req, res) => {
    const probe = await resolveYtMusicAudioStream('4D7u5KF7SP8', { db, preferredKbps: 320 });
    res.json({
      ok: probe.ok,
      clientUsed: probe.clientUsed || null,
      bitrateKbps: probe.bitrate ? Math.round(probe.bitrate / 1000) : null,
      reason: probe.ok
        ? `Direct YouTube scrape succeeded via ${probe.clientUsed} (${probe.bitrate ? Math.round(probe.bitrate / 1000) : '?'} kbps).`
        : probe.reason || 'YouTube did not return a direct audio stream.',
      cookieStatus: getYouTubeCookiesStatus(db),
    });
  });

  // --- Real Audio Stream Resolver (SpotDL + YouTube Scraping + 320/246 kbps FFmpeg) ---
  app.post('/api/providers/resolve-stream', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({ error: 'Online providers are disabled in Privacy settings.' });
      return;
    }
    const { provider, videoId, encryptedMediaUrl, bitrate, title, artist, durationSec } = req.body as {
      provider?: string;
      videoId?: string;
      encryptedMediaUrl?: string;
      bitrate?: 320 | 246 | 160 | 96 | 'original';
      title?: string;
      artist?: string;
      durationSec?: number;
    };

    const chosenBitrate = bitrate ?? settings.streamBitrateKbps ?? 320;

    // Fast path: if an identical studio/version track is already saved locally on disk, play it instantly!
    if (title || videoId) {
      const localMatch = findExistingTrackForImport(
        db,
        {
          title: title || '',
          artist: artist || '',
          durationSec,
          videoId,
        },
        { preferLocalOnly: true }
      );
      if (localMatch && localMatch.track.sourceType === 'local' && !localMatch.fileMissingOnDisk) {
        res.json({
          ok: true,
          playbackMode: 'audio',
          matchedVideoId: localMatch.track.externalId || videoId,
          backupVideoIds: [],
          streamUrl: `/api/audio/${encodeURIComponent(localMatch.track.id)}`,
          qualityLabel: localMatch.track.format || 'Local',
        });
        return;
      }
    }

    const resolved = await resolveSpotdlPlayableStream(db, {
      provider,
      videoId,
      encryptedMediaUrl,
      title,
      artist,
      durationSec,
      targetBitrate: chosenBitrate,
    });

    if (!resolved.ok || !resolved.upstreamUrl) {
      const fallbackVideoId =
        resolved.matchedVideoId ||
        (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId) ? videoId : undefined);
      if (fallbackVideoId) {
        res.json({
          ok: true,
          playbackMode: 'youtube-embed',
          matchedVideoId: fallbackVideoId,
          backupVideoIds: resolved.backupVideoIds || [],
          streamUrl: `yt-embed://${fallbackVideoId}`,
          qualityLabel: 'YouTube Audio',
        });
        return;
      }
      res.status(502).json({
        ok: false,
        error: resolved.error || 'Unable to resolve playable audio stream.',
      });
      return;
    }

    const check = validateSafeExternalUrl(resolved.upstreamUrl, MEDIA_STREAM_HOSTS);
    if (!check.ok) {
      res.status(403).json({ ok: false, error: check.reason });
      return;
    }

    const cleanQuality = sanitizeDisplayLabel(
      resolved.qualityLabel,
      chosenBitrate === 'original' ? 'Original' : `${chosenBitrate} kbps`
    );

    res.json({
      ok: true,
      playbackMode: 'audio',
      matchedVideoId: resolved.matchedVideoId,
      backupVideoIds: resolved.backupVideoIds || [],
      streamUrl: registerProxyStream(
        resolved.upstreamUrl,
        resolved.mimeType || 'audio/mp4',
        resolved.transcodeKbps,
        resolved.userAgent,
        {
          isHls: resolved.isHls,
          fallbackSources: resolved.fallbackSources,
          trackHint: { title, artist, durationSec },
        }
      ),
      qualityLabel: cleanQuality,
    });
  });

  app.get('/api/providers/stream-proxy', async (req, res) => {
    const token = String(req.query.token || '');
    const entry = streamProxyTokens.get(token);
    if (!entry || entry.expiresAt < Date.now()) {
      res.status(404).json({ error: 'Stream token expired or invalid' });
      return;
    }
    const check = validateSafeExternalUrl(entry.url, MEDIA_STREAM_HOSTS);
    if (!check.ok) {
      res.status(403).json({ error: check.reason });
      return;
    }

    const effectiveUserAgent =
      entry.userAgent ||
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36';

    // Real-time FFmpeg bitrate transcode (only when explicitly requested; waits for first byte before 200 OK)
    if (entry.transcodeKbps === 320 || entry.transcodeKbps === 246) {
      const ffRuntime = await detectFfmpegRuntime();
      if (ffRuntime.available && ffRuntime.ffmpegPath && ffRuntime.encoders.libmp3lame) {
        const targetKbps = entry.transcodeKbps;
        const ffArgs = [
          '-hide_banner',
          '-loglevel',
          'error',
          '-user_agent',
          effectiveUserAgent,
        ];
        if (/googlevideo\.com/i.test(entry.url)) {
          ffArgs.push('-headers', 'Origin: https://www.youtube.com\r\nReferer: https://www.youtube.com/\r\n');
        }
        ffArgs.push(
          '-i',
          entry.url,
          '-vn',
          '-c:a',
          'libmp3lame',
          '-b:a',
          `${targetKbps}k`,
          '-f',
          'mp3',
          'pipe:1'
        );
        const ff = spawn(ffRuntime.ffmpegPath, ffArgs, { shell: false });
        req.on('close', () => {
          if (!ff.killed) ff.kill('SIGKILL');
        });
        let sentHeaders = false;
        ff.stdout.on('data', (chunk: Buffer) => {
          if (!sentHeaders) {
            sentHeaders = true;
            res.status(200);
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Cache-Control', 'no-store');
          }
          if (!res.writableEnded) res.write(chunk);
        });
        ff.on('error', () => {
          if (!res.headersSent) res.status(502).json({ code: 'FFMPEG_MISSING', error: 'Audio transcode failed to start.' });
          else if (!res.writableEnded) res.end();
        });
        ff.on('close', () => {
          if (!sentHeaders && !res.headersSent) {
            res.status(502).json({ code: 'SOURCE_UNAVAILABLE', error: 'Upstream audio stream returned empty data.' });
          } else if (!res.writableEnded) {
            res.end();
          }
        });
        return;
      }
    }

    const candidates: ProxyFallbackSource[] = [
      { url: entry.url, mimeType: entry.mimeType || 'audio/mp4', userAgent: effectiveUserAgent, isHls: entry.isHls },
      ...(entry.fallbackSources || []),
    ];
    let triedLazySoundCloud = false;
    let triedFreshReResolve = false;

    for (let idx = 0; idx < candidates.length; idx++) {
      const candidate = candidates[idx];
      const candCheck = validateSafeExternalUrl(candidate.url, MEDIA_STREAM_HOSTS);
      if (!candCheck.ok) continue;

      // Never proxy an already-expired signed CDN URL; trigger fresh re-resolve immediately
      if (isStreamUrlExpired(candidate.url, 30)) {
        if (!triedFreshReResolve && entry.trackHint?.title) {
          triedFreshReResolve = true;
          const refreshed = await resolveSpotdlPlayableStream(db, {
            title: entry.trackHint.title,
            artist: entry.trackHint.artist,
            durationSec: entry.trackHint.durationSec,
            skipYouTube: /googlevideo\.com/i.test(candidate.url),
          });
          if (refreshed.ok && refreshed.upstreamUrl) {
            candidates.push({
              url: refreshed.upstreamUrl,
              mimeType: refreshed.mimeType || 'audio/mp4',
              userAgent: refreshed.userAgent || effectiveUserAgent,
              isHls: refreshed.isHls,
            });
          }
        }
        continue;
      }

      const candUa = candidate.userAgent || effectiveUserAgent;
      const shouldLocalCache =
        Boolean(candidate.isHls) ||
        candidate.url.includes('.m3u8') ||
        candidate.url.includes('tracks.monochrome.st');

      if (shouldLocalCache) {
        try {
          const cached = getCachedStreamInfo(candidate.url);
          if (cached) {
            serveCachedAudioFile(req, res, cached);
            return;
          }
          const dl = startProgressiveCacheDownload(
            candidate.url,
            candidate.mimeType || 'audio/flac',
            candUa,
            Boolean(candidate.isHls)
          );
          await serveProgressiveDownload(req, res, dl);
          return;
        } catch {
          if (res.headersSent) {
            if (!res.writableEnded) res.end();
            return;
          }
          if (idx === candidates.length - 1 && !triedLazySoundCloud && entry.trackHint?.title) {
            triedLazySoundCloud = true;
            const sc = await findBestSoundCloudStream(
              entry.trackHint.title,
              entry.trackHint.artist || '',
              entry.trackHint.durationSec
            );
            if (sc.ok && sc.streamUrl) {
              candidates.push({
                url: sc.streamUrl,
                mimeType: sc.mimeType || 'audio/mp4',
                userAgent: effectiveUserAgent,
                isHls: sc.isHls,
              });
            }
          }
          continue;
        }
      }

      // Direct proxy with 1-time transient retry + 403/410 fresh failover
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const headers: Record<string, string> = {
            'User-Agent': candUa,
          };
          if (/googlevideo\.com/i.test(candidate.url)) {
            headers.Origin = 'https://www.youtube.com';
            headers.Referer = 'https://www.youtube.com/';
          }
          if (req.headers.range) headers.Range = String(req.headers.range);
          const upstream = await fetch(candidate.url, {
            headers,
            signal: AbortSignal.timeout(15000),
          });
          if (!upstream.ok && upstream.status !== 206) {
            if (attempt === 0 && upstream.status >= 500) {
              await new Promise((r) => setTimeout(r, 350));
              continue;
            }
            if ((upstream.status === 403 || upstream.status === 410) && !triedFreshReResolve && entry.trackHint?.title) {
              triedFreshReResolve = true;
              const refreshed = await resolveSpotdlPlayableStream(db, {
                title: entry.trackHint.title,
                artist: entry.trackHint.artist,
                durationSec: entry.trackHint.durationSec,
                skipYouTube: /googlevideo\.com/i.test(candidate.url),
              });
              if (refreshed.ok && refreshed.upstreamUrl && refreshed.upstreamUrl !== candidate.url) {
                candidates.push({
                  url: refreshed.upstreamUrl,
                  mimeType: refreshed.mimeType || 'audio/mp4',
                  userAgent: refreshed.userAgent || effectiveUserAgent,
                  isHls: refreshed.isHls,
                });
              }
            }
            break;
          }
          const rawCt = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (rawCt.includes('text/html') || rawCt.includes('application/json')) {
            break;
          }
          const isGenericBinary = !rawCt || rawCt === 'application/octet-stream' || rawCt === 'binary/octet-stream';
          const resolvedCt = isGenericBinary ? (candidate.mimeType || 'audio/mp4') : rawCt;
          res.status(upstream.status);
          res.setHeader('Content-Type', resolvedCt);
          res.setHeader('Accept-Ranges', 'bytes');
          const len = upstream.headers.get('content-length');
          if (len) res.setHeader('Content-Length', len);
          const cr = upstream.headers.get('content-range');
          if (cr) res.setHeader('Content-Range', cr);
          if (upstream.body) {
            const reader = upstream.body.getReader();
            let closed = false;
            req.on('close', () => {
              closed = true;
              void reader.cancel().catch(() => {});
            });
            const pump = async () => {
              while (!closed) {
                const { done, value } = await reader.read();
                if (done || closed) break;
                if (!res.writableEnded) res.write(Buffer.from(value));
              }
              if (!res.writableEnded) res.end();
            };
            await pump();
          } else {
            res.end();
          }
          return;
        } catch {
          if (res.headersSent) {
            if (!res.writableEnded) res.end();
            return;
          }
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 350));
            continue;
          }
        }
      }
    }

    if (!res.headersSent) {
      res.status(502).json({
        code: 'SOURCE_UNAVAILABLE',
        error: redactSensitiveUrl('Upstream media stream closed or unreachable.'),
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  });

  // --- Wikipedia Artist Biography ---
  app.get('/api/artist/bio', async (req, res) => {
    const settings = getSettings(db);
    if (!settings.onlineProvidersEnabled) {
      res.status(403).json({ error: 'Enable Online Providers to fetch Wikipedia artist biographies.' });
      return;
    }
    const artist = String(req.query.artist || '').trim();
    if (!artist) {
      res.status(400).json({ error: 'artist query parameter is required' });
      return;
    }
    const result = await fetchWikipediaArtistBio(artist);
    if (!result.bio) {
      res.status(404).json({ error: result.error || 'No Wikipedia biography found' });
      return;
    }
    res.json({ bio: result.bio });
  });

  // --- Real Live Provider Health Probes (Never assumes healthy!) ---
  app.get('/api/providers/health', (_req, res) => {
    res.json({ providers: getCachedHealthResults() });
  });

  app.post('/api/providers/health', async (_req, res) => {
    const providers = await runLiveHealthProbes();
    res.json({ providers, checkedAt: new Date().toISOString() });
  });

  // --- Real OAuth 2.0 / Audioscrobbler / MusicKit Account Integrations ---
  app.get('/api/oauth/status', (req, res) => {
    const baseUrl = resolveRedirectBaseUrl(req.get('host'), req.protocol);
    res.json({
      baseUrl,
      accounts: getAllOAuthStatuses(db),
    });
  });

  app.get('/api/oauth/:provider/url', (req, res) => {
    const provider = req.params.provider as SupportedAccountProvider;
    const baseUrl = resolveRedirectBaseUrl(req.get('host'), req.protocol);
    const result = buildOAuthAuthorizeUrl(provider, baseUrl);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  const oauthCallbackHandler = async (req: express.Request, res: express.Response) => {
    const provider = req.params.provider as SupportedAccountProvider;
    const query: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.query)) {
      query[k] = typeof v === 'string' ? v : undefined;
    }
    const result = await handleOAuthCallback(db, provider, query);
    const expectedOrigin = resolveRedirectBaseUrl(req.get('x-forwarded-host') || req.get('host'), req.protocol);
    const safePayload = escapeHtmlScriptJson({
      type: result.ok ? 'OAUTH_AUTH_SUCCESS' : 'OAUTH_AUTH_ERROR',
      provider,
      username: result.username || '',
      error: result.error || '',
    });
    const safeOrigin = escapeHtmlScriptJson(expectedOrigin);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'");
    res.send(`<!doctype html><html><body style="font-family:system-ui;background:#070709;color:#f4f4f5;padding:24px;">
      <p>${result.ok ? 'Authorization complete. Returning to Styopify...' : 'Authorization did not complete. You may close this window.'}</p>
      <script>
        if (window.opener) {
          window.opener.postMessage(${safePayload}, ${safeOrigin});
          window.close();
        }
      </script>
    </body></html>`);
  };

  app.get('/auth/callback/:provider', oauthCallbackHandler);
  app.get('/auth/callback/:provider/', oauthCallbackHandler);

  app.post('/api/oauth/applemusic/connect', async (req, res) => {
    const { mediaUserToken } = req.body as { mediaUserToken?: string };
    const result = await connectAppleMusicToken(db, String(mediaUserToken || ''));
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ...result, accounts: getAllOAuthStatuses(db) });
  });

  app.post('/api/oauth/:provider/sync', async (req, res) => {
    const provider = req.params.provider as SupportedAccountProvider;
    const result = await syncConnectedAccountPlaylists(db, provider);
    res.status(result.ok ? 200 : 400).json({
      ...result,
      accounts: getAllOAuthStatuses(db),
      playlists: getAllPlaylists(db),
    });
  });

  app.post('/api/oauth/:provider/disconnect', (req, res) => {
    const provider = req.params.provider as SupportedAccountProvider;
    disconnectOAuthAccount(db, provider);
    res.json({ disconnected: true, accounts: getAllOAuthStatuses(db) });
  });

  app.post('/api/scrobble/dispatch', async (req, res) => {
    const { action, title, artist, album, durationSec } = req.body as {
      action?: 'updateNowPlaying' | 'scrobble' | 'love' | 'unlove';
      title?: string;
      artist?: string;
      album?: string;
      durationSec?: number;
    };
    if (!action || !title || !artist) {
      res.status(400).json({ error: 'action, title, and artist are required' });
      return;
    }
    const [lastfm, librefm] = await Promise.all([
      dispatchAudioscrobblerEvent(db, 'lastfm', action, { title, artist, album, durationSec }),
      dispatchAudioscrobblerEvent(db, 'librefm', action, { title, artist, album, durationSec }),
    ]);
    res.json({ lastfm, librefm });
  });

  app.get('/api/scrobble/queue', (_req, res) => {
    res.json(getScrobbleQueueStats(db));
  });

  app.post('/api/scrobble/flush', async (_req, res) => {
    const result = await flushPendingScrobbles(db);
    res.json(result);
  });

  // --- Unified Search (SQLite FTS5 + Settings Search + History) ---
  app.get('/api/search', (req, res) => {
    const q = String(req.query.q || '').trim();
    const historyRows = db
      .prepare('SELECT query, searched_at FROM search_history ORDER BY searched_at DESC LIMIT 12')
      .all() as Array<{ query: string; searched_at: string }>;

    if (!q) {
      res.json({ tracks: [], playlists: [], settings: [], history: historyRows });
      return;
    }

    if (req.query.save === '1') {
      db.prepare(
        `INSERT INTO search_history (query, searched_at) VALUES (?, ?)
         ON CONFLICT(query) DO UPDATE SET searched_at = excluded.searched_at`
      ).run(q, new Date().toISOString());
    }

    // Parameterized safe search via LIKE + FTS prefix matching
    const likePattern = `%${q}%`;
    const matchedTracks = db
      .prepare(
        `SELECT * FROM tracks
         WHERE title LIKE ? OR artist LIKE ? OR album LIKE ? OR genre LIKE ?
         ORDER BY play_count DESC, title ASC`
      )
      .all(likePattern, likePattern, likePattern, likePattern) as Array<Record<string, unknown>>;

    const allPlaylists = getAllPlaylists(db).filter(
      (pl) =>
        pl.name.toLowerCase().includes(q.toLowerCase()) ||
        pl.description.toLowerCase().includes(q.toLowerCase())
    );

    const matchedSettings = searchSettings(q);

    res.json({
      tracks: matchedTracks.map(mapTrackRow),
      playlists: allPlaylists,
      settings: matchedSettings,
      history: historyRows,
    });
  });

  app.delete('/api/search/history', (_req, res) => {
    db.exec('DELETE FROM search_history;');
    res.json({ cleared: true });
  });

  // --- Playlists CRUD + Reorder + M3U/JSON Import ---
  app.post('/api/playlists', (req, res) => {
    const { name, description, trackIds } = req.body as {
      name?: string;
      description?: string;
      trackIds?: string[];
    };
    const trimmed = String(name || '').trim();
    if (!trimmed) {
      res.status(400).json({ error: 'Playlist name is required' });
      return;
    }
    const id = generateId('pl');
    const now = new Date().toISOString();
    const countRow = db.prepare('SELECT COUNT(*) AS c FROM playlists').get() as { c: number };
    const firstTrack = trackIds?.[0]
      ? (db.prepare('SELECT artwork_url FROM tracks WHERE id = ?').get(trackIds[0]) as { artwork_url: string } | undefined)
      : undefined;

    db.prepare(
      `INSERT INTO playlists (id, name, description, artwork_url, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, trimmed, String(description || '').trim(), firstTrack?.artwork_url || '', Number(countRow?.c || 0), now, now);

    if (Array.isArray(trackIds)) {
      const stmt = db.prepare(
        'INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)'
      );
      trackIds.forEach((tid, idx) => stmt.run(id, tid, idx, now));
    }

    res.status(201).json({ playlists: getAllPlaylists(db), createdId: id });
  });

  app.patch('/api/playlists/:id', (req, res) => {
    const { name, description, trackIds } = req.body as {
      name?: string;
      description?: string;
      trackIds?: string[];
    };
    const existing = db.prepare('SELECT * FROM playlists WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Playlist not found' });
      return;
    }

    const now = new Date().toISOString();
    const nextName = name !== undefined ? String(name).trim() || String(existing.name) : String(existing.name);
    const nextDesc = description !== undefined ? String(description).trim() : String(existing.description || '');

    let nextArt = String(existing.artwork_url || '');
    if (Array.isArray(trackIds)) {
      db.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?').run(req.params.id);
      const stmt = db.prepare(
        'INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)'
      );
      trackIds.forEach((tid, idx) => stmt.run(req.params.id, tid, idx, now));
      if (trackIds[0]) {
        const t = db.prepare('SELECT artwork_url FROM tracks WHERE id = ?').get(trackIds[0]) as
          | { artwork_url: string }
          | undefined;
        if (t?.artwork_url) nextArt = t.artwork_url;
      }
    }

    db.prepare('UPDATE playlists SET name = ?, description = ?, artwork_url = ?, updated_at = ? WHERE id = ?').run(
      nextName,
      nextDesc,
      nextArt,
      now,
      req.params.id
    );
    res.json({ playlists: getAllPlaylists(db) });
  });

  app.delete('/api/playlists/:id', (req, res) => {
    db.prepare('DELETE FROM playlists WHERE id = ?').run(req.params.id);
    res.json({ playlists: getAllPlaylists(db) });
  });

  // --- Persistent Playback State ---
  app.put('/api/playback-state', (req, res) => {
    const next = savePlaybackState(db, req.body || {});
    res.json({ playbackState: next });
  });

  // --- Real Listening History Events (local + online + imported playlist tracks) ---
  app.get('/api/history/stats', (_req, res) => {
    res.json({ stats: getListeningStats(db) });
  });

  app.post('/api/history/event', (req, res) => {
    const settings = getSettings(db);
    if (settings.pauseHistoryRecording) {
      res.json({ recorded: false, stats: getListeningStats(db), tracks: getAllTracks(db) });
      return;
    }
    const { trackId, listenedSec, completed, trackMeta } = req.body as {
      trackId?: string;
      listenedSec?: number;
      completed?: boolean;
      trackMeta?: {
        title?: string;
        artist?: string;
        album?: string;
        durationSec?: number;
        artworkUrl?: string;
        externalId?: string;
      };
    };
    if (!trackId) {
      res.status(400).json({ error: 'trackId is required' });
      return;
    }
    const now = new Date().toISOString();
    let exists = db.prepare('SELECT id FROM tracks WHERE id = ?').get(trackId);
    if (!exists && trackMeta?.title) {
      db.prepare(
        `INSERT OR IGNORE INTO tracks
          (id, title, artist, album, genre, year, duration_sec, file_path, format, sample_rate, bitrate, file_size,
           artwork_url, accent_color, liked, play_count, added_at, last_played_at, lyrics_raw, lyrics_provider,
           lyrics_offset_ms, source_type, missing, stream_url, external_id, provider_id)
         VALUES (?, ?, ?, ?, 'Music', NULL, ?, ?, '320 kbps', 44100, 320000, 0, ?, '#e4e4e7', 0, 0, ?, ?, '', 'Synced', 0, 'online', 0, '', ?, 'catalog')`
      ).run(
        trackId,
        String(trackMeta.title).trim(),
        String(trackMeta.artist || 'Unknown Artist').trim(),
        String(trackMeta.album || 'Single').trim(),
        Number(trackMeta.durationSec || 0),
        `online://${trackId}`,
        String(trackMeta.artworkUrl || ''),
        now,
        now,
        String(trackMeta.externalId || '')
      );
      rebuildTrackFts(db, trackId);
      exists = db.prepare('SELECT id FROM tracks WHERE id = ?').get(trackId);
    }
    if (!exists) {
      res.status(404).json({ error: 'Track not found' });
      return;
    }
    const sec = Math.max(1, Number(listenedSec || 0));
    db.prepare(
      'INSERT INTO listening_history (track_id, played_at, listened_sec, completed) VALUES (?, ?, ?, ?)'
    ).run(trackId, now, sec, completed ? 1 : 0);

    db.prepare('UPDATE tracks SET play_count = play_count + 1, last_played_at = ? WHERE id = ?').run(now, trackId);
    res.json({ recorded: true, stats: getListeningStats(db), tracks: getAllTracks(db) });
  });

  app.delete('/api/history', (_req, res) => {
    db.exec('DELETE FROM listening_history;');
    db.exec('UPDATE tracks SET play_count = 0, last_played_at = NULL;');
    res.json({ cleared: true, stats: getListeningStats(db), tracks: getAllTracks(db) });
  });

  // --- Audio Lab Presets ---
  app.post('/api/presets', (req, res) => {
    const { name, config } = req.body as { name?: string; config?: Record<string, unknown> };
    const trimmed = String(name || '').trim();
    if (!trimmed) {
      res.status(400).json({ error: 'Preset name is required' });
      return;
    }
    const id = generateId('preset');
    const merged = { ...DEFAULT_AUDIO_CONFIG, ...(config || {}) };
    db.prepare(
      'INSERT INTO audio_presets (id, name, is_builtin, config_json, created_at) VALUES (?, ?, 0, ?, ?)'
    ).run(id, trimmed, JSON.stringify(merged), new Date().toISOString());
    res.status(201).json({ presets: getAudioPresets(db), createdId: id });
  });

  app.patch('/api/presets/:id', (req, res) => {
    const { name, config } = req.body as { name?: string; config?: Record<string, unknown> };
    const existing = db.prepare('SELECT * FROM audio_presets WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Preset not found' });
      return;
    }
    if (existing.is_builtin) {
      res.status(400).json({ error: 'Built-in presets cannot be overwritten; save as a custom preset instead.' });
      return;
    }
    const nextName = name !== undefined ? String(name).trim() || String(existing.name) : String(existing.name);
    const nextCfg = config !== undefined ? JSON.stringify({ ...DEFAULT_AUDIO_CONFIG, ...config }) : String(existing.config_json);
    db.prepare('UPDATE audio_presets SET name = ?, config_json = ? WHERE id = ?').run(nextName, nextCfg, req.params.id);
    res.json({ presets: getAudioPresets(db) });
  });

  app.delete('/api/presets/:id', (req, res) => {
    const existing = db.prepare('SELECT is_builtin FROM audio_presets WHERE id = ?').get(req.params.id) as
      | { is_builtin: number }
      | undefined;
    if (existing?.is_builtin) {
      res.status(400).json({ error: 'Built-in presets cannot be deleted' });
      return;
    }
    db.prepare('DELETE FROM audio_presets WHERE id = ?').run(req.params.id);
    res.json({ presets: getAudioPresets(db) });
  });

  // --- Sandboxed Module Manager ---
  app.patch('/api/modules/:id', (req, res) => {
    const { enabled, grantedPermissions, settings } = req.body as {
      enabled?: boolean;
      grantedPermissions?: string[];
      settings?: Record<string, unknown>;
    };
    const existing = db.prepare('SELECT * FROM modules WHERE id = ?').get(req.params.id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Module not found' });
      return;
    }

    let nextGranted = JSON.parse(String(existing.granted_permissions_json || '[]')) as string[];
    if (Array.isArray(grantedPermissions)) {
      const audit = auditModulePermissions(grantedPermissions);
      if (!audit.safe) {
        res.status(403).json({
          error: `Blocked unsafe module capabilities: ${audit.rejected.join(', ')}`,
        });
        return;
      }
      nextGranted = audit.allowed;
    }

    const nextEnabled = enabled !== undefined ? enabled : Boolean(existing.enabled);
    const nextSettings = settings !== undefined ? settings : JSON.parse(String(existing.settings_json || '{}'));
    const nextStatus = nextEnabled ? 'active' : 'disabled';

    db.prepare(
      'UPDATE modules SET enabled = ?, granted_permissions_json = ?, settings_json = ?, status = ? WHERE id = ?'
    ).run(nextEnabled ? 1 : 0, JSON.stringify(nextGranted), JSON.stringify(nextSettings), nextStatus, req.params.id);

    res.json({ modules: getModules(db) });
  });

  app.post('/api/modules/install', (req, res) => {
    const { name, version, author, description, kind, permissions } = req.body as {
      name?: string;
      version?: string;
      author?: string;
      description?: string;
      kind?: string;
      permissions?: string[];
    };
    if (!name?.trim()) {
      res.status(400).json({ error: 'Module manifest requires a name' });
      return;
    }
    const audit = auditModulePermissions(Array.isArray(permissions) ? permissions : []);
    if (!audit.safe) {
      res.status(403).json({
        error: `Sandbox rejected module install. Prohibited capabilities requested: ${audit.rejected.join(', ')}`,
      });
      return;
    }
    const id = generateId('mod');
    db.prepare(
      `INSERT INTO modules (id, name, version, author, description, kind, enabled, permissions_json, granted_permissions_json, settings_json, status)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, '{}', 'disabled')`
    ).run(
      id,
      name.trim(),
      String(version || '1.0.0').trim(),
      String(author || 'Community').trim(),
      String(description || 'Sandboxed desktop module').trim(),
      kind || 'visualizer',
      JSON.stringify(audit.allowed),
      JSON.stringify(audit.allowed)
    );
    res.status(201).json({ modules: getModules(db), installedId: id });
  });

  app.delete('/api/modules/:id', (req, res) => {
    if (req.params.id.startsWith('mod-ambient') || req.params.id.startsWith('mod-glow')) {
      res.status(400).json({ error: 'Core built-in modules can be disabled but not uninstalled' });
      return;
    }
    db.prepare('DELETE FROM modules WHERE id = ?').run(req.params.id);
    res.json({ modules: getModules(db) });
  });

  // --- Integrations Config (Never accepts raw passwords) ---
  app.patch('/api/integrations/:providerId', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    if ('password' in body || 'rawPassword' in body) {
      res.status(400).json({ error: 'Styopify never accepts or stores raw service passwords.' });
      return;
    }
    const existing = db.prepare('SELECT * FROM integrations WHERE provider_id = ?').get(req.params.providerId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Integration not found' });
      return;
    }
    const nextEnabled = body.enabled !== undefined ? Boolean(body.enabled) : Boolean(existing.enabled);
    const nextUsername = body.username !== undefined ? String(body.username).trim() : String(existing.username || '');
    const safeConfig = stripSecretsDeep(
      body.config && typeof body.config === 'object'
        ? body.config
        : JSON.parse(String(existing.config_json || '{}'))
    );
    db.prepare('UPDATE integrations SET enabled = ?, username = ?, config_json = ?, updated_at = ? WHERE provider_id = ?').run(
      nextEnabled ? 1 : 0,
      nextUsername,
      JSON.stringify(safeConfig),
      new Date().toISOString(),
      req.params.providerId
    );
    res.json({ integrations: getIntegrations(db) });
  });

  // --- Settings Persistence & Reset ---
  app.patch('/api/settings', (req, res) => {
    const updated = saveSettingsPatch(db, req.body || {});
    res.json({ settings: updated });
  });

  app.post('/api/settings/reset', (_req, res) => {
    db.exec('DELETE FROM settings;');
    const reset = saveSettingsPatch(db, DEFAULT_SETTINGS);
    res.json({ settings: reset });
  });

  // --- Secret-Free Backup & Safe Merge Restore ---
  app.get('/api/backup/export', (_req, res) => {
    const settings = stripSecretsDeep(getSettings(db));
    const playlists = getAllPlaylists(db);
    const presets = getAudioPresets(db).filter((p) => !p.isBuiltin);
    const tracks = getAllTracks(db);
    const modules = getModules(db);

    const backup: BackupSummary = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      app: 'Styopify',
      secretsStripped: true,
      counts: {
        tracks: tracks.length,
        playlists: playlists.length,
        audioPresets: presets.length,
        modules: modules.length,
        settingsKeys: Object.keys(settings).length,
      },
      payload: stripSecretsDeep({
        settings,
        playlists,
        audioPresets: presets,
        trackMetadataOverrides: tracks.map((t) => ({
          filePath: t.filePath,
          title: t.title,
          artist: t.artist,
          album: t.album,
          genre: t.genre,
          liked: t.liked,
          lyricsRaw: t.lyricsRaw,
          lyricsOffsetMs: t.lyricsOffsetMs,
        })),
      }),
    };

    res.json(backup);
  });

  app.post('/api/backup/restore', (req, res) => {
    const { backup, mode } = req.body as { backup?: BackupSummary; mode?: 'merge' | 'settings-only' };
    if (!backup || (backup.app !== 'Styopify' && backup.app !== 'Mochy-Desktop') || !backup.payload) {
      res.status(400).json({ error: 'Invalid Styopify backup file' });
      return;
    }

    const safePayload = stripSecretsDeep(backup.payload);
    let restoredPlaylists = 0;
    let restoredPresets = 0;
    let updatedTracks = 0;

    if (safePayload.settings) {
      saveSettingsPatch(db, safePayload.settings);
    }

    if (mode !== 'settings-only') {
      const now = new Date().toISOString();
      // Merge playlists without silently wiping existing ones
      if (Array.isArray(safePayload.playlists)) {
        for (const pl of safePayload.playlists) {
          const exists = db.prepare('SELECT id FROM playlists WHERE name = ?').get(pl.name);
          if (!exists) {
            const newId = generateId('pl');
            db.prepare(
              `INSERT INTO playlists (id, name, description, artwork_url, sort_order, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            ).run(newId, pl.name, pl.description || '', pl.artworkUrl || '', pl.sortOrder || 0, now, now);
            const addTrk = db.prepare(
              'INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)'
            );
            (pl.trackIds || []).forEach((tid, idx) => {
              const tExists = db.prepare('SELECT id FROM tracks WHERE id = ?').get(tid);
              if (tExists) addTrk.run(newId, tid, idx, now);
            });
            restoredPlaylists++;
          }
        }
      }

      if (Array.isArray(safePayload.audioPresets)) {
        for (const pr of safePayload.audioPresets) {
          const exists = db.prepare('SELECT id FROM audio_presets WHERE name = ?').get(pr.name);
          if (!exists && !pr.isBuiltin) {
            const { id: _id, name, isBuiltin: _b, ...cfg } = pr;
            db.prepare(
              'INSERT INTO audio_presets (id, name, is_builtin, config_json, created_at) VALUES (?, ?, 0, ?, ?)'
            ).run(generateId('preset'), name, JSON.stringify({ ...DEFAULT_AUDIO_CONFIG, ...cfg }), now);
            restoredPresets++;
          }
        }
      }

      if (Array.isArray(safePayload.trackMetadataOverrides)) {
        for (const ov of safePayload.trackMetadataOverrides) {
          const tRow = db.prepare('SELECT id FROM tracks WHERE file_path = ?').get(ov.filePath) as
            | { id: string }
            | undefined;
          if (tRow) {
            db.prepare(
              `UPDATE tracks SET title = ?, artist = ?, album = ?, genre = ?, liked = ?, lyrics_raw = ?, lyrics_offset_ms = ? WHERE id = ?`
            ).run(
              ov.title,
              ov.artist,
              ov.album,
              ov.genre,
              ov.liked ? 1 : 0,
              ov.lyricsRaw || '',
              Number(ov.lyricsOffsetMs || 0),
              tRow.id
            );
            rebuildTrackFts(db, tRow.id);
            updatedTracks++;
          }
        }
      }
    }

    res.json({
      restored: true,
      mode: mode || 'merge',
      summary: { restoredPlaylists, restoredPresets, updatedTracks },
      settings: getSettings(db),
      playlists: getAllPlaylists(db),
      presets: getAudioPresets(db),
      tracks: getAllTracks(db),
    });
  });

  // --- Direct Release Artifact Download (no in-app UI; strictly confined to ./release/*.deb) ---
  app.get('/release/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[A-Za-z0-9._-]+\.deb$/.test(filename)) {
      res.status(404).send('Installer artifact not found.');
      return;
    }
    const releaseDir = path.resolve(process.cwd(), 'release');
    const targetPath = path.resolve(releaseDir, filename);
    if (!isPathConfined(releaseDir, targetPath) || !fs.existsSync(targetPath)) {
      res.status(404).send('Installer artifact not found.');
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.debian.binary-package');
    res.download(targetPath, filename);
  });

  // --- Vite / Static Frontend Serving ---
  if (process.env.NODE_ENV !== 'production') {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(/* @vite-ignore */ vitePkg);
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(disableHmr ? { hmr: false, ws: false as const } : {}),
      },
      appType: 'spa',
    });
    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export const ErrorOverlay = class {};
`);
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir =
      options?.distDir ||
      process.env.STYOPIFY_DIST_DIR ||
      process.env.MOCHY_DIST_DIR ||
      path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const bindHost =
    options?.host ||
    process.env.STYOPIFY_BIND_HOST?.trim() ||
    process.env.MOCHY_BIND_HOST?.trim() ||
    // Loopback by default. Binding to a LAN interface is opt-in via STYOPIFY_BIND_HOST.
    (process.env.STYOPIFY_DESKTOP_LOCAL === '1' || process.env.MOCHY_DESKTOP_LOCAL === '1'
      ? '127.0.0.1'
      : '127.0.0.1');
  const requestedPort =
    options?.port !== undefined
      ? options.port
      : process.env.PORT !== undefined
        ? Number(process.env.PORT)
        : PORT;

  syncFolderWatchers();

  return await new Promise((resolve, reject) => {
    const server = app.listen(requestedPort, bindHost, () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
      console.log(
        `Styopify server listening on http://${bindHost === '0.0.0.0' ? 'localhost' : bindHost}:${actualPort}`
      );
      resolve({
        port: actualPort,
        host: bindHost,
        close: () =>
          new Promise<void>((resClose) => {
            stopAllFolderWatchers();
            discordRpcClient.clearActivity();
            discordRpcClient.disconnect();
            server.close(() => resClose());
          }),
      });
    });
    server.on('error', reject);
  });
}

if (process.env.STYOPIFY_EMBEDDED_SERVER !== '1' && process.env.MOCHY_EMBEDDED_SERVER !== '1') {
  startServer()
    .then((handle) => {
      const gracefulExit = () => {
        void handle.close().finally(() => process.exit(0));
      };
      process.once('SIGINT', gracefulExit);
      process.once('SIGTERM', gracefulExit);
    })
    .catch((err) => {
      console.error('Failed to start Styopify server:', err);
      process.exit(1);
    });
}
