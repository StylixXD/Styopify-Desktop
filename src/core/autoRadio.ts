import { scoreTrackForPersonalTaste, type LocalTasteProfile } from './localTasteEngine';
import { classifyRecordingVersion } from './recordingMatcher';
import type { OnlineTrackItem, RepeatMode, Track } from './types';

export type PlaybackOriginContext =
  | 'standalone'
  | 'home'
  | 'search'
  | 'explore'
  | 'surprise'
  | 'radio'
  | 'playlist'
  | 'album'
  | 'library-queue';

export interface AutoRadioTriggerContext {
  autoRadioEnabled: boolean;
  repeatMode: RepeatMode;
  queueLength: number;
  currentIndex: number;
  hasManualNextQueued: boolean;
  originContext: PlaybackOriginContext;
}

const GENERIC_NON_GENRES = new Set([
  '',
  'unknown',
  'unknown genre',
  'uncategorized',
  'other',
  'music',
  'audio',
  'local',
  'downloads',
  'single',
  'online',
  'stream',
  'none',
  'n/a',
]);

/**
 * Determines whether Genre-Based Auto Radio should seamlessly queue a similar track
 * when the current track finishes.
 *
 * Strictly protects explicit user queues, playlists, albums, manual Play-Next items,
 * and Repeat-One / Repeat-All loops.
 */
export function shouldTriggerAutoRadio(ctx: AutoRadioTriggerContext): boolean {
  if (!ctx.autoRadioEnabled) return false;
  if (ctx.repeatMode === 'one') return false;
  if (ctx.hasManualNextQueued) return false;

  // If there are still remaining tracks in the active queue, let the queue finish first
  const atEndOfQueue = ctx.queueLength <= 1 || ctx.currentIndex < 0 || ctx.currentIndex >= ctx.queueLength - 1;
  if (!atEndOfQueue) return false;

  // Repeat-all on a multi-track explicit playlist/album should loop the playlist, not hijack it
  if (ctx.repeatMode === 'all' && ctx.queueLength > 1) return false;

  // Standalone / discovery / search / radio sessions continue with similar music
  if (
    ctx.originContext === 'standalone' ||
    ctx.originContext === 'home' ||
    ctx.originContext === 'search' ||
    ctx.originContext === 'explore' ||
    ctx.originContext === 'surprise' ||
    ctx.originContext === 'radio'
  ) {
    return true;
  }

  return false;
}

/**
 * Extracts verified, non-fabricated genre tokens from a track's actual metadata.
 * Returns an empty array if no genuine genre tag exists — never fabricates a genre.
 */
export function extractVerifiedGenres(
  track: Pick<Track, 'genre'> | { genre?: string | null }
): string[] {
  const raw = String(track.genre || '').trim();
  if (!raw) return [];
  const parts = raw
    .split(/[/,;&|•]+/)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length >= 2 && !GENERIC_NON_GENRES.has(part));
  return Array.from(new Set(parts));
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function primaryArtist(artist: string): string {
  return normalizeText(artist.replace(/\s*(?:feat\.?|ft\.?|&|,|x)\s+.*/i, ''));
}

export interface AutoRadioSeed {
  id: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  durationSec?: number;
}

export interface AutoRadioRankedCandidate<T> {
  candidate: T;
  score: number;
  reason: string;
}

/**
 * Builds an honest search query for online radio continuation using verified metadata only.
 */
export function buildAutoRadioSearchQuery(seed: AutoRadioSeed): string {
  const genres = extractVerifiedGenres(seed);
  const cleanArtist = seed.artist.replace(/\s*(?:feat\.?|ft\.?|&|,).*/i, '').trim();
  if (genres.length > 0 && cleanArtist && cleanArtist.toLowerCase() !== 'unknown artist') {
    return `${genres[0]} ${cleanArtist} songs`;
  }
  if (genres.length > 0) {
    return `${genres[0]} music`;
  }
  if (cleanArtist && cleanArtist.toLowerCase() !== 'unknown artist') {
    return `${cleanArtist} similar artists songs`;
  }
  return `${seed.title} music`;
}

/**
 * Ranks local library tracks for Genre-Based Auto Radio & Personal Radio continuation.
 * Incorporates verified genre overlap, artist/album affinity, optional LocalTasteProfile
 * (listening history, likes, skips, playlists), and recording-version cohesion.
 */
export function rankLocalAutoRadioCandidates(
  seed: AutoRadioSeed,
  libraryTracks: Track[],
  recentTrackIds: string[],
  tasteProfile?: LocalTasteProfile
): AutoRadioRankedCandidate<Track>[] {
  const seedGenres = extractVerifiedGenres(seed);
  const seedArtist = primaryArtist(seed.artist);
  const seedTitle = normalizeText(seed.title);
  const seedVersion = classifyRecordingVersion(seed.title);
  const recentSet = new Set([seed.id, ...recentTrackIds]);
  const results: AutoRadioRankedCandidate<Track>[] = [];

  for (const track of libraryTracks) {
    if (track.missing) continue;
    if (recentSet.has(track.id)) continue;
    if (normalizeText(track.title) === seedTitle && primaryArtist(track.artist) === seedArtist) {
      continue;
    }

    const candGenres = extractVerifiedGenres(track);
    let score = 0;
    const reasons: string[] = [];

    // 1. Exact or partial verified genre overlap (highest weight)
    if (seedGenres.length > 0 && candGenres.length > 0) {
      const exactOverlap = candGenres.filter((g) => seedGenres.includes(g));
      const partialOverlap = candGenres.filter(
        (g) => !seedGenres.includes(g) && seedGenres.some((sg) => g.includes(sg) || sg.includes(g))
      );
      if (exactOverlap.length > 0) {
        score += 65 + Math.min(20, exactOverlap.length * 10);
        reasons.push(`Matching genre (${exactOverlap[0]})`);
      } else if (partialOverlap.length > 0) {
        score += 42;
        reasons.push(`Related genre (${partialOverlap[0]})`);
      }
    }

    // 2. Artist affinity (strong secondary signal, especially when genre tags are absent)
    const candArtist = primaryArtist(track.artist);
    if (seedArtist && candArtist && candArtist === seedArtist) {
      score += 38;
      reasons.push(`Same artist (${track.artist})`);
    }

    // 3. Album cohesion
    if (
      seed.album &&
      track.album &&
      normalizeText(seed.album) === normalizeText(track.album) &&
      normalizeText(track.album) !== 'single' &&
      normalizeText(track.album) !== 'downloads'
    ) {
      score += 14;
      reasons.push('Same album');
    }

    // 4. Positive listener rating signal
    if (track.liked) {
      score += 10;
    }

    // 5. Local Taste Profile weighting (listening history, skips, playlists, repeats)
    if (tasteProfile) {
      const tasteDelta = scoreTrackForPersonalTaste(track, tasteProfile, {
        seedTrack: {
          title: seed.title,
          artist: seed.artist,
          album: seed.album || '',
          genre: seed.genre || '',
        },
        recentArtistKeys: tasteProfile.recentArtistOrder.slice(0, 2),
      });
      score += tasteDelta;
      if (tasteDelta >= 10 && reasons.length === 0) {
        reasons.push('Matches your listening taste');
      }
    } else if (
      (seedVersion === 'studio' || seedVersion === 'remaster') &&
      classifyRecordingVersion(track.title) !== 'studio' &&
      classifyRecordingVersion(track.title) !== 'remaster'
    ) {
      // Avoid unexpected remixes/live/covers during standard studio playback
      score -= 16;
    }

    if (score > 0) {
      results.push({
        candidate: track,
        score,
        reason: reasons[0] || 'Similar listening profile',
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}

/**
 * Ranks online catalog candidates for Genre-Based Auto Radio continuation.
 * Rejects exact duplicate titles, very short clips (< 45s), and live/karaoke mismatches.
 */
export function rankOnlineAutoRadioCandidates(
  seed: AutoRadioSeed,
  onlineItems: OnlineTrackItem[],
  recentTrackIds: string[],
  recentTitles: string[] = []
): AutoRadioRankedCandidate<OnlineTrackItem>[] {
  const seedGenres = extractVerifiedGenres(seed);
  const seedArtist = primaryArtist(seed.artist);
  const seedTitle = normalizeText(seed.title);
  const recentSet = new Set([seed.id, ...recentTrackIds]);
  const recentTitleSet = new Set([seedTitle, ...recentTitles.map(normalizeText)]);

  const results: AutoRadioRankedCandidate<OnlineTrackItem>[] = [];
  for (const item of onlineItems) {
    if (!item.streamable) continue;
    const itemId = item.videoId || item.id;
    if (recentSet.has(item.id) || (itemId && recentSet.has(itemId))) continue;
    const normTitle = normalizeText(item.title);
    if (!normTitle || recentTitleSet.has(normTitle)) continue;
    if (item.durationSec && item.durationSec > 0 && item.durationSec < 45) continue;

    // Avoid karaoke / 8D / sped-up spam unless seed itself asked for it
    if (/\b(karaoke|sped up|slowed|reverb|8d audio|instrumental cover)\b/i.test(item.title)) {
      continue;
    }

    let score = 20;
    const reasons: string[] = [];
    const candArtist = primaryArtist(item.artist);

    // Slight variety bonus for related artists vs repeating identical artist immediately,
    // while still valuing same artist if genre metadata is sparse
    if (seedArtist && candArtist && candArtist === seedArtist) {
      score += seedGenres.length > 0 ? 18 : 35;
      reasons.push(`Artist radio (${item.artist})`);
    } else if (candArtist) {
      score += 24;
      reasons.push(seedGenres.length > 0 ? `${seedGenres[0]} radio` : `Similar to ${seed.artist}`);
    }

    // Check if album/title reflects verified seed genre
    const hay = `${item.album || ''} ${item.title}`.toLowerCase();
    if (seedGenres.some((g) => hay.includes(g))) {
      score += 22;
      reasons.unshift(`Matching genre (${seedGenres[0]})`);
    }

    if (item.provider === 'jiosaavn' || item.provider === 'monochrome' || item.provider === 'ytmusic') {
      score += 8;
    }

    results.push({
      candidate: item,
      score,
      reason: reasons[0] || 'Similar music',
    });
  }

  return results.sort((a, b) => b.score - a.score);
}
