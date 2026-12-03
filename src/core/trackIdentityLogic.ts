import crypto from 'node:crypto';
import { parseSpotifyUrl, parseYouTubeVideoId } from './spotdlLogic';

export interface SourceIdentity {
  sourceKey: string;
  provider: string;
  sourceId: string;
}

export interface TrackMatchCandidate {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  isrc?: string;
  videoId?: string;
  spotifyId?: string;
  sourceUrl?: string;
  provider?: string;
  externalId?: string;
  encryptedMediaUrl?: string;
  contentHash?: string;
}

export interface ExistingTrackRecord {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  filePath: string;
  sourceType: 'local' | 'online';
  missing: boolean;
  externalId?: string;
  providerId?: string;
  contentHash?: string;
  isrc?: string;
}

const VERSION_QUALIFIERS: ReadonlyArray<{ tag: string; pattern: RegExp }> = [
  { tag: 'live', pattern: /\b(live|in concert|unplugged|mtv unplugged|bbc session|live session|live at|live from)\b/i },
  { tag: 'remaster', pattern: /\b(\d{4}\s+remaster(?:ed)?|remaster(?:ed)?(?:\s+\d{4})?|anniversary\s+(?:edition|mix))\b/i },
  { tag: 'remix', pattern: /\b(remix|rework|bootleg|vip\s+mix|club\s+mix|dub\s+mix|extended\s+(?:mix|version))\b/i },
  { tag: 'acoustic', pattern: /\b(acoustic|stripped|piano\s+version)\b/i },
  { tag: 'radio-edit', pattern: /\b(radio\s+edit|single\s+version|clean\s+version|clean\s+edit)\b/i },
  { tag: 'instrumental', pattern: /\b(instrumental|karaoke|a\s*capella|acapella)\b/i },
  { tag: 'sped-slowed', pattern: /\b(sped\s+up|slowed|nightcore|8d\s+audio|reverb\s+version)\b/i },
  { tag: 'demo', pattern: /\b(demo\s+version|\bdemo\b|alternate\s+take|outtake)\b/i },
];

/**
 * Extracts canonical version-qualifier tags (live, remaster, remix, acoustic, etc.)
 * so distinct recordings are never collapsed into one another.
 */
export function extractVersionTags(title: string): string[] {
  const tags: string[] = [];
  for (const { tag, pattern } of VERSION_QUALIFIERS) {
    if (pattern.test(title)) {
      tags.push(tag);
    }
  }
  return tags.sort();
}

/**
 * Normalizes a track title for conservative comparison while stripping decorative
 * video/audio suffixes (Official Video, Official Audio, Lyrics) and featuring clauses.
 */
export function normalizeBaseTitle(raw: string): string {
  return String(raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // Strip decorative video/upload suffixes that don't change the recording
    .replace(/[\[(]\s*(official\s+(music\s+)?video|official\s+audio|official\s+lyric\s+video|lyric\s+video|lyrics|audio|hd|hq|4k|mv|music\s+video|visualizer)\s*[\])]/gi, ' ')
    // Strip featuring clauses from title (artists are compared separately)
    .replace(/[\[(]\s*(?:feat\.?|ft\.?|featuring)\s+[^)\]]+[\])]/gi, ' ')
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/gi, ' ')
    // Strip version qualifiers AFTER extractVersionTags has captured them separately
    .replace(/[\[(]\s*(?:live(?:\s+at\s+[^)\]]+)?|unplugged|\d{4}\s+remaster(?:ed)?|remaster(?:ed)?(?:\s+\d{4})?|acoustic|radio\s+edit|single\s+version|instrumental|karaoke|demo|[^)\]]*\bremix\b[^)\]]*)\s*[\])]/gi, ' ')
    .replace(/\s+-\s+(?:\d{4}\s+remaster(?:ed)?|remaster(?:ed)?|live(?:\s+at\s+.+)?|acoustic|radio\s+edit|single\s+version|instrumental|demo|.*\bremix\b.*)$/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeArtistList(raw: string): string[] {
  const cleaned = String(raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s*-\s*topic\b/gi, '')
    .replace(/\bvevo\b/gi, '')
    .replace(/\b(official|music|records|channel)\b/gi, '');

  const parts = cleaned
    .split(/\s*(?:,|&|\band\b|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\/|;|\bx\b|·)\s*/i)
    .map((p) => p.replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 0 && p !== 'unknown artist' && p !== 'various artists');

  return Array.from(new Set(parts));
}

export function canonicalizeSourceUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const dropParams = ['si', 'feature', 'pp', 't', 'index', 'usp', 'nd', 'pt'];
    for (const key of Array.from(u.searchParams.keys())) {
      if (key.startsWith('utm_') || dropParams.includes(key.toLowerCase())) {
        u.searchParams.delete(key);
      }
    }
    u.hash = '';
    u.hostname = u.hostname.toLowerCase().replace(/^m\./, 'www.');
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Extracts all canonical source identities for a track/URL import so the same
 * recording imported from different URL shapes or providers maps cleanly.
 */
export function extractSourceIdentities(input: TrackMatchCandidate): SourceIdentity[] {
  const map = new Map<string, SourceIdentity>();
  const add = (provider: string, sourceId: string) => {
    const cleanId = sourceId.trim();
    if (!cleanId) return;
    const key = `${provider}:${cleanId}`;
    if (!map.has(key)) {
      map.set(key, { sourceKey: key, provider, sourceId: cleanId });
    }
  };

  if (input.isrc) {
    const normIsrc = input.isrc.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (normIsrc.length === 12) add('isrc', normIsrc);
  }

  if (input.spotifyId) {
    add('spotify', input.spotifyId);
  }

  if (input.videoId && /^[a-zA-Z0-9_-]{11}$/.test(input.videoId.trim())) {
    add('youtube', input.videoId.trim());
  }

  if (input.externalId) {
    const ext = input.externalId.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(ext)) {
      add('youtube', ext);
    } else if (ext.startsWith('spotify:track:')) {
      add('spotify', ext.slice('spotify:track:'.length));
    } else if (input.provider) {
      add(input.provider.toLowerCase(), ext);
    }
  }

  if (input.encryptedMediaUrl) {
    const hash = crypto.createHash('sha256').update(input.encryptedMediaUrl.trim()).digest('hex').slice(0, 20);
    add('jiosaavn', hash);
  }

  if (input.sourceUrl) {
    const sp = parseSpotifyUrl(input.sourceUrl);
    if (sp && sp.type === 'track') {
      add('spotify', sp.id);
    }
    const ytId = parseYouTubeVideoId(input.sourceUrl);
    if (ytId) {
      add('youtube', ytId);
    }
    const canonUrl = canonicalizeSourceUrl(input.sourceUrl);
    if (canonUrl && !sp && !ytId) {
      const urlHash = crypto.createHash('sha256').update(canonUrl).digest('hex').slice(0, 24);
      add('url', urlHash);
    }
  }

  return Array.from(map.values());
}

/**
 * Conservative version-aware metadata match.
 * - Never collapses distinct version qualifiers (live vs studio, remaster vs original,
 *   remix vs original, acoustic vs studio, radio edit vs album, instrumental vs vocal).
 * - Never collapses two tracks with different artists even if titles are identical.
 * - Never collapses two tracks whose known durations differ by > 8 seconds.
 */
export function areTracksConservativeMatch(
  candidate: { title: string; artist: string; durationSec?: number },
  existing: { title: string; artist: string; durationSec?: number }
): boolean {
  const candBase = normalizeBaseTitle(candidate.title);
  const existBase = normalizeBaseTitle(existing.title);
  if (!candBase || !existBase || candBase !== existBase) {
    return false;
  }

  const candVersions = extractVersionTags(candidate.title);
  const existVersions = extractVersionTags(existing.title);
  if (candVersions.length !== existVersions.length) {
    return false;
  }
  for (let i = 0; i < candVersions.length; i++) {
    if (candVersions[i] !== existVersions[i]) {
      return false;
    }
  }

  const candArtists = normalizeArtistList(candidate.artist);
  const existArtists = normalizeArtistList(existing.artist);
  if (candArtists.length === 0 || existArtists.length === 0) {
    // Do not blindly merge unknown-artist files unless another strong identifier matches
    return false;
  }

  const primaryCand = candArtists[0];
  const primaryExist = existArtists[0];
  const primaryMatch =
    primaryCand === primaryExist ||
    existArtists.includes(primaryCand) ||
    candArtists.includes(primaryExist);

  if (!primaryMatch) {
    return false;
  }

  // If both durations are known and non-trivial, enforce a tight 8-second window
  const d1 = Number(candidate.durationSec || 0);
  const d2 = Number(existing.durationSec || 0);
  if (d1 >= 15 && d2 >= 15 && Math.abs(d1 - d2) > 8) {
    return false;
  }

  return true;
}

/**
 * Deterministic in-flight concurrency key so simultaneous duplicate downloads/imports
 * share a single job instead of racing and creating duplicate files.
 */
export function buildInFlightKey(input: TrackMatchCandidate): string {
  const identities = extractSourceIdentities(input);
  const preferred =
    identities.find((i) => i.provider === 'isrc') ||
    identities.find((i) => i.provider === 'spotify') ||
    identities.find((i) => i.provider === 'youtube') ||
    identities[0];

  if (preferred) {
    return `id:${preferred.sourceKey}`;
  }

  const baseTitle = normalizeBaseTitle(input.title);
  const artists = normalizeArtistList(input.artist);
  const versions = extractVersionTags(input.title).join(',');
  return `meta:${baseTitle}::${artists[0] || 'unknown'}::${versions}`;
}

/**
 * Generates a deterministic, stable filename for downloaded audio (no Date.now()).
 */
export function buildDeterministicTrackFilename(params: {
  title: string;
  artist: string;
  bitrateKbps: 320 | 246;
  identities?: SourceIdentity[];
  ext?: string;
}): string {
  const safeStem =
    `${params.artist} - ${params.title}`
      .replace(/[^a-zA-Z0-9_\-\u0600-\u06FF ]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 68) || 'track';

  const identitySeed =
    params.identities && params.identities.length > 0
      ? params.identities.map((i) => i.sourceKey).sort().join('|')
      : `${normalizeBaseTitle(params.title)}|${normalizeArtistList(params.artist).join(',')}|${extractVersionTags(params.title).join(',')}`;

  const shortHash = crypto.createHash('sha256').update(identitySeed).digest('hex').slice(0, 10);
  const ext = (params.ext || 'mp3').replace(/^\./, '');
  return `${safeStem} [${params.bitrateKbps}k-${shortHash}].${ext}`;
}
