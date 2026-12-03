import type { OnlineTrackItem } from './types';

const PROVIDER_NAME_REGEX =
  /\b(youtube\s*music|youtube|ytmusic|innertube|jiosaavn|saavn|spotdl|monochrome|lrclib|simpmusic|better\s*lyrics|youlyplus|kugou|paxsenix|lrcred|netease)\b/gi;

/**
 * Strips internal backend provider names from user-visible labels so the player
 * presents a clean, unified music experience.
 */
export function sanitizeDisplayLabel(input: string | undefined | null, fallback = ''): string {
  if (!input) return fallback;
  const cleaned = input
    .replace(/\([^)]*(?:youtube|jiosaavn|saavn|spotdl|monochrome|innertube|lrclib|simpmusic|ffmpeg)[^)]*\)/gi, '')
    .replace(PROVIDER_NAME_REGEX, '')
    .replace(/\s*·\s*·\s*/g, ' · ')
    .replace(/^\s*[·\-|:]+\s*|\s*[·\-|:]+\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || fallback;
}

export function cleanOnlineTrackForDisplay(item: OnlineTrackItem): OnlineTrackItem {
  const cleanAlbum = sanitizeDisplayLabel(item.album, '');
  const cleanArtist = sanitizeDisplayLabel(item.artist, 'Unknown Artist');
  const cleanQuality = sanitizeDisplayLabel(item.qualityLabel, item.streamable ? 'High Quality' : '');
  return {
    ...item,
    artist: cleanArtist,
    album: cleanAlbum,
    qualityLabel: cleanQuality,
  };
}

function normalizeDedupKey(title: string, artist: string): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, '')
      .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
      .trim();
  return `${norm(title)}::${norm(artist).split(' ').slice(0, 2).join(' ')}`;
}

/**
 * Merges and deduplicates online catalog hits from multiple adapters,
 * preferring streamable items with artwork and duration metadata.
 */
export function mergeUnifiedOnlineResults(lists: OnlineTrackItem[][], limit = 24): OnlineTrackItem[] {
  const seen = new Map<string, OnlineTrackItem>();
  const ordered: OnlineTrackItem[] = [];

  for (const list of lists) {
    for (const raw of list) {
      const cleaned = cleanOnlineTrackForDisplay(raw);
      if (!cleaned.title.trim()) continue;
      const key = `${cleaned.kind}::${normalizeDedupKey(cleaned.title, cleaned.artist)}`;
      const existing = seen.get(key);
      if (!existing) {
        seen.set(key, cleaned);
        ordered.push(cleaned);
      } else {
        // Prefer item with videoId / artwork / duration
        const existingScore =
          (existing.streamable ? 4 : 0) +
          (existing.artworkUrl ? 2 : 0) +
          (existing.durationSec > 0 ? 1 : 0) +
          (existing.videoId ? 2 : 0);
        const nextScore =
          (cleaned.streamable ? 4 : 0) +
          (cleaned.artworkUrl ? 2 : 0) +
          (cleaned.durationSec > 0 ? 1 : 0) +
          (cleaned.videoId ? 2 : 0);
        if (nextScore > existingScore) {
          const idx = ordered.indexOf(existing);
          if (idx >= 0) ordered[idx] = cleaned;
          seen.set(key, cleaned);
        }
      }
      if (ordered.length >= limit) break;
    }
    if (ordered.length >= limit) break;
  }

  return ordered;
}
