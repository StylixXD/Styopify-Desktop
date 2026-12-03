import { extractVerifiedGenres } from './autoRadio';
import { classifyRecordingVersion } from './recordingMatcher';
import type { ListeningEvent, Playlist, Track } from './types';

export interface LocalTasteProfile {
  artistAffinity: Map<string, number>;
  genreAffinity: Map<string, number>;
  albumAffinity: Map<string, number>;
  skippedTrackIds: Set<string>;
  repeatedTrackIds: Set<string>;
  playlistTrackIds: Set<string>;
  recentArtistOrder: string[];
  topArtists: Array<{ artist: string; score: number }>;
  topGenres: Array<{ genre: string; score: number }>;
  seedTrackIds: string[];
}

function norm(value: string | undefined | null): string {
  return (value || '')
    .toLowerCase()
    .replace(/\s*(?:feat\.?|ft\.?|&|,|x)\s+.*/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Builds an on-device Personal Taste Profile strictly from local user signals:
 * - SQLite listening history (plays, completions vs early skips, recency decay)
 * - Liked songs
 * - Frequently played & repeated tracks
 * - User-created playlists
 * - Track metadata (verified genres, artists, albums)
 *
 * Works completely offline without external accounts or telemetry.
 */
export function buildLocalTasteProfile(params: {
  tracks: Track[];
  events: ListeningEvent[];
  playlists?: Playlist[];
  sessionSkippedIds?: string[];
  nowMs?: number;
}): LocalTasteProfile {
  const nowMs = params.nowMs ?? Date.now();
  const trackById = new Map<string, Track>();
  for (const t of params.tracks) {
    trackById.set(t.id, t);
  }

  const artistAffinity = new Map<string, number>();
  const genreAffinity = new Map<string, number>();
  const albumAffinity = new Map<string, number>();
  const skippedTrackIds = new Set<string>(params.sessionSkippedIds || []);
  const trackPlayHistogram = new Map<string, number>();
  const playlistTrackIds = new Set<string>();
  const recentArtistOrder: string[] = [];
  const seedScore = new Map<string, number>();

  const bump = (map: Map<string, number>, key: string, delta: number) => {
    if (!key) return;
    map.set(key, (map.get(key) || 0) + delta);
  };

  // 1. Playlist membership (deliberate curation signal)
  for (const pl of params.playlists || []) {
    for (const id of pl.trackIds || []) {
      playlistTrackIds.add(id);
      const t = trackById.get(id);
      if (!t) continue;
      bump(artistAffinity, norm(t.artist), 1.4);
      for (const g of extractVerifiedGenres(t)) bump(genreAffinity, g, 1.1);
      bump(seedScore, id, 1.5);
    }
  }

  // 2. Liked tracks & historical play counts
  for (const t of params.tracks) {
    if (t.missing) continue;
    const artistKey = norm(t.artist);
    const albumKey = norm(t.album);
    const genres = extractVerifiedGenres(t);

    if (t.liked) {
      bump(artistAffinity, artistKey, 3.0);
      if (albumKey && albumKey !== 'single' && albumKey !== 'local library') {
        bump(albumAffinity, albumKey, 1.8);
      }
      for (const g of genres) bump(genreAffinity, g, 2.2);
      bump(seedScore, t.id, 3.5);
    }

    if (t.playCount > 0) {
      const capped = Math.min(15, t.playCount);
      bump(artistAffinity, artistKey, capped * 0.45);
      for (const g of genres) bump(genreAffinity, g, capped * 0.35);
      bump(seedScore, t.id, capped * 0.4);
    }
  }

  // 3. Listening event timeline (recency-weighted completions, repeats, and early skips)
  const sortedEvents = [...(params.events || [])].sort(
    (a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime()
  );

  for (const ev of sortedEvents) {
    const t = trackById.get(ev.trackId);
    const ageDays = Math.max(
      0,
      (nowMs - new Date(ev.playedAt).getTime()) / (24 * 60 * 60 * 1000)
    );
    const recencyWeight = Math.exp(-ageDays / 21); // 21-day half-life decay

    const isEarlySkip =
      !ev.completed && ev.listenedSec > 0 && ev.listenedSec < 18;

    if (isEarlySkip) {
      skippedTrackIds.add(ev.trackId);
      if (t) {
        bump(artistAffinity, norm(t.artist), -0.7 * recencyWeight);
      }
      continue;
    }

    const prevCount = trackPlayHistogram.get(ev.trackId) || 0;
    trackPlayHistogram.set(ev.trackId, prevCount + 1);

    if (t) {
      const artistKey = norm(t.artist);
      if (artistKey && !recentArtistOrder.includes(artistKey)) {
        recentArtistOrder.push(artistKey);
      }
      bump(artistAffinity, artistKey, 2.4 * recencyWeight);
      const albumKey = norm(t.album);
      if (albumKey && albumKey !== 'single' && albumKey !== 'local library') {
        bump(albumAffinity, albumKey, 1.2 * recencyWeight);
      }
      for (const g of extractVerifiedGenres(t)) {
        bump(genreAffinity, g, 1.8 * recencyWeight);
      }
      bump(seedScore, t.id, 4.0 * recencyWeight);
    }
  }

  const repeatedTrackIds = new Set<string>();
  for (const [id, count] of trackPlayHistogram.entries()) {
    if (count >= 2) repeatedTrackIds.add(id);
  }

  const topArtists = Array.from(artistAffinity.entries())
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([artist, score]) => ({ artist, score: Number(score.toFixed(2)) }));

  const topGenres = Array.from(genreAffinity.entries())
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([genre, score]) => ({ genre, score: Number(score.toFixed(2)) }));

  const seedTrackIds = Array.from(seedScore.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 16)
    .map(([id]) => id);

  return {
    artistAffinity,
    genreAffinity,
    albumAffinity,
    skippedTrackIds,
    repeatedTrackIds,
    playlistTrackIds,
    recentArtistOrder: recentArtistOrder.slice(0, 12),
    topArtists,
    topGenres,
    seedTrackIds,
  };
}

/**
 * Scores a candidate track against the listener's Local Taste Profile for
 * Smart Shuffle & Personal Radio continuation.
 * Penalizes recently skipped tracks and accidental alternate versions (remixes/live/covers)
 * unless the seed track itself is an alternate recording.
 */
export function scoreTrackForPersonalTaste(
  candidate: Track,
  profile: LocalTasteProfile,
  options?: {
    seedTrack?: Pick<Track, 'title' | 'artist' | 'album' | 'genre'>;
    recentArtistKeys?: string[];
  }
): number {
  let score = 0;
  const artistKey = norm(candidate.artist);
  const albumKey = norm(candidate.album);
  const genres = extractVerifiedGenres(candidate);

  // Positive taste signals
  score += Math.min(18, (profile.artistAffinity.get(artistKey) || 0) * 1.4);
  for (const g of genres) {
    score += Math.min(14, (profile.genreAffinity.get(g) || 0) * 1.3);
  }
  if (albumKey) {
    score += Math.min(8, (profile.albumAffinity.get(albumKey) || 0) * 1.0);
  }
  if (candidate.liked) score += 8;
  if (profile.playlistTrackIds.has(candidate.id)) score += 5;
  if (profile.repeatedTrackIds.has(candidate.id)) score += 4;

  // Penalize skipped tracks strongly
  if (profile.skippedTrackIds.has(candidate.id)) {
    score -= 22;
  }

  // Artist spacing diversity: avoid back-to-back repetition of recent artists
  if (options?.recentArtistKeys?.includes(artistKey)) {
    score -= 14;
  }

  // Recording identity guard: keep original studio listening cohesive unless seed asked for remix/live
  if (options?.seedTrack) {
    const seedVer = classifyRecordingVersion(options.seedTrack.title);
    const candVer = classifyRecordingVersion(candidate.title);
    if (
      (seedVer === 'studio' || seedVer === 'remaster') &&
      candVer !== 'studio' &&
      candVer !== 'remaster'
    ) {
      score -= 18;
    }
  }

  return Number(score.toFixed(2));
}
