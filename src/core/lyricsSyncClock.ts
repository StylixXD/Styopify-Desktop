export interface PlaybackClockAnchor {
  audioSec: number;
  anchorMs: number;
  playbackRate: number;
  isPlaying: boolean;
  durationSec?: number;
}

/**
 * Computes continuous high-precision playback position at 60 FPS between discrete HTML5
 * `timeupdate` / IPC ticks so word-level karaoke & line transitions stay tightly in sync.
 */
export function extrapolatePlaybackTime(
  anchor: PlaybackClockAnchor,
  nowMs: number
): number {
  const base = Number.isFinite(anchor.audioSec) ? Math.max(0, anchor.audioSec) : 0;
  if (!anchor.isPlaying) return base;
  const elapsedSec = Math.max(0, (nowMs - anchor.anchorMs) / 1000);
  // Clamp runaway extrapolation if a tab or IPC stream stalls for > 1.5s without a heartbeat
  const boundedElapsedSec = Math.min(elapsedSec, 1.5);
  const rate = Number.isFinite(anchor.playbackRate) && anchor.playbackRate > 0 ? anchor.playbackRate : 1;
  const extrapolated = base + boundedElapsedSec * rate;
  if (anchor.durationSec && anchor.durationSec > 0) {
    return Math.min(anchor.durationSec, extrapolated);
  }
  return extrapolated;
}

/**
 * Returns normalized 0..1 progress of an individual syllable/word span for smooth CSS sweeps.
 */
export function computeWordFillProgress(
  currentTimeSec: number,
  wordStartSec: number,
  wordEndSec: number | undefined,
  nextWordStartSec: number | undefined,
  lineEndSec: number | undefined
): number {
  if (currentTimeSec < wordStartSec) return 0;
  const effectiveEnd =
    wordEndSec && wordEndSec > wordStartSec + 0.04
      ? wordEndSec
      : nextWordStartSec && nextWordStartSec > wordStartSec + 0.04
        ? nextWordStartSec
        : lineEndSec && lineEndSec > wordStartSec + 0.04
          ? lineEndSec
          : wordStartSec + 0.42;
  const span = Math.max(0.06, effectiveEnd - wordStartSec);
  return Math.max(0, Math.min(1, (currentTimeSec - wordStartSec) / span));
}
