export interface LyricsCandidate {
  provider: string;
  synced: boolean;
  wordSynced: boolean;
  lyricsRaw: string;
  providerIndex: number;
}

/**
 * Strips noisy parenthetical/bracket tags (Official Video, Remaster, Radio Edit, feat.)
 * and stray double-apostrophe quotes so lyrics and stream matchers find accurate hits.
 */
export function cleanTrackTitleForLyrics(rawTitle: string): string {
  return rawTitle
    .replace(/''/g, '"')
    .replace(/["“”]/g, '')
    .replace(/\s*[\(\[][^)\]]*(?:official|video|audio|lyric|remaster|radio\s*edit|explicit|deluxe|bonus|from\s+"|feat\.?|ft\.?)[^)\]]*[\)\]]/gi, '')
    .replace(/\s+-\s+(?:remaster(?:ed)?|single|radio\s*edit).*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Ranks concurrent lyrics candidates:
 * Word-by-word synced karaoke > line-synced LRC > plain text,
 * weighted by line richness and configured priority order.
 */
export function scoreLyricsCandidate(cand: LyricsCandidate): number {
  const raw = cand.lyricsRaw.trim();
  if (!raw) return -1000;

  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let score = 0;
  if (cand.wordSynced) {
    score += 120;
  } else if (cand.synced) {
    score += 70;
  } else {
    score += 20;
  }

  if (lines.length >= 20) score += 25;
  else if (lines.length >= 10) score += 15;
  else if (lines.length < 4) score -= 40;

  // Prefer lyrics with real timestamp density when marked synced
  if (cand.synced) {
    const timedLines = lines.filter((l) => /\[\d{1,2}:\d{2}/.test(l)).length;
    if (timedLines >= 8) score += 15;
    else if (timedLines < 3) score -= 35;
  }

  // Slight tie-breaker by user preference order
  score += Math.max(0, 10 - cand.providerIndex);
  return score;
}
