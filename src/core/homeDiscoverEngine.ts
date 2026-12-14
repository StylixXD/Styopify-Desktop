import type { DiscoverSection, ListeningStats, OnlineTrackItem, Track } from './types';

export interface TasteSeed {
  kind: 'artist' | 'genre' | 'track';
  label: string;
  query: string;
  weight: number;
}

export interface LocalHomeShelf {
  id: string;
  title: string;
  subtitle: string;
  items: Track[];
}

const GENERIC_GENRES = new Set(['unknown', 'music', 'audio', 'other', 'genre', 'single', 'podcast']);

function normalizeItemKey(item: OnlineTrackItem): string {
  if (item.videoId) return `vid:${item.videoId.toLowerCase()}`;
  if (item.browseId) return `browse:${item.browseId.toLowerCase()}`;
  const title = item.title
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const artist = item.artist
    .toLowerCase()
    .split(/,|&|feat\.?/i)[0]
    .trim();
  return `meta:${title}::${artist}`;
}

export function deduplicateDiscoverSections(sections: DiscoverSection[]): DiscoverSection[] {
  const seenGlobal = new Set<string>();
  const out: DiscoverSection[] = [];

  for (const sec of sections) {
    if (!sec || !Array.isArray(sec.items) || sec.items.length === 0) continue;
    const seenInShelf = new Set<string>();
    const filtered: OnlineTrackItem[] = [];

    for (const item of sec.items) {
      if (!item || !item.title) continue;
      const key = normalizeItemKey(item);
      if (seenInShelf.has(key)) continue;
      seenInShelf.add(key);

      // Avoid showing identical songs/cards across consecutive personalized shelves
      const isDuplicateHero = sec.id.startsWith('personal-') || sec.id.startsWith('discover-');
      if (isDuplicateHero && seenGlobal.has(key)) continue;
      seenGlobal.add(key);
      filtered.push(item);
    }

    if (filtered.length > 0) {
      out.push({
        ...sec,
        items: filtered,
      });
    }
  }
  return out;
}

export function buildTasteSeedQueries(tracks: Track[], stats: ListeningStats): TasteSeed[] {
  const artistScores = new Map<string, { label: string; score: number }>();
  const genreScores = new Map<string, { label: string; score: number }>();

  for (const a of stats.topArtists || []) {
    const clean = (a.artist || '').split(/,|&|feat\.?/i)[0].trim();
    if (!clean || clean === 'Unknown Artist') continue;
    const key = clean.toLowerCase();
    const cur = artistScores.get(key) || { label: clean, score: 0 };
    cur.score += a.plays * 3 + Math.round(a.listenedSec / 120);
    artistScores.set(key, cur);
  }

  for (const t of tracks) {
    if (t.isPodcast) continue;
    const primaryArtist = (t.artist || '').split(/,|&|feat\.?/i)[0].trim();
    if (primaryArtist && primaryArtist !== 'Unknown Artist') {
      const bonus = (t.liked ? 5 : 0) + Math.min(8, t.playCount || 0) + (t.sourceType === 'local' ? 1 : 0);
      if (bonus > 0) {
        const key = primaryArtist.toLowerCase();
        const cur = artistScores.get(key) || { label: primaryArtist, score: 0 };
        cur.score += bonus;
        artistScores.set(key, cur);
      }
    }

    const rawGenre = (t.genre || '').trim();
    if (rawGenre && !GENERIC_GENRES.has(rawGenre.toLowerCase())) {
      const gKey = rawGenre.toLowerCase();
      const gBonus = (t.liked ? 3 : 1) + Math.min(6, t.playCount || 0);
      const cur = genreScores.get(gKey) || { label: rawGenre, score: 0 };
      cur.score += gBonus;
      genreScores.set(gKey, cur);
    }
  }

  const seeds: TasteSeed[] = [];
  const sortedArtists = [...artistScores.values()].sort((a, b) => b.score - a.score);
  if (sortedArtists[0] && sortedArtists[0].score >= 3) {
    seeds.push({
      kind: 'artist',
      label: sortedArtists[0].label,
      query: `${sortedArtists[0].label} mix`,
      weight: sortedArtists[0].score,
    });
  }
  const sortedGenres = [...genreScores.values()].sort((a, b) => b.score - a.score);
  if (sortedGenres[0] && sortedGenres[0].score >= 3) {
    seeds.push({
      kind: 'genre',
      label: sortedGenres[0].label,
      query: `top ${sortedGenres[0].label} songs`,
      weight: sortedGenres[0].score,
    });
  }
  return seeds;
}

export function buildPersonalizedLocalShelves(
  tracks: Track[],
  _stats: ListeningStats
): {
  favouriteArtists: Array<{ artist: string; trackCount: number; playCount: number; artworkUrl: string; sampleTrackId: string; queueIds: string[] }>;
  frequentlyPlayed: Track[];
  genreMixes: LocalHomeShelf[];
  similarToRecent: LocalHomeShelf | null;
} {
  const musicTracks = tracks.filter((t) => !t.isPodcast);
  const artistBuckets = new Map<
    string,
    { artist: string; tracks: Track[]; playCount: number; artworkUrl: string }
  >();

  for (const t of musicTracks) {
    const primary = (t.artist || '').split(/,|&|feat\.?/i)[0].trim();
    if (!primary || primary === 'Unknown Artist') continue;
    const key = primary.toLowerCase();
    const cur = artistBuckets.get(key) || {
      artist: primary,
      tracks: [],
      playCount: 0,
      artworkUrl: t.artworkUrl || '',
    };
    cur.tracks.push(t);
    cur.playCount += (t.playCount || 0) + (t.liked ? 3 : 0);
    if (!cur.artworkUrl && t.artworkUrl) cur.artworkUrl = t.artworkUrl;
    artistBuckets.set(key, cur);
  }

  const favouriteArtists = [...artistBuckets.values()]
    .filter((b) => b.tracks.length >= 2 || b.playCount >= 2)
    .sort((a, b) => b.playCount - a.playCount || b.tracks.length - a.tracks.length)
    .slice(0, 8)
    .map((b) => ({
      artist: b.artist,
      trackCount: b.tracks.length,
      playCount: b.playCount,
      artworkUrl: b.artworkUrl,
      sampleTrackId: b.tracks[0].id,
      queueIds: b.tracks.map((x) => x.id),
    }));

  const frequentlyPlayed = [...musicTracks]
    .filter((t) => (t.playCount || 0) > 0)
    .sort((a, b) => (b.playCount || 0) - (a.playCount || 0))
    .slice(0, 12);

  const byGenre = new Map<string, { label: string; tracks: Track[] }>();
  for (const t of musicTracks) {
    const g = (t.genre || '').trim();
    if (!g || GENERIC_GENRES.has(g.toLowerCase())) continue;
    const k = g.toLowerCase();
    const cur = byGenre.get(k) || { label: g, tracks: [] };
    cur.tracks.push(t);
    byGenre.set(k, cur);
  }
  const genreMixes: LocalHomeShelf[] = [...byGenre.values()]
    .filter((g) => g.tracks.length >= 3)
    .sort((a, b) => b.tracks.length - a.tracks.length)
    .slice(0, 4)
    .map((g) => ({
      id: `genre-mix-${g.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title: `${g.label} Mix`,
      subtitle: `${g.tracks.length} tracks from your library`,
      items: g.tracks.slice(0, 12),
    }));

  const latestPlayed = [...musicTracks]
    .filter((t) => t.lastPlayedAt)
    .sort((a, b) => String(b.lastPlayedAt || '').localeCompare(String(a.lastPlayedAt || '')))[0];

  let similarToRecent: LocalHomeShelf | null = null;
  if (latestPlayed) {
    const targetGenre = (latestPlayed.genre || '').toLowerCase();
    const targetArtist = (latestPlayed.artist || '').split(/,|&/)[0].trim().toLowerCase();
    const candidates = musicTracks
      .filter((t) => t.id !== latestPlayed.id)
      .map((t) => {
        let score = 0;
        if (targetGenre && !GENERIC_GENRES.has(targetGenre) && (t.genre || '').toLowerCase() === targetGenre) {
          score += 3;
        }
        if (targetArtist && (t.artist || '').toLowerCase().includes(targetArtist)) {
          score += 2;
        }
        if (latestPlayed.year && t.year && Math.abs(latestPlayed.year - t.year) <= 5) {
          score += 1;
        }
        return { track: t, score };
      })
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score || (b.track.playCount || 0) - (a.track.playCount || 0))
      .slice(0, 10)
      .map((c) => c.track);

    if (candidates.length >= 2) {
      similarToRecent = {
        id: 'similar-recent',
        title: `More Like ${latestPlayed.title}`,
        subtitle: `Inspired by ${latestPlayed.artist}`,
        items: candidates,
      };
    }
  }

  return {
    favouriteArtists,
    frequentlyPlayed,
    genreMixes,
    similarToRecent,
  };
}
