import {
  rankLyricsCandidates,
  type LyricsCandidateInput,
  type LyricsFormatKind,
} from '../../core/lyricsEngine';
import { cleanTrackTitleForLyrics } from '../../core/lyricsRanking';
import { UPSTREAM_PROVIDER_HOSTS, validateSafeExternalUrl } from '../../core/securityLogic';
import { scoreTitleArtistMatch } from '../../core/spotdlLogic';
import type {
  ArtistBio,
  LyricsCandidateSummary,
  LyricsProviderAttempt,
  MultiLyricsResult,
} from '../../core/types';
import { fetchYtMusicLyrics } from './innertube';

const USER_AGENT = 'Styopify/1.2.0';

interface CachedLyricsEntry {
  result: MultiLyricsResult;
  expiresAt: number;
}

const LYRICS_CACHE = new Map<string, CachedLyricsEntry>();
const LYRICS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const LYRICS_CACHE_MAX = 300;

export function clearLyricsCache(): number {
  const count = LYRICS_CACHE.size;
  LYRICS_CACHE.clear();
  return count;
}

export function getLyricsCacheStats(): { entries: number } {
  return { entries: LYRICS_CACHE.size };
}

function buildCacheKey(params: {
  title: string;
  artist: string;
  durationSec?: number;
  isrc?: string;
  videoId?: string;
  preferWordSync?: boolean;
}): string {
  return [
    params.title.trim().toLowerCase(),
    params.artist.trim().toLowerCase(),
    params.isrc ? params.isrc.trim().toUpperCase() : '',
    params.videoId || '',
    params.durationSec ? Math.round(params.durationSec / 3) : '',
    params.preferWordSync ? 'ws' : 'ln',
  ].join('|');
}

async function safeFetch(
  url: string,
  options?: {
    method?: 'GET' | 'POST';
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    retryOnce?: boolean;
  }
): Promise<{ ok: boolean; status: number; data?: unknown; text?: string; error?: string }> {
  const check = validateSafeExternalUrl(url, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) return { ok: false, status: 403, error: check.reason };

  const timeoutMs = options?.timeoutMs ?? 4800;
  const maxAttempts = options?.retryOnce === false ? 1 : 2;
  let lastErr = 'Network timeout';

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: options?.method || 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json, text/plain, application/xml, */*',
          ...(options?.headers || {}),
        },
        body: options?.body,
      });
      clearTimeout(timer);
      const text = await res.text();
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        if (attempt === 0 && (res.status >= 500 || res.status === 429)) {
          await new Promise((r) => setTimeout(r, 250));
          continue;
        }
        return { ok: false, status: res.status, text, error: lastErr };
      }
      try {
        return { ok: true, status: res.status, data: JSON.parse(text), text };
      } catch {
        return { ok: true, status: res.status, text };
      }
    } catch (err) {
      clearTimeout(timer);
      lastErr = err instanceof Error ? err.message : 'Network timeout';
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 200));
        continue;
      }
    }
  }
  return { ok: false, status: 0, error: lastErr };
}

interface ProviderRawHit {
  format: LyricsFormatKind;
  rawContent: string;
  matchedTitle?: string;
  matchedArtist?: string;
  matchedAlbum?: string;
  matchedDurationSec?: number;
  matchedIsrc?: string;
  matchedVideoId?: string;
  language?: string;
  attribution?: string;
  sourceUrl?: string;
  providerReliability?: number;
}

function sanitizeAlbumForLyrics(album?: string): string | undefined {
  if (!album) return undefined;
  const trimmed = album.trim();
  if (!trimmed) return undefined;
  if (
    /^(single|imported playlist|downloads|unknown album|lossless release|spotdl library|youtube music)$/i.test(
      trimmed
    )
  ) {
    return undefined;
  }
  return trimmed;
}

function fmtLrcMs(ms: number): string {
  const s = Math.max(0, ms / 1000);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
}

/**
 * 1. YouLyPlus (Apple Music / LyricsPlus / Musixmatch / Spotify word/syllable-synced engine)
 */
async function tryYouLyPlus(
  title: string,
  artist: string,
  durationSec?: number
): Promise<ProviderRawHit | null> {
  const servers = ['https://lyricsplus.prjktla.my.id', 'https://lyricsplus.binimum.org'];
  const qs = new URLSearchParams({
    title,
    artist,
    source: 'apple,lyricsplus,musixmatch,spotify',
  });
  if (durationSec && durationSec > 20) qs.set('duration', String(Math.round(durationSec)));

  for (const base of servers) {
    const res = await safeFetch(`${base}/v2/lyrics/get?${qs.toString()}`, { timeoutMs: 5200 });
    const data = res.data as
      | {
          type?: string;
          metadata?: {
            source?: string;
            title?: string;
            artist?: string;
            album?: string;
            duration?: number;
            language?: string;
          };
          lyrics?: Array<{
            time?: number;
            duration?: number;
            text?: string;
            element?: { singer?: string; isBackground?: boolean };
            syllabus?: Array<{ time?: number; duration?: number; text?: string }>;
          }>;
        }
      | undefined;

    if (!res.ok || !Array.isArray(data?.lyrics) || data.lyrics.length === 0) continue;

    let hasWords = false;
    const lines = data.lyrics
      .map((line) => {
        const lineTime = Number(line.time || 0);
        const speaker = line.element?.singer ? `${line.element.singer}: ` : '';
        if (Array.isArray(line.syllabus) && line.syllabus.length > 0) {
          hasWords = true;
          const words = line.syllabus
            .map((w) => `<${fmtLrcMs(Number(w.time || lineTime))}>${w.text || ''}`)
            .join('');
          return `[${fmtLrcMs(lineTime)}]${speaker}${words}`;
        }
        return `[${fmtLrcMs(lineTime)}]${speaker}${line.text || ''}`;
      })
      .filter(
        (l) =>
          l
            .replace(/\[\d{2}:\d{2}\.\d{2}\]/g, '')
            .replace(/<\d{2}:\d{2}\.\d{2}>/g, '')
            .trim().length > 0
      );

    if (lines.length > 0) {
      return {
        format: hasWords ? 'elrc' : 'lrc',
        rawContent: lines.join('\n'),
        matchedTitle: data.metadata?.title || title,
        matchedArtist: data.metadata?.artist || artist,
        matchedAlbum: data.metadata?.album,
        matchedDurationSec: data.metadata?.duration || durationSec,
        language: data.metadata?.language,
        attribution: data.metadata?.source ? `YouLyPlus (${data.metadata.source})` : 'YouLyPlus',
        sourceUrl: base,
        providerReliability: 9,
      };
    }
  }
  return null;
}

/**
 * 2. Better Lyrics (TTML syllable/word-synced Apple Music pipeline)
 */
async function tryBetterLyrics(
  title: string,
  artist: string,
  album?: string,
  durationSec?: number
): Promise<ProviderRawHit | null> {
  const qs = new URLSearchParams({ s: title, a: artist });
  const cleanAlbum = sanitizeAlbumForLyrics(album);
  if (cleanAlbum) qs.set('al', cleanAlbum);
  if (durationSec && durationSec > 20) qs.set('d', String(Math.round(durationSec)));
  const res = await safeFetch(`https://lyrics-api.boidu.dev/getLyrics?${qs.toString()}`, {
    timeoutMs: 5000,
  });
  const data = res.data as { ttml?: string } | undefined;
  if (!res.ok || !data?.ttml || !data.ttml.includes('<tt')) return null;

  return {
    format: 'ttml',
    rawContent: data.ttml,
    matchedTitle: title,
    matchedArtist: artist,
    matchedAlbum: cleanAlbum,
    matchedDurationSec: durationSec,
    attribution: 'Better Lyrics (TTML)',
    sourceUrl: 'https://better-lyrics.boidu.dev',
    providerReliability: 9,
  };
}

/**
 * 3. Unison (Community-contributed rich TTML / LRC lyrics from Mochy upstream)
 */
async function tryUnison(
  title: string,
  artist: string,
  album?: string,
  durationSec?: number,
  videoId?: string
): Promise<ProviderRawHit | null> {
  const qs = new URLSearchParams();
  if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    qs.set('v', videoId);
  }
  qs.set('song', title);
  qs.set('artist', artist);
  const cleanAlbum = sanitizeAlbumForLyrics(album);
  if (cleanAlbum) qs.set('album', cleanAlbum);
  if (durationSec && durationSec > 20) qs.set('duration', String(Math.round(durationSec)));

  const res = await safeFetch(`https://unison.betterlyrics.org/lyrics?${qs.toString()}`, {
    timeoutMs: 5000,
  });
  const payload = res.data as
    | {
        data?: {
          lyrics?: string;
          format?: string;
          song?: string;
          artist?: string;
          album?: string;
          duration?: number;
          author?: { username?: string; displayName?: string };
          credits?: string;
        };
        lyrics?: string;
        format?: string;
      }
    | undefined;

  const lyricsText = (payload?.data?.lyrics || payload?.lyrics || '').trim();
  if (!res.ok || !lyricsText) return null;

  const rawFmt = (payload?.data?.format || payload?.format || '').toLowerCase();
  const format: LyricsFormatKind =
    rawFmt.includes('ttml') || lyricsText.includes('<tt')
      ? 'ttml'
      : /<\d{2}:\d{2}\.\d{2,3}>/.test(lyricsText)
        ? 'elrc'
        : /\[\d{2}:\d{2}/.test(lyricsText)
          ? 'lrc'
          : 'plain';

  const contributor = payload?.data?.author?.displayName || payload?.data?.author?.username;
  const attribution = contributor
    ? `Unison · synced by ${contributor}`
    : payload?.data?.credits
      ? `Unison · ${payload.data.credits}`
      : 'Unison Community Lyrics';

  return {
    format,
    rawContent: lyricsText,
    matchedTitle: payload?.data?.song || title,
    matchedArtist: payload?.data?.artist || artist,
    matchedAlbum: payload?.data?.album || cleanAlbum,
    matchedDurationSec: payload?.data?.duration || durationSec,
    matchedVideoId: videoId,
    attribution,
    sourceUrl: 'https://unison.betterlyrics.org',
    providerReliability: 9,
  };
}

/**
 * 4. LrcRed (ISRC-keyed TTML library with direct ISRC shortcut + search fallback)
 */
async function tryLrcRed(title: string, artist: string, isrc?: string): Promise<ProviderRawHit | null> {
  let targetIsrc = (isrc || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  let matchedTitle = title;
  let matchedArtist = artist;

  if (targetIsrc.length !== 12) {
    const res = await safeFetch(
      `https://lrc.red/search.json?q=${encodeURIComponent(`${title} ${artist}`.trim())}`,
      { timeoutMs: 4500 }
    );
    if (!res.ok || !res.data) return null;
    const raw = res.data as
      | { hits?: Array<{ isrc?: string; title?: string; artist?: string; album?: string; duration?: number }> }
      | Array<{ isrc?: string; title?: string; artist?: string; album?: string; duration?: number }>;
    const list = Array.isArray(raw) ? raw : Array.isArray(raw.hits) ? raw.hits : [];
    if (list.length === 0) return null;

    const ranked = list
      .filter((h) => Boolean(h.isrc))
      .map((h) => ({
        h,
        score: scoreTitleArtistMatch(title, artist, h.title || '', h.artist || ''),
      }))
      .sort((a, b) => b.score - a.score);

    const best = ranked[0];
    if (!best || best.score < 58 || !best.h.isrc) return null;
    targetIsrc = best.h.isrc.trim().toUpperCase();
    matchedTitle = best.h.title || title;
    matchedArtist = best.h.artist || artist;
  }

  const ttmlRes = await safeFetch(`https://lrc.red/s/${encodeURIComponent(targetIsrc)}.ttml`, {
    timeoutMs: 4500,
  });
  if (!ttmlRes.ok || !ttmlRes.text || !ttmlRes.text.includes('<tt')) return null;

  return {
    format: 'ttml',
    rawContent: ttmlRes.text,
    matchedTitle,
    matchedArtist,
    matchedIsrc: targetIsrc,
    attribution: `lrc.red (${targetIsrc})`,
    sourceUrl: `https://lrc.red/s/${encodeURIComponent(targetIsrc)}.ttml`,
    providerReliability: 10,
  };
}

/**
 * 5. LRCLIB (High-coverage synced LRC database with strict metadata verification)
 */
async function tryLrcLib(
  title: string,
  artist: string,
  album?: string,
  durationSec?: number
): Promise<ProviderRawHit | null> {
  const cleanAlbum = sanitizeAlbumForLyrics(album);

  const qsBase = new URLSearchParams({ track_name: title, artist_name: artist });
  if (durationSec && durationSec > 20) qsBase.set('duration', String(Math.round(durationSec)));
  const exact = await safeFetch(`https://lrclib.net/api/get?${qsBase.toString()}`, { timeoutMs: 4500 });
  const exactData = exact.data as
    | {
        trackName?: string;
        artistName?: string;
        albumName?: string;
        duration?: number;
        syncedLyrics?: string;
        plainLyrics?: string;
      }
    | undefined;
  if (exact.ok && exactData && (exactData.syncedLyrics || exactData.plainLyrics)) {
    return {
      format: exactData.syncedLyrics ? 'lrc' : 'plain',
      rawContent: exactData.syncedLyrics || exactData.plainLyrics || '',
      matchedTitle: exactData.trackName || title,
      matchedArtist: exactData.artistName || artist,
      matchedAlbum: exactData.albumName || cleanAlbum,
      matchedDurationSec: exactData.duration || durationSec,
      attribution: 'LRCLIB',
      sourceUrl: 'https://lrclib.net',
      providerReliability: 9,
    };
  }

  if (cleanAlbum) {
    qsBase.set('album_name', cleanAlbum);
    const exactAlb = await safeFetch(`https://lrclib.net/api/get?${qsBase.toString()}`, {
      timeoutMs: 4500,
    });
    const albData = exactAlb.data as typeof exactData;
    if (exactAlb.ok && albData && (albData.syncedLyrics || albData.plainLyrics)) {
      return {
        format: albData.syncedLyrics ? 'lrc' : 'plain',
        rawContent: albData.syncedLyrics || albData.plainLyrics || '',
        matchedTitle: albData.trackName || title,
        matchedArtist: albData.artistName || artist,
        matchedAlbum: albData.albumName || cleanAlbum,
        matchedDurationSec: albData.duration || durationSec,
        attribution: 'LRCLIB',
        sourceUrl: 'https://lrclib.net',
        providerReliability: 9,
      };
    }
  }

  const searchRes = await safeFetch(
    `https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${artist}`.trim())}`,
    { timeoutMs: 4800 }
  );
  const rows = Array.isArray(searchRes.data)
    ? (searchRes.data as Array<{
        trackName?: string;
        artistName?: string;
        albumName?: string;
        duration?: number;
        syncedLyrics?: string;
        plainLyrics?: string;
      }>)
    : [];
  if (!searchRes.ok || rows.length === 0) return null;

  const ranked = rows
    .filter((d) => Boolean(d.syncedLyrics || d.plainLyrics))
    .map((d) => ({
      d,
      score:
        scoreTitleArtistMatch(title, artist, d.trackName || '', d.artistName || '', durationSec, d.duration) +
        (d.syncedLyrics ? 12 : 0),
    }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  if (!best || best.score < 58) return null;

  return {
    format: best.d.syncedLyrics ? 'lrc' : 'plain',
    rawContent: best.d.syncedLyrics || best.d.plainLyrics || '',
    matchedTitle: best.d.trackName || title,
    matchedArtist: best.d.artistName || artist,
    matchedAlbum: best.d.albumName,
    matchedDurationSec: best.d.duration,
    attribution: 'LRCLIB',
    sourceUrl: 'https://lrclib.net',
    providerReliability: 8,
  };
}

/**
 * 6. SimpMusic (Video ID-keyed community lyrics API)
 */
async function trySimpMusic(
  title: string,
  artist: string,
  videoId?: string
): Promise<ProviderRawHit | null> {
  if (!videoId) return null;
  const res = await safeFetch(`https://api-lyrics.simpmusic.org/v1/${encodeURIComponent(videoId)}`, {
    timeoutMs: 4500,
  });
  const data = res.data as
    | {
        data?: Array<{
          title?: string;
          artist?: string;
          duration?: number;
          syncedLyrics?: string;
          plainLyric?: string;
        }>;
      }
    | undefined;
  const first = data?.data?.[0];
  if (!res.ok || (!first?.syncedLyrics && !first?.plainLyric)) return null;

  const raw = first.syncedLyrics || first.plainLyric || '';
  return {
    format: first.syncedLyrics ? 'lrc' : 'plain',
    rawContent: raw,
    matchedTitle: first.title || title,
    matchedArtist: first.artist || artist,
    matchedDurationSec: first.duration,
    matchedVideoId: videoId,
    attribution: 'SimpMusic Lyrics',
    sourceUrl: 'https://simpmusic.org',
    providerReliability: 8,
  };
}

/**
 * 7. KuGou (Synced LRC search + download)
 */
async function tryKuGou(
  title: string,
  artist: string,
  durationSec?: number
): Promise<ProviderRawHit | null> {
  const kw = `${artist} - ${title}`.trim();
  const durMs = Math.round((durationSec || 0) * 1000);
  const search = await safeFetch(
    `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(kw)}&duration=${durMs}`,
    { timeoutMs: 4500 }
  );
  const candidates = (
    search.data as {
      candidates?: Array<{ id?: string; accesskey?: string; song?: string; singer?: string; duration?: number }>;
    }
  )?.candidates;
  if (!search.ok || !Array.isArray(candidates) || candidates.length === 0) return null;

  const ranked = candidates
    .filter((c) => Boolean(c.id && c.accesskey))
    .map((c) => ({
      c,
      score: scoreTitleArtistMatch(
        title,
        artist,
        c.song || title,
        c.singer || artist,
        durationSec,
        c.duration ? Math.round(c.duration / 1000) : undefined
      ),
    }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0]?.score >= 58 ? ranked[0].c : null;
  if (!best?.id || !best?.accesskey) return null;

  const dl = await safeFetch(
    `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(best.id)}&accesskey=${encodeURIComponent(best.accesskey)}&fmt=lrc&charset=utf8`,
    { timeoutMs: 4500 }
  );
  const content = (dl.data as { content?: string } | undefined)?.content;
  if (!dl.ok || !content) return null;
  const decoded = Buffer.from(content, 'base64').toString('utf8').trim();
  if (!decoded) return null;

  return {
    format: /\[\d{2}:\d{2}/.test(decoded) ? 'lrc' : 'plain',
    rawContent: decoded,
    matchedTitle: best.song || title,
    matchedArtist: best.singer || artist,
    matchedDurationSec: best.duration ? Math.round(best.duration / 1000) : durationSec,
    attribution: 'KuGou Music',
    sourceUrl: 'https://kugou.com',
    providerReliability: 7,
  };
}

/**
 * 8. NetEase Cloud Music (LRC + optional translation/romanization metadata)
 */
async function tryNetEase(
  title: string,
  artist: string,
  durationSec?: number
): Promise<ProviderRawHit | null> {
  const q = encodeURIComponent(`${title} ${artist}`.trim());
  const search = await safeFetch(`https://music.163.com/api/search/get?s=${q}&type=1&limit=5`, {
    timeoutMs: 4500,
  });
  const songs =
    (
      search.data as {
        result?: {
          songs?: Array<{
            id?: number;
            name?: string;
            duration?: number;
            artists?: Array<{ name?: string }>;
          }>;
        };
      }
    )?.result?.songs || [];
  if (!search.ok || songs.length === 0) return null;

  const ranked = songs
    .filter((s) => Boolean(s.id))
    .map((s) => ({
      s,
      artistStr: (s.artists || []).map((a) => a.name || '').join(', '),
      score: scoreTitleArtistMatch(
        title,
        artist,
        s.name || '',
        (s.artists || []).map((a) => a.name || '').join(', '),
        durationSec,
        s.duration ? Math.round(s.duration / 1000) : undefined
      ),
    }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0]?.score >= 58 ? ranked[0] : undefined;
  if (!best?.s.id) return null;

  const lyr = await safeFetch(`https://music.163.com/api/song/lyric?id=${best.s.id}&lv=1&tv=-1`, {
    timeoutMs: 4500,
  });
  const text = (lyr.data as { lrc?: { lyric?: string } } | undefined)?.lrc?.lyric?.trim();
  if (!lyr.ok || !text) return null;

  return {
    format: /\[\d{2}:\d{2}/.test(text) ? 'lrc' : 'plain',
    rawContent: text,
    matchedTitle: best.s.name || title,
    matchedArtist: best.artistStr || artist,
    matchedDurationSec: best.s.duration ? Math.round(best.s.duration / 1000) : durationSec,
    attribution: 'NetEase Cloud Music',
    sourceUrl: 'https://music.163.com',
    providerReliability: 7,
  };
}

/**
 * 9. QQ Music (u.y.qq.com musicu.fcg search + synced lyric fetch)
 */
async function tryQQMusic(
  title: string,
  artist: string,
  durationSec?: number
): Promise<ProviderRawHit | null> {
  const searchBody = JSON.stringify({
    comm: { ct: '19', cv: '1859', uin: '0' },
    req: {
      method: 'DoSearchForQQMusicDesktop',
      module: 'music.search.SearchCgiService',
      param: {
        num_per_page: 5,
        page_num: 1,
        query: `${title} ${artist}`.trim(),
        search_type: 0,
      },
    },
  });

  const searchRes = await safeFetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/',
    },
    body: searchBody,
    timeoutMs: 4800,
    retryOnce: false,
  });

  const list =
    (
      searchRes.data as {
        req?: {
          data?: {
            body?: {
              song?: {
                list?: Array<{
                  id?: number;
                  mid?: string;
                  name?: string;
                  interval?: number;
                  singer?: Array<{ name?: string }>;
                }>;
              };
            };
          };
        };
      }
    )?.req?.data?.body?.song?.list || [];

  if (!searchRes.ok || list.length === 0) return null;

  const ranked = list
    .filter((s) => Boolean(s.id || s.mid))
    .map((s) => {
      const singerStr = (s.singer || []).map((a) => a.name || '').join(', ');
      return {
        s,
        singerStr,
        score: scoreTitleArtistMatch(title, artist, s.name || '', singerStr, durationSec, s.interval),
      };
    })
    .sort((a, b) => b.score - a.score);

  const best = ranked[0]?.score >= 58 ? ranked[0] : null;
  if (!best?.s.id) return null;

  const lyricBody = JSON.stringify({
    comm: { ct: '19', cv: '1859', uin: '0' },
    req: {
      module: 'music.musichallSong.PlayLyricInfo',
      method: 'GetPlayLyricInfo',
      param: {
        songID: best.s.id,
        songName: best.s.name || title,
        singerName: best.singerStr || artist,
        qrc: 1,
        trans: 0,
        roma: 0,
      },
    },
  });

  const lyrRes = await safeFetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/',
    },
    body: lyricBody,
    timeoutMs: 4800,
    retryOnce: false,
  });

  const lyrData = (
    lyrRes.data as {
      req?: { data?: { lyric?: string; qrc?: string } };
    }
  )?.req?.data;

  const rawB64 = lyrData?.lyric || '';
  if (!lyrRes.ok || !rawB64) return null;

  const decoded = Buffer.from(rawB64, 'base64').toString('utf8').trim();
  if (!decoded || decoded.length < 20) return null;

  const isQrc = /\[\d+,\d+\]/.test(decoded) && /\(\d+,\d+\)/.test(decoded);
  return {
    format: isQrc ? 'qrc' : /\[\d{2}:\d{2}/.test(decoded) ? 'lrc' : 'plain',
    rawContent: decoded,
    matchedTitle: best.s.name || title,
    matchedArtist: best.singerStr || artist,
    matchedDurationSec: best.s.interval || durationSec,
    attribution: 'QQ Music',
    sourceUrl: 'https://y.qq.com',
    providerReliability: 7,
  };
}

/**
 * 10. Deezer (Public search + anonymous JWT -> GraphQL pipe.deezer.com synced lyrics)
 */
async function tryDeezer(
  title: string,
  artist: string,
  durationSec?: number
): Promise<ProviderRawHit | null> {
  const q = encodeURIComponent(`track:"${title}" artist:"${artist}"`);
  const search = await safeFetch(`https://api.deezer.com/search?q=${q}&limit=5`, {
    timeoutMs: 4200,
    retryOnce: false,
  });
  const tracks =
    (
      search.data as {
        data?: Array<{
          id?: number;
          title?: string;
          duration?: number;
          artist?: { name?: string };
          album?: { title?: string };
        }>;
      }
    )?.data || [];
  if (!search.ok || tracks.length === 0) return null;

  const ranked = tracks
    .filter((t) => Boolean(t.id))
    .map((t) => ({
      t,
      score: scoreTitleArtistMatch(title, artist, t.title || '', t.artist?.name || '', durationSec, t.duration),
    }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0]?.score >= 60 ? ranked[0].t : null;
  if (!best?.id) return null;

  const auth = await safeFetch('https://auth.deezer.com/login/anonymous?jo=p&rto=c&i=c', {
    timeoutMs: 3800,
    retryOnce: false,
  });
  const jwt = (auth.data as { jwt?: string } | undefined)?.jwt;
  if (!auth.ok || !jwt) return null;

  const gqlBody = JSON.stringify({
    operationName: 'SynchronizedTrackLyrics',
    variables: { trackId: String(best.id) },
    query:
      'query SynchronizedTrackLyrics($trackId: String!) { track(trackId: $trackId) { lyrics { text synchronizedLines { lrcTimestamp line } } } }',
  });

  const pipe = await safeFetch('https://pipe.deezer.com/api', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt}`,
    },
    body: gqlBody,
    timeoutMs: 4500,
    retryOnce: false,
  });

  const lyricsObj = (
    pipe.data as {
      data?: {
        track?: {
          lyrics?: {
            text?: string;
            synchronizedLines?: Array<{ lrcTimestamp?: string; line?: string }>;
          };
        };
      };
    }
  )?.data?.track?.lyrics;

  if (!pipe.ok || !lyricsObj) return null;

  if (Array.isArray(lyricsObj.synchronizedLines) && lyricsObj.synchronizedLines.length > 0) {
    const lrc = lyricsObj.synchronizedLines
      .filter((l) => l.lrcTimestamp && l.line !== undefined)
      .map((l) => `${l.lrcTimestamp}${l.line}`)
      .join('\n');
    if (lrc.trim()) {
      return {
        format: 'lrc',
        rawContent: lrc,
        matchedTitle: best.title || title,
        matchedArtist: best.artist?.name || artist,
        matchedAlbum: best.album?.title,
        matchedDurationSec: best.duration || durationSec,
        attribution: 'Deezer Synced Lyrics',
        sourceUrl: 'https://www.deezer.com',
        providerReliability: 8,
      };
    }
  }

  if (lyricsObj.text && lyricsObj.text.trim().length > 25) {
    return {
      format: 'plain',
      rawContent: lyricsObj.text.trim(),
      matchedTitle: best.title || title,
      matchedArtist: best.artist?.name || artist,
      matchedAlbum: best.album?.title,
      matchedDurationSec: best.duration || durationSec,
      attribution: 'Deezer Lyrics',
      sourceUrl: 'https://www.deezer.com',
      providerReliability: 7,
    };
  }
  return null;
}

/**
 * 11. YouTube Captions / Subtitles (timedtext XML/JSON3 fallback for videoId)
 */
async function tryYouTubeCaptions(
  title: string,
  artist: string,
  videoId?: string
): Promise<ProviderRawHit | null> {
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

  // Query YouTube timedtext JSON3 track list
  const listRes = await safeFetch(
    `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(videoId)}&type=list`,
    { timeoutMs: 4000, retryOnce: false }
  );
  if (!listRes.ok || !listRes.text || !listRes.text.includes('<track')) return null;

  // Pick first official subtitle track (prefer non-ASR, English or first available)
  const trackMatches = Array.from(listRes.text.matchAll(/<track\s+([^>]+)\/>/gi)).map((m) => {
    const attrs = m[1];
    const lang = attrs.match(/lang_code="([^"]+)"/i)?.[1] || '';
    const kind = attrs.match(/kind="([^"]+)"/i)?.[1] || '';
    const name = attrs.match(/name="([^"]*)"/i)?.[1] || '';
    return { lang, kind, name };
  });
  if (trackMatches.length === 0) return null;

  const chosen =
    trackMatches.find((t) => t.kind !== 'asr' && /^en/i.test(t.lang)) ||
    trackMatches.find((t) => t.kind !== 'asr') ||
    trackMatches[0];

  const qs = new URLSearchParams({ v: videoId, lang: chosen.lang, fmt: 'json3' });
  if (chosen.kind) qs.set('kind', chosen.kind);
  if (chosen.name) qs.set('name', chosen.name);

  const capRes = await safeFetch(`https://www.youtube.com/api/timedtext?${qs.toString()}`, {
    timeoutMs: 4200,
    retryOnce: false,
  });
  const events = (
    capRes.data as {
      events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }>;
    }
  )?.events;
  if (!capRes.ok || !Array.isArray(events) || events.length === 0) return null;

  const lines = events
    .map((ev) => {
      const text = (ev.segs || [])
        .map((s) => s.utf8 || '')
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text || /^\[?(?:music|applause|laughter)\]?$/i.test(text)) return '';
      return `[${fmtLrcMs(Number(ev.tStartMs || 0))}]${text}`;
    })
    .filter(Boolean);

  if (lines.length < 3) return null;

  return {
    format: 'lrc',
    rawContent: lines.join('\n'),
    matchedTitle: title,
    matchedArtist: artist,
    matchedVideoId: videoId,
    language: chosen.lang,
    attribution:
      chosen.kind === 'asr' ? 'YouTube Auto-Captions' : `YouTube Subtitles (${chosen.lang})`,
    sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
    providerReliability: chosen.kind === 'asr' ? 3 : 5,
  };
}

async function tryLyricsOvh(title: string, artist: string): Promise<ProviderRawHit | null> {
  if (!title.trim() || !artist.trim()) return null;
  const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist.trim())}/${encodeURIComponent(title.trim())}`;
  const res = await safeFetch(url, { timeoutMs: 4000, retryOnce: false });
  const text = (res.data as { lyrics?: string } | undefined)?.lyrics?.trim();
  if (!res.ok || !text || text.length < 30) return null;
  return {
    format: 'plain',
    rawContent: text,
    matchedTitle: title,
    matchedArtist: artist,
    attribution: 'Lyrics.ovh',
    sourceUrl: 'https://lyrics.ovh',
    providerReliability: 4,
  };
}

export async function fetchMultiProviderLyrics(params: {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  videoId?: string;
  isrc?: string;
  providerOrder: string[];
  enabledProviders?: Record<string, boolean>;
  preferWordSync?: boolean;
  preferOriginalLang?: boolean;
  forceRefresh?: boolean;
}): Promise<{ ok: boolean; result?: MultiLyricsResult; attempts: LyricsProviderAttempt[]; error?: string }> {
  const cleanedTitle = cleanTrackTitleForLyrics(params.title) || params.title.trim();
  const cleanArtist = params.artist.replace(/\s*(?:feat\.?|ft\.?|&|,).*/i, '').trim() || params.artist.trim();

  const cacheKey = buildCacheKey({
    title: cleanedTitle,
    artist: cleanArtist,
    durationSec: params.durationSec,
    isrc: params.isrc,
    videoId: params.videoId,
    preferWordSync: params.preferWordSync,
  });

  if (!params.forceRefresh) {
    const cached = LYRICS_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ok: true,
        attempts: cached.result.attempts,
        result: { ...cached.result, cached: true },
      };
    }
  }

  const defaultOrder = [
    'YouLyPlus',
    'Better Lyrics',
    'Unison',
    'LrcRed',
    'LRCLIB',
    'SimpMusic',
    'NetEase',
    'QQ Music',
    'KuGou',
    'Deezer',
    'YouTube Lyrics',
    'YouTube Captions',
    'Lyrics.ovh',
  ];
  const baseOrder = params.providerOrder.length > 0 ? params.providerOrder : defaultOrder;
  const order = Array.from(new Set([...baseOrder, ...defaultOrder]));
  const enabledMap = params.enabledProviders || {};

  const attempts: LyricsProviderAttempt[] = [];
  const rawCandidates: LyricsCandidateInput[] = [];

  // Run providers in bounded parallel batches (concurrency 5) so response stays crisp
  const CONCURRENCY = 5;
  for (let i = 0; i < order.length; i += CONCURRENCY) {
    const batch = order.slice(i, i + CONCURRENCY);
    await Promise.allSettled(
      batch.map(async (name, offset) => {
        const providerIndex = i + offset;
        if (name === 'Local LRC') {
          attempts.push({
            provider: name,
            status: 'skipped',
            latencyMs: 0,
            detail: 'Checked locally before online providers',
          });
          return;
        }
        if (enabledMap[name] === false) {
          attempts.push({
            provider: name,
            status: 'skipped',
            latencyMs: 0,
            detail: 'Disabled in Lyrics settings',
          });
          return;
        }

        const start = Date.now();
        try {
          let hit: ProviderRawHit | null = null;
          if (name === 'YouLyPlus' || name === 'LyricsPlus') {
            hit =
              (await tryYouLyPlus(cleanedTitle, cleanArtist, params.durationSec)) ||
              (cleanedTitle !== params.title
                ? await tryYouLyPlus(params.title, params.artist, params.durationSec)
                : null);
          } else if (name === 'Better Lyrics') {
            hit = await tryBetterLyrics(cleanedTitle, cleanArtist, params.album, params.durationSec);
          } else if (name === 'Unison') {
            hit = await tryUnison(cleanedTitle, cleanArtist, params.album, params.durationSec, params.videoId);
          } else if (name === 'LrcRed') {
            hit = await tryLrcRed(cleanedTitle, cleanArtist, params.isrc);
          } else if (name === 'LRCLIB') {
            hit =
              (await tryLrcLib(cleanedTitle, cleanArtist, params.album, params.durationSec)) ||
              (cleanedTitle !== params.title
                ? await tryLrcLib(params.title, params.artist, params.album, params.durationSec)
                : null);
          } else if (name === 'SimpMusic' || name === 'SimpMusic Lyrics') {
            if (!params.videoId) {
              attempts.push({ provider: name, status: 'skipped', latencyMs: 0, detail: 'Requires video ID' });
              return;
            }
            hit = await trySimpMusic(cleanedTitle, cleanArtist, params.videoId);
          } else if (name === 'KuGou') {
            hit = await tryKuGou(cleanedTitle, cleanArtist, params.durationSec);
          } else if (name === 'NetEase') {
            hit = await tryNetEase(cleanedTitle, cleanArtist, params.durationSec);
          } else if (name === 'QQ Music') {
            hit = await tryQQMusic(cleanedTitle, cleanArtist, params.durationSec);
          } else if (name === 'Deezer') {
            hit = await tryDeezer(cleanedTitle, cleanArtist, params.durationSec);
          } else if (name === 'YouTube Lyrics') {
            if (!params.videoId) {
              attempts.push({ provider: name, status: 'skipped', latencyMs: 0, detail: 'Requires video ID' });
              return;
            }
            const yt = await fetchYtMusicLyrics(params.videoId);
            if (yt.lyricsRaw) {
              hit = {
                format: 'plain',
                rawContent: yt.lyricsRaw,
                matchedTitle: cleanedTitle,
                matchedArtist: cleanArtist,
                matchedVideoId: params.videoId,
                attribution: 'YouTube Music Lyrics',
                providerReliability: 6,
              };
            }
          } else if (name === 'YouTube Captions') {
            if (!params.videoId) {
              attempts.push({ provider: name, status: 'skipped', latencyMs: 0, detail: 'Requires video ID' });
              return;
            }
            hit = await tryYouTubeCaptions(cleanedTitle, cleanArtist, params.videoId);
          } else if (name === 'Lyrics.ovh') {
            hit = await tryLyricsOvh(cleanedTitle, cleanArtist);
          } else {
            attempts.push({ provider: name, status: 'skipped', latencyMs: 0, detail: 'Unknown provider' });
            return;
          }

          const latencyMs = Date.now() - start;
          if (hit && hit.rawContent.trim()) {
            rawCandidates.push({
              provider: name,
              providerIndex,
              ...hit,
            });
            attempts.push({
              provider: name,
              status: 'matched',
              latencyMs,
              detail: `Returned ${hit.format.toUpperCase()} candidate`,
            });
          } else {
            attempts.push({
              provider: name,
              status: 'not-found',
              latencyMs,
              detail: 'No matching lyrics returned',
            });
          }
        } catch (err) {
          attempts.push({
            provider: name,
            status: 'error',
            latencyMs: Date.now() - start,
            detail: err instanceof Error ? err.message : 'Request failed',
          });
        }
      })
    );
  }

  const ranked = rankLyricsCandidates(
    {
      title: params.title,
      artist: params.artist,
      album: params.album,
      durationSec: params.durationSec,
      isrc: params.isrc,
      videoId: params.videoId,
      preferWordSync: params.preferWordSync !== false,
      preferOriginalLang: params.preferOriginalLang !== false,
    },
    rawCandidates
  );

  const winner = ranked[0];
  if (winner) {
    const candidateSummaries: LyricsCandidateSummary[] = ranked.slice(0, 8).map((r) => ({
      provider: r.candidate.provider,
      matchedTitle: r.candidate.matchedTitle || params.title,
      matchedArtist: r.candidate.matchedArtist || params.artist,
      matchedAlbum: r.candidate.matchedAlbum,
      matchedDurationSec: r.candidate.matchedDurationSec,
      timing: r.document.timing,
      format: r.candidate.format,
      score: Math.round(r.totalScore),
      identityScore: Math.round(r.identityScore),
      attribution: r.document.attribution || r.candidate.attribution,
      sourceUrl: r.document.sourceUrl || r.candidate.sourceUrl,
      lyricsRaw: r.serializedLrc,
    }));

    const result: MultiLyricsResult = {
      provider: winner.candidate.provider,
      synced: winner.document.timing !== 'plain',
      wordSynced: winner.document.timing === 'word' || winner.document.timing === 'syllable',
      timing: winner.document.timing,
      lyricsRaw: winner.serializedLrc,
      attribution: winner.document.attribution || winner.candidate.attribution || winner.candidate.provider,
      sourceUrl: winner.document.sourceUrl || winner.candidate.sourceUrl,
      matchedTitle: winner.candidate.matchedTitle || params.title,
      matchedArtist: winner.candidate.matchedArtist || params.artist,
      identityConfidence: winner.identityConfidence,
      cached: false,
      candidates: candidateSummaries,
      attempts,
    };

    const hasLyricsText = result.lyricsRaw.trim().length > 0;
    const isConfidentMatch =
      winner.identityConfidence === 'exact' ||
      winner.identityConfidence === 'high' ||
      winner.identityScore >= 60;

    if (hasLyricsText && isConfidentMatch) {
      if (LYRICS_CACHE.size >= LYRICS_CACHE_MAX) {
        const oldestKey = LYRICS_CACHE.keys().next().value;
        if (oldestKey) LYRICS_CACHE.delete(oldestKey);
      }
      LYRICS_CACHE.set(cacheKey, { result, expiresAt: Date.now() + LYRICS_CACHE_TTL_MS });
    }

    return { ok: true, attempts, result };
  }

  return {
    ok: false,
    attempts,
    error: `No lyrics matched across ${attempts.filter((a) => a.status !== 'skipped').length} enabled providers.`,
  };
}

/**
 * Translates an array of lyric lines using Google's public keyless translation endpoint.
 * Preserves line alignment cleanly and fails gracefully if offline.
 */
export async function translateLyricsLines(
  lines: string[],
  targetLang = 'en'
): Promise<{ ok: boolean; translations: string[]; targetLang: string; error?: string }> {
  const safeLang = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(targetLang) ? targetLang : 'en';
  const cleaned = lines.slice(0, 140).map((l) => l.trim());
  if (cleaned.length === 0) return { ok: true, translations: [], targetLang: safeLang };

  // Join with a stable delimiter and chunk to avoid URL length overflow
  const results: string[] = [];
  const CHUNK_SIZE = 28;
  for (let i = 0; i < cleaned.length; i += CHUNK_SIZE) {
    const chunk = cleaned.slice(i, i + CHUNK_SIZE);
    const joined = chunk.map((l) => l || ' ').join('\n');
    const qs = new URLSearchParams({
      client: 'gtx',
      sl: 'auto',
      tl: safeLang,
      dt: 't',
      q: joined,
    });
    const res = await safeFetch(`https://translate.googleapis.com/translate_a/single?${qs.toString()}`, {
      timeoutMs: 5500,
      retryOnce: false,
    });
    if (!res.ok || !Array.isArray(res.data)) {
      return {
        ok: false,
        translations: [],
        targetLang: safeLang,
        error: res.error || 'Translation service unavailable',
      };
    }
    const segments = Array.isArray((res.data as unknown[])[0]) ? ((res.data as unknown[])[0] as unknown[][]) : [];
    const combined = segments.map((seg) => (typeof seg?.[0] === 'string' ? seg[0] : '')).join('');
    const split = combined.split('\n');
    for (let j = 0; j < chunk.length; j++) {
      results.push((split[j] || '').trim());
    }
  }

  return { ok: true, translations: results, targetLang: safeLang };
}

export async function fetchWikipediaArtistBio(artistName: string): Promise<{ bio: ArtistBio | null; error?: string }> {
  const clean = artistName.trim();
  if (!clean) return { bio: null, error: 'Artist name is required' };

  const slug = encodeURIComponent(clean.replace(/\s+/g, '_'));
  const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`;
  const res = await safeFetch(summaryUrl, { timeoutMs: 5000 });
  const data = res.data as
    | {
        title?: string;
        extract?: string;
        thumbnail?: { source?: string };
        content_urls?: { desktop?: { page?: string } };
        type?: string;
      }
    | undefined;

  if (res.ok && data?.extract && data.type !== 'disambiguation') {
    return {
      bio: {
        artist: clean,
        title: data.title || clean,
        extract: data.extract,
        thumbnailUrl: data.thumbnail?.source,
        wikipediaUrl: data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${slug}`,
        source: 'Wikipedia',
      },
    };
  }

  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(clean)}`;
  const fallback = await safeFetch(searchUrl, { timeoutMs: 5000 });
  const fbData = fallback.data as
    | { query?: { pages?: Record<string, { title?: string; extract?: string }> } }
    | undefined;

  const pages = fbData?.query?.pages ? Object.values(fbData.query.pages) : [];
  const first = pages.find((p) => p.extract && p.extract.trim().length > 20);
  if (!first?.extract) {
    return { bio: null, error: `No Wikipedia artist summary found for "${clean}"` };
  }
  return {
    bio: {
      artist: clean,
      title: first.title || clean,
      extract: first.extract.trim(),
      wikipediaUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent((first.title || clean).replace(/\s+/g, '_'))}`,
      source: 'Wikipedia',
    },
  };
}
