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
  classifyStreamOrDownloadError,
  isStreamUrlExpired,
  parseStreamUrlExpiryMs,
  redactSensitiveUrl,
  type StyopifyErrorCode,
} from '../../core/errorHandling';
import {
  detectFfmpegRuntime,
  selectDownloadStrategy,
  type FfmpegRuntimeInfo,
} from '../ffmpegRuntime';
import { fetchYtMusicBrowse, resolveYtMusicAudioStream, searchYtMusic } from './innertube';
import { decryptJioSaavnMediaUrl, searchJioSaavn } from './jiosaavn';
import { findBestMonochromeStream, resolveMonochromeAudioStream } from './monochrome';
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
    checkBinary('yt-dlp', '--version'),
    checkBinary('spotdl', '--version'),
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

    // Fallback: scrape public YouTube playlist page HTML ytInitialData if InnerTube browse returned empty
    if (playlistItems.length === 0) {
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
          const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
          if (titleMatch && !plTitle) {
            plTitle = titleMatch[1].replace(/\s*-\s*YouTube\s*$/i, '').trim();
          }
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
    const items: OnlineTrackItem[] = directHit
      ? [{ ...directHit, provider: 'spotdl', streamable: true, qualityLabel: '320 kbps' }]
      : [
          {
            id: `spotdl-yt-${ytId}`,
            provider: 'spotdl',
            kind: 'song',
            title: `Track (${ytId})`,
            artist: 'Unknown Artist',
            album: 'Single',
            durationSec: 0,
            artworkUrl: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
            videoId: ytId,
            streamable: true,
            qualityLabel: '320 kbps',
          },
        ];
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

export interface ResolvedSpotdlStream {
  ok: boolean;
  upstreamUrl?: string;
  mimeType?: string;
  userAgent?: string;
  isHls?: boolean;
  expiresAtMs?: number | null;
  fallbackSources?: Array<{ url: string; mimeType: string; userAgent?: string; isHls?: boolean }>;
  targetBitrate: StreamBitrateOption;
  transcodeKbps?: 320 | 246;
  qualityLabel: string;
  engineUsed: string;
  matchedVideoId?: string;
  backupVideoIds?: string[];
  youtubeNote?: string;
  errorCode?: StyopifyErrorCode;
  error?: string;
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
  expectedDuration?: number
): Promise<{ url: string; score: number } | null> {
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

  let bestMatch: { item: OnlineTrackItem; score: number } | undefined;
  for (const searchQuery of candidateQueries) {
    const saavnRes = await searchJioSaavn(searchQuery, 10);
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
    if (bestMatch && bestMatch.score >= 88) break;
  }

  const minScore = isKnownArtist ? 65 : 58;
  if (!bestMatch || bestMatch.score < minScore || !bestMatch.item.encryptedMediaUrl) {
    return null;
  }

  const decrypted = decryptJioSaavnMediaUrl(bestMatch.item.encryptedMediaUrl, 320);
  if (!decrypted) return null;
  const check = validateSafeExternalUrl(decrypted, MEDIA_STREAM_HOSTS);
  if (!check.ok) return null;
  const reachable = await probeDirectAudioUrl(decrypted);
  if (!reachable) return null;
  return { url: decrypted, score: bestMatch.score };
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

  // Direct JioSaavn encrypted media URL shortcut (native 320 kbps AAC MP4 — instant Range seeking)
  if (params.provider === 'jiosaavn' && params.encryptedMediaUrl) {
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
      qualityLabel: '320 kbps',
      engineUsed: 'Catalog 320k',
    };
  }

  // Helper: collect verified YouTube studio videoIds (songs + optional videos fallback)
  const collectVerifiedYouTubeIds = async (includeVideosTab: boolean): Promise<string[]> => {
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

    const minYtScore = isKnownArtist ? 62 : 55;
    const seenVids = new Set<string>();
    const allRanked: Array<{ item: OnlineTrackItem; score: number }> = [];

    for (const q of ytQueries) {
      const ytHits = await searchYtMusic(q, 'songs');
      for (const i of ytHits.items) {
        if (!i.videoId || seenVids.has(i.videoId)) continue;
        seenVids.add(i.videoId);
        const score = Math.max(
          scoreTitleArtistMatch(
            cleanTitle,
            isKnownArtist ? cleanArtist : '',
            i.title,
            i.artist,
            expectedDuration,
            i.durationSec
          ),
          scoreTitleArtistMatch(
            simplifiedTitle || cleanTitle,
            normalizedArtist,
            i.title,
            i.artist,
            expectedDuration,
            i.durationSec
          )
        );
        allRanked.push({ item: i, score });
      }
      if (allRanked.some((r) => r.score >= 88)) break;
    }

    if ((includeVideosTab || !allRanked.some((r) => r.score >= minYtScore)) && ytQueries[0]) {
      const vidHits = await searchYtMusic(ytQueries[0], 'videos');
      for (const i of vidHits.items) {
        if (!i.videoId || seenVids.has(i.videoId)) continue;
        seenVids.add(i.videoId);
        const score = scoreTitleArtistMatch(
          simplifiedTitle || cleanTitle,
          isKnownArtist ? cleanArtist : '',
          i.title,
          i.artist,
          expectedDuration,
          i.durationSec
        );
        allRanked.push({ item: i, score });
      }
    }

    allRanked.sort((a, b) => b.score - a.score);
    return allRanked
      .filter((r) => r.score >= minYtScore && Boolean(r.item.videoId))
      .slice(0, 5)
      .map((r) => r.item.videoId!);
  };

  // Step 1: Match best YouTube Music videoId using strict title+artist+duration scoring
  let videoId = params.videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(params.videoId) ? params.videoId : undefined;
  let backupVideoIds: string[] = [];
  if (!videoId && (cleanTitle || cleanArtist)) {
    const matchedIds = await collectVerifiedYouTubeIds(false);
    if (matchedIds[0]) {
      videoId = matchedIds[0];
      backupVideoIds = matchedIds.slice(1, 4);
    }
  }

  // Step 2: Attempt advanced YouTube audio scraping (yt-dlp -> Watch HTML -> 6 InnerTube clients)
  // Skipped on explicit 403 failover retries so we immediately pivot to verified alternative catalogs.
  const videoCandidates = params.skipYouTube
    ? []
    : [videoId, ...backupVideoIds].filter((v): v is string => Boolean(v));
  for (const candidateVid of videoCandidates.slice(0, 2)) {
    const ytStream = await resolveYtMusicAudioStream(candidateVid, { db, preferredKbps: targetBitrate });
    if (ytStream.ok && ytStream.streamUrl && !isStreamUrlExpired(ytStream.streamUrl, 45)) {
      const check = validateSafeExternalUrl(ytStream.streamUrl, MEDIA_STREAM_HOSTS);
      if (check.ok) {
        const srcKbps = ytStream.bitrate ? Math.round(ytStream.bitrate / 1000) : 160;
        return {
          ok: true,
          upstreamUrl: ytStream.streamUrl,
          mimeType: ytStream.mimeType || 'audio/mp4',
          userAgent: ytStream.userAgent,
          expiresAtMs: parseStreamUrlExpiryMs(ytStream.streamUrl),
          targetBitrate,
          qualityLabel: targetBitrate === 'original' ? `${srcKbps} kbps` : `${targetBitrate} kbps`,
          engineUsed: ytStream.clientUsed || 'Direct Stream',
          matchedVideoId: candidateVid,
          backupVideoIds,
        };
      }
    }
    if (/cooldown active|LOGIN_REQUIRED|not a bot/i.test(ytStream.reason || '')) break;
  }

  // Step 3: Check un-rate-limited 320 kbps AAC catalog first for exact high-confidence matches (>= 82)
  // This preserves lossless studio quota for tracks not available in the 320k AAC catalog.
  const saavnMatch = cleanTitle
    ? await findBestJioSaavnMatch(cleanTitle, cleanArtist, isKnownArtist, expectedDuration)
    : null;

  if (saavnMatch && saavnMatch.score >= 82) {
    return {
      ok: true,
      upstreamUrl: saavnMatch.url,
      mimeType: 'audio/mp4',
      targetBitrate,
      qualityLabel: '320 kbps',
      engineUsed: 'Catalog 320k',
      matchedVideoId: videoId,
      backupVideoIds,
    };
  }

  // Step 4: Monochrome Lossless Studio Catalog (cached locally on first fetch; ZERO redundant probe)
  if (cleanTitle) {
    const monoMatch = await findBestMonochromeStream(cleanTitle, isKnownArtist ? cleanArtist : '', expectedDuration);
    if (monoMatch.ok && monoMatch.streamUrl) {
      const fallbackSources: Array<{ url: string; mimeType: string; userAgent?: string; isHls?: boolean }> = [];
      if (saavnMatch) {
        fallbackSources.push({ url: saavnMatch.url, mimeType: 'audio/mp4' });
      }
      return {
        ok: true,
        upstreamUrl: monoMatch.streamUrl,
        mimeType: monoMatch.mimeType || 'audio/flac',
        fallbackSources: fallbackSources.length > 0 ? fallbackSources : undefined,
        targetBitrate,
        qualityLabel: monoMatch.qualityLabel || 'FLAC Lossless',
        engineUsed: 'Lossless Studio',
        matchedVideoId: videoId,
        backupVideoIds,
      };
    }
  }

  // Step 5: Standard verified JioSaavn 320 kbps AAC fallback (>= 65 when artist known)
  if (saavnMatch) {
    return {
      ok: true,
      upstreamUrl: saavnMatch.url,
      mimeType: 'audio/mp4',
      targetBitrate,
      qualityLabel: '320 kbps',
      engineUsed: 'Catalog 320k',
      matchedVideoId: videoId,
      backupVideoIds,
    };
  }

  // Step 6: Keyless SoundCloud Full-Track Fallback (strictly non-SNIP, artist+title+duration verified)
  if (cleanTitle) {
    const scMatch = await findBestSoundCloudStream(cleanTitle, isKnownArtist ? cleanArtist : '', expectedDuration);
    if (scMatch.ok && scMatch.streamUrl) {
      return {
        ok: true,
        upstreamUrl: scMatch.streamUrl,
        mimeType: scMatch.mimeType || 'audio/mp4',
        isHls: scMatch.isHls,
        targetBitrate,
        qualityLabel: scMatch.qualityLabel || '256 kbps',
        engineUsed: 'SoundCloud Stream',
        matchedVideoId: videoId,
        backupVideoIds,
      };
    }
  }

  // Ensure verified backup YouTube candidates exist (songs + videos) before browser YouTube Audio fallback
  if (videoId && backupVideoIds.length < 2 && cleanTitle) {
    const extraIds = await collectVerifiedYouTubeIds(true);
    const merged = Array.from(new Set([...backupVideoIds, ...extraIds].filter((id) => id !== videoId)));
    backupVideoIds = merged.slice(0, 4);
  }

  return {
    ok: false,
    targetBitrate,
    qualityLabel: 'Unavailable',
    engineUsed: 'Stream Resolver',
    matchedVideoId: videoId,
    backupVideoIds,
    error: `Could not find a verified playable stream for "${cleanTitle || 'this track'}". Add optional session cookies in Integrations for restricted tracks.`,
  };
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

  const runAttempt = async (streamUrl: string, userAgent?: string): Promise<void> => {
    const check = validateSafeExternalUrl(streamUrl, MEDIA_STREAM_HOSTS);
    if (!check.ok) {
      throw new Error(check.reason || 'Stream host blocked.');
    }
    const ua =
      userAgent ||
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36';
    const isGoogleVideo = /googlevideo\.com/i.test(streamUrl);

    if (strategy.mode === 'direct-save') {
      const headers: Record<string, string> = { 'User-Agent': ua };
      if (isGoogleVideo) {
        headers.Origin = 'https://www.youtube.com';
        headers.Referer = 'https://www.youtube.com/';
      }
      const res = await fetch(streamUrl, { headers, signal: AbortSignal.timeout(90_000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} while downloading audio stream`);
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/json')) {
        throw new Error('Upstream returned non-audio response');
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 2048) {
        throw new Error('Downloaded audio payload was empty or truncated');
      }
      fs.writeFileSync(partPath, buf);
      return;
    }

    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-user_agent', ua];
    if (isGoogleVideo) {
      args.push('-headers', 'Origin: https://www.youtube.com\r\nReferer: https://www.youtube.com/\r\n');
    }
    args.push('-i', streamUrl, '-vn');

    if (strategy.mode === 'ffmpeg-mp3') {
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
    } else if (strategy.mode === 'ffmpeg-aac') {
      args.push('-c:a', 'aac', '-b:a', `${encodeKbps}k`, partPath);
    } else {
      args.push('-c:a', 'copy', partPath);
    }

    await new Promise<void>((resolve, reject) => {
      const child = spawn(strategy.ffmpegPath, args, { shell: false });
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
  };

  try {
    try {
      await runAttempt(resolved.upstreamUrl, resolved.userAgent);
    } catch (firstErr) {
      const rawMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      const classified = classifyStreamOrDownloadError(rawMsg, { streamUrl: resolved.upstreamUrl });
      if (!classified.retryable) throw firstErr;

      // Controlled single retry: refresh stream URL (pivoting away from YouTube on 403/410)
      const isGoogleVideo = /googlevideo\.com/i.test(resolved.upstreamUrl);
      const refreshed = await resolveSpotdlPlayableStream(db, {
        title: params.title,
        artist: params.artist,
        durationSec: params.durationSec,
        videoId: isGoogleVideo ? undefined : params.videoId,
        encryptedMediaUrl: params.encryptedMediaUrl,
        provider: isGoogleVideo ? undefined : params.provider,
        targetBitrate: encodeKbps,
        skipYouTube: isGoogleVideo,
      });
      if (!refreshed.ok || !refreshed.upstreamUrl) {
        throw firstErr;
      }
      resolved = refreshed;
      if (fs.existsSync(partPath)) {
        try {
          fs.unlinkSync(partPath);
        } catch {
          // ignore
        }
      }
      await runAttempt(refreshed.upstreamUrl, refreshed.userAgent);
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
    const classified = classifyStreamOrDownloadError(rawMsg, { streamUrl: resolved.upstreamUrl });
    return {
      ok: false,
      error: `${classified.code}: ${classified.userMessage}`,
    };
  }
}
