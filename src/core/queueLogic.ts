import type { RepeatMode } from './types';

export function addToQueue(queue: string[], trackId: string): string[] {
  return [...queue, trackId];
}

export function playNextInQueue(queue: string[], currentTrackId: string | null, trackId: string): string[] {
  const filtered = queue.filter((id) => id !== trackId);
  if (!currentTrackId) {
    return [trackId, ...filtered];
  }
  const idx = filtered.indexOf(currentTrackId);
  if (idx === -1) {
    return [trackId, ...filtered];
  }
  const next = [...filtered];
  next.splice(idx + 1, 0, trackId);
  return next;
}

export function removeFromQueue(queue: string[], index: number): string[] {
  if (index < 0 || index >= queue.length) return queue;
  return queue.filter((_, i) => i !== index);
}

export function reorderQueue(queue: string[], fromIndex: number, toIndex: number): string[] {
  if (
    fromIndex < 0 ||
    fromIndex >= queue.length ||
    toIndex < 0 ||
    toIndex >= queue.length ||
    fromIndex === toIndex
  ) {
    return queue;
  }
  const next = [...queue];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function shuffleQueuePreservingCurrent(
  queue: string[],
  currentTrackId: string | null,
  rng: () => number = Math.random
): string[] {
  if (queue.length <= 1) return [...queue];
  const rest = currentTrackId ? queue.filter((id) => id !== currentTrackId) : [...queue];
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return currentTrackId && queue.includes(currentTrackId) ? [currentTrackId, ...rest] : rest;
}

export function getNextTrackId(
  queue: string[],
  currentTrackId: string | null,
  repeatMode: RepeatMode,
  manualSkip: boolean = false
): string | null {
  if (queue.length === 0) return null;
  if (!currentTrackId) return queue[0];

  if (repeatMode === 'one' && !manualSkip) {
    return currentTrackId;
  }

  const idx = queue.indexOf(currentTrackId);
  if (idx === -1) return queue[0];

  if (idx + 1 < queue.length) {
    return queue[idx + 1];
  }

  if (repeatMode === 'all' || (repeatMode === 'one' && manualSkip)) {
    return queue[0];
  }

  return null;
}

/**
 * Peeks the next upcoming track ID for preloading without mutating the persistent shuffle bag.
 */
export function peekNextQueueTrackId(params: {
  queue: string[];
  currentTrackId: string | null;
  repeatMode: RepeatMode;
  shuffle: boolean;
  shuffleRemainingIds: string[];
}): string | null {
  const { queue, currentTrackId, repeatMode, shuffle, shuffleRemainingIds } = params;
  if (queue.length === 0 || !currentTrackId) return null;
  if (repeatMode === 'one') return currentTrackId;
  if (shuffle && queue.length > 1 && shuffleRemainingIds.length > 0) {
    const scope = new Set(queue);
    const nextInBag = shuffleRemainingIds.find((id) => scope.has(id) && id !== currentTrackId);
    if (nextInBag) return nextInBag;
  }
  return getNextTrackId(queue, currentTrackId, repeatMode, false);
}

export function getPreviousTrackId(
  queue: string[],
  currentTrackId: string | null,
  currentPositionSec: number,
  repeatMode: RepeatMode
): { trackId: string | null; restartCurrent: boolean } {
  if (queue.length === 0) return { trackId: null, restartCurrent: false };
  if (!currentTrackId) return { trackId: queue[0], restartCurrent: false };

  if (currentPositionSec > 3.5) {
    return { trackId: currentTrackId, restartCurrent: true };
  }

  const idx = queue.indexOf(currentTrackId);
  if (idx <= 0) {
    if (repeatMode === 'all') {
      return { trackId: queue[queue.length - 1], restartCurrent: false };
    }
    return { trackId: currentTrackId, restartCurrent: true };
  }

  return { trackId: queue[idx - 1], restartCurrent: false };
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
