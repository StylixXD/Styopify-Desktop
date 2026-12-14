import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { isStreamUrlExpired } from '../../core/errorHandling';
import {
  parseInnerTubeHomeFeed,
  parseInnerTubeSearch,
  parseInnerTubeSuggestions,
} from '../../core/providerParsers';
import { UPSTREAM_PROVIDER_HOSTS, validateSafeExternalUrl } from '../../core/securityLogic';
import type { DiscoverSection, OnlineTrackItem } from '../../core/types';
import { getYouTubeAuthHeaders, withTempYouTubeCookieFile } from './youtubeCookies';

const execFileAsync = promisify(execFile);

const YTM_ORIGIN = 'https://music.youtube.com';
const YT_ORIGIN = 'https://www.youtube.com';
const USER_AGENT_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const WEB_REMIX_CONTEXT = {
  client: {
    clientName: 'WEB_REMIX',
    clientVersion: '1.20250317.01.00',
    hl: 'en',
    gl: 'US',
  },
};

const FILTER_PARAMS: Record<string, string> = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
  videos: 'EgWKAQIQAWoKEAkQChAFEAMQBA%3D%3D',
  albums: 'EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D',
  artists: 'EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D',
  playlists: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
};

async function postInnerTubeOnce(
  url: string,
  body: Record<string, unknown>,
  options: {
    origin: string;
    clientHeader?: string;
    userAgent?: string;
    timeoutMs: number;
    authHeaders: Record<string, string>;
  }
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': options.userAgent || USER_AGENT_WEB,
        Origin: options.origin,
        Referer: `${options.origin}/`,
        'X-YouTube-Client-Name': options.clientHeader || '67',
        'X-YouTube-Client-Version': '1.20250317.01.00',
        ...options.authHeaders,
      },
      body: JSON.stringify(body),
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, status: res.status, data: null, error: `YouTube InnerTube returned HTTP ${res.status}` };
    }
    const json = (await res.json()) as Record<string, unknown>;
    return { ok: true, status: res.status, data: json };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : 'InnerTube network request failed',
    };
  }
}

export async function postInnerTube(
  endpoint: string,
  body: Record<string, unknown>,
  options?: {
    origin?: string;
    clientHeader?: string;
    userAgent?: string;
    timeoutMs?: number;
    db?: DatabaseSync;
  }
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; error?: string }> {
  const origin = options?.origin || YTM_ORIGIN;
  const url = `${origin}/youtubei/v1/${endpoint}?prettyPrint=false`;
  const check = validateSafeExternalUrl(url, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) {
    return { ok: false, status: 403, data: null, error: check.reason };
  }

  const timeoutMs = options?.timeoutMs || 5200;
  const authHeaders = options?.db ? getYouTubeAuthHeaders(options.db, origin) : {};
  const hasAuth = Object.keys(authHeaders).length > 0;

  let result = await postInnerTubeOnce(url, body, {
    origin,
    clientHeader: options?.clientHeader,
    userAgent: options?.userAgent,
    timeoutMs,
    authHeaders,
  });

  // If expired/rejected user cookies broke an authenticated request, immediately fall back anonymously
  if (!result.ok && hasAuth && (result.status === 400 || result.status === 401 || result.status === 403 || result.status === 0)) {
    result = await postInnerTubeOnce(url, body, {
      origin,
      clientHeader: options?.clientHeader,
      userAgent: options?.userAgent,
      timeoutMs: Math.max(3500, timeoutMs),
      authHeaders: {},
    });
  } else if (!result.ok && (result.status === 0 || result.status >= 500) && timeoutMs >= 4200) {
    // One quick transient retry for Home/Search reliability without delaying fast resolution budgets
    result = await postInnerTubeOnce(url, body, {
      origin,
      clientHeader: options?.clientHeader,
      userAgent: options?.userAgent,
      timeoutMs: 4200,
      authHeaders: {},
    });
  }

  return result;
}

export async function fetchYtMusicHome(
  browseId: 'FEmusic_home' | 'FEmusic_explore' | 'FEmusic_charts' | 'FEmusic_moods_and_genres' = 'FEmusic_home',
  db?: DatabaseSync
): Promise<{ sections: DiscoverSection[]; fetchedAt: string; error?: string }> {
  let res = await postInnerTube(
    'browse',
    {
      context: WEB_REMIX_CONTEXT,
      browseId,
    },
    { db, timeoutMs: 6000 }
  );
  let sections = res.ok && res.data ? parseInnerTubeHomeFeed(res.data) : [];
  if (sections.length === 0 && db) {
    res = await postInnerTube(
      'browse',
      {
        context: WEB_REMIX_CONTEXT,
        browseId,
      },
      { timeoutMs: 5000 }
    );
    sections = res.ok && res.data ? parseInnerTubeHomeFeed(res.data) : [];
  }
  if (!res.ok || !res.data) {
    return { sections: [], fetchedAt: new Date().toISOString(), error: res.error || 'Failed to load YouTube Music feed' };
  }
  return {
    sections,
    fetchedAt: new Date().toISOString(),
    error: sections.length === 0 ? 'YouTube Music returned no shelf items for this feed.' : undefined,
  };
}

export async function searchYtMusic(
  query: string,
  filter?: 'all' | 'songs' | 'videos' | 'albums' | 'artists' | 'playlists',
  options?: { db?: DatabaseSync; timeoutMs?: number }
): Promise<{ items: OnlineTrackItem[]; error?: string }> {
  const payload: Record<string, unknown> = {
    context: WEB_REMIX_CONTEXT,
    query: query.trim(),
  };
  if (filter && filter !== 'all' && FILTER_PARAMS[filter]) {
    payload.params = FILTER_PARAMS[filter];
  }
  const res = await postInnerTube('search', payload, {
    db: options?.db,
    timeoutMs: options?.timeoutMs,
  });
  if (!res.ok || !res.data) {
    return { items: [], error: res.error || 'YouTube Music search failed' };
  }
  return { items: parseInnerTubeSearch(res.data) };
}

export async function fetchYtMusicSuggestions(query: string): Promise<string[]> {
  if (!query.trim()) return [];
  const res = await postInnerTube('music/get_search_suggestions', {
    context: WEB_REMIX_CONTEXT,
    input: query.trim(),
  }, { timeoutMs: 4500 });
  if (!res.ok || !res.data) return [];
  return parseInnerTubeSuggestions(res.data);
}

function extractContinuationToken(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = extractContinuationToken(item);
      if (hit) return hit;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  const nextCont = obj.nextContinuationData as { continuation?: string } | undefined;
  if (nextCont?.continuation && typeof nextCont.continuation === 'string') {
    return nextCont.continuation;
  }
  const contCmd = (obj.continuationEndpoint as { continuationCommand?: { token?: string } } | undefined)
    ?.continuationCommand;
  if (contCmd?.token && typeof contCmd.token === 'string') {
    return contCmd.token;
  }
  for (const val of Object.values(obj)) {
    const hit = extractContinuationToken(val);
    if (hit) return hit;
  }
  return null;
}

type BrowseResult = {
  title: string;
  subtitle: string;
  artworkUrl: string;
  items: OnlineTrackItem[];
  error?: string;
};

const MAX_BROWSE_CACHE = 45;
const BROWSE_CACHE_TTL_MS = 10 * 60 * 1000;
const browseResultCache = new Map<string, { value: BrowseResult; full: boolean; cachedAt: number }>();
const browseResultInFlight = new Map<string, Promise<BrowseResult>>();

export async function fetchYtMusicBrowse(
  browseId: string,
  db?: DatabaseSync,
  options?: { maxPages?: number }
): Promise<BrowseResult> {
  const maxPages = Math.max(0, options?.maxPages ?? 8);
  const wantFull = maxPages > 0;
  const cached = browseResultCache.get(browseId);
  if (
    cached &&
    Date.now() - cached.cachedAt < BROWSE_CACHE_TTL_MS &&
    cached.value.items.length > 0 &&
    (!wantFull || cached.full)
  ) {
    browseResultCache.delete(browseId);
    browseResultCache.set(browseId, cached);
    return cached.value;
  }

  const flightKey = `${browseId}:${maxPages}`;
  const existingFlight = browseResultInFlight.get(flightKey);
  if (existingFlight) return existingFlight;

  const task = (async (): Promise<BrowseResult> => {
    const res = await postInnerTube(
      'browse',
      {
        context: WEB_REMIX_CONTEXT,
        browseId,
      },
      { db, timeoutMs: maxPages === 0 ? 4200 : 6000 }
    );
    if (!res.ok || !res.data) {
      return { title: '', subtitle: '', artworkUrl: '', items: [], error: res.error };
    }
    const headerObj = res.data.header as Record<string, unknown> | undefined;
    const detailHeader =
      (headerObj?.musicDetailHeaderRenderer as Record<string, unknown> | undefined) ||
      (headerObj?.musicImmersiveHeaderRenderer as Record<string, unknown> | undefined) ||
      (headerObj?.musicResponsiveHeaderRenderer as Record<string, unknown> | undefined);

    const readRuns = (node: unknown): string => {
      if (!node || typeof node !== 'object') return '';
      const runs = (node as { runs?: Array<{ text?: string }> }).runs;
      return Array.isArray(runs) ? runs.map((r) => r.text || '').join('') : '';
    };

    const title = readRuns(detailHeader?.title) || browseId;
    const subtitle = readRuns(detailHeader?.subtitle) || readRuns(detailHeader?.description);
    const seenIds = new Set<string>();
    const allItems: OnlineTrackItem[] = [];
    const appendUnique = (batch: OnlineTrackItem[]) => {
      for (const item of batch) {
        const key = item.videoId || item.id || `${item.title.toLowerCase()}::${item.artist.toLowerCase()}`;
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        allItems.push(item);
      }
    };

    appendUnique(parseInnerTubeSearch(res.data));

    // Skip slow multi-page continuation loops when quick=1 only needs Page 1 / immediate playback
    if (maxPages > 0) {
      let nextToken = extractContinuationToken(res.data);
      const visitedTokens = new Set<string>();
      let pageCount = 0;
      while (nextToken && !visitedTokens.has(nextToken) && pageCount < maxPages && allItems.length < 500) {
        visitedTokens.add(nextToken);
        pageCount++;
        const pageRes = await postInnerTube(
          'browse',
          {
            context: WEB_REMIX_CONTEXT,
            continuation: nextToken,
          },
          { db }
        );
        if (!pageRes.ok || !pageRes.data) break;
        const beforeCount = allItems.length;
        appendUnique(parseInnerTubeSearch(pageRes.data));
        if (allItems.length === beforeCount) break;
        nextToken = extractContinuationToken(pageRes.data);
      }
    }

    const headerThumbs = (
      (detailHeader?.thumbnail as {
        croppedSquareThumbnailRenderer?: { thumbnail?: { thumbnails?: Array<{ url?: string }> } };
        musicThumbnailRenderer?: { thumbnail?: { thumbnails?: Array<{ url?: string }> } };
      }) || {}
    );
    const thumbList =
      headerThumbs.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails ||
      headerThumbs.musicThumbnailRenderer?.thumbnail?.thumbnails ||
      [];
    const artworkUrl = thumbList[thumbList.length - 1]?.url || allItems[0]?.artworkUrl || '';

    const out: BrowseResult = { title, subtitle, artworkUrl, items: allItems };
    if (allItems.length > 0) {
      if (browseResultCache.size >= MAX_BROWSE_CACHE) {
        const oldest = browseResultCache.keys().next().value;
        if (oldest) browseResultCache.delete(oldest);
      }
      browseResultCache.delete(browseId);
      browseResultCache.set(browseId, { value: out, full: wantFull, cachedAt: Date.now() });
    }
    return out;
  })();

  browseResultInFlight.set(flightKey, task);
  try {
    return await task;
  } finally {
    browseResultInFlight.delete(flightKey);
  }
}

export async function fetchYtMusicLyrics(videoId: string): Promise<{
  lyricsRaw: string;
  sourceFooter?: string;
  error?: string;
}> {
  if (!videoId) return { lyricsRaw: '', error: 'Missing YouTube videoId' };
  const nextRes = await postInnerTube('next', {
    context: WEB_REMIX_CONTEXT,
    videoId,
    isAudioOnly: true,
  });
  if (!nextRes.ok || !nextRes.data) {
    return { lyricsRaw: '', error: nextRes.error || 'Failed to query InnerTube /next' };
  }

  // Locate lyrics tab browseId ("MPLYt_...")
  const serialized = JSON.stringify(nextRes.data);
  const match = serialized.match(/"browseId"\s*:\s*"(MPLYt_[^"]+)"/);
  if (!match) {
    return { lyricsRaw: '', error: 'No YouTube Music lyrics tab available for this videoId' };
  }

  const lyricsRes = await postInnerTube('browse', {
    context: WEB_REMIX_CONTEXT,
    browseId: match[1],
  });
  if (!lyricsRes.ok || !lyricsRes.data) {
    return { lyricsRaw: '', error: lyricsRes.error || 'Failed to fetch lyrics browseId' };
  }

  const rawText = JSON.stringify(lyricsRes.data);
  const descMatch = rawText.match(/"musicDescriptionShelfRenderer":\s*(\{[\s\S]*?"description":\s*\{[\s\S]*?\})/);
  if (!descMatch) {
    return { lyricsRaw: '', error: 'Lyrics shelf was empty' };
  }

  // Extract runs from musicDescriptionShelfRenderer
  const findShelf = (node: unknown): Record<string, unknown> | null => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = findShelf(item);
        if (hit) return hit;
      }
      return null;
    }
    const obj = node as Record<string, unknown>;
    if (obj.musicDescriptionShelfRenderer && typeof obj.musicDescriptionShelfRenderer === 'object') {
      return obj.musicDescriptionShelfRenderer as Record<string, unknown>;
    }
    for (const v of Object.values(obj)) {
      const hit = findShelf(v);
      if (hit) return hit;
    }
    return null;
  };

  const shelf = findShelf(lyricsRes.data);
  const runs = ((shelf?.description as { runs?: Array<{ text?: string }> } | undefined)?.runs || [])
    .map((r) => r.text || '')
    .join('');
  const footerRuns = ((shelf?.footer as { runs?: Array<{ text?: string }> } | undefined)?.runs || [])
    .map((r) => r.text || '')
    .join('');

  return { lyricsRaw: runs.trim(), sourceFooter: footerRuns.trim() || undefined };
}

/**
 * Extracts balanced JSON object starting at a given brace index inside scraped YouTube HTML.
 */
function extractBalancedJson(source: string, startBraceIndex: number): string | null {
  if (startBraceIndex < 0 || source[startBraceIndex] !== '{') return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = startBraceIndex; i < source.length; i++) {
    const ch = source[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(startBraceIndex, i + 1);
      }
    }
  }
  return null;
}

interface YouTubeVisitorContext {
  visitorData: string;
  sts: number;
  fetchedAt: number;
}

let cachedVisitorContext: YouTubeVisitorContext | null = null;

let visitorContextInFlight: Promise<{ visitorData?: string; sts?: number }> | null = null;

async function getYouTubeVisitorContext(videoId: string): Promise<{ visitorData?: string; sts?: number }> {
  const now = Date.now();
  if (cachedVisitorContext && now - cachedVisitorContext.fetchedAt < 20 * 60 * 1000) {
    return { visitorData: cachedVisitorContext.visitorData, sts: cachedVisitorContext.sts };
  }
  if (visitorContextInFlight) {
    return visitorContextInFlight;
  }

  visitorContextInFlight = (async () => {
    const embedUrl = `${YT_ORIGIN}/embed/${videoId}`;
    const check = validateSafeExternalUrl(embedUrl, UPSTREAM_PROVIDER_HOSTS);
    if (!check.ok) return {};

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3200);
    try {
      const res = await fetch(embedUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT_WEB,
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      clearTimeout(timer);
      if (!res.ok) return {};
      const html = await res.text();
      const visitorMatch = html.match(/"VISITOR_DATA"\s*:\s*"([^"]+)"/) || html.match(/"visitorData"\s*:\s*"([^"]+)"/);
      const stsMatch = html.match(/"STS"\s*:\s*(\d{4,6})/) || html.match(/"signatureTimestamp"\s*:\s*(\d{4,6})/);
      const visitorData = visitorMatch?.[1] || '';
      const sts = stsMatch?.[1] ? Number(stsMatch[1]) : 0;
      if (visitorData || sts) {
        cachedVisitorContext = { visitorData, sts, fetchedAt: Date.now() };
        return { visitorData: visitorData || undefined, sts: sts || undefined };
      }
      return {};
    } catch {
      clearTimeout(timer);
      return {};
    } finally {
      visitorContextInFlight = null;
    }
  })();

  return visitorContextInFlight;
}

function pickBestAudioFormat(
  adaptiveFormats: Array<{ url?: string; mimeType?: string; bitrate?: number; audioQuality?: string }>,
  preferredKbps?: 320 | 246 | 'original',
  progressiveFormats?: Array<{ url?: string; mimeType?: string; bitrate?: number }>
): { url: string; mimeType: string; bitrate: number } | null {
  const valid = adaptiveFormats
    .filter((f) => typeof f.url === 'string' && f.url.startsWith('https://') && (f.mimeType || '').startsWith('audio/'))
    .map((f) => ({
      url: String(f.url),
      mimeType: String(f.mimeType || 'audio/mp4').split(';')[0].trim(),
      bitrate: Number(f.bitrate || 0),
    }))
    .sort((a, b) => b.bitrate - a.bitrate);

  if (valid.length > 0) {
    if (preferredKbps === 246) {
      const near246 = valid.find((f) => f.bitrate >= 190000 && f.bitrate <= 280000);
      if (near246) return near246;
    }
    return valid.find((f) => f.mimeType.includes('audio/mp4')) || valid[0];
  }

  // Fallback to progressive muxed MP4 formats (playable directly by HTMLAudioElement & FFmpeg)
  if (progressiveFormats && progressiveFormats.length > 0) {
    const validProg = progressiveFormats
      .filter((f) => typeof f.url === 'string' && f.url.startsWith('https://'))
      .map((f) => ({
        url: String(f.url),
        mimeType: 'audio/mp4',
        bitrate: Number(f.bitrate || 128000),
      }))
      .sort((a, b) => b.bitrate - a.bitrate);
    if (validProg.length > 0) return validProg[0];
  }

  return null;
}

interface YtDlpRunner {
  cmd: string;
  prefixArgs: string[];
}

let cachedYtDlpRunner: { runner: YtDlpRunner | null; checkedAt: number } | null = null;
const YTDLP_CACHE_TTL_MS = 120_000;

async function detectYtDlpRunner(): Promise<YtDlpRunner | null> {
  const now = Date.now();
  if (cachedYtDlpRunner && now - cachedYtDlpRunner.checkedAt < YTDLP_CACHE_TTL_MS) {
    return cachedYtDlpRunner.runner;
  }

  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const exe = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const candidates: YtDlpRunner[] = [];

  if (process.env.YTDLP_PATH?.trim()) {
    candidates.push({ cmd: process.env.YTDLP_PATH.trim(), prefixArgs: [] });
  }
  if (resourcesPath) {
    candidates.push({ cmd: path.join(resourcesPath, 'bin', exe), prefixArgs: [] });
  }
  candidates.push({ cmd: path.resolve(process.cwd(), 'bin', exe), prefixArgs: [] });

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const userProfile = process.env.USERPROFILE || '';
    if (localAppData) {
      candidates.push({ cmd: path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe'), prefixArgs: [] });
    }
    if (userProfile) {
      candidates.push({ cmd: path.join(userProfile, 'scoop', 'shims', 'yt-dlp.exe'), prefixArgs: [] });
    }
    candidates.push(
      { cmd: 'C:\\ProgramData\\chocolatey\\bin\\yt-dlp.exe', prefixArgs: [] },
      { cmd: 'yt-dlp.exe', prefixArgs: [] },
      { cmd: 'yt-dlp', prefixArgs: [] },
      { cmd: 'py', prefixArgs: ['-3', '-m', 'yt_dlp'] },
      { cmd: 'python', prefixArgs: ['-m', 'yt_dlp'] },
      { cmd: 'python3', prefixArgs: ['-m', 'yt_dlp'] }
    );
  } else {
    candidates.push(
      { cmd: '/usr/bin/yt-dlp', prefixArgs: [] },
      { cmd: '/usr/local/bin/yt-dlp', prefixArgs: [] },
      { cmd: 'yt-dlp', prefixArgs: [] },
      { cmd: 'python3', prefixArgs: ['-m', 'yt_dlp'] },
      { cmd: 'python', prefixArgs: ['-m', 'yt_dlp'] }
    );
  }

  const uniqueCandidates: YtDlpRunner[] = [];
  const seen = new Set<string>();
  for (const runner of candidates) {
    const key = `${runner.cmd} ${runner.prefixArgs.join(' ')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Avoid probing explicit absolute paths that don't exist on disk
    if ((path.isAbsolute(runner.cmd) || runner.cmd.includes(path.sep)) && !fs.existsSync(runner.cmd)) {
      continue;
    }
    uniqueCandidates.push(runner);
  }

  try {
    const found = await Promise.any(
      uniqueCandidates.map(async (runner) => {
        await execFileAsync(runner.cmd, [...runner.prefixArgs, '--version'], { timeout: 1400, shell: false });
        return runner;
      })
    );
    cachedYtDlpRunner = { runner: found, checkedAt: now };
    return found;
  } catch {
    cachedYtDlpRunner = { runner: null, checkedAt: now };
    return null;
  }
}

async function tryYtDlpAudioScrape(
  videoId: string,
  db?: DatabaseSync
): Promise<{
  ok: boolean;
  streamUrl?: string;
  mimeType?: string;
  bitrate?: number;
  userAgent?: string;
  requiresOriginHeaders?: boolean;
  reason?: string;
}> {
  const runner = await detectYtDlpRunner();
  if (!runner) {
    return { ok: false, reason: 'yt-dlp not installed' };
  }

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  try {
    return await withTempYouTubeCookieFile(db, async (cookieFile) => {
      const baseArgs = [
        ...runner.prefixArgs,
        '--no-playlist',
        '--no-warnings',
        '--skip-download',
        '--extractor-args',
        'youtube:player_client=ios,android_vr,tv,web_embedded',
        '-f',
        'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best',
        '--dump-single-json',
      ];
      if (cookieFile) {
        baseArgs.push('--cookies', cookieFile);
      }
      baseArgs.push('--', watchUrl);

      const { stdout } = await execFileAsync(runner.cmd, baseArgs, {
        timeout: 14000,
        maxBuffer: 8 * 1024 * 1024,
        shell: false,
      });
      const parsed = JSON.parse(stdout) as {
        url?: string;
        abr?: number;
        ext?: string;
        http_headers?: Record<string, string>;
      };
      if (parsed.url && parsed.url.startsWith('https://')) {
        const mimeType =
          parsed.ext === 'webm' || parsed.ext === 'opus'
            ? 'audio/webm'
            : parsed.ext === 'mp3'
              ? 'audio/mpeg'
              : 'audio/mp4';
        const ua = parsed.http_headers?.['User-Agent'] || USER_AGENT_WEB;
        return {
          ok: true,
          streamUrl: parsed.url,
          mimeType,
          bitrate: parsed.abr ? Math.round(parsed.abr * 1000) : 160000,
          userAgent: ua,
          requiresOriginHeaders: /Mozilla\/5\.0/i.test(ua),
        };
      }
      return { ok: false, reason: 'yt-dlp did not return a direct audio URL' };
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: `yt-dlp: ${msg.slice(0, 180)}` };
  }
}

async function scrapeYouTubeWatchPage(
  videoId: string,
  db?: DatabaseSync,
  preferredKbps?: 320 | 246 | 'original'
): Promise<{
  ok: boolean;
  streamUrl?: string;
  mimeType?: string;
  bitrate?: number;
  title?: string;
  author?: string;
  lengthSec?: number;
  reason?: string;
}> {
  const url = `${YT_ORIGIN}/watch?v=${videoId}&bpctr=9999999999&has_verified=1`;
  const check = validateSafeExternalUrl(url, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) {
    return { ok: false, reason: check.reason };
  }

  const authHeaders = getYouTubeAuthHeaders(db, YT_ORIGIN);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT_WEB,
        'Accept-Language': 'en-US,en;q=0.9',
        ...authHeaders,
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, reason: `YouTube Watch scrape returned HTTP ${res.status}` };
    }
    const html = await res.text();
    const markerIdx = html.indexOf('ytInitialPlayerResponse');
    if (markerIdx < 0) {
      return { ok: false, reason: 'YouTube Watch page did not embed ytInitialPlayerResponse' };
    }
    const braceIdx = html.indexOf('{', markerIdx);
    const jsonStr = extractBalancedJson(html, braceIdx);
    if (!jsonStr) {
      return { ok: false, reason: 'Unable to extract ytInitialPlayerResponse JSON' };
    }
    const pr = JSON.parse(jsonStr) as {
      playabilityStatus?: { status?: string; reason?: string };
      videoDetails?: { title?: string; author?: string; lengthSeconds?: string };
      streamingData?: {
        formats?: Array<{ url?: string; mimeType?: string; bitrate?: number }>;
        adaptiveFormats?: Array<{ url?: string; mimeType?: string; bitrate?: number; audioQuality?: string }>;
      };
    };

    const title = pr.videoDetails?.title;
    const author = pr.videoDetails?.author;
    const lengthSec = pr.videoDetails?.lengthSeconds ? Number(pr.videoDetails.lengthSeconds) : undefined;

    if (pr.playabilityStatus?.status && pr.playabilityStatus.status !== 'OK') {
      return {
        ok: false,
        title,
        author,
        lengthSec,
        reason: `YouTube Watch Scraper: ${pr.playabilityStatus.status}${pr.playabilityStatus.reason ? ` — ${pr.playabilityStatus.reason}` : ''}`,
      };
    }

    const best = pickBestAudioFormat(
      pr.streamingData?.adaptiveFormats || [],
      preferredKbps,
      pr.streamingData?.formats
    );
    if (best) {
      return {
        ok: true,
        streamUrl: best.url,
        mimeType: best.mimeType,
        bitrate: best.bitrate,
        title,
        author,
        lengthSec,
      };
    }

    return {
      ok: false,
      title,
      author,
      lengthSec,
      reason: 'YouTube Watch Scraper: audio formats are signature-ciphered (install yt-dlp or provide optional YouTube cookies).',
    };
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, reason: err instanceof Error ? err.message : 'YouTube Watch scrape failed' };
  }
}

/**
 * Multi-stage YouTube audio scraper:
 * 1. Native yt-dlp / python3 -m yt_dlp (with multi-client extractor args + optional cookies.txt)
 * 2. Built-in YouTube Watch Page HTML scraper (ytInitialPlayerResponse + optional Cookie/SAPISIDHASH)
 * 3. Upstream InnerTube /player across 6 clients with live visitorData & STS
 */
async function verifyAudioStreamReachable(
  streamUrl: string,
  userAgent: string,
  requiresOriginHeaders = false
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const headers: Record<string, string> = {
      'User-Agent': userAgent,
      Range: 'bytes=0-63',
    };
    if (requiresOriginHeaders && /googlevideo\.com/i.test(streamUrl)) {
      headers.Origin = YT_ORIGIN;
      headers.Referer = `${YT_ORIGIN}/`;
    }
    const res = await fetch(streamUrl, {
      method: 'GET',
      signal: controller.signal,
      headers,
    });
    clearTimeout(timer);
    if (!res.ok && res.status !== 206) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    // Reject HTML/JSON error responses that would cause browser MEDIA_ERR_SRC_NOT_SUPPORTED
    if (ct.includes('text/html') || ct.includes('application/json') || ct.includes('text/plain')) {
      return false;
    }
    return true;
  } catch {
    clearTimeout(timer);
    return false;
  }
}

export interface YtFallbackStream {
  streamUrl: string;
  mimeType: string;
  bitrate: number;
  userAgent: string;
  clientUsed: string;
  requiresOriginHeaders: boolean;
}

export interface ResolvedYtAudioStream {
  ok: boolean;
  streamUrl?: string;
  mimeType?: string;
  bitrate?: number;
  userAgent?: string;
  clientUsed?: string;
  requiresOriginHeaders?: boolean;
  fallbackStreams?: YtFallbackStream[];
  stageTimingsMs?: Record<string, number>;
  reason?: string;
}

const MAX_YT_STREAM_CACHE = 200;
const ytStreamCache = new Map<string, { value: ResolvedYtAudioStream; cachedAt: number }>();
const ytStreamInFlight = new Map<string, Promise<ResolvedYtAudioStream>>();
const ytBotBlockedVideos = new Map<string, number>();

export function invalidateYtMusicAudioCache(videoId?: string): void {
  if (!videoId) {
    ytStreamCache.clear();
    return;
  }
  const prefix = `${videoId}:`;
  for (const key of Array.from(ytStreamCache.keys())) {
    if (key.startsWith(prefix)) {
      ytStreamCache.delete(key);
    }
  }
}

function cacheYtStream(key: string, value: ResolvedYtAudioStream): void {
  if (!value.ok || !value.streamUrl) return;
  if (ytStreamCache.size >= MAX_YT_STREAM_CACHE) {
    const oldest = ytStreamCache.keys().next().value;
    if (oldest) ytStreamCache.delete(oldest);
  }
  ytStreamCache.delete(key);
  ytStreamCache.set(key, { value, cachedAt: Date.now() });
}

interface InnerTubeClientDef {
  name: string;
  origin: string;
  clientHeader: string;
  userAgent: string;
  requiresOriginHeaders: boolean;
  context: {
    client: Record<string, unknown>;
    thirdParty?: Record<string, unknown>;
  };
}

export async function probeYouTubeAccountSession(db: DatabaseSync): Promise<{
  cookiesPresent: boolean;
  authenticated: boolean;
  accountName: string | null;
  reason: string;
}> {
  const authHeaders = getYouTubeAuthHeaders(db, YTM_ORIGIN);
  if (Object.keys(authHeaders).length === 0) {
    return {
      cookiesPresent: false,
      authenticated: false,
      accountName: null,
      reason: 'No active YouTube cookies stored in encrypted vault.',
    };
  }
  if (!authHeaders.Authorization) {
    return {
      cookiesPresent: true,
      authenticated: false,
      accountName: null,
      reason:
        'Saved cookies lack SAPISID / __Secure-3PAPISID auth token needed for authenticated YouTube requests. Export fresh cookies from music.youtube.com while signed in.',
    };
  }

  const menuRes = await postInnerTube(
    'account/account_menu',
    {
      context: WEB_REMIX_CONTEXT,
    },
    { db, origin: YTM_ORIGIN, timeoutMs: 4000 }
  );

  if (menuRes.ok && menuRes.data) {
    const raw = JSON.stringify(menuRes.data);
    // Logged-out account menus omit multiPageMenuRenderer active accountHeaderRenderer
    const headerMatch = raw.match(
      /"activeAccountHeaderRenderer"\s*:\s*\{[^}]*"accountName"\s*:\s*\{"(?:simpleText|runs":\[\{"text":")([^"}]+)/
    );
    const emailMatch = raw.match(/"email"\s*:\s*\{"simpleText"\s*:\s*"([^"]+)"\}/);
    const hasAccountHeader =
      raw.includes('activeAccountHeaderRenderer') || raw.includes('multiPageMenuRenderer');
    const name = headerMatch?.[1] || emailMatch?.[1] || null;
    if (hasAccountHeader && !raw.includes('"Sign in"')) {
      return {
        cookiesPresent: true,
        authenticated: true,
        accountName: name,
        reason: name
          ? `Authenticated YouTube Music session active (${name}).`
          : 'Authenticated YouTube Music session verified.',
      };
    }
  }

  return {
    cookiesPresent: true,
    authenticated: false,
    accountName: null,
    reason:
      'Cookies did not authenticate a signed-in YouTube session (expired or signed out). Re-export cookies after opening music.youtube.com.',
  };
}

export async function resolveYtMusicAudioStream(
  videoId: string,
  options?: {
    db?: DatabaseSync;
    preferredKbps?: 320 | 246 | 'original';
    verifyReachable?: boolean;
    preferWebClients?: boolean;
    bypassCache?: boolean;
    fastMode?: boolean;
    signal?: AbortSignal;
  }
): Promise<ResolvedYtAudioStream> {
  if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
    return { ok: false, reason: 'Invalid YouTube video ID format' };
  }

  const hasCookies = Object.keys(getYouTubeAuthHeaders(options?.db, YT_ORIGIN)).length > 0;
  const cacheKey = `${videoId}:${options?.preferredKbps ?? 'auto'}:${hasCookies ? 'auth' : 'anon'}:${options?.preferWebClients ? 'web' : 'fast'}`;

  if (!options?.bypassCache) {
    const cached = ytStreamCache.get(cacheKey);
    if (cached && cached.value.streamUrl && !isStreamUrlExpired(cached.value.streamUrl, 90)) {
      // LRU bump
      ytStreamCache.delete(cacheKey);
      ytStreamCache.set(cacheKey, cached);
      return {
        ...cached.value,
        stageTimingsMs: { cacheHit: 1 },
      };
    }
    if (cached) ytStreamCache.delete(cacheKey);
  } else {
    invalidateYtMusicAudioCache(videoId);
  }

  if (!hasCookies) {
    const blockedUntil = ytBotBlockedVideos.get(videoId) || 0;
    if (Date.now() < blockedUntil) {
      return { ok: false, reason: 'LOGIN_REQUIRED: Video temporarily requires YouTube session cookies or catalog fallback' };
    }
  }

  const existingFlight = !options?.bypassCache ? ytStreamInFlight.get(cacheKey) : undefined;
  if (existingFlight) {
    return existingFlight;
  }

  const workPromise = (async (): Promise<ResolvedYtAudioStream> => {
    const tStart = Date.now();
    const stageTimingsMs: Record<string, number> = {};
    const shouldVerifyReachable = options?.verifyReachable !== false;

    const allClients: InnerTubeClientDef[] = [
      {
        name: 'IOS',
        origin: YT_ORIGIN,
        clientHeader: '5',
        userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
        requiresOriginHeaders: false,
        context: {
          client: {
            clientName: 'IOS',
            clientVersion: '20.10.4',
            deviceMake: 'Apple',
            deviceModel: 'iPhone16,2',
            osName: 'iPhone',
            osVersion: '18.3.2.22D82',
            hl: 'en',
            gl: 'US',
          },
        },
      },
      {
        name: 'IOS_MUSIC',
        origin: YTM_ORIGIN,
        clientHeader: '26',
        userAgent: 'com.google.ios.youtubemusic/8.12.2 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
        requiresOriginHeaders: false,
        context: {
          client: {
            clientName: 'IOS_MUSIC',
            clientVersion: '8.12.2',
            deviceMake: 'Apple',
            deviceModel: 'iPhone16,2',
            osName: 'iPhone',
            osVersion: '18.3.2.22D82',
            hl: 'en',
            gl: 'US',
          },
        },
      },
      {
        name: 'ANDROID_VR',
        origin: YT_ORIGIN,
        clientHeader: '28',
        userAgent: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
        requiresOriginHeaders: false,
        context: {
          client: {
            clientName: 'ANDROID_VR',
            clientVersion: '1.60.19',
            deviceMake: 'Oculus',
            deviceModel: 'Quest 3',
            osName: 'Android',
            osVersion: '12L',
            androidSdkVersion: 32,
            hl: 'en',
            gl: 'US',
          },
        },
      },
      {
        name: 'ANDROID_MUSIC',
        origin: YTM_ORIGIN,
        clientHeader: '21',
        userAgent: 'com.google.android.apps.youtube.music/7.29.52 (Linux; U; Android 14; Pixel 8) gzip',
        requiresOriginHeaders: false,
        context: {
          client: {
            clientName: 'ANDROID_MUSIC',
            clientVersion: '7.29.52',
            osName: 'Android',
            osVersion: '14',
            androidSdkVersion: 34,
            hl: 'en',
            gl: 'US',
          },
        },
      },
      {
        name: 'TVHTML5_EMBED',
        origin: YT_ORIGIN,
        clientHeader: '85',
        userAgent: 'Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version',
        requiresOriginHeaders: true,
        context: {
          client: {
            clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
            clientVersion: '2.0',
            hl: 'en',
            gl: 'US',
          },
          thirdParty: {
            embedUrl: `${YT_ORIGIN}/embed/${videoId}`,
          },
        },
      },
      {
        name: 'WEB_REMIX',
        origin: YTM_ORIGIN,
        clientHeader: '67',
        userAgent: USER_AGENT_WEB,
        requiresOriginHeaders: true,
        context: WEB_REMIX_CONTEXT,
      },
    ];

    const isFastMode = Boolean(options?.fastMode);
    const t1TimeoutMs = isFastMode ? 2400 : 4200;
    const graceMs = isFastMode ? 80 : 140;

    const querySingleClient = async (
      c: InnerTubeClientDef,
      visitorCtx: { visitorData?: string; sts?: number },
      timeoutMs = t1TimeoutMs
    ): Promise<{ ok: boolean; candidate?: YtFallbackStream; reason?: string }> => {
      if (options?.signal?.aborted) {
        return { ok: false, reason: 'Aborted by faster source' };
      }
      // Mobile native InnerTube clients reject/ignore desktop web Cookie + SAPISIDHASH headers
      const authHeaders = c.requiresOriginHeaders ? getYouTubeAuthHeaders(options?.db, c.origin) : {};
      const controller = new AbortController();
      const onCallerAbort = () => controller.abort();
      options?.signal?.addEventListener('abort', onCallerAbort, { once: true });
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const url = `${c.origin}/youtubei/v1/player?prettyPrint=false`;
      const check = validateSafeExternalUrl(url, UPSTREAM_PROVIDER_HOSTS);
      if (!check.ok) {
        clearTimeout(timer);
        options?.signal?.removeEventListener('abort', onCallerAbort);
        return { ok: false, reason: check.reason };
      }

      const clientContext = {
        ...c.context,
        client: {
          ...c.context.client,
          ...(visitorCtx.visitorData ? { visitorData: visitorCtx.visitorData } : {}),
        },
      };
      const payload: Record<string, unknown> = {
        context: clientContext,
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      };
      if (visitorCtx.sts) {
        payload.playbackContext = {
          contentPlaybackContext: {
            signatureTimestamp: visitorCtx.sts,
          },
        };
      }

      try {
        const res = await fetch(url, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': c.userAgent,
            Origin: c.origin,
            Referer: `${c.origin}/`,
            'X-YouTube-Client-Name': c.clientHeader,
            'X-YouTube-Client-Version': String(c.context.client.clientVersion || '1.0'),
            ...(visitorCtx.visitorData ? { 'X-Goog-Visitor-Id': visitorCtx.visitorData } : {}),
            ...authHeaders,
          },
          body: JSON.stringify(payload),
        });
        clearTimeout(timer);
        options?.signal?.removeEventListener('abort', onCallerAbort);
        if (!res.ok) {
          return { ok: false, reason: `${c.name}: HTTP ${res.status}` };
        }
        const data = (await res.json()) as Record<string, unknown>;
        const playability = data.playabilityStatus as { status?: string; reason?: string } | undefined;
        if (playability?.status && playability.status !== 'OK') {
          return { ok: false, reason: `${c.name}: ${playability.status}${playability.reason ? ` — ${playability.reason}` : ''}` };
        }
        const streamingData = data.streamingData as {
          formats?: Array<{ url?: string; mimeType?: string; bitrate?: number }>;
          adaptiveFormats?: Array<{ url?: string; mimeType?: string; bitrate?: number }>;
        } | undefined;
        const best = pickBestAudioFormat(
          streamingData?.adaptiveFormats || [],
          options?.preferredKbps,
          streamingData?.formats
        );
        if (!best?.url) {
          return { ok: false, reason: `${c.name}: Stream formats require signature/PO-Token decryption` };
        }
        if (shouldVerifyReachable) {
          const okReach = await verifyAudioStreamReachable(best.url, c.userAgent, c.requiresOriginHeaders);
          if (!okReach) {
            return { ok: false, reason: `${c.name}: Audio stream URL returned HTTP 403/unreadable` };
          }
        }
        return {
          ok: true,
          candidate: {
            streamUrl: best.url,
            mimeType: best.mimeType,
            bitrate: best.bitrate,
            userAgent: c.userAgent,
            clientUsed: `InnerTube ${c.name}`,
            requiresOriginHeaders: c.requiresOriginHeaders,
          },
        };
      } catch (err) {
        clearTimeout(timer);
        options?.signal?.removeEventListener('abort', onCallerAbort);
        return { ok: false, reason: `${c.name}: ${err instanceof Error ? err.message : 'Request failed'}` };
      }
    };

    const raceClientGroup = (
      clients: InnerTubeClientDef[],
      visitorCtx: { visitorData?: string; sts?: number },
      graceAfterFirstMs = graceMs,
      timeoutMs = t1TimeoutMs
    ): Promise<Array<{ ok: boolean; candidate?: YtFallbackStream; reason?: string }>> => {
      if (clients.length === 0 || options?.signal?.aborted) return Promise.resolve([]);
      return new Promise((resolve) => {
        const results: Array<{ ok: boolean; candidate?: YtFallbackStream; reason?: string }> = [];
        let settled = false;
        let graceTimer: ReturnType<typeof setTimeout> | null = null;
        let completed = 0;

        const finish = () => {
          if (settled) return;
          settled = true;
          if (graceTimer) clearTimeout(graceTimer);
          resolve(results);
        };

        for (const c of clients) {
          void querySingleClient(c, visitorCtx, timeoutMs).then((res) => {
            results.push(res);
            completed += 1;
            if (res.ok && res.candidate && !graceTimer && !settled) {
              graceTimer = setTimeout(finish, graceAfterFirstMs);
            }
            if (completed >= clients.length) {
              finish();
            }
          });
        }
      });
    };

    const cachedVisitorOnly =
      cachedVisitorContext && Date.now() - cachedVisitorContext.fetchedAt < 20 * 60 * 1000
        ? { visitorData: cachedVisitorContext.visitorData, sts: cachedVisitorContext.sts }
        : {};

    // Tier 1: Fast early-win InnerTube race (mobile clients by default; web+TV first if cookies/preferWebClients)
    const tier1Clients = options?.preferWebClients
      ? allClients.filter((c) => c.name === 'TVHTML5_EMBED' || c.name === 'WEB_REMIX' || c.name === 'ANDROID_VR')
      : allClients.filter((c) => c.name === 'IOS' || c.name === 'ANDROID_VR' || c.name === 'IOS_MUSIC');

    const tTier1 = Date.now();
    // Refresh visitor context in background on cold cache rather than delaying Tier 1
    const visitorPromise = cachedVisitorOnly.visitorData ? Promise.resolve(cachedVisitorOnly) : getYouTubeVisitorContext(videoId).catch(() => ({}));
    const tier1Results = await raceClientGroup(tier1Clients, cachedVisitorOnly, graceMs, t1TimeoutMs);
    stageTimingsMs.tier1Ms = Date.now() - tTier1;

    const validCandidates: YtFallbackStream[] = [];
    let lastReason = 'No direct unencrypted audio format returned by YouTube';
    for (const r of tier1Results) {
      if (r.ok && r.candidate) {
        validCandidates.push(r.candidate);
      } else if (r.reason) {
        lastReason = r.reason;
      }
    }

    if (validCandidates.length > 0) {
      ytBotBlockedVideos.delete(videoId);
      const primary = validCandidates[0];
      stageTimingsMs.totalMs = Date.now() - tStart;
      const out: ResolvedYtAudioStream = {
        ok: true,
        streamUrl: primary.streamUrl,
        mimeType: primary.mimeType,
        bitrate: primary.bitrate,
        userAgent: primary.userAgent,
        clientUsed: primary.clientUsed,
        requiresOriginHeaders: primary.requiresOriginHeaders,
        fallbackStreams: validCandidates.slice(1),
        stageTimingsMs,
      };
      cacheYtStream(cacheKey, out);
      return out;
    }

    if (options?.signal?.aborted) {
      return { ok: false, stageTimingsMs, reason: 'Aborted by faster source' };
    }

    // Tier 2: Remaining InnerTube clients concurrently with visitor/STS context (fast budget on playback)
    const visitorCtx = await Promise.race([
      visitorPromise,
      new Promise<{ visitorData?: string; sts?: number }>((r) => setTimeout(() => r({}), isFastMode ? 600 : 1800)),
    ]);
    const tier2Clients = options?.preferWebClients
      ? allClients.filter((c) => c.name === 'IOS' || c.name === 'IOS_MUSIC' || c.name === 'ANDROID_MUSIC')
      : allClients.filter((c) => c.name === 'ANDROID_MUSIC' || c.name === 'TVHTML5_EMBED' || c.name === 'WEB_REMIX');

    const tTier2 = Date.now();
    const tier2Results = await raceClientGroup(
      tier2Clients,
      visitorCtx,
      graceMs,
      isFastMode ? 2200 : 4200
    );
    stageTimingsMs.tier2Ms = Date.now() - tTier2;

    for (const r of tier2Results) {
      if (r.ok && r.candidate) {
        validCandidates.push(r.candidate);
      } else if (r.reason) {
        lastReason = r.reason;
      }
    }

    if (validCandidates.length > 0) {
      ytBotBlockedVideos.delete(videoId);
      const primary = validCandidates[0];
      stageTimingsMs.totalMs = Date.now() - tStart;
      const out: ResolvedYtAudioStream = {
        ok: true,
        streamUrl: primary.streamUrl,
        mimeType: primary.mimeType,
        bitrate: primary.bitrate,
        userAgent: primary.userAgent,
        clientUsed: primary.clientUsed,
        requiresOriginHeaders: primary.requiresOriginHeaders,
        fallbackStreams: validCandidates.slice(1),
        stageTimingsMs,
      };
      cacheYtStream(cacheKey, out);
      return out;
    }

    if (options?.signal?.aborted) {
      return { ok: false, stageTimingsMs, reason: 'Aborted by faster source' };
    }

    // Tier 3: Watch Page HTML scraper (only when cookies saved or full download verification, skipping extra delay in anonymous fast playback)
    if (hasCookies || !isFastMode) {
      const tWatch = Date.now();
      const watchAttempt = await scrapeYouTubeWatchPage(videoId, options?.db, options?.preferredKbps);
      stageTimingsMs.watchMs = Date.now() - tWatch;
      if (watchAttempt.ok && watchAttempt.streamUrl) {
        const ok = !shouldVerifyReachable || (await verifyAudioStreamReachable(watchAttempt.streamUrl, USER_AGENT_WEB, true));
        if (ok) {
          ytBotBlockedVideos.delete(videoId);
          stageTimingsMs.totalMs = Date.now() - tStart;
          const out: ResolvedYtAudioStream = {
            ok: true,
            streamUrl: watchAttempt.streamUrl,
            mimeType: watchAttempt.mimeType || 'audio/mp4',
            bitrate: watchAttempt.bitrate || 160000,
            userAgent: USER_AGENT_WEB,
            clientUsed: 'YouTube Watch Scraper',
            requiresOriginHeaders: true,
            stageTimingsMs,
          };
          cacheYtStream(cacheKey, out);
          return out;
        }
      } else if (watchAttempt.reason) {
        lastReason = watchAttempt.reason;
      }
    }

    if (options?.signal?.aborted) {
      return { ok: false, stageTimingsMs, reason: 'Aborted by faster source' };
    }

    // Tier 4: External yt-dlp (cached runner probe — instant no-op when not installed)
    const tYtdlp = Date.now();
    const ytDlpAttempt = isFastMode && cachedYtDlpRunner?.runner === null
      ? { ok: false as const, reason: 'yt-dlp not installed' }
      : await tryYtDlpAudioScrape(videoId, options?.db);
    stageTimingsMs.ytdlpMs = Date.now() - tYtdlp;
    if (ytDlpAttempt.ok && ytDlpAttempt.streamUrl) {
      const ua = ytDlpAttempt.userAgent || USER_AGENT_WEB;
      const reqOrig = Boolean(ytDlpAttempt.requiresOriginHeaders);
      const ok = !shouldVerifyReachable || (await verifyAudioStreamReachable(ytDlpAttempt.streamUrl, ua, reqOrig));
      if (ok) {
        ytBotBlockedVideos.delete(videoId);
        stageTimingsMs.totalMs = Date.now() - tStart;
        const out: ResolvedYtAudioStream = {
          ok: true,
          streamUrl: ytDlpAttempt.streamUrl,
          mimeType: ytDlpAttempt.mimeType || 'audio/mp4',
          bitrate: ytDlpAttempt.bitrate || 160000,
          userAgent: ua,
          clientUsed: 'yt-dlp',
          requiresOriginHeaders: reqOrig,
          stageTimingsMs,
        };
        cacheYtStream(cacheKey, out);
        return out;
      }
    }

    if (!hasCookies && /LOGIN_REQUIRED|not a bot|Sign in/i.test(lastReason)) {
      ytBotBlockedVideos.set(videoId, Date.now() + 45_000);
    }

    stageTimingsMs.totalMs = Date.now() - tStart;
    return { ok: false, stageTimingsMs, reason: lastReason };
  })();

  if (!options?.bypassCache) {
    ytStreamInFlight.set(cacheKey, workPromise);
  }
  try {
    return await workPromise;
  } finally {
    ytStreamInFlight.delete(cacheKey);
  }
}
