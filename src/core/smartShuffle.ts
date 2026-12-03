import type { ListeningEvent, ShuffleMode, Track } from './types';

export interface SmartShuffleOptions {
  mode: ShuffleMode;
  strength: number; // 0.1..1.0
  artistDiversity: boolean;
  albumDiversity: boolean;
  avoidRecent: boolean;
  preferUnplayed: boolean;
  moodConsistency?: boolean; // Keep smooth mood/genre transitions based on track metadata
  listeningHistory?: ListeningEvent[];
  sessionRecentTrackIds?: string[];
  skippedTrackIds?: string[];
  manualNextIds?: string[]; // Explicitly queued via Play Next — preserve ordering right after current
  seed?: number;
}

export interface PersistentShuffleBag {
  mode: ShuffleMode;
  remainingIds: string[];
  playedIds: string[];
}

function createRng(seed?: number): () => number {
  if (typeof seed !== 'number') return Math.random;
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

function normalizeArtistKey(artist: string): string {
  return artist
    .toLowerCase()
    .replace(/\s*(?:feat\.?|ft\.?|&|,).*/i, '')
    .trim();
}

function normalizeAlbumKey(album: string): string {
  return album.toLowerCase().trim();
}

export type MoodCluster = 'chill' | 'energetic' | 'focus' | 'romantic' | 'melancholy' | 'heavy' | 'neutral';

/**
 * Deterministic metadata-based mood classification using genre + album/title cues.
 */
export function inferTrackMoodCluster(track: Pick<Track, 'genre' | 'title' | 'album'>): MoodCluster {
  const hay = `${track.genre || ''} ${track.album || ''} ${track.title || ''}`.toLowerCase();
  if (/\b(chill|lofi|lo-fi|ambient|downtempo|bossa|jazz|lounge|sleep|calm|soft)\b/.test(hay)) {
    return 'chill';
  }
  if (/\b(classical|piano|instrumental|study|focus|soundtrack|score|minimal|cello|violin)\b/.test(hay)) {
    return 'focus';
  }
  if (/\b(metal|hardcore|punk|rock|grunge|workout|gym|trap|drill|phonk|dubstep|drum\s*&?\s*bass)\b/.test(hay)) {
    return 'heavy';
  }
  if (/\b(r&b|rnb|soul|romance|romantic|love|slow jam|ballad)\b/.test(hay)) {
    return 'romantic';
  }
  if (/\b(sad|melancholy|blues|emo|heartbreak|rain|lonely)\b/.test(hay)) {
    return 'melancholy';
  }
  if (/\b(pop|dance|edm|electronic|house|synth|disco|party|funk|hip-hop|hip hop|rap|afrobeat|latin|upbeat)\b/.test(hay)) {
    return 'energetic';
  }
  return 'neutral';
}

interface TrackHistorySignals {
  completionRate: number; // 0..1
  skipCount: number;
  lastEventMs: number | null;
}

function analyzeListeningHistory(events: ListeningEvent[] | undefined): Map<string, TrackHistorySignals> {
  const map = new Map<string, { total: number; completed: number; skips: number; lastMs: number | null }>();
  if (!events || events.length === 0) return new Map();

  for (const ev of events) {
    const entry = map.get(ev.trackId) || { total: 0, completed: 0, skips: 0, lastMs: null };
    entry.total += 1;
    if (ev.completed) entry.completed += 1;
    else if (ev.listenedSec < 25) entry.skips += 1;
    const ts = Date.parse(ev.playedAt);
    if (Number.isFinite(ts) && (entry.lastMs === null || ts > entry.lastMs)) {
      entry.lastMs = ts;
    }
    map.set(ev.trackId, entry);
  }

  const out = new Map<string, TrackHistorySignals>();
  for (const [trackId, data] of map.entries()) {
    out.set(trackId, {
      completionRate: data.total > 0 ? data.completed / data.total : 0.5,
      skipCount: data.skips,
      lastEventMs: data.lastMs,
    });
  }
  return out;
}

/**
 * Standard conventional Fisher-Yates shuffle keeping currentTrackId at index 0
 * and preserving explicit manualNextIds immediately after currentTrackId.
 */
export function buildStandardShuffleOrder(
  queueIds: string[],
  currentTrackId: string | null,
  manualNextIds: string[] = [],
  seed?: number
): string[] {
  const unique = Array.from(new Set(queueIds));
  const manualSet = new Set(manualNextIds.filter((id) => id !== currentTrackId && unique.includes(id)));
  const pool = unique.filter((id) => id !== currentTrackId && !manualSet.has(id));
  const rng = createRng(seed);

  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  const head: string[] = [];
  if (currentTrackId && unique.includes(currentTrackId)) head.push(currentTrackId);
  for (const id of manualNextIds) {
    if (manualSet.has(id) && !head.includes(id)) head.push(id);
  }
  return [...head, ...pool];
}

/**
 * Deterministic weighted Smart Shuffle:
 * - Never creates duplicates and keeps exact queue scope integrity
 * - Pins currentTrackId at index 0 and preserves explicit manualNextIds right after current
 * - Analyzes listening history + track metadata to prioritize:
 *   1) Long-unplayed / forgotten tracks & unplayed discoveries
 *   2) Highly-rated (liked & high completion rate) tracks
 *   3) Mood / genre consistency with the current flow
 *   4) Artist & album diversity + skip avoidance
 */
export function buildSmartShuffleOrder(
  queueIds: string[],
  tracksById: Map<string, Track>,
  currentTrackId: string | null,
  options: SmartShuffleOptions
): string[] {
  if (options.mode === 'standard') {
    return buildStandardShuffleOrder(queueIds, currentTrackId, options.manualNextIds, options.seed);
  }

  const unique = Array.from(new Set(queueIds));
  if (unique.length <= 2) {
    return buildStandardShuffleOrder(unique, currentTrackId, options.manualNextIds, options.seed);
  }

  const strength = Math.max(0.1, Math.min(1.0, options.strength ?? 0.7));
  const moodConsistency = options.moodConsistency ?? true;
  const rng = createRng(options.seed);
  const recentSet = new Set(options.sessionRecentTrackIds || []);
  const skippedSet = new Set(options.skippedTrackIds || []);
  const manualSet = new Set(
    (options.manualNextIds || []).filter((id) => id !== currentTrackId && unique.includes(id))
  );
  const historySignals = analyzeListeningHistory(options.listeningHistory);

  const ordered: string[] = [];
  if (currentTrackId && unique.includes(currentTrackId)) {
    ordered.push(currentTrackId);
  }
  for (const id of options.manualNextIds || []) {
    if (manualSet.has(id) && !ordered.includes(id)) ordered.push(id);
  }

  const remaining = unique.filter((id) => !ordered.includes(id));
  const nowMs = Date.now();
  const maxPlayCount = Math.max(
    1,
    ...remaining.map((id) => tracksById.get(id)?.playCount || 0)
  );

  // Track recent artists, albums, and active mood cluster already placed in sequence
  const recentArtists: string[] = [];
  const recentAlbums: string[] = [];
  let activeMood: MoodCluster = 'neutral';
  for (const id of ordered) {
    const t = tracksById.get(id);
    if (t) {
      recentArtists.push(normalizeArtistKey(t.artist));
      recentAlbums.push(normalizeAlbumKey(t.album));
      const m = inferTrackMoodCluster(t);
      if (m !== 'neutral') activeMood = m;
    }
  }

  while (remaining.length > 0) {
    const scoredPool = remaining.map((id) => {
      const track = tracksById.get(id);
      let weight = 100;

      if (track) {
        const artistKey = normalizeArtistKey(track.artist);
        const albumKey = normalizeAlbumKey(track.album);
        const trackMood = inferTrackMoodCluster(track);
        const hist = historySignals.get(id);

        // 1. Artist diversity: strongly penalize immediate or near-adjacent artist repeats
        if (options.artistDiversity && artistKey) {
          const lastIdx = recentArtists.lastIndexOf(artistKey);
          if (lastIdx >= 0) {
            const distance = recentArtists.length - lastIdx;
            if (distance === 1) weight *= Math.max(0.05, 1 - 0.92 * strength);
            else if (distance === 2) weight *= Math.max(0.18, 1 - 0.65 * strength);
            else if (distance === 3) weight *= Math.max(0.45, 1 - 0.35 * strength);
          }
        }

        // 2. Album diversity: reduce consecutive tracks from the same album
        if (
          options.albumDiversity &&
          albumKey &&
          albumKey !== 'single' &&
          albumKey !== 'local library'
        ) {
          const lastAlbIdx = recentAlbums.lastIndexOf(albumKey);
          if (lastAlbIdx >= 0) {
            const distance = recentAlbums.length - lastAlbIdx;
            if (distance === 1) weight *= Math.max(0.15, 1 - 0.78 * strength);
            else if (distance === 2) weight *= Math.max(0.45, 1 - 0.4 * strength);
          }
        }

        // 3. Listening history recency & long-unplayed discovery boost
        if (options.avoidRecent) {
          const lastPlayedMs =
            hist?.lastEventMs ??
            (track.lastPlayedAt && Number.isFinite(Date.parse(track.lastPlayedAt))
              ? Date.parse(track.lastPlayedAt)
              : null);

          if (recentSet.has(id)) {
            weight *= Math.max(0.12, 1 - 0.8 * strength);
          } else if (lastPlayedMs !== null) {
            const ageHours = (nowMs - lastPlayedMs) / (1000 * 60 * 60);
            if (Number.isFinite(ageHours) && ageHours >= 0) {
              if (ageHours < 1) weight *= Math.max(0.18, 1 - 0.72 * strength);
              else if (ageHours < 6) weight *= Math.max(0.48, 1 - 0.4 * strength);
              else if (ageHours > 168) weight *= 1 + 0.55 * strength; // Forgotten (>7 days): strong rediscovery boost
              else if (ageHours > 72) weight *= 1 + 0.32 * strength; // Long-unplayed (>3 days)
            }
          } else {
            weight *= 1 + 0.3 * strength; // Never played recently -> discovery boost
          }
        }

        // 4. Highly-rated signals: likes + historical completion rate vs skips
        if (track.liked) {
          weight *= 1 + 0.38 * strength;
        }
        if (hist) {
          if (hist.completionRate >= 0.75) {
            weight *= 1 + 0.25 * strength;
          } else if (hist.skipCount >= 2 && hist.completionRate < 0.35) {
            weight *= Math.max(0.2, 1 - 0.65 * strength);
          }
        }
        if (skippedSet.has(id)) {
          weight *= Math.max(0.15, 1 - 0.75 * strength);
        }

        // 5. Mood / genre flow consistency
        if (moodConsistency && activeMood !== 'neutral' && trackMood !== 'neutral') {
          if (trackMood === activeMood) {
            weight *= 1 + 0.36 * strength;
          } else if (
            (activeMood === 'chill' && trackMood === 'heavy') ||
            (activeMood === 'focus' && trackMood === 'heavy')
          ) {
            weight *= Math.max(0.35, 1 - 0.5 * strength);
          }
        }

        // 6. Prefer unplayed tracks option
        if (options.preferUnplayed) {
          if (track.playCount === 0) {
            weight *= 1 + 0.9 * strength;
          } else {
            const playRatio = track.playCount / maxPlayCount;
            weight *= Math.max(0.35, 1 - 0.55 * playRatio * strength);
          }
        }
      }

      // Controlled randomness so Smart Shuffle stays fresh across sessions
      const jitter = 0.88 + rng() * 0.24;
      return { id, weight: Math.max(1, weight * jitter) };
    });

    // Weighted selection from top-scoring candidates (preserves diversity while staying non-repetitive)
    scoredPool.sort((a, b) => b.weight - a.weight);
    const candidateWindow = scoredPool.slice(0, Math.min(3, scoredPool.length));
    const totalWeight = candidateWindow.reduce((sum, item) => sum + item.weight, 0);
    let roll = rng() * totalWeight;
    let picked = candidateWindow[0].id;
    for (const item of candidateWindow) {
      roll -= item.weight;
      if (roll <= 0) {
        picked = item.id;
        break;
      }
    }

    ordered.push(picked);
    const remIdx = remaining.indexOf(picked);
    if (remIdx >= 0) remaining.splice(remIdx, 1);

    const pickedTrack = tracksById.get(picked);
    if (pickedTrack) {
      recentArtists.push(normalizeArtistKey(pickedTrack.artist));
      recentAlbums.push(normalizeAlbumKey(pickedTrack.album));
      const m = inferTrackMoodCluster(pickedTrack);
      if (m !== 'neutral') activeMood = m;
    }
  }

  return ordered;
}

/**
 * Persistent no-repeat shuffle bag helper.
 * Draws the next track without repeating until every eligible track in the scope has been played.
 */
export function drawNextFromShuffleBag(
  scopeTrackIds: string[],
  bag: PersistentShuffleBag,
  tracksById: Map<string, Track>,
  currentTrackId: string | null,
  options: SmartShuffleOptions
): { nextTrackId: string | null; updatedBag: PersistentShuffleBag; bagRefilled: boolean } {
  const scopeSet = new Set(scopeTrackIds);
  if (scopeSet.size === 0) {
    return {
      nextTrackId: null,
      updatedBag: { mode: options.mode, remainingIds: [], playedIds: [] },
      bagRefilled: false,
    };
  }

  let remaining = bag.remainingIds.filter((id) => scopeSet.has(id) && id !== currentTrackId);
  let played = bag.playedIds.filter((id) => scopeSet.has(id));
  if (currentTrackId && scopeSet.has(currentTrackId) && !played.includes(currentTrackId)) {
    played = [...played, currentTrackId];
  }

  let bagRefilled = false;
  if (remaining.length === 0) {
    const unplayedInScope = scopeTrackIds.filter(
      (id) => id !== currentTrackId && !played.includes(id)
    );
    if (unplayedInScope.length > 0) {
      const orderedUnplayed = buildSmartShuffleOrder(
        currentTrackId ? [currentTrackId, ...unplayedInScope] : unplayedInScope,
        tracksById,
        currentTrackId,
        options
      );
      remaining = orderedUnplayed.filter((id) => id !== currentTrackId);
    } else {
      bagRefilled = true;
      const freshOrder = buildSmartShuffleOrder(scopeTrackIds, tracksById, currentTrackId, {
        ...options,
        sessionRecentTrackIds: [...(options.sessionRecentTrackIds || []), ...played.slice(-5)],
      });
      remaining = freshOrder.filter((id) => id !== currentTrackId);
      played = currentTrackId ? [currentTrackId] : [];
    }
  }

  const nextTrackId = remaining[0] ?? currentTrackId ?? null;
  const nextRemaining = remaining.slice(1);
  const nextPlayed =
    nextTrackId && !played.includes(nextTrackId) ? [...played, nextTrackId] : played;

  return {
    nextTrackId,
    bagRefilled,
    updatedBag: {
      mode: options.mode,
      remainingIds: nextRemaining,
      playedIds: nextPlayed,
    },
  };
}
