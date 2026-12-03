import { scoreTitleArtistMatch } from './spotdlLogic';
import type { RecordingVersionKind } from './types';

export interface RecordingIdentity {
  title: string;
  artist: string;
  primaryArtists?: string[];
  featuredArtists?: string[];
  album?: string;
  durationSec?: number;
  isrc?: string;
  videoId?: string;
  spotifyId?: string;
  albumId?: string;
  recordingId?: string;
  officialSource?: boolean;
  mediaType?: 'audio' | 'video';
}

export interface RecordingCandidate extends RecordingIdentity {
  id: string;
  provider: string;
  channelName?: string;
}

export interface RankedRecordingCandidate<T extends RecordingCandidate = RecordingCandidate> {
  candidate: T;
  versionKind: RecordingVersionKind;
  isStudioOriginal: boolean;
  isAlternateVersion: boolean;
  score: number;
  confidence: 'high' | 'medium' | 'low';
  reasons: string[];
}

const VERSION_RULES: Array<{ kind: RecordingVersionKind; pattern: RegExp; keyword: RegExp }> = [
  { kind: 'nightcore', pattern: /\bnightcore\b/i, keyword: /\bnightcore\b/i },
  { kind: 'slowed', pattern: /\b(?:slowed|reverb|slow\s*\+\s*reverb)\b/i, keyword: /\bslowed\b/i },
  { kind: 'sped-up', pattern: /\b(?:sped\s*up|speed\s*up|chipmunk)\b/i, keyword: /\bsped\s*up\b/i },
  { kind: 'karaoke', pattern: /\b(?:karaoke|backing\s*track)\b/i, keyword: /\bkaraoke\b/i },
  { kind: 'instrumental', pattern: /\b(?:instrumental|type\s*beat|piano\s*version|guitar\s*version)\b/i, keyword: /\binstrumental\b/i },
  { kind: 'mashup', pattern: /\b(?:mashup|medley|megamix)\b/i, keyword: /\b(?:mashup|medley)\b/i },
  { kind: 'cover', pattern: /\b(?:cover|tribute|parody|lullaby|8\s*bit|music\s*box)\b/i, keyword: /\b(?:cover|tribute)\b/i },
  { kind: 'remix', pattern: /\b(?:remix|bootleg|rework|dj\s*mix|club\s*mix|dub\s*mix|hardstyle|phonk|bass\s*boosted|8d\s*audio)\b/i, keyword: /\b(?:remix|dub|rework)\b/i },
  { kind: 'acoustic', pattern: /\b(?:acoustic|unplugged)\b/i, keyword: /\b(?:acoustic|unplugged)\b/i },
  { kind: 'live', pattern: /\b(?:live\s+(?:at|in|from|on|session|performance|version)|\(\s*live\s*\)|\[\s*live\s*\]|-\s*live\b)\b/i, keyword: /\blive\b/i },
  { kind: 'extended', pattern: /\b(?:extended\s*(?:mix|version|edit)|1\s*hour|10\s*hours|loop)\b/i, keyword: /\bextended\b/i },
  { kind: 'remaster', pattern: /\b(?:remaster(?:ed)?(?:\s*\d{4})?)\b/i, keyword: /\bremaster/i },
];

const OFFICIAL_CHANNEL_RE = /(?:\s-\sTopic$|vevo$|official$)/i;
const OFFICIAL_VIDEO_RE = /\b(?:official\s*(?:music\s*)?video|music\s*video)\b/i;

/**
 * Token-aware version classifier.
 * Avoids false positives when a version word is literally part of the requested song title
 * (e.g. "Live Forever" by Oasis or "Remix to Ignition" by R. Kelly).
 */
export function classifyRecordingVersion(
  candidateTitle: string,
  candidateArtistOrChannel = '',
  requestedTitle = ''
): RecordingVersionKind {
  const cand = candidateTitle.trim();
  const req = requestedTitle.trim();

  // Inspect parenthetical/bracketed/dash suffixes first, then standalone descriptors
  const suffixSegments = [
    ...(cand.match(/[\(\[][^)\]]+[\)\]]/g) || []),
    ...(cand.match(/\s[-–—]\s.+$/g) || []),
  ];
  const suffixText = suffixSegments.join(' ');

  const reqSuffixSegments = [
    ...(req.match(/[\(\[][^)\]]+[\)\]]/g) || []),
    ...(req.match(/\s[-–—]\s.+$/g) || []),
  ];
  const reqSuffixText = reqSuffixSegments.join(' ');

  for (const rule of VERSION_RULES) {
    // Check explicit suffix tags first (highest precision).
    // Even if base title is "Live Forever", "(Live at Maine Road)" is unambiguously a live recording.
    if (suffixText && rule.pattern.test(suffixText)) {
      return rule.kind;
    }

    // If the user's base title literally includes this word (e.g. "Live Forever") and candidate has no suffix tag, skip
    const requestedHasInBase = req.length > 0 && rule.keyword.test(req) && !rule.pattern.test(reqSuffixText);
    if (requestedHasInBase) continue;

    // For unambiguous modifiers (remix, nightcore, karaoke, slowed, sped-up, mashup, cover, instrumental), check full title + artist
    if (rule.kind !== 'live' && rule.kind !== 'extended' && rule.kind !== 'remaster') {
      if (
        rule.pattern.test(cand) ||
        (rule.kind === 'cover' && /\b(?:tribute|karaoke|covers?)\b/i.test(candidateArtistOrChannel))
      ) {
        return rule.kind;
      }
    } else if (rule.pattern.test(cand)) {
      // 'live' only matches explicit live-performance phrasing, never "Live Forever" or "Stayin' Alive"
      return rule.kind;
    }
  }

  if (OFFICIAL_VIDEO_RE.test(cand)) {
    return 'official-video';
  }

  return 'studio';
}

export function isStudioCompatibleVersion(kind: RecordingVersionKind): boolean {
  return kind === 'studio' || kind === 'remaster' || kind === 'official-video';
}

export function rankRecordingCandidates<T extends RecordingCandidate>(
  target: RecordingIdentity,
  candidates: T[],
  options?: { preferOriginalStudio?: boolean; includeAlternateVersions?: boolean }
): {
  ranked: Array<RankedRecordingCandidate<T>>;
  bestMatch: RankedRecordingCandidate<T> | null;
  needsDisambiguation: boolean;
} {
  const preferOriginalStudio = options?.preferOriginalStudio !== false;
  const includeAlternateVersions = options?.includeAlternateVersions !== false;
  const normTargetIsrc = (target.isrc || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const requestedVersionKind = classifyRecordingVersion(target.title, '', '');

  const scored: Array<RankedRecordingCandidate<T>> = [];

  for (const cand of candidates) {
    const reasons: string[] = [];
    const versionKind = classifyRecordingVersion(cand.title, cand.channelName || cand.artist, target.title);
    const isStudioOriginal = isStudioCompatibleVersion(versionKind);
    const isAlternateVersion = !isStudioOriginal;

    if (!includeAlternateVersions && isAlternateVersion && requestedVersionKind === 'studio') {
      continue;
    }

    let score = scoreTitleArtistMatch(
      target.title,
      target.artist,
      cand.title,
      cand.artist,
      target.durationSec,
      cand.durationSec
    );

    // Exact ISRC or recording/video ID match
    const candIsrc = (cand.isrc || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (normTargetIsrc.length === 12 && candIsrc === normTargetIsrc) {
      score += 80;
      reasons.push('Exact ISRC match');
    } else if (target.recordingId && cand.recordingId && target.recordingId === cand.recordingId) {
      score += 70;
      reasons.push('Exact recording ID');
    } else if (target.videoId && cand.videoId && target.videoId === cand.videoId) {
      score += 35;
      reasons.push('Matched source video ID');
    }

    // Official source bonus
    if (cand.officialSource || OFFICIAL_CHANNEL_RE.test(cand.channelName || cand.artist)) {
      score += 12;
      reasons.push('Official artist or topic source');
    }

    // Album match bonus
    if (
      target.album &&
      cand.album &&
      target.album.trim().toLowerCase() === cand.album.trim().toLowerCase()
    ) {
      score += 10;
      reasons.push('Album match');
    }

    // Version preference weighting
    if (requestedVersionKind !== 'studio') {
      // User explicitly asked for an alternate version (e.g. Acoustic, Remix, Live)
      if (versionKind === requestedVersionKind) {
        score += 34;
        reasons.push(`Matches requested version (${versionKind})`);
      } else {
        score -= 22;
      }
    } else if (preferOriginalStudio) {
      if (versionKind === 'studio') {
        score += 18;
        reasons.push('Original studio recording');
      } else if (versionKind === 'remaster') {
        score += 10;
        reasons.push('Official remaster');
      } else if (versionKind === 'official-video') {
        score += 6;
        reasons.push('Official music video');
      } else {
        score -= 55;
        reasons.push(`Alternate version (${versionKind})`);
      }
    }

    const confidence: 'high' | 'medium' | 'low' =
      score >= 92 ? 'high' : score >= 68 ? 'medium' : 'low';

    scored.push({
      candidate: cand,
      versionKind,
      isStudioOriginal,
      isAlternateVersion,
      score: Math.max(0, Math.round(score)),
      confidence,
      reasons,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0] || null;
  const second = scored[1] || null;
  const needsDisambiguation =
    !top ||
    top.confidence === 'low' ||
    (top.confidence === 'medium' && second !== null && top.score - second.score <= 6);

  return {
    ranked: scored,
    bestMatch: top && top.score >= 62 ? top : null,
    needsDisambiguation,
  };
}
