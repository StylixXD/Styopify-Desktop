import type { Track } from './types';
import { describeTrackAudio } from './trackMeta';

export interface GroupedAlbum {
  key: string;
  name: string;
  artist: string;
  artworkUrl: string;
  accent: string;
  count: number;
  tracks: Track[];
}

export interface GroupedArtist {
  key: string;
  name: string;
  artworkUrl: string;
  accent: string;
  count: number;
  albums: Set<string>;
  tracks: Track[];
}

export function extractArtistTokens(rawArtist: string | null | undefined): string[] {
  const cleaned = (rawArtist || '').trim();
  if (!cleaned) return ['Unknown Artist'];
  const tokens = cleaned
    .split(/,|;|\b(?:feat|ft|featuring)\b\.?|\//i)
    .map((part) => part.replace(/^[\s.,-]+|[\s,-]+$/g, '').replace(/\s+/g, ' ').trim())
    .filter((part) => part.length > 0);
  if (tokens.length === 0) return [cleaned];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const token of tokens) {
    const k = token.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(token);
    }
  }
  return unique;
}

export function groupTracksByAlbum(tracks: Track[]): GroupedAlbum[] {
  const map = new Map<string, GroupedAlbum>();
  for (const t of tracks) {
    const display = (t.album || '').trim() || 'Single';
    const key = display.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      existing.tracks.push(t);
      if (!existing.artworkUrl && t.artworkUrl) {
        existing.artworkUrl = t.artworkUrl;
      }
    } else {
      map.set(key, {
        key,
        name: display,
        artist: (t.artist || '').trim() || 'Unknown Artist',
        artworkUrl: t.artworkUrl,
        accent: t.accentColor,
        count: 1,
        tracks: [t],
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function groupTracksByArtist(tracks: Track[]): GroupedArtist[] {
  const map = new Map<string, GroupedArtist>();
  for (const t of tracks) {
    const albumName = (t.album || '').trim() || 'Single';
    const tokens = extractArtistTokens(t.artist);
    for (const token of tokens) {
      const key = token.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        existing.albums.add(albumName);
        existing.tracks.push(t);
        if (!existing.artworkUrl && t.artworkUrl) {
          existing.artworkUrl = t.artworkUrl;
        }
      } else {
        map.set(key, {
          key,
          name: token,
          artworkUrl: t.artworkUrl,
          accent: t.accentColor,
          count: 1,
          albums: new Set([albumName]),
          tracks: [t],
        });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function formatTrackTechSummary(track: Track): string {
  return describeTrackAudio(track) || 'Audio';
}
