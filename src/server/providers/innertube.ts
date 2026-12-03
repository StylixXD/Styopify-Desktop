import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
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

async function postInnerTube(
  endpoint: string,
  body: Record<string, unknown>,
  options?: { origin?: string; clientHeader?: string; userAgent?: string; timeoutMs?: number }
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; error?: string }> {
  const origin = options?.origin || YTM_ORIGIN;
  const url = `${origin}/youtubei/v1/${endpoint}?prettyPrint=false`;
  const check = validateSafeExternalUrl(url, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) {
    return { ok: false, status: 403, data: null, error: check.reason };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs || 8000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': options?.userAgent || USER_AGENT_WEB,
        Origin: origin,
        Referer: `${origin}/`,
        'X-YouTube-Client-Name': options?.clientHeader || '67',
        'X-YouTube-Client-Version': '1.20250317.01.00',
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

export async function fetchYtMusicHome(
  browseId: 'FEmusic_home' | 'FEmusic_explore' | 'FEmusic_charts' | 'FEmusic_moods_and_genres' = 'FEmusic_home'
): Promise<{ sections: DiscoverSection[]; fetchedAt: string; error?: string }> {
  const res = await postInnerTube('browse', {
    context: WEB_REMIX_CONTEXT,
    browseId,
  });
  if (!res.ok || !res.data) {
    return { sections: [], fetchedAt: new Date().toISOString(), error: res.error || 'Failed to load YouTube Music feed' };
  }
  const sections = parseInnerTubeHomeFeed(res.data);
  return {
    sections,
    fetchedAt: new Date().toISOString(),
    error: sections.length === 0 ? 'YouTube Music returned no shelf items for this feed.' : undefined,
  };
}

export async function searchYtMusic(
  query: string,
  filter?: 'all' | 'songs' | 'videos' | 'albums' | 'artists' | 'playlists'
): Promise<{ items: OnlineTrackItem[]; error?: string }> {
  const payload: Record<string, unknown> = {
    context: WEB_REMIX_CONTEXT,
    query: query.trim(),
  };
  if (filter && filter !== 'all' && FILTER_PARAMS[filter]) {
    payload.params = FILTER_PARAMS[filter];
  }
  const res = await postInnerTube('search', payload);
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

export async function fetchYtMusicBrowse(browseId: string): Promise<{
  title: string;
  subtitle: string;
  artworkUrl: string;
  items: OnlineTrackItem[];
  error?: string;
}> {
  const res = await postInnerTube('browse', {
    context: WEB_REMIX_CONTEXT,
    browseId,
  });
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

  // Follow InnerTube continuation tokens so playlists with 100+ songs (e.g. 133, 300) load completely
  let nextToken = extractContinuationToken(res.data);
  const visitedTokens = new Set<string>();
  let pageCount = 0;
  while (nextToken && !visitedTokens.has(nextToken) && pageCount < 8 && allItems.length < 500) {
    visitedTokens.add(nextToken);
    pageCount++;
    const pageRes = await postInnerTube('browse', {
      context: WEB_REMIX_CONTEXT,
      continuation: nextToken,
    });
    if (!pageRes.ok || !pageRes.data) break;
    const beforeCount = allItems.length;
    appendUnique(parseInnerTubeSearch(pageRes.data));
    if (allItems.length === beforeCount) break;
    nextToken = extractContinuationToken(pageRes.data);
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

  return { title, subtitle, artworkUrl, items: allItems };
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

async function getYouTubeVisitorContext(videoId: string): Promise<{ visitorData?: string; sts?: number }> {
  const now = Date.now();
  if (cachedVisitorContext && now - cachedVisitorContext.fetchedAt < 20 * 60 * 1000) {
    return { visitorData: cachedVisitorContext.visitorData, sts: cachedVisitorContext.sts };
  }

  const embedUrl = `${YT_ORIGIN}/embed/${videoId}`;
  const check = validateSafeExternalUrl(embedUrl, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) return {};

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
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
      cachedVisitorContext = { visitorData, sts, fetchedAt: now };
      return { visitorData: visitorData || undefined, sts: sts || undefined };
    }
    return {};
  } catch {
    clearTimeout(timer);
    return {};
  }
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

async function tryYtDlpAudioScrape(
  videoId: string,
  db?: DatabaseSync
): Promise<{ ok: boolean; streamUrl?: string; mimeType?: string; bitrate?: number; userAgent?: string; reason?: string }> {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  try {
    return await withTempYouTubeCookieFile(db, async (cookieFile) => {
      const baseArgs = [
        '--no-playlist',
        '--no-warnings',
        '--skip-download',
        '--extractor-args',
        'youtube:player_client=android_vr,ios,tv,web_embedded',
        '-f',
        'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best',
        '--dump-single-json',
      ];
      if (cookieFile) {
        baseArgs.push('--cookies', cookieFile);
      }
      baseArgs.push('--', watchUrl);

      const runners: Array<{ cmd: string; args: string[] }> = [
        { cmd: 'yt-dlp', args: baseArgs },
        { cmd: 'python3', args: ['-m', 'yt_dlp', ...baseArgs] },
      ];

      let lastErr = 'yt-dlp not installed';
      for (const runner of runners) {
        try {
          const { stdout } = await execFileAsync(runner.cmd, runner.args, {
            timeout: 15000,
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
            return {
              ok: true,
              streamUrl: parsed.url,
              mimeType,
              bitrate: parsed.abr ? Math.round(parsed.abr * 1000) : 256000,
              userAgent: parsed.http_headers?.['User-Agent'] || USER_AGENT_WEB,
            };
          }
          lastErr = 'yt-dlp did not return a direct audio URL';
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!msg.includes('ENOENT') && !msg.includes('No module named yt_dlp')) {
            lastErr = `yt-dlp: ${msg.slice(0, 180)}`;
            break;
          }
        }
      }
      return { ok: false, reason: lastErr };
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
  const timer = setTimeout(() => controller.abort(), 8000);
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
async function verifyAudioStreamReachable(streamUrl: string, userAgent: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(streamUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': userAgent,
        Range: 'bytes=0-63',
      },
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

let ytAnonBotBlockedUntil = 0;

export async function resolveYtMusicAudioStream(
  videoId: string,
  options?: { db?: DatabaseSync; preferredKbps?: 320 | 246 | 'original' }
): Promise<{
  ok: boolean;
  streamUrl?: string;
  mimeType?: string;
  bitrate?: number;
  userAgent?: string;
  clientUsed?: string;
  reason?: string;
}> {
  if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
    return { ok: false, reason: 'Invalid YouTube video ID format' };
  }

  const hasCookies = Object.keys(getYouTubeAuthHeaders(options?.db, YT_ORIGIN)).length > 0;
  if (!hasCookies && Date.now() < ytAnonBotBlockedUntil) {
    return { ok: false, reason: 'YouTube anonymous IP cooldown active; using fast catalog fallback' };
  }

  // Stage 1: Native yt-dlp / python3 -m yt_dlp if present on host OS
  const ytDlpAttempt = await tryYtDlpAudioScrape(videoId, options?.db);
  if (ytDlpAttempt.ok && ytDlpAttempt.streamUrl) {
    const ua = ytDlpAttempt.userAgent || USER_AGENT_WEB;
    const ok = await verifyAudioStreamReachable(ytDlpAttempt.streamUrl, ua);
    if (ok) {
      ytAnonBotBlockedUntil = 0;
      return {
        ok: true,
        streamUrl: ytDlpAttempt.streamUrl,
        mimeType: ytDlpAttempt.mimeType || 'audio/mp4',
        bitrate: ytDlpAttempt.bitrate || 256000,
        userAgent: ua,
        clientUsed: 'yt-dlp',
      };
    }
  }

  // Stage 2: Built-in YouTube Watch Page HTML Scraper (with optional Cookie + SAPISIDHASH)
  const watchAttempt = await scrapeYouTubeWatchPage(videoId, options?.db, options?.preferredKbps);
  if (watchAttempt.ok && watchAttempt.streamUrl) {
    const ok = await verifyAudioStreamReachable(watchAttempt.streamUrl, USER_AGENT_WEB);
    if (ok) {
      ytAnonBotBlockedUntil = 0;
      return {
        ok: true,
        streamUrl: watchAttempt.streamUrl,
        mimeType: watchAttempt.mimeType || 'audio/mp4',
        bitrate: watchAttempt.bitrate || 160000,
        userAgent: USER_AGENT_WEB,
        clientUsed: 'YouTube Watch Scraper',
      };
    }
  }

  // Stage 3: InnerTube multi-client /player with live visitorData & STS
  const visitorCtx = await getYouTubeVisitorContext(videoId);
  const clients: Array<{
    name: string;
    origin: string;
    clientHeader: string;
    userAgent: string;
    context: {
      client: Record<string, unknown>;
      thirdParty?: Record<string, unknown>;
    };
  }> = [
    {
      name: 'ANDROID_VR',
      origin: YT_ORIGIN,
      clientHeader: '28',
      userAgent: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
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
      name: 'IOS',
      origin: YT_ORIGIN,
      clientHeader: '5',
      userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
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
      name: 'ANDROID_MUSIC',
      origin: YTM_ORIGIN,
      clientHeader: '21',
      userAgent: 'com.google.android.apps.youtube.music/7.29.52 (Linux; U; Android 14; Pixel 8) gzip',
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
      context: WEB_REMIX_CONTEXT,
    },
  ];

  let lastReason = watchAttempt.reason || 'No direct unencrypted audio format returned by YouTube';

  for (const c of clients) {
    const authHeaders = getYouTubeAuthHeaders(options?.db, c.origin);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    const url = `${c.origin}/youtubei/v1/player?prettyPrint=false`;
    const check = validateSafeExternalUrl(url, UPSTREAM_PROVIDER_HOSTS);
    if (!check.ok) {
      clearTimeout(timer);
      continue;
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
      if (!res.ok) {
        lastReason = `${c.name}: HTTP ${res.status}`;
        continue;
      }
      const data = (await res.json()) as Record<string, unknown>;
      const playability = data.playabilityStatus as { status?: string; reason?: string } | undefined;
      if (playability?.status && playability.status !== 'OK') {
        lastReason = `${c.name}: ${playability.status}${playability.reason ? ` — ${playability.reason}` : ''}`;
        continue;
      }

      const streamingData = data.streamingData as {
        formats?: Array<{ url?: string; mimeType?: string; bitrate?: number }>;
        adaptiveFormats?: Array<{ url?: string; mimeType?: string; bitrate?: number; audioQuality?: string }>;
      } | undefined;
      const best = pickBestAudioFormat(
        streamingData?.adaptiveFormats || [],
        options?.preferredKbps,
        streamingData?.formats
      );
      if (best?.url) {
        const reachable = await verifyAudioStreamReachable(best.url, c.userAgent);
        if (reachable) {
          ytAnonBotBlockedUntil = 0;
          return {
            ok: true,
            streamUrl: best.url,
            mimeType: best.mimeType,
            bitrate: best.bitrate,
            userAgent: c.userAgent,
            clientUsed: `InnerTube ${c.name}`,
          };
        }
        lastReason = `${c.name}: Audio stream URL returned HTTP 403/unreadable`;
        continue;
      }
      lastReason = `${c.name}: Stream formats require signature/PO-Token decryption`;
    } catch (err) {
      clearTimeout(timer);
      lastReason = `${c.name}: ${err instanceof Error ? err.message : 'Request failed'}`;
    }
  }

  if (!hasCookies && /LOGIN_REQUIRED|not a bot|Sign in/i.test(lastReason)) {
    ytAnonBotBlockedUntil = Date.now() + 5 * 60 * 1000;
  }

  return { ok: false, reason: lastReason };
}
