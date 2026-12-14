import type { PlaybackTransitionReason } from './types';

export interface TransitionDecision {
  shouldTouchAudio: boolean;
  targetPositionSec: number;
  forceResetToZero: boolean;
  preservePosition: boolean;
  allowCrossfade: boolean;
}

/**
 * Defines explicit, deterministic playback position behavior for every transition reason.
 * Prevents unexpected song restarts when metadata/lyrics/artwork/styles change or streams refresh.
 */
export function resolvePlaybackTransition(
  reason: PlaybackTransitionReason,
  context: {
    currentPositionSec: number;
    savedPositionSec?: number;
    requestedStartSec?: number;
  }
): TransitionDecision {
  const safeCurrent = Math.max(0, Number.isFinite(context.currentPositionSec) ? context.currentPositionSec : 0);
  const safeSaved = Math.max(0, Number.isFinite(context.savedPositionSec ?? 0) ? (context.savedPositionSec ?? 0) : 0);
  const safeRequested = Math.max(
    0,
    Number.isFinite(context.requestedStartSec ?? 0) ? (context.requestedStartSec ?? 0) : 0
  );

  switch (reason) {
    case 'metadata-update':
    case 'lyrics-update':
    case 'artwork-update':
    case 'style-change':
      // Non-playback UI/data updates MUST NEVER restart or reload audio
      return {
        shouldTouchAudio: false,
        targetPositionSec: safeCurrent,
        forceResetToZero: false,
        preservePosition: true,
        allowCrossfade: false,
      };

    case 'select-new':
      return {
        shouldTouchAudio: true,
        targetPositionSec: safeRequested,
        forceResetToZero: safeRequested === 0,
        preservePosition: false,
        allowCrossfade: true,
      };

    case 'reselect-current':
    case 'restart':
      return {
        shouldTouchAudio: true,
        targetPositionSec: 0,
        forceResetToZero: true,
        preservePosition: false,
        allowCrossfade: false,
      };

    case 'resume':
      return {
        shouldTouchAudio: true,
        targetPositionSec: safeCurrent,
        forceResetToZero: false,
        preservePosition: true,
        allowCrossfade: false,
      };

    case 'restore':
      return {
        shouldTouchAudio: true,
        targetPositionSec: safeSaved,
        forceResetToZero: false,
        preservePosition: true,
        allowCrossfade: false,
      };

    case 'stream-refresh':
    case 'retry':
      return {
        shouldTouchAudio: true,
        targetPositionSec: safeCurrent > 0 ? safeCurrent : safeSaved,
        forceResetToZero: false,
        preservePosition: true,
        allowCrossfade: false,
      };

    case 'crossfade':
    case 'auto-advance':
    case 'media-control':
      return {
        shouldTouchAudio: true,
        targetPositionSec: safeRequested,
        forceResetToZero: safeRequested === 0,
        preservePosition: false,
        allowCrossfade: true,
      };
  }
}

/**
 * Monotonic generation guard rejecting stale asynchronous stream resolutions or audio loads
 * whenever the user switches tracks before an older network call completes.
 */
export class PlaybackGenerationGuard {
  private seq = 0;

  next(): number {
    this.seq += 1;
    return this.seq;
  }

  isCurrent(token: number): boolean {
    return token === this.seq;
  }

  current(): number {
    return this.seq;
  }
}

/**
 * Coordinates end-of-track transitions so a pre-end crossfade trigger and the natural HTMLAudioElement
 * 'ended' event never double-advance the playback queue.
 */
export class AutoAdvanceCoordinator {
  private handledTrackKey: string | null = null;

  beginTrack(trackId: string, generation: number): void {
    void trackId;
    void generation;
    this.handledTrackKey = null;
  }

  tryClaimAdvance(trackId: string | null, generation: number): boolean {
    if (!trackId) return false;
    const key = `${generation}:${trackId}`;
    if (this.handledTrackKey === key) return false;
    this.handledTrackKey = key;
    return true;
  }

  hasClaimed(trackId: string | null, generation: number): boolean {
    if (!trackId) return false;
    return this.handledTrackKey === `${generation}:${trackId}`;
  }

  reset(): void {
    this.handledTrackKey = null;
  }
}
