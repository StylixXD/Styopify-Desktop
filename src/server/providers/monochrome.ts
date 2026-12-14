import {
  MEDIA_STREAM_HOSTS,
  UPSTREAM_PROVIDER_HOSTS,
  validateSafeExternalUrl,
} from '../../core/securityLogic';
import { scoreTitleArtistMatch } from '../../core/spotdlLogic';
import type { OnlineTrackItem } from '../../core/types';

const DEFAULT_MONOCHROME_SERVER = 'https://tracks.monochrome.st';
const USER_AGENT = 'Styopify/1.2.0';

export async function searchMonochrome(
  query: string,
  limit = 12,
  options?: { timeoutMs?: number }
): Promise<{ items: OnlineTrackItem[]; error?: string; server: string }> {
  if (isMonochromeRateLimited()) {
    return { items: [], error: 'Lossless catalog is cooling down', server: DEFAULT_MONOCHROME_SERVER };
  }

  const url = `${DEFAULT_MONOCHROME_SERVER}/search/tracks?q=${encodeURIComponent(query.trim())}&limit=${limit}`;
  const check = validateSafeExternalUrl(url, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) {
    return { items: [], error: check.reason, server: DEFAULT_MONOCHROME_SERVER };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 2400);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
    });
    clearTimeout(timer);
    if (!res.ok) {
      if (res.status === 429 || res.status >= 500) {
        markMonochromeRateLimited(180_000);
      }
      return {
        items: [],
        server: DEFAULT_MONOCHROME_SERVER,
        error: `Lossless catalog returned HTTP ${res.status}`,
      };
    }

    const root = (await res.json()) as {
      tracks?: Array<{
        trackId?: string;
        id?: string;
        title?: string;
        artistNames?: string[];
        albumTitle?: string;
        releaseTitle?: string;
        duration?: number;
        playable?: boolean;
        coverUrl?: string;
        artwork?: string;
      }>;
    };

    const items: OnlineTrackItem[] = [];
    for (const t of root.tracks || []) {
      if (t.playable === false) continue;
      const id = String(t.trackId || t.id || '').trim();
      const title = String(t.title || '').trim();
      if (!id || !title) continue;
      const rawDur = Number(t.duration || 0);
      const durationSec = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.round(rawDur);
      items.push({
        id: `mono:${id}`,
        provider: 'monochrome',
        kind: 'song',
        title,
        artist: (t.artistNames || []).join(', ') || 'Unknown Artist',
        album: String(t.albumTitle || t.releaseTitle || 'Single'),
        durationSec,
        artworkUrl: String(t.artwork || t.coverUrl || ''),
        streamable: true,
        qualityLabel: 'FLAC Lossless',
      });
    }

    return { items, server: DEFAULT_MONOCHROME_SERVER };
  } catch (err) {
    clearTimeout(timer);
    markMonochromeRateLimited(180_000);
    return {
      items: [],
      server: DEFAULT_MONOCHROME_SERVER,
      error: err instanceof Error ? err.message : 'Unable to reach lossless catalog',
    };
  }
}

let monochromeRateLimitedUntil = 0;

export function markMonochromeRateLimited(cooldownMs = 30_000): void {
  monochromeRateLimitedUntil = Math.max(monochromeRateLimitedUntil, Date.now() + cooldownMs);
}

export function isMonochromeRateLimited(): boolean {
  return Date.now() < monochromeRateLimitedUntil;
}

export function detectAudioMimeFromMagic(buf: Buffer, fallback = 'audio/flac'): string {
  if (buf.length >= 4) {
    const ascii4 = buf.slice(0, 4).toString('ascii');
    if (ascii4 === 'fLaC') return 'audio/flac';
    if (ascii4 === 'OggS') return 'audio/ogg';
    if (ascii4 === 'RIFF') return 'audio/wav';
    if (buf.slice(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg';
    if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'audio/mpeg';
    if (buf.length >= 8 && buf.slice(4, 8).toString('ascii') === 'ftyp') return 'audio/mp4';
  }
  return fallback;
}

/**
 * Returns a direct Monochrome lossless track stream URL without wasting a separate Range probe
 * (tracks.monochrome.st strictly rate-limits /tracks/:id per minute; stream-proxy downloads & caches once
 * and detects authentic audio container magic bytes on the first chunk).
 */
export async function resolveMonochromeAudioStream(
  rawId: string,
  options?: { probe?: boolean }
): Promise<{
  ok: boolean;
  streamUrl?: string;
  mimeType?: string;
  qualityLabel?: string;
  rateLimited?: boolean;
  error?: string;
}> {
  const cleanId = rawId.replace(/^mono:/, '').trim();
  if (!/^[a-zA-Z0-9_-]{4,40}$/.test(cleanId)) {
    return { ok: false, error: 'Invalid lossless track ID' };
  }
  const url = `${DEFAULT_MONOCHROME_SERVER}/tracks/${encodeURIComponent(cleanId)}`;
  const check = validateSafeExternalUrl(url, MEDIA_STREAM_HOSTS);
  if (!check.ok) {
    return { ok: false, error: check.reason };
  }

  if (isMonochromeRateLimited()) {
    return { ok: false, rateLimited: true, error: 'Lossless catalog is cooling down from rate limit' };
  }

  if (!options?.probe) {
    return {
      ok: true,
      streamUrl: url,
      mimeType: 'audio/flac',
      qualityLabel: 'FLAC Lossless',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Range: 'bytes=0-63',
      },
    });
    clearTimeout(timer);
    if (res.status === 429) {
      markMonochromeRateLimited(35_000);
      return { ok: false, rateLimited: true, error: 'Lossless catalog rate limited (HTTP 429)' };
    }
    if (!res.ok && res.status !== 206) {
      return { ok: false, error: `Stream probe returned HTTP ${res.status}` };
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (
      ct.includes('text/html') ||
      ct.includes('application/json') ||
      ct.includes('text/plain') ||
      ct.includes('xml')
    ) {
      return { ok: false, error: 'Stream returned non-audio content' };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 16 || buf.slice(0, 6).toString('utf8').toLowerCase().includes('<mpd')) {
      return { ok: false, error: 'Stream returned non-playable or empty header' };
    }
    const mimeType = detectAudioMimeFromMagic(buf, 'audio/flac');
    return {
      ok: true,
      streamUrl: url,
      mimeType,
      qualityLabel: mimeType === 'audio/flac' ? 'FLAC Lossless' : '320 kbps',
    };
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, error: err instanceof Error ? err.message : 'Lossless stream probe failed' };
  }
}

/**
 * Searches Monochrome lossless catalog with strict title + artist + duration anti-mismatch
 * verification and returns a verified playable stream URL without burning rate-limit probes.
 */
export async function findBestMonochromeStream(
  title: string,
  artist: string,
  expectedDurationSec?: number,
  options?: { fastMode?: boolean }
): Promise<{
  ok: boolean;
  streamUrl?: string;
  mimeType?: string;
  qualityLabel?: string;
  matchedTitle?: string;
  matchedArtist?: string;
  durationSec?: number;
  score?: number;
}> {
  if (isMonochromeRateLimited()) return { ok: false };

  const cleanTitle = title.trim();
  const cleanArtist = artist.trim();
  if (!cleanTitle) return { ok: false };

  const isKnownArtist =
    Boolean(cleanArtist) && !/^unknown artist|various artists|youtube music$/i.test(cleanArtist);
  const primaryArtist = isKnownArtist
    ? cleanArtist.replace(/\s*(?:feat\.?|ft\.?|&|,).*/i, '').trim()
    : '';

  const normalizedTitle = cleanTitle
    .replace(/['’`]/g, '')
    .replace(
      /\s*[\(\[][^)\]]*(?:official|video|audio|lyric|lyrical|remaster(?:ed)?|radio\s*edit|explicit|deluxe|bonus|from\s+)[^)\]]*[\)\]]/gi,
      ''
    )
    .replace(/\s*-\s*from\s+.*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const queries = Array.from(
    new Set(
      [
        [normalizedTitle, primaryArtist].filter(Boolean).join(' '),
        [cleanTitle, cleanArtist].filter(Boolean).join(' '),
      ].filter((q) => q.length >= 2)
    )
  );

  const candidates: Array<{ item: OnlineTrackItem; score: number }> = [];
  const seenIds = new Set<string>();
  const fast = Boolean(options?.fastMode);

  for (let qi = 0; qi < (fast ? Math.min(queries.length, 1) : queries.length); qi++) {
    const q = queries[qi];
    const res = await searchMonochrome(q, fast ? 6 : 10, { timeoutMs: fast ? 1150 : 2400 });
    for (const item of res.items) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      const score = Math.max(
        scoreTitleArtistMatch(
          cleanTitle,
          isKnownArtist ? cleanArtist : '',
          item.title,
          item.artist,
          expectedDurationSec,
          item.durationSec
        ),
        scoreTitleArtistMatch(
          normalizedTitle,
          primaryArtist,
          item.title,
          item.artist,
          expectedDurationSec,
          item.durationSec
        )
      );
      candidates.push({ item, score });
    }
    if (candidates.some((c) => c.score >= (fast ? 82 : 88))) break;
    if (fast && qi === 0 && candidates.some((c) => c.score >= 76)) break;
  }

  candidates.sort((a, b) => b.score - a.score);
  const minScore = isKnownArtist ? 65 : 58;

  const best = candidates[0];
  if (!best || best.score < minScore) {
    return { ok: false };
  }

  // Skip probing — /search/tracks already filtered playable !== false, and stream-proxy downloads/caches once
  const direct = await resolveMonochromeAudioStream(best.item.id, { probe: false });
  if (direct.ok && direct.streamUrl) {
    return {
      ok: true,
      streamUrl: direct.streamUrl,
      mimeType: direct.mimeType || 'audio/flac',
      qualityLabel: direct.qualityLabel || 'FLAC Lossless',
      matchedTitle: best.item.title,
      matchedArtist: best.item.artist,
      durationSec: best.item.durationSec,
      score: best.score,
    };
  }

  return { ok: false };
}
