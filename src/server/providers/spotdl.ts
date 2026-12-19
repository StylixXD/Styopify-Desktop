import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import {
  isPathConfined,
  MEDIA_STREAM_HOSTS,
  UPSTREAM_PROVIDER_HOSTS,
  validateSafeExternalUrl,
} from '../../core/securityLogic';
import {
  normalizeStreamBitrate,
  parseSpotifyEmbedNextData,
  parseSpotifyUrl,
  parseYouTubeVideoId,
  scoreTitleArtistMatch,
} from '../../core/spotdlLogic';
import { parseYouTubePlaylistId } from '../../core/desktopParityLogic';
import type { OnlineTrackItem, StreamBitrateOption } from '../../core/types';
import { LIBRARY_ROOT } from '../db';
import { indexAudioFile } from '../libraryScanner';
import {
  classifyRecordingVersion,
  isStudioCompatibleVersion,
  rankRecordingCandidates,
} from '../../core/recordingMatcher';
import {
  buildMediaRequestHeaders,
  classifyStreamOrDownloadError,
  isStreamUrlExpired,
  parseStreamUrlExpiryMs,
  redactSensitiveUrl,
  resolveRedirectTargetUrl,
  shouldAttemptBoundedRefresh,
  type StyopifyErrorCode,
} from '../../core/errorHandling';
import { evaluateTransferCompletion, evaluateUpstreamStreamHeaders } from '../../core/streamIntegrity';
import {
  detectFfmpegRuntime,
  selectDownloadStrategy,
  type FfmpegRuntimeInfo,
} from '../ffmpegRuntime';
import {
  fetchYtMusicBrowse,
  invalidateYtMusicAudioCache,
  resolveYtMusicAudioStream,
  searchYtMusic,
} from './innertube';
import { decryptJioSaavnMediaUrl, searchJioSaavn } from './jiosaavn';
import {
  findBestMonochromeStream,
  isMonochromeRateLimited,
  resolveMonochromeAudioStream,
} from './monochrome';
import { findBestSoundCloudStream } from './soundcloud';

const execFileAsync = promisify(execFile);

let cachedAuxiliaryTools: { ytDlp: boolean; spotdlCli: boolean; checkedAt: number } | null = null;

async function checkBinary(bin: string, flag = '--version'): Promise<boolean> {
  try {
    await execFileAsync(bin, [flag], { timeout: 3000, shell: false });
    return true;
  } catch {
    return false;
  }
}

async function checkAnyBinary(candidates: string[], flag = '--version'): Promise<boolean> {
  for (const bin of candidates) {
    if ((path.isAbsolute(bin) || bin.includes(path.sep)) && !fs.existsSync(bin)) {
      continue;
    }
    if (await checkBinary(bin, flag)) {
      return true;
    }
  }
  return false;
}

function buildAuxBinaryCandidates(baseName: string, envVarName: string): string[] {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const exe = process.platform === 'win32' ? `${baseName}.exe` : baseName;
  const candidates: string[] = [];
  if (process.env[envVarName]?.trim()) {
    candidates.push(process.env[envVarName]!.trim());
  }
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'bin', exe));
  }
  candidates.push(path.resolve(process.cwd(), 'bin', exe));
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const userProfile = process.env.USERPROFILE || '';
    if (localAppData) {
      candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', exe));
    }
    if (userProfile) {
      candidates.push(path.join(userProfile, 'scoop', 'shims', exe));
    }
    candidates.push(path.join('C:\\ProgramData\\chocolatey\\bin', exe), exe, baseName);
  } else {
    candidates.push(`/usr/bin/${baseName}`, `/usr/local/bin/${baseName}`, baseName);
  }
  return Array.from(new Set(candidates.filter(Boolean)));
}

export async function detectSpotdlTools(forceRefresh = false): Promise<{
  ffmpeg: boolean;
  ffmpegPath: string | null;
  ffmpegVersion: string | null;
  encoders: FfmpegRuntimeInfo['encoders'];
  ytDlp: boolean;
  spotdlCli: boolean;
}> {
  const ffmpegRuntime = await detectFfmpegRuntime(forceRefresh);
  const now = Date.now();
  if (!forceRefresh && cachedAuxiliaryTools && now - cachedAuxiliaryTools.checkedAt < 60_000) {
    return {
      ffmpeg: ffmpegRuntime.available,
      ffmpegPath: ffmpegRuntime.ffmpegPath,
      ffmpegVersion: ffmpegRuntime.version,
      encoders: ffmpegRuntime.encoders,
      ytDlp: cachedAuxiliaryTools.ytDlp,
      spotdlCli: cachedAuxiliaryTools.spotdlCli,
    };
  }
  const [ytDlp, spotdlCli] = await Promise.all([
    checkAnyBinary(buildAuxBinaryCandidates('yt-dlp', 'YTDLP_PATH'), '--version'),
    checkAnyBinary(buildAuxBinaryCandidates('spotdl', 'SPOTDL_PATH'), '--version'),
  ]);
  cachedAuxiliaryTools = { ytDlp, spotdlCli, checkedAt: now };
  return {
    ffmpeg: ffmpegRuntime.available,
    ffmpegPath: ffmpegRuntime.ffmpegPath,
    ffmpegVersion: ffmpegRuntime.version,
    encoders: ffmpegRuntime.encoders,
    ytDlp,
    spotdlCli,
  };
}

/**
 * Scrapes public Spotify track / album / playlist metadata from open.spotify.com/embed
 * without requiring Spotify API keys (SpotDL keyless metadata strategy).
 */
export async function scrapeSpotifyEmbedMetadata(inputUrl: string): Promise<{
  ok: boolean;
  collectionTitle: string;
  collectionSubtitle: string;
  artworkUrl: string;
  items: OnlineTrackItem[];
  error?: string;
}> {
  const target = parseSpotifyUrl(inputUrl);
  if (!target) {
    return {
      ok: false,
      collectionTitle: '',
      collectionSubtitle: '',
      artworkUrl: '',
      items: [],
      error: 'Unsupported Spotify URL format.',
    };
  }

  const check = validateSafeExternalUrl(target.embedUrl, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) {
    return {
      ok: false,
      collectionTitle: '',
      collectionSubtitle: '',
      artworkUrl: '',
      items: [],
      error: check.reason,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(target.embedUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      return {
        ok: false,
        collectionTitle: '',
        collectionSubtitle: '',
        artworkUrl: '',
        items: [],
        error: `Spotify embed page returned HTTP ${res.status}`,
      };
    }

    const html = await res.text();
    const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!match) {
      return {
        ok: false,
        collectionTitle: '',
        collectionSubtitle: '',
        artworkUrl: '',
        items: [],
        error: 'Spotify page did not include embed track metadata.',
      };
    }

    const nextData = JSON.parse(match[1]) as Record<string, unknown>;
    const parsed = parseSpotifyEmbedNextData(nextData, target.type);
    if (parsed.items.length === 0) {
      return {
        ok: false,
        collectionTitle: parsed.collectionTitle,
        collectionSubtitle: parsed.collectionSubtitle,
        artworkUrl: parsed.artworkUrl,
        items: [],
        error: 'No playable tracks found in that Spotify link.',
      };
    }

    return {
      ok: true,
      ...parsed,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      collectionTitle: '',
      collectionSubtitle: '',
      artworkUrl: '',
      items: [],
      error: err instanceof Error ? err.message : 'Failed to fetch Spotify embed metadata',
    };
  }
}

/**
 * Resolves any SpotDL input:
 * 1) Spotify Track / Album / Playlist URL (or spotify: URI) -> keyless embed scrape
 * 2) YouTube / YouTube Music URL -> InnerTube lookup
 * 3) Plain search query -> YouTube Music songs search ready for SpotDL 320k/246k audio resolution
 */
/**
 * Fetches a song's genuine individual album/single cover artwork (never a playlist collage).
 * Queries iTunes Search (600x600 official cover art) first, then falls back to YouTube Music
 * and JioSaavn verifying title+artist match so each song gets its own true artwork.
 */
export async function resolveTrackOriginalArtwork(
  title: string,
  artist: string
): Promise<{ artworkUrl: string; matchedVideoId?: string }> {
  const cleanTitle = String(title || '').trim();
  const cleanArtist = String(artist || '').trim();
  if (!cleanTitle) return { artworkUrl: '' };

  const primaryArtist = cleanArtist
    .replace(/\s*(?:feat\.?|ft\.?|&|,).*/i, '')
    .trim();
  const query = [cleanTitle, primaryArtist && primaryArtist !== 'Unknown Artist' ? primaryArtist : '']
    .filter(Boolean)
    .join(' ');

  // 1. iTunes Search API (official 600x600 square single/album cover art, keyless & fast)
  try {
    const itunesUrl = `https://itunes.apple.com/search?media=music&entity=song&limit=5&term=${encodeURIComponent(query)}`;
    const check = validateSafeExternalUrl(itunesUrl, UPSTREAM_PROVIDER_HOSTS);
    if (check.ok) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(itunesUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'Styopify/1.2' },
      });
      clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as {
          results?: Array<{ trackName?: string; artistName?: string; artworkUrl100?: string }>;
        };
        const ranked = (json.results || [])
          .filter((r) => Boolean(r.artworkUrl100))
          .map((r) => ({
            r,
            score: scoreTitleArtistMatch(cleanTitle, cleanArtist, r.trackName || '', r.artistName || ''),
          }))
          .sort((a, b) => b.score - a.score);
        if (ranked[0] && ranked[0].score >= 52 && ranked[0].r.artworkUrl100) {
          return {
            artworkUrl: ranked[0].r.artworkUrl100.replace(/100x100bb/i, '600x600bb'),
          };
        }
      }
    }
  } catch {
    // Fall through to YouTube Music / JioSaavn
  }

  // 2. YouTube Music song thumbnail + videoId bonus
  try {
    const ytRes = await searchYtMusic(query, 'songs');
    const rankedYt = ytRes.items
      .filter((i) => Boolean(i.artworkUrl))
      .map((i) => ({
        i,
        score: scoreTitleArtistMatch(cleanTitle, cleanArtist, i.title, i.artist),
      }))
      .sort((a, b) => b.score - a.score);
    if (rankedYt[0] && rankedYt[0].score >= 50 && rankedYt[0].i.artworkUrl) {
      return {
        artworkUrl: rankedYt[0].i.artworkUrl,
        matchedVideoId: rankedYt[0].i.videoId,
      };
    }
  } catch {
    // Fall through
  }

  // 3. JioSaavn 500x500 cover art
  try {
    const saavnRes = await searchJioSaavn(query, 5);
    const rankedSaavn = saavnRes.items
      .filter((i) => Boolean(i.artworkUrl))
      .map((i) => ({
        i,
        score: scoreTitleArtistMatch(cleanTitle, cleanArtist, i.title, i.artist),
      }))
      .sort((a, b) => b.score - a.score);
    if (rankedSaavn[0] && rankedSaavn[0].score >= 55 && rankedSaavn[0].i.artworkUrl) {
      return { artworkUrl: rankedSaavn[0].i.artworkUrl };
    }
  } catch {
    // Ignore
  }

  return { artworkUrl: '' };
}

export async function resolveSpotdlInput(input: string): Promise<{
  ok: boolean;
  inputKind: 'spotify-url' | 'youtube-url' | 'query';
  collectionTitle: string;
  collectionSubtitle: string;
  artworkUrl?: string;
  truncatedAt100Note?: string;
  items: OnlineTrackItem[];
  error?: string;
}> {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      ok: false,
      inputKind: 'query',
      collectionTitle: '',
      collectionSubtitle: '',
      items: [],
      error: 'Enter a Spotify URL, YouTube URL, or song title to resolve with SpotDL.',
    };
  }

  // 1. Spotify URL or URI
  if (parseSpotifyUrl(trimmed)) {
    const sp = await scrapeSpotifyEmbedMetadata(trimmed);
    const maybeCapped =
      sp.ok && sp.items.length === 100
        ? 'Spotify’s public embed caps playlists at 100 songs without login. To import all 100+ songs at once, import a YouTube Music playlist link or export your playlist to CSV/M3U8 and use Import File.'
        : undefined;
    return {
      ok: sp.ok,
      inputKind: 'spotify-url',
      collectionTitle: sp.collectionTitle,
      collectionSubtitle: sp.collectionSubtitle,
      artworkUrl: sp.artworkUrl,
      truncatedAt100Note: maybeCapped,
      items: sp.items,
      error: sp.error,
    };
  }

  // 2. YouTube / YouTube Music Playlist URL (?list=...)
  const ytListId = parseYouTubePlaylistId(trimmed);
  if (ytListId) {
    const browseId = ytListId.startsWith('VL') ? ytListId : `VL${ytListId}`;
    const browsed = await fetchYtMusicBrowse(browseId);
    let playlistItems: OnlineTrackItem[] = (browsed.items || [])
      .filter((i: OnlineTrackItem) => i.streamable || Boolean(i.videoId))
      .map((item: OnlineTrackItem) => ({
        ...item,
        provider: 'spotdl' as const,
        streamable: true,
        qualityLabel: '320 kbps',
      }));
    let plTitle = browsed.title && browsed.title !== browseId ? browsed.title : '';
    let plSubtitle = browsed.subtitle || '';

    // Fallback: scrape the public YouTube playlist page when InnerTube browse
    // returned no items and/or no collection title (InnerTube playlist browse can
    // return HTTP 400 for region/consent variants).
    if (playlistItems.length === 0 || !plTitle) {
      try {
        const plUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(ytListId)}`;
        const htmlRes = await fetch(plUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });
        if (htmlRes.ok) {
          const html = await htmlRes.text();
          const ogTitle = html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i);
          const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
          if (!plTitle) {
            if (ogTitle?.[1]) {
              plTitle = ogTitle[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").trim();
            } else if (titleMatch?.[1]) {
              plTitle = titleMatch[1].replace(/\s*-\s*YouTube\s*$/i, '').trim();
            }
          }
          if (playlistItems.length === 0) {
            const rendererRegex = /"playlistVideoRenderer"\s*:\s*\{[\s\S]*?"videoId"\s*:\s*"([A-Za-z0-9_-]{11})"[\s\S]*?"title"\s*:\s*\{"runs"\s*:\s*\[\{"text"\s*:\s*"([^"]+)"/g;
            const seen = new Set<string>();
            let m: RegExpExecArray | null;
            while ((m = rendererRegex.exec(html)) !== null && playlistItems.length < 500) {
              const vid = m[1];
              if (seen.has(vid)) continue;
              seen.add(vid);
              const rawTitle = m[2].replace(/\\u0026/g, '&').replace(/\\"/g, '"');
              const sep = rawTitle.indexOf(' - ');
              const artist = sep > 0 ? rawTitle.slice(0, sep).trim() : 'Various Artists';
              const songTitle = sep > 0 ? rawTitle.slice(sep + 3).trim() : rawTitle;
              playlistItems.push({
                id: `ytm:${vid}`,
                provider: 'spotdl',
                kind: 'song',
                title: songTitle,
                artist,
                album: plTitle || 'Imported Playlist',
                durationSec: 0,
                artworkUrl: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
                videoId: vid,
                streamable: true,
                qualityLabel: '320 kbps',
              });
            }
          }
        }
      } catch {
        // Ignore fallback scrape errors
      }
    }

    if (playlistItems.length > 0) {
      return {
        ok: true,
        inputKind: 'youtube-url',
        collectionTitle: plTitle || 'Imported Playlist',
        collectionSubtitle: plSubtitle || `${playlistItems.length} tracks`,
        artworkUrl: browsed.artworkUrl || playlistItems[0]?.artworkUrl || '',
        items: playlistItems,
      };
    }
  }

  // 3. YouTube / YouTube Music single video URL
  const ytId = parseYouTubeVideoId(trimmed);
  if (ytId) {
    const ytRes = await searchYtMusic(ytId, 'all');
    const directHit = ytRes.items.find((i) => i.videoId === ytId);
    let items: OnlineTrackItem[];
    if (directHit) {
      items = [{ ...directHit, provider: 'spotdl', streamable: true, qualityLabel: '320 kbps' }];
    } else {
      // Resolve real metadata from the public oEmbed endpoint instead of showing
      // a placeholder "Track (id) / Unknown Artist" in the library.
      let videoTitle = '';
      let videoAuthor = '';
      try {
        const oe = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(
            `https://www.youtube.com/watch?v=${ytId}`
          )}&format=json`,
          { signal: AbortSignal.timeout(5000) }
        );
        if (oe.ok) {
          const meta = (await oe.json()) as { title?: string; author_name?: string };
          videoTitle = String(meta.title || '').trim();
          videoAuthor = String(meta.author_name || '').trim();
        }
      } catch {
        // oEmbed is best-effort; the video itself is still streamable.
      }
      items = [
        {
          id: `spotdl-yt-${ytId}`,
          provider: 'spotdl',
          kind: 'song',
          title: videoTitle || `Track (${ytId})`,
          artist: videoAuthor || 'Unknown Artist',
          album: 'Single',
          durationSec: 0,
          artworkUrl: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
          videoId: ytId,
          streamable: true,
          qualityLabel: '320 kbps',
        },
      ];
    }
    return {
      ok: true,
      inputKind: 'youtube-url',
      collectionTitle: items[0].title,
      collectionSubtitle: items[0].artist,
      items,
    };
  }

  // 3. Search query via YouTube Music songs (SpotDL matching target)
  const ytSearch = await searchYtMusic(trimmed, 'songs');
  const items: OnlineTrackItem[] = ytSearch.items.map((item) => ({
    ...item,
    provider: 'spotdl',
    streamable: true,
    qualityLabel: 'SpotDL · 320 / 246 kbps',
  }));
  return {
    ok: items.length > 0,
    inputKind: 'query',
    collectionTitle: `SpotDL Matches for "${trimmed}"`,
    collectionSubtitle: `${items.length} YouTube Music candidates`,
    items,
    error: items.length === 0 ? ytSearch.error || `No tracks found for "${trimmed}".` : undefined,
  };
}

export interface ResolvedFallbackSource {
  url: string;
  mimeType: string;
  userAgent?: string;
  isHls?: boolean;
  requiresOriginHeaders?: boolean;
}

export interface ResolvedSpotdlStream {
  ok: boolean;
  upstreamUrl?: string;
  mimeType?: string;
  userAgent?: string;
  requiresOriginHeaders?: boolean;
  isHls?: boolean;
  expiresAtMs?: number | null;
  fallbackSources?: ResolvedFallbackSource[];
  targetBitrate: StreamBitrateOption;
  transcodeKbps?: 320 | 246;
  qualityLabel: string;
  engineUsed: string;
  matchedVideoId?: string;
  backupVideoIds?: string[];
  youtubeNote?: string;
  stageTimingsMs?: Record<string, number>;
  errorCode?: StyopifyErrorCode;
  error?: string;
}

/**
 * Fetches a media URL with strict SSRF host validation across up to 5 manual HTTP redirects,
 * client-matched headers, and expiry rejection before downloading/streaming.
 */
export async function fetchMediaWithSafeRedirects(params: {
  url: string;
  userAgent?: string;
  requiresOriginHeaders?: boolean;
  rangeHeader?: string;
  timeoutMs?: number;
  maxRedirects?: number;
  allow429Retry?: boolean;
  allowedHosts?: readonly string[];
  checkStreamExpiry?: boolean;
}): Promise<{ response: Response; finalUrl: string }> {
  if (params.checkStreamExpiry !== false && isStreamUrlExpired(params.url, 15)) {
    throw new Error('STREAM_URL_EXPIRED: Signed stream URL expired before transfer.');
  }

  const allowedHosts = params.allowedHosts ?? MEDIA_STREAM_HOSTS;
  const maxHops = Math.max(1, params.maxRedirects ?? 5);
  let currentUrl = params.url;
  const timeoutMs = params.timeoutMs ?? 20_000;

  for (let hop = 0; hop <= maxHops; hop++) {
    const check = validateSafeExternalUrl(currentUrl, allowedHosts);
    if (!check.ok) {
      throw new Error(check.reason || 'Upstream media host blocked by safety policy.');
    }

    const headers = buildMediaRequestHeaders({
      url: currentUrl,
      userAgent: params.userAgent,
      requiresOriginHeaders: params.requiresOriginHeaders,
      rangeHeader: params.rangeHeader,
    });

    let res = await fetch(currentUrl, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 429 && params.allow429Retry) {
      const retryAfterSec = Number.parseFloat(res.headers.get('retry-after') || '');
      const waitMs = Number.isFinite(retryAfterSec)
        ? Math.max(900, Math.min(3500, Math.round(retryAfterSec * 1000)))
        : 1800;
      await new Promise((r) => setTimeout(r, waitMs));
      res = await fetch(currentUrl, {
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const target = resolveRedirectTargetUrl(currentUrl, res.headers.get('location'));
      if (!target) {
        throw new Error(`Invalid HTTP ${res.status} redirect from media host.`);
      }
      currentUrl = target;
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error('Upstream media host exceeded maximum redirect hops.');
}

const MAX_PLAYABLE_CACHE = 250;
const resolvedPlayableCache = new Map<string, { value: ResolvedSpotdlStream; cachedAt: number }>();
const resolvedPlayableInFlight = new Map<string, Promise<ResolvedSpotdlStream>>();

function buildPlayableCacheKey(params: {
  provider?: string;
  videoId?: string;
  title?: string;
  artist?: string;
  targetBitrate: StreamBitrateOption;
  preferWebClients?: boolean;
}): string {
  const norm = (s: string | undefined) => (s || '').trim().toLowerCase();
  return [
    norm(params.provider),
    (params.videoId || '').trim(),
    norm(params.title),
    norm(params.artist),
    String(params.targetBitrate),
    params.preferWebClients ? 'web' : 'std',
  ].join('::');
}

export function invalidateResolvedPlayableCache(hint?: { videoId?: string; title?: string }): void {
  if (!hint) {
    resolvedPlayableCache.clear();
    invalidateYtMusicAudioCache();
    return;
  }
  const vid = hint.videoId?.trim();
  const ttl = hint.title?.trim().toLowerCase();
  if (vid) invalidateYtMusicAudioCache(vid);
  for (const [k, v] of Array.from(resolvedPlayableCache.entries())) {
    if (
      (vid && (k.includes(`::${vid}::`) || v.value.matchedVideoId === vid)) ||
      (ttl && k.includes(`::${ttl}::`))
    ) {
      resolvedPlayableCache.delete(k);
    }
  }
}

function setPlayableCache(key: string, value: ResolvedSpotdlStream): void {
  if (!value.ok || !value.upstreamUrl) return;
  if (resolvedPlayableCache.size >= MAX_PLAYABLE_CACHE) {
    const oldest = resolvedPlayableCache.keys().next().value;
    if (oldest) resolvedPlayableCache.delete(oldest);
  }
  resolvedPlayableCache.delete(key);
  resolvedPlayableCache.set(key, { value, cachedAt: Date.now() });
}

function formatHonestSourceQuality(mimeType: string | undefined, bitrateBps: number | undefined): string {
  const mime = (mimeType || '').toLowerCase();
  const codec = mime.includes('flac')
    ? 'FLAC Lossless'
    : mime.includes('webm') || mime.includes('opus')
      ? 'Opus'
      : mime.includes('mpeg') || mime.includes('mp3')
        ? 'MP3'
        : mime.includes('ogg')
          ? 'Ogg'
          : 'AAC';
  if (codec === 'FLAC Lossless') return 'FLAC Lossless';
  const kbps = bitrateBps && bitrateBps > 0 ? Math.round(bitrateBps / 1000) : 0;
  return kbps > 0 ? `${kbps} kbps ${codec}` : `${codec} Stream`;
}

async function probeDirectAudioUrl(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
        Range: 'bytes=0-63',
      },
    });
    clearTimeout(timer);
    if (!res.ok && res.status !== 206) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    return !ct.includes('text/html') && !ct.includes('application/json');
  } catch {
    clearTimeout(timer);
    return false;
  }
}

async function findBestJioSaavnMatch(
  cleanTitle: string,
  cleanArtist: string,
  isKnownArtist: boolean,
  expectedDuration?: number,
  options?: { skipProbe?: boolean }
): Promise<{ url: string; score: number; durationSec?: number } | null> {
  const normalizedTitle = cleanTitle
    .replace(/''/g, '"')
    .replace(/["“”]/g, '')
    .replace(
      /\s*[\(\[][^)\]]*(?:official|video|audio|lyric|lyrical|remaster|radio\s*edit|explicit|deluxe|bonus|from\s+)[^)\]]*[\)\]]/gi,
      ''
    )
    .replace(/\s*-\s*from\s+.*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const primaryArtist = isKnownArtist
    ? cleanArtist.replace(/\s*(?:feat\.?|ft\.?|&|,).*/i, '').trim()
    : '';

  const candidateQueries = Array.from(
    new Set(
      [
        [normalizedTitle, primaryArtist].filter(Boolean).join(' '),
        [cleanTitle, cleanArtist].filter(Boolean).join(' '),
        ...(isKnownArtist ? [] : [normalizedTitle]),
      ].filter((q) => q.length >= 2)
    )
  );

  const queriesToRun = options?.skipProbe ? candidateQueries.slice(0, 2) : candidateQueries;
  let bestMatch: { item: OnlineTrackItem; score: number } | undefined;
  for (const searchQuery of queriesToRun) {
    const saavnRes = await searchJioSaavn(searchQuery, options?.skipProbe ? 6 : 10);
    const ranked = saavnRes.items
      .filter((item) => item.encryptedMediaUrl)
      .map((item) => ({
        item,
        score: Math.max(
          scoreTitleArtistMatch(
            cleanTitle,
            isKnownArtist ? cleanArtist : '',
            item.title,
            item.artist,
            expectedDuration,
            item.durationSec
          ),
          scoreTitleArtistMatch(
            normalizedTitle,
            primaryArtist,
            item.title,
            item.artist,
            expectedDuration,
            item.durationSec
          )
        ),
      }))
      .sort((a, b) => b.score - a.score);

    if (ranked[0] && (!bestMatch || ranked[0].score > bestMatch.score)) {
      bestMatch = ranked[0];
    }
    if (bestMatch && bestMatch.score >= 85) break;
  }

  const minScore = isKnownArtist ? 65 : 58;
  if (!bestMatch || bestMatch.score < minScore || !bestMatch.item.encryptedMediaUrl) {
    return null;
  }

  const decrypted = decryptJioSaavnMediaUrl(bestMatch.item.encryptedMediaUrl, 320);
  if (!decrypted) return null;
  const check = validateSafeExternalUrl(decrypted, MEDIA_STREAM_HOSTS);
  if (!check.ok) return null;
  if (!options?.skipProbe) {
    const reachable = await probeDirectAudioUrl(decrypted);
    if (!reachable) return null;
  }
  return { url: decrypted, score: bestMatch.score, durationSec: bestMatch.item.durationSec };
}

/**
 * Full Audio Stream Resolver with strict title+artist+duration verification (prevents song mismatches),
 * rate-limit-safe catalog routing, and multi-source failover.
 */
export async function resolveSpotdlPlayableStream(
  db: DatabaseSync,
  params: {
    title?: string;
    artist?: string;
    durationSec?: number;
    videoId?: string;
    encryptedMediaUrl?: string;
    provider?: string;
    targetBitrate?: unknown;
    skipYouTube?: boolean;
    skipCatalog?: boolean;
    skipSaavn?: boolean;
    preferWebClients?: boolean;
    purpose?: 'playback' | 'download';
    bypassCache?: boolean;
  }
): Promise<ResolvedSpotdlStream> {
  const targetBitrate = normalizeStreamBitrate(params.targetBitrate);
  const cleanTitle = String(params.title || '').trim();
  const cleanArtist = String(params.artist || '').trim();
  const expectedDuration = Number(params.durationSec || 0) || undefined;
  const isKnownArtist =
    Boolean(cleanArtist) && !/^unknown artist|various artists|youtube music$/i.test(cleanArtist);

  // Direct Monochrome lossless ID shortcut (no redundant probe; cached on first proxy read)
  if (params.provider === 'monochrome' && params.videoId) {
    const monoDirect = await resolveMonochromeAudioStream(params.videoId, { probe: false });
    if (monoDirect.ok && monoDirect.streamUrl) {
      return {
        ok: true,
        upstreamUrl: monoDirect.streamUrl,
        mimeType: monoDirect.mimeType || 'audio/flac',
        targetBitrate,
        qualityLabel: monoDirect.qualityLabel || 'FLAC Lossless',
        engineUsed: 'Lossless Studio',
        matchedVideoId: params.videoId,
      };
    }
  }

  // Direct JioSaavn encrypted media URL shortcut (native 320 kbps AAC MP4 — skipped on bypassCache recovery)
  if (
    params.provider === 'jiosaavn' &&
    params.encryptedMediaUrl &&
    !params.bypassCache &&
    !params.skipCatalog &&
    !params.skipSaavn
  ) {
    const decrypted = decryptJioSaavnMediaUrl(params.encryptedMediaUrl, 320);
    if (!decrypted) {
      return {
        ok: false,
        targetBitrate,
        qualityLabel: 'Unavailable',
        engineUsed: 'Catalog',
        error: 'Unable to open audio stream for this track.',
      };
    }
    const check = validateSafeExternalUrl(decrypted, MEDIA_STREAM_HOSTS);
    if (!check.ok) {
      return { ok: false, targetBitrate, qualityLabel: 'Blocked', engineUsed: 'Catalog', error: check.reason };
    }
    return {
      ok: true,
      upstreamUrl: decrypted,
      mimeType: 'audio/mp4',
      targetBitrate,
      qualityLabel: '320 kbps AAC',
      engineUsed: 'Catalog 320k',
    };
  }

  const cacheKey = buildPlayableCacheKey({
    provider: params.provider,
    videoId: params.videoId,
    title: cleanTitle,
    artist: cleanArtist,
    targetBitrate,
    preferWebClients: params.preferWebClients,
  });

  if (!params.bypassCache && !params.skipYouTube) {
    const cached = resolvedPlayableCache.get(cacheKey);
    if (
      cached &&
      cached.value.upstreamUrl &&
      !isStreamUrlExpired(cached.value.upstreamUrl, 75) &&
      Date.now() - cached.cachedAt < 25 * 60 * 1000
    ) {
      resolvedPlayableCache.delete(cacheKey);
      resolvedPlayableCache.set(cacheKey, cached);
      return {
        ...cached.value,
        stageTimingsMs: { cacheHit: 1 },
      };
    }
    if (cached) resolvedPlayableCache.delete(cacheKey);

    const existingFlight = resolvedPlayableInFlight.get(cacheKey);
    if (existingFlight) {
      return existingFlight;
    }
  } else if (params.bypassCache) {
    invalidateResolvedPlayableCache({ videoId: params.videoId, title: cleanTitle });
  }

  // Helper: collect verified YouTube studio videoIds (songs + optional videos fallback)
  const collectVerifiedYouTubeIds = async (
    includeVideosTab: boolean,
    fastMode = false
  ): Promise<string[]> => {
    if (!cleanTitle && !cleanArtist) return [];
    const normalizedArtist = isKnownArtist
      ? cleanArtist.replace(/\s*(?:feat\.?|ft\.?|&|,).*/i, '').trim()
      : '';
    const simplifiedTitle = cleanTitle
      .replace(
        /\s*[\(\[][^)\]]*(?:official|video|audio|lyric|lyrical|remaster(?:ed)?|radio\s*edit|explicit|deluxe|bonus|from\s+|feat\.?|ft\.?)[^)\]]*[\)\]]/gi,
        ''
      )
      .replace(/\s*[-–—]\s*(?:from\s+.*|remaster(?:ed)?.*|radio\s*edit.*|single\s*version.*)$/i, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    const ytQueries = Array.from(
      new Set(
        [
          [cleanTitle, normalizedArtist].filter(Boolean).join(' '),
          [simplifiedTitle, normalizedArtist].filter(Boolean).join(' '),
        ].filter((q) => q.length >= 2)
      )
    );

    const searchTimeoutMs = fastMode ? 3600 : 4800;
    const targetIsExplicitAlt = classifyRecordingVersion(cleanTitle, cleanArtist, '') !== 'studio';
    const seenVids = new Set<string>();
    const rawItems: OnlineTrackItem[] = [];

    if (fastMode) {
      // Fast path: one query only, but never serialise extra work.
      const ytHits = await searchYtMusic(ytQueries[0], 'songs', { db, timeoutMs: searchTimeoutMs });
      for (const i of ytHits.items) {
        if (!i.videoId || seenVids.has(i.videoId)) continue;
        seenVids.add(i.videoId);
        rawItems.push(i);
      }
      if (includeVideosTab && rawItems.length < 4) {
        const vidHits = await searchYtMusic(ytQueries[0], 'videos', { db, timeoutMs: searchTimeoutMs });
        for (const i of vidHits.items) {
          if (!i.videoId || seenVids.has(i.videoId)) continue;
          seenVids.add(i.videoId);
          rawItems.push(i);
        }
      }
    } else {
      // Standard path: run every query and the videos tab concurrently so a
      // cold lookup costs one search round-trip instead of three.
      const searches: Array<Promise<{ items: OnlineTrackItem[] }>> = [
        ...ytQueries.map((q) => searchYtMusic(q, 'songs', { db, timeoutMs: searchTimeoutMs })),
        ...(includeVideosTab && ytQueries[0]
          ? [searchYtMusic(ytQueries[0], 'videos', { db, timeoutMs: searchTimeoutMs })]
          : []),
      ];
      const results = await Promise.all(searches);
      for (const ytHits of results) {
        for (const i of ytHits.items) {
          if (!i.videoId || seenVids.has(i.videoId)) continue;
          seenVids.add(i.videoId);
          rawItems.push(i);
        }
      }
    }

    const ranked = rankRecordingCandidates(
      {
        title: simplifiedTitle || cleanTitle,
        artist: isKnownArtist ? cleanArtist : '',
        durationSec: expectedDuration,
      },
      rawItems
        .filter((i): i is OnlineTrackItem & { videoId: string } => Boolean(i.videoId))
        .map((i) => ({
          id: i.id,
          provider: i.provider || 'ytmusic',
          title: i.title,
          artist: i.artist,
          album: i.album,
          durationSec: i.durationSec,
          videoId: i.videoId,
          officialSource: /topic|vevo|official/i.test(i.artist || ''),
        })),
      {
        preferOriginalStudio: !targetIsExplicitAlt,
        includeAlternateVersions: targetIsExplicitAlt,
      }
    );

    const minYtScore = isKnownArtist ? 62 : 58;
    return ranked.ranked
      .filter((r) => r.score >= minYtScore && (targetIsExplicitAlt || isStudioCompatibleVersion(r.versionKind)))
      .slice(0, 5)
      .map((r) => r.candidate.videoId!)
      .filter(Boolean);
  };

  const resolveTask = (async (): Promise<ResolvedSpotdlStream> => {
    const t0 = Date.now();
    const stageTimingsMs: Record<string, number> = {};
    const isPlayback = params.purpose === 'playback';
    const verifyReachable = !isPlayback;
    const isExplicitVideoVariant =
      params.provider === 'youtube-video' ||
      /\b(remix|slowed|reverb|lofi|lo-fi|live|acoustic|cover|mashup|nightcore|unplugged|karaoke|instrumental|8d\s+audio)\b/i.test(
        cleanTitle
      );

    let videoId = params.videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(params.videoId) ? params.videoId : undefined;
    let backupVideoIds: string[] = [];

    let fastRaceCheckedCatalog = false;
    const softCatalogHits: {
      mono: Awaited<ReturnType<typeof findBestMonochromeStream>> | null;
      saavn: Awaited<ReturnType<typeof findBestJioSaavnMatch>> | null;
    } = { mono: null, saavn: null };

    // Unified Lossless + Fast Parallel Playback Race (FLAC Lossless when <= ~0.75-1.1s + instant 320k/YT fallback)
    if (isPlayback && (videoId || cleanTitle)) {
      const tFast = Date.now();
      const ytAbort = new AbortController();
      const canRaceCatalog = Boolean(cleanTitle) && !params.skipCatalog && !isExplicitVideoVariant;
      fastRaceCheckedCatalog = canRaceCatalog;
      let resolvedVideoId = videoId;
      let resolvedBackupIds = backupVideoIds;

      const monoPromise =
        canRaceCatalog && !isMonochromeRateLimited()
          ? findBestMonochromeStream(cleanTitle, isKnownArtist ? cleanArtist : '', expectedDuration, {
              fastMode: true,
            })
              .then((hit) => {
                if (!hit.ok || !hit.streamUrl) return null;
                const maxDelta = (hit.score ?? 0) >= 86 ? 22 : 14;
                if (expectedDuration && hit.durationSec && Math.abs(expectedDuration - hit.durationSec) > maxDelta) {
                  return null;
                }
                if ((hit.score ?? 0) >= 72) softCatalogHits.mono = hit;
                if ((hit.score ?? 0) < 82) return null;
                return hit;
              })
              .catch(() => null)
          : Promise.resolve(null);

      const saavnPromise = canRaceCatalog && !params.skipSaavn
        ? findBestJioSaavnMatch(cleanTitle, cleanArtist, isKnownArtist, expectedDuration, { skipProbe: true })
            .then((hit) => {
              if (!hit) return null;
              const delta =
                expectedDuration && hit.durationSec ? Math.abs(expectedDuration - hit.durationSec) : 0;
              const maxDelta = hit.score >= 86 ? 22 : 14;
              // Preserve strong official studio catalog matches with moderate film/album length difference (<=45s)
              // as secondary fallback without letting them preempt tighter duration matches in fastRace
              if (!isExplicitVideoVariant && hit.score >= 86 && delta <= 45) {
                softCatalogHits.saavn = hit;
              } else if (hit.score >= 72 && delta <= maxDelta) {
                softCatalogHits.saavn = hit;
              }
              if (delta > maxDelta) return null;
              if (hit.score < 84) return null;
              return hit;
            })
            .catch(() => null)
        : Promise.resolve(null);

      const ytPromise = !params.skipYouTube
        ? (async () => {
            let targetVid = resolvedVideoId;
            if (!targetVid) {
              const ids = await collectVerifiedYouTubeIds(false, true);
              if (!ids[0] || ytAbort.signal.aborted) return null;
              targetVid = ids[0];
              resolvedVideoId = ids[0];
              resolvedBackupIds = ids.slice(1, 4);
              videoId = ids[0];
              backupVideoIds = resolvedBackupIds;
            }
            const ytStream = await resolveYtMusicAudioStream(targetVid, {
              db,
              preferredKbps: targetBitrate,
              verifyReachable: false,
              preferWebClients: params.preferWebClients,
              bypassCache: params.bypassCache,
              fastMode: true,
              signal: ytAbort.signal,
            });
            if (ytStream.ok && ytStream.streamUrl && !isStreamUrlExpired(ytStream.streamUrl, 45)) {
              const check = validateSafeExternalUrl(ytStream.streamUrl, MEDIA_STREAM_HOSTS);
              if (check.ok) return { matchedId: targetVid, ytStream };
            }
            return null;
          })().catch(() => null)
        : Promise.resolve(null);

      const raceState: {
        mono: Awaited<typeof monoPromise>;
        saavn: Awaited<typeof saavnPromise>;
        yt: Awaited<typeof ytPromise>;
        monoDone: boolean;
      } = {
        mono: null,
        saavn: null,
        yt: null,
        monoDone: !canRaceCatalog || isMonochromeRateLimited(),
      };

      void monoPromise.then((v) => {
        raceState.mono = v;
        raceState.monoDone = true;
      });
      void saavnPromise.then((v) => {
        raceState.saavn = v;
      });
      void ytPromise.then((v) => {
        raceState.yt = v;
      });

      const firstWinner = await Promise.any([
        monoPromise.then((v) => (v ? ({ kind: 'mono', v } as const) : Promise.reject(new Error('mono miss')))),
        saavnPromise.then((v) => (v ? ({ kind: 'saavn', v } as const) : Promise.reject(new Error('saavn miss')))),
        ytPromise.then((v) => (v ? ({ kind: 'yt', v } as const) : Promise.reject(new Error('yt miss')))),
      ]).catch(() => null);

      // Only wait on Monochrome FLAC grace window when user wants Original Lossless AND Monochrome is responsive
      if (firstWinner && firstWinner.kind !== 'mono' && !raceState.monoDone) {
        const losslessGraceMs = targetBitrate === 'original' && !isMonochromeRateLimited() ? 450 : 0;
        const remainingBudget = Math.max(0, losslessGraceMs - (Date.now() - tFast));
        if (remainingBudget > 40) {
          const monoGrace = await Promise.race([
            monoPromise,
            new Promise<null>((r) => setTimeout(() => r(null), remainingBudget)),
          ]);
          if (monoGrace?.ok && monoGrace.streamUrl) {
            raceState.mono = monoGrace;
          }
        }
      }

      const buildFallbackSources = (): ResolvedFallbackSource[] => {
        const list: ResolvedFallbackSource[] = [];
        if (raceState.saavn?.url) {
          list.push({ url: raceState.saavn.url, mimeType: 'audio/mp4' });
        }
        if (raceState.yt?.ytStream.streamUrl) {
          list.push({
            url: raceState.yt.ytStream.streamUrl,
            mimeType: raceState.yt.ytStream.mimeType || 'audio/mp4',
            userAgent: raceState.yt.ytStream.userAgent,
            requiresOriginHeaders: raceState.yt.ytStream.requiresOriginHeaders,
          });
          for (const fsItem of raceState.yt.ytStream.fallbackStreams || []) {
            list.push({
              url: fsItem.streamUrl,
              mimeType: fsItem.mimeType,
              userAgent: fsItem.userAgent,
              requiresOriginHeaders: fsItem.requiresOriginHeaders,
            });
          }
        }
        return list;
      };

      if (raceState.mono?.ok && raceState.mono.streamUrl) {
        ytAbort.abort();
        stageTimingsMs.catalogLookupMs = Date.now() - tFast;
        stageTimingsMs.totalMs = Date.now() - t0;
        const monoUrl = raceState.mono.streamUrl;
        const fallbacks = buildFallbackSources().filter((f) => f.url !== monoUrl);
        const result: ResolvedSpotdlStream = {
          ok: true,
          upstreamUrl: monoUrl,
          mimeType: raceState.mono.mimeType || 'audio/flac',
          fallbackSources: fallbacks.length > 0 ? fallbacks : undefined,
          targetBitrate,
          qualityLabel: raceState.mono.qualityLabel || 'FLAC Lossless',
          engineUsed: 'Lossless Studio',
          matchedVideoId: resolvedVideoId,
          backupVideoIds: resolvedBackupIds,
          stageTimingsMs,
        };
        setPlayableCache(cacheKey, result);
        return result;
      }

      if (raceState.saavn?.url) {
        ytAbort.abort();
        stageTimingsMs.catalogLookupMs = Date.now() - tFast;
        stageTimingsMs.totalMs = Date.now() - t0;
        const saavnUrl = raceState.saavn.url;
        const fallbacks = buildFallbackSources().filter((f) => f.url !== saavnUrl);
        const result: ResolvedSpotdlStream = {
          ok: true,
          upstreamUrl: saavnUrl,
          mimeType: 'audio/mp4',
          fallbackSources: fallbacks.length > 0 ? fallbacks : undefined,
          targetBitrate,
          qualityLabel: '320 kbps AAC',
          engineUsed: 'Catalog 320k',
          matchedVideoId: resolvedVideoId,
          backupVideoIds: resolvedBackupIds,
          stageTimingsMs,
        };
        setPlayableCache(cacheKey, result);
        return result;
      }

      if (raceState.yt?.ytStream.streamUrl) {
        const ytStream = raceState.yt.ytStream;
        const resolvedUrl = ytStream.streamUrl!;
        stageTimingsMs.youtubeResolveMs = Date.now() - tFast;
        stageTimingsMs.totalMs = Date.now() - t0;
        const fallbacks = buildFallbackSources().filter((f) => f.url !== resolvedUrl);
        const result: ResolvedSpotdlStream = {
          ok: true,
          upstreamUrl: resolvedUrl,
          mimeType: ytStream.mimeType || 'audio/mp4',
          userAgent: ytStream.userAgent,
          requiresOriginHeaders: ytStream.requiresOriginHeaders,
          expiresAtMs: parseStreamUrlExpiryMs(resolvedUrl),
          fallbackSources: fallbacks.length > 0 ? fallbacks : undefined,
          targetBitrate,
          qualityLabel: formatHonestSourceQuality(ytStream.mimeType, ytStream.bitrate),
          engineUsed: ytStream.clientUsed || 'Direct Stream',
          matchedVideoId: raceState.yt.matchedId || resolvedVideoId,
          backupVideoIds: resolvedBackupIds,
          stageTimingsMs,
        };
        setPlayableCache(cacheKey, result);
        return result;
      }

      if (softCatalogHits.mono?.ok && softCatalogHits.mono.streamUrl) {
        stageTimingsMs.totalMs = Date.now() - t0;
        const result: ResolvedSpotdlStream = {
          ok: true,
          upstreamUrl: softCatalogHits.mono.streamUrl,
          mimeType: softCatalogHits.mono.mimeType || 'audio/flac',
          targetBitrate,
          qualityLabel: softCatalogHits.mono.qualityLabel || 'FLAC Lossless',
          engineUsed: 'Lossless Studio',
          matchedVideoId: resolvedVideoId,
          backupVideoIds: resolvedBackupIds,
          stageTimingsMs,
        };
        setPlayableCache(cacheKey, result);
        return result;
      }

      if (softCatalogHits.saavn?.url) {
        stageTimingsMs.totalMs = Date.now() - t0;
        const result: ResolvedSpotdlStream = {
          ok: true,
          upstreamUrl: softCatalogHits.saavn.url,
          mimeType: 'audio/mp4',
          targetBitrate,
          qualityLabel: '320 kbps AAC',
          engineUsed: 'Catalog 320k',
          matchedVideoId: resolvedVideoId,
          backupVideoIds: resolvedBackupIds,
          stageTimingsMs,
        };
        setPlayableCache(cacheKey, result);
        return result;
      }

      if (cleanTitle && !params.skipCatalog) {
        const scFallback = await findBestSoundCloudStream(
          cleanTitle,
          isKnownArtist ? cleanArtist : '',
          expectedDuration
        ).catch(() => ({ ok: false as const }));
        if (scFallback.ok && scFallback.streamUrl) {
          stageTimingsMs.totalMs = Date.now() - t0;
          const result: ResolvedSpotdlStream = {
            ok: true,
            upstreamUrl: scFallback.streamUrl,
            mimeType: scFallback.mimeType || 'audio/mp4',
            isHls: scFallback.isHls,
            targetBitrate,
            qualityLabel: scFallback.qualityLabel || 'AAC / Opus Stream',
            engineUsed: 'SoundCloud Stream',
            matchedVideoId: resolvedVideoId,
            backupVideoIds: resolvedBackupIds,
            stageTimingsMs,
          };
          setPlayableCache(cacheKey, result);
          return result;
        }
      }
    }

    // Download / Thorough Fallback Path: search verified studio & YouTube catalogs concurrently
    // Reuse fast-race results on playback so we never repeat catalog/YT lookups twice
    const tSearch = Date.now();
    const skipSaavnFallback = fastRaceCheckedCatalog || Boolean(params.skipSaavn);
    const skipMonoFallback = fastRaceCheckedCatalog;
    const [matchedIdsSettled, saavnSettled, monoSettled] = await Promise.allSettled([
      !videoId && (cleanTitle || cleanArtist) && !params.skipYouTube
        ? collectVerifiedYouTubeIds(true)
        : Promise.resolve<string[]>([]),
      cleanTitle && !params.skipCatalog && !skipSaavnFallback
        ? findBestJioSaavnMatch(cleanTitle, cleanArtist, isKnownArtist, expectedDuration, { skipProbe: isPlayback })
        : Promise.resolve<{ url: string; score: number } | null>(params.skipSaavn ? null : softCatalogHits.saavn),
      cleanTitle && !params.skipCatalog && !skipMonoFallback
        ? findBestMonochromeStream(cleanTitle, isKnownArtist ? cleanArtist : '', expectedDuration)
        : Promise.resolve(softCatalogHits.mono || ({ ok: false } as const)),
    ]);
    stageTimingsMs.catalogLookupMs = Date.now() - tSearch;

    const matchedIds = matchedIdsSettled.status === 'fulfilled' ? matchedIdsSettled.value : [];
    if (!videoId && matchedIds[0]) {
      videoId = matchedIds[0];
      backupVideoIds = matchedIds.slice(1, 4);
    }

    const saavnMatch = saavnSettled.status === 'fulfilled' ? saavnSettled.value : null;
    const monoMatch = monoSettled.status === 'fulfilled' ? monoSettled.value : { ok: false as const };

    const extraCatalogFallbacks: ResolvedFallbackSource[] = [];
    if (monoMatch.ok && monoMatch.streamUrl) {
      extraCatalogFallbacks.push({ url: monoMatch.streamUrl, mimeType: monoMatch.mimeType || 'audio/flac' });
    }
    if (saavnMatch?.url) {
      extraCatalogFallbacks.push({ url: saavnMatch.url, mimeType: 'audio/mp4' });
    }

    // Studio download optimization: if !isPlayback and an exact 320 kbps AAC / FLAC studio match
    // exists (with tight duration agreement and non-remix title), use it first to dodge 403-prone signed CDN links!
    const closeDurationMatch = (dur?: number) =>
      !expectedDuration || !dur || Math.abs(expectedDuration - dur) <= 9;
    const saavnDownloadReady =
      !isPlayback &&
      !isExplicitVideoVariant &&
      saavnMatch &&
      saavnMatch.score >= 85 &&
      closeDurationMatch((saavnMatch as { durationSec?: number }).durationSec);

    if (saavnDownloadReady && saavnMatch) {
      stageTimingsMs.totalMs = Date.now() - t0;
      const result: ResolvedSpotdlStream = {
        ok: true,
        upstreamUrl: saavnMatch.url,
        mimeType: 'audio/mp4',
        fallbackSources: extraCatalogFallbacks.filter((f) => f.url !== saavnMatch.url),
        targetBitrate,
        qualityLabel: '320 kbps AAC',
        engineUsed: 'Catalog 320k',
        matchedVideoId: videoId,
        backupVideoIds,
        stageTimingsMs,
      };
      setPlayableCache(cacheKey, result);
      return result;
    }

    if (!isPlayback && !isExplicitVideoVariant && monoMatch.ok && monoMatch.streamUrl) {
      stageTimingsMs.totalMs = Date.now() - t0;
      const result: ResolvedSpotdlStream = {
        ok: true,
        upstreamUrl: monoMatch.streamUrl,
        mimeType: monoMatch.mimeType || 'audio/flac',
        fallbackSources: saavnMatch ? [{ url: saavnMatch.url, mimeType: 'audio/mp4' }] : undefined,
        targetBitrate,
        qualityLabel: monoMatch.qualityLabel || 'FLAC Lossless',
        engineUsed: 'Lossless Studio',
        matchedVideoId: videoId,
        backupVideoIds,
        stageTimingsMs,
      };
      setPlayableCache(cacheKey, result);
      return result;
    }

    // Attempt InnerTube YouTube extraction across verified primary/backup videoIds
    const videoCandidates = params.skipYouTube
      ? []
      : [videoId, ...backupVideoIds].filter((v): v is string => Boolean(v));
    const tYt = Date.now();
    for (const candidateVid of videoCandidates.slice(0, isPlayback ? 2 : 3)) {
      const ytStream = await resolveYtMusicAudioStream(candidateVid, {
        db,
        preferredKbps: targetBitrate,
        verifyReachable,
        preferWebClients: params.preferWebClients,
        bypassCache: params.bypassCache,
      });
      if (ytStream.ok && ytStream.streamUrl && !isStreamUrlExpired(ytStream.streamUrl, 45)) {
        const check = validateSafeExternalUrl(ytStream.streamUrl, MEDIA_STREAM_HOSTS);
        if (check.ok) {
          stageTimingsMs.youtubeResolveMs = Date.now() - tYt;
          stageTimingsMs.totalMs = Date.now() - t0;
          const ytClientFallbacks: ResolvedFallbackSource[] = (ytStream.fallbackStreams || []).map((fsItem) => ({
            url: fsItem.streamUrl,
            mimeType: fsItem.mimeType,
            userAgent: fsItem.userAgent,
            requiresOriginHeaders: fsItem.requiresOriginHeaders,
          }));
          const combinedFallbacks = [...ytClientFallbacks, ...extraCatalogFallbacks];
          const result: ResolvedSpotdlStream = {
            ok: true,
            upstreamUrl: ytStream.streamUrl,
            mimeType: ytStream.mimeType || 'audio/mp4',
            userAgent: ytStream.userAgent,
            requiresOriginHeaders: ytStream.requiresOriginHeaders,
            expiresAtMs: parseStreamUrlExpiryMs(ytStream.streamUrl),
            fallbackSources: combinedFallbacks.length > 0 ? combinedFallbacks : undefined,
            targetBitrate,
            qualityLabel: formatHonestSourceQuality(ytStream.mimeType, ytStream.bitrate),
            engineUsed: ytStream.clientUsed || 'Direct Stream',
            matchedVideoId: candidateVid,
            backupVideoIds,
            stageTimingsMs,
          };
          setPlayableCache(cacheKey, result);
          return result;
        }
      }
      if (/LOGIN_REQUIRED|not a bot/i.test(ytStream.reason || '')) break;
    }
    stageTimingsMs.youtubeResolveMs = Date.now() - tYt;

    if (saavnMatch && saavnMatch.score >= 82) {
      stageTimingsMs.totalMs = Date.now() - t0;
      const result: ResolvedSpotdlStream = {
        ok: true,
        upstreamUrl: saavnMatch.url,
        mimeType: 'audio/mp4',
        fallbackSources: extraCatalogFallbacks.filter((f) => f.url !== saavnMatch.url),
        targetBitrate,
        qualityLabel: '320 kbps AAC',
        engineUsed: 'Catalog 320k',
        matchedVideoId: videoId,
        backupVideoIds,
        stageTimingsMs,
      };
      setPlayableCache(cacheKey, result);
      return result;
    }

    if (monoMatch.ok && monoMatch.streamUrl) {
      stageTimingsMs.totalMs = Date.now() - t0;
      const result: ResolvedSpotdlStream = {
        ok: true,
        upstreamUrl: monoMatch.streamUrl,
        mimeType: monoMatch.mimeType || 'audio/flac',
        fallbackSources: saavnMatch ? [{ url: saavnMatch.url, mimeType: 'audio/mp4' }] : undefined,
        targetBitrate,
        qualityLabel: monoMatch.qualityLabel || 'FLAC Lossless',
        engineUsed: 'Lossless Studio',
        matchedVideoId: videoId,
        backupVideoIds,
        stageTimingsMs,
      };
      setPlayableCache(cacheKey, result);
      return result;
    }

    if (saavnMatch) {
      stageTimingsMs.totalMs = Date.now() - t0;
      const result: ResolvedSpotdlStream = {
        ok: true,
        upstreamUrl: saavnMatch.url,
        mimeType: 'audio/mp4',
        targetBitrate,
        qualityLabel: '320 kbps AAC',
        engineUsed: 'Catalog 320k',
        matchedVideoId: videoId,
        backupVideoIds,
        stageTimingsMs,
      };
      setPlayableCache(cacheKey, result);
      return result;
    }

    // Keyless SoundCloud Full-Track Fallback (strictly non-SNIP, artist+title+duration verified)
    if (cleanTitle) {
      const tSc = Date.now();
      const scMatch = await findBestSoundCloudStream(cleanTitle, isKnownArtist ? cleanArtist : '', expectedDuration);
      stageTimingsMs.soundcloudMs = Date.now() - tSc;
      if (scMatch.ok && scMatch.streamUrl) {
        stageTimingsMs.totalMs = Date.now() - t0;
        const result: ResolvedSpotdlStream = {
          ok: true,
          upstreamUrl: scMatch.streamUrl,
          mimeType: scMatch.mimeType || 'audio/mp4',
          isHls: scMatch.isHls,
          targetBitrate,
          qualityLabel: scMatch.qualityLabel || 'AAC / Opus Stream',
          engineUsed: 'SoundCloud Stream',
          matchedVideoId: videoId,
          backupVideoIds,
          stageTimingsMs,
        };
        setPlayableCache(cacheKey, result);
        return result;
      }
    }

    // Ensure verified backup YouTube candidates exist (songs + videos) before browser YouTube Audio fallback
    if (videoId && backupVideoIds.length < 2 && cleanTitle) {
      const extraIds = await collectVerifiedYouTubeIds(true);
      const merged = Array.from(new Set([...backupVideoIds, ...extraIds].filter((id) => id !== videoId)));
      backupVideoIds = merged.slice(0, 4);
    }

    stageTimingsMs.totalMs = Date.now() - t0;
    return {
      ok: false,
      targetBitrate,
      qualityLabel: 'Unavailable',
      engineUsed: 'Stream Resolver',
      matchedVideoId: videoId,
      backupVideoIds,
      stageTimingsMs,
      errorCode: 'SOURCE_UNAVAILABLE',
      error: `Could not find a verified playable stream for "${cleanTitle || 'this track'}". Some tracks are restricted upstream or have no verified original match.`,
    };
  })();

  if (!params.bypassCache && !params.skipYouTube) {
    resolvedPlayableInFlight.set(cacheKey, resolveTask);
  }
  try {
    return await resolveTask;
  } finally {
    resolvedPlayableInFlight.delete(cacheKey);
  }
}

/**
 * Downloads & transcodes a SpotDL-resolved track via FFmpeg at 320 kbps or 246 kbps MP3
 * directly into library-media/spotdl/ and indexes it in SQLite for offline playback with full seeking.
 */
export async function downloadSpotdlTrackToLibrary(
  db: DatabaseSync,
  params: {
    title: string;
    artist: string;
    album?: string;
    durationSec?: number;
    videoId?: string;
    spotifyId?: string;
    sourceUrl?: string;
    isrc?: string;
    encryptedMediaUrl?: string;
    provider?: string;
    targetBitrate?: unknown;
  }
): Promise<{
  ok: boolean;
  trackId?: string;
  alreadyInLibrary?: boolean;
  qualityLabel?: string;
  engineUsed?: string;
  youtubeNote?: string;
  error?: string;
}> {
  const {
    buildDeterministicTrackFilename,
    extractSourceIdentities,
  } = await import('../../core/trackIdentityLogic');
  const { findExistingTrackForImport, recordTrackSourceIdentities } = await import('../db');

  const identities = extractSourceIdentities(params);
  const existing = findExistingTrackForImport(db, params);
  if (existing && existing.track.sourceType === 'local' && !existing.fileMissingOnDisk) {
    recordTrackSourceIdentities(db, existing.track.id, identities);
    return {
      ok: true,
      trackId: existing.track.id,
      alreadyInLibrary: true,
      qualityLabel: existing.track.format || 'Local',
      engineUsed: 'Library Deduplication',
    };
  }

  const ffmpegRuntime = await detectFfmpegRuntime();
  const targetBitrate = normalizeStreamBitrate(params.targetBitrate);
  const encodeKbps: 320 | 246 = targetBitrate === 246 ? 246 : 320;

  let resolved = await resolveSpotdlPlayableStream(db, {
    title: params.title,
    artist: params.artist,
    durationSec: params.durationSec,
    videoId: params.videoId,
    encryptedMediaUrl: params.encryptedMediaUrl,
    provider: params.provider,
    targetBitrate: encodeKbps,
    purpose: 'download',
  });

  if (!resolved.ok || !resolved.upstreamUrl) {
    return {
      ok: false,
      error: redactSensitiveUrl(resolved.error || 'Could not resolve playable audio source.'),
    };
  }

  if (resolved.matchedVideoId) {
    for (const mi of extractSourceIdentities({
      title: params.title,
      artist: params.artist,
      videoId: resolved.matchedVideoId,
    })) {
      if (!identities.some((i) => i.sourceKey === mi.sourceKey)) identities.push(mi);
    }
  }

  const strategy = selectDownloadStrategy({
    runtime: ffmpegRuntime,
    mimeType: resolved.mimeType,
    isHls: resolved.isHls,
    bitrateKbps: encodeKbps,
  });
  if (strategy.mode === 'unavailable') {
    return { ok: false, error: `${strategy.code}: ${strategy.reason}` };
  }

  const spotdlDir = path.resolve(LIBRARY_ROOT, 'downloads');
  fs.mkdirSync(spotdlDir, { recursive: true });

  const extNoDot = strategy.outputExt.replace(/^\./, '');
  const filename = buildDeterministicTrackFilename({
    title: params.title,
    artist: params.artist,
    bitrateKbps: encodeKbps,
    identities,
    ext: extNoDot,
  });
  const outputPath = path.resolve(spotdlDir, filename);
  const partPath = path.resolve(spotdlDir, `.part_${crypto.randomBytes(6).toString('hex')}${strategy.outputExt}`);

  if (!isPathConfined(LIBRARY_ROOT, outputPath, path.sep) || !isPathConfined(LIBRARY_ROOT, partPath, path.sep)) {
    return { ok: false, error: 'Output path failed library confinement check.' };
  }

  const runAttempt = async (candidate: ResolvedFallbackSource): Promise<void> => {
    const streamUrl = candidate.url;
    const rawPartPath = path.resolve(spotdlDir, `.raw_${crypto.randomBytes(6).toString('hex')}.part`);
    if (!isPathConfined(LIBRARY_ROOT, rawPartPath, path.sep)) {
      throw new Error('Temp download path failed library confinement check.');
    }

    const candStrategy = selectDownloadStrategy({
      runtime: ffmpegRuntime,
      mimeType: candidate.mimeType,
      isHls: candidate.isHls,
      bitrateKbps: encodeKbps,
    });
    if (candStrategy.mode === 'unavailable') {
      throw new Error(`${candStrategy.code}: ${candStrategy.reason}`);
    }

    try {
      let inputSource = streamUrl;
      const isHls = Boolean(candidate.isHls) || streamUrl.includes('.m3u8');

      // For all non-HLS HTTP audio, download cleanly via Node with safe redirect validation &
      // matched client IP/UA before invoking local FFmpeg (avoids remote libavformat HTTP 403s).
      if (!isHls) {
        const { response } = await fetchMediaWithSafeRedirects({
          url: streamUrl,
          userAgent: candidate.userAgent,
          requiresOriginHeaders: candidate.requiresOriginHeaders,
          timeoutMs: 90_000,
          allow429Retry: true,
        });
        const respHeaders: Record<string, string | undefined> = {};
        response.headers.forEach((v, k) => {
          respHeaders[k] = v;
        });
        const hdrEval = evaluateUpstreamStreamHeaders({
          status: response.status,
          headers: respHeaders,
          fallbackMime: candidate.mimeType,
        });
        if (!hdrEval.ok) {
          throw new Error(hdrEval.reason);
        }
        const buf = Buffer.from(await response.arrayBuffer());
        const completion = evaluateTransferCompletion({
          expectedBytes: hdrEval.expectedBytes,
          bytesReceived: buf.length,
        });
        if (!completion.complete || buf.length < 2048) {
          throw new Error('PREMATURE_EOF: Downloaded audio payload was empty or incomplete');
        }
        const targetRaw = candStrategy.mode === 'direct-save' ? partPath : rawPartPath;
        fs.writeFileSync(targetRaw, buf);
        if (candStrategy.mode === 'direct-save') {
          return;
        }
        inputSource = rawPartPath;
      }

      if (candStrategy.mode === 'direct-save') {
        throw new Error('HLS streams require FFmpeg transcoding.');
      }

      const args = ['-y', '-hide_banner', '-loglevel', 'error'];
      if (isHls) {
        const ua = candidate.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36';
        args.push('-user_agent', ua);
        if (/googlevideo\.com/i.test(streamUrl) && candidate.requiresOriginHeaders) {
          args.push('-headers', 'Origin: https://www.youtube.com\r\nReferer: https://www.youtube.com/\r\n');
        }
      }
      args.push('-i', inputSource, '-vn');

      if (candStrategy.mode === 'ffmpeg-mp3') {
        args.push(
          '-c:a',
          'libmp3lame',
          '-b:a',
          `${encodeKbps}k`,
          '-id3v2_version',
          '3',
          '-metadata',
          `title=${params.title.slice(0, 140)}`,
          '-metadata',
          `artist=${params.artist.slice(0, 140)}`,
          '-metadata',
          `album=${String(params.album || 'Downloads').slice(0, 140)}`,
          partPath
        );
      } else if (candStrategy.mode === 'ffmpeg-aac') {
        args.push('-c:a', 'aac', '-b:a', `${encodeKbps}k`, partPath);
      } else {
        args.push('-c:a', 'copy', partPath);
      }

      await new Promise<void>((resolve, reject) => {
        const child = spawn(candStrategy.ffmpegPath, args, { shell: false });
        let stderr = '';
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error('FFmpeg transcode timed out after 90 seconds.'));
        }, 90000);
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          const sizeOk = fs.existsSync(partPath) && fs.statSync(partPath).size >= 2048;
          if (code === 0 && sizeOk) {
            resolve();
          } else {
            reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
          }
        });
      });
    } finally {
      try {
        if (fs.existsSync(rawPartPath)) fs.unlinkSync(rawPartPath);
      } catch {
        // ignore temp cleanup failure
      }
    }
  };

  let lastAttemptedUrl = resolved.upstreamUrl;
  try {
    const attemptQueue: ResolvedFallbackSource[] = [
      {
        url: resolved.upstreamUrl,
        mimeType: resolved.mimeType || 'audio/mp4',
        userAgent: resolved.userAgent,
        isHls: resolved.isHls,
        requiresOriginHeaders: resolved.requiresOriginHeaders,
      },
      ...(resolved.fallbackSources || []),
    ];
    const failedUrls = new Set<string>();
    let refreshesUsed = 0;
    let succeeded = false;
    let lastErr: unknown = null;

    for (let idx = 0; idx < attemptQueue.length; idx++) {
      const candidate = attemptQueue[idx];
      if (!candidate.url || failedUrls.has(candidate.url)) continue;
      lastAttemptedUrl = candidate.url;
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // ignore
      }
      try {
        await runAttempt(candidate);
        succeeded = true;
        break;
      } catch (err) {
        failedUrls.add(candidate.url);
        lastErr = err;
        const rawMsg = err instanceof Error ? err.message : String(err);
        const classified = classifyStreamOrDownloadError(rawMsg, { streamUrl: candidate.url });
        if (classified.shouldInvalidateUrl) {
          invalidateResolvedPlayableCache({ videoId: resolved.matchedVideoId || params.videoId, title: params.title });
        }
        if (
          shouldAttemptBoundedRefresh({
            refreshesUsed,
            maxRefreshes: 2,
            errorCode: classified.code,
            retryable: classified.retryable,
            shouldInvalidateUrl: classified.shouldInvalidateUrl,
          })
        ) {
          refreshesUsed += 1;
          const isGoogleVideo = /googlevideo\.com/i.test(candidate.url);
          const refreshed = await resolveSpotdlPlayableStream(db, {
            title: params.title,
            artist: params.artist,
            durationSec: params.durationSec,
            videoId: refreshesUsed >= 2 && isGoogleVideo ? undefined : params.videoId,
            encryptedMediaUrl: params.encryptedMediaUrl,
            provider: isGoogleVideo ? undefined : params.provider,
            targetBitrate: encodeKbps,
            purpose: 'download',
            preferWebClients: isGoogleVideo && refreshesUsed === 1,
            skipYouTube: isGoogleVideo && refreshesUsed >= 2 && Boolean(params.title),
            skipCatalog: !isGoogleVideo && refreshesUsed >= 2,
            bypassCache: true,
          });
          if (refreshed.ok && refreshed.upstreamUrl && !failedUrls.has(refreshed.upstreamUrl)) {
            resolved = refreshed;
            attemptQueue.push({
              url: refreshed.upstreamUrl,
              mimeType: refreshed.mimeType || 'audio/mp4',
              userAgent: refreshed.userAgent,
              isHls: refreshed.isHls,
              requiresOriginHeaders: refreshed.requiresOriginHeaders,
            });
          }
        }
      }
    }

    if (!succeeded) {
      throw lastErr || new Error('Audio save failed.');
    }

    fs.renameSync(partPath, outputPath);

    const indexed = await indexAudioFile(outputPath, {
      title: params.title,
      artist: params.artist,
      album: params.album,
      repairTrackId: existing ? existing.track.id : undefined,
      isrc: params.isrc,
      identities,
    });
    return {
      ok: true,
      trackId: indexed.trackId,
      alreadyInLibrary: indexed.status === 'duplicate',
      qualityLabel: strategy.formatLabel,
      engineUsed: resolved.engineUsed,
      youtubeNote: resolved.youtubeNote,
    };
  } catch (err) {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore cleanup error
    }
    const rawMsg = err instanceof Error ? err.message : 'Audio save failed.';
    const classified = classifyStreamOrDownloadError(rawMsg, { streamUrl: lastAttemptedUrl });
    return {
      ok: false,
      error: `${classified.code}: ${classified.userMessage}`,
    };
  }
}
