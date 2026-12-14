import type { OnlineTrackItem, StreamBitrateOption } from './types';

export interface PrefetchTarget {
  id: string;
  provider: OnlineTrackItem['provider'];
  title?: string;
  artist?: string;
  durationSec?: number;
  videoId?: string;
  encryptedMediaUrl?: string;
  bitrate?: StreamBitrateOption;
}

const PREFETCH_TTL_MS = 12 * 60 * 1000;
const MAX_CACHE_ENTRIES = 140;
const MAX_CONCURRENT = 2;

export function buildPrefetchKey(target: Pick<PrefetchTarget, 'id' | 'videoId' | 'title' | 'artist'>): string {
  return [
    target.videoId || '',
    (target.title || '').trim().toLowerCase(),
    (target.artist || '').trim().toLowerCase(),
    target.id || '',
  ].join('|');
}

export class StreamPrefetchController {
  private readonly doneAt = new Map<string, number>();
  private readonly inflight = new Set<string>();
  private readonly hoverTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private activeCount = 0;

  shouldPrefetch(target: PrefetchTarget, now = Date.now()): boolean {
    if (!target.videoId && !target.encryptedMediaUrl && !target.title) return false;
    const key = buildPrefetchKey(target);
    if (this.inflight.has(key)) return false;
    const ts = this.doneAt.get(key);
    if (ts !== undefined && now - ts < PREFETCH_TTL_MS) return false;
    if (this.activeCount >= MAX_CONCURRENT) return false;
    return true;
  }

  private markCached(key: string, now = Date.now()) {
    if (this.doneAt.size >= MAX_CACHE_ENTRIES) {
      const oldest = this.doneAt.keys().next().value;
      if (oldest) this.doneAt.delete(oldest);
    }
    this.doneAt.delete(key);
    this.doneAt.set(key, now);
  }

  trigger(
    target: PrefetchTarget,
    fetcher: (payload: PrefetchTarget) => Promise<{ ok?: boolean }>
  ): void {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (!this.shouldPrefetch(target)) return;
    const key = buildPrefetchKey(target);
    this.inflight.add(key);
    this.activeCount += 1;
    void fetcher(target)
      .then(() => {
        this.markCached(key);
      })
      .catch(() => {
        // Ignore transient prefetch errors; next real click or hover will retry
      })
      .finally(() => {
        this.inflight.delete(key);
        this.activeCount = Math.max(0, this.activeCount - 1);
      });
  }

  scheduleHover(
    target: PrefetchTarget,
    fetcher: (payload: PrefetchTarget) => Promise<{ ok?: boolean }>,
    delayMs = 130
  ): void {
    const key = buildPrefetchKey(target);
    this.cancelHover(target);
    if (!this.shouldPrefetch(target)) return;
    const t = setTimeout(() => {
      this.hoverTimers.delete(key);
      this.trigger(target, fetcher);
    }, delayMs);
    this.hoverTimers.set(key, t);
  }

  cancelHover(target: Pick<PrefetchTarget, 'id' | 'videoId' | 'title' | 'artist'>): void {
    const key = buildPrefetchKey(target);
    const timer = this.hoverTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.hoverTimers.delete(key);
    }
  }

  clear(): void {
    for (const timer of this.hoverTimers.values()) {
      clearTimeout(timer);
    }
    this.hoverTimers.clear();
    this.inflight.clear();
    this.doneAt.clear();
    this.activeCount = 0;
  }
}

export const streamPrefetcher = new StreamPrefetchController();
