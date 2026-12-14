export type ListeningEventStatus = 'started' | 'meaningful' | 'completed' | 'skipped';

export interface ListeningFlushPayload {
  sessionId: string;
  trackId: string;
  eventId: number | null;
  listenedSec: number;
  expectedDurationSec: number;
  status: ListeningEventStatus;
  completed: boolean;
  estimated: boolean;
  isNewRecord: boolean;
  startedAtIso: string;
  metadata?: Record<string, unknown>;
}

export interface ListeningTrackerState {
  sessionId: string;
  trackId: string;
  eventId: number | null;
  expectedDurationSec: number;
  listenedSec: number;
  lastObservedPosSec: number | null;
  startedAtIso: string;
  recorded: boolean;
  completedRecorded: boolean;
  lastFlushedSec: number;
  lastFlushedStatus: ListeningEventStatus | null;
  lastFlushAtMs: number;
  metadata?: Record<string, unknown>;
}

const SESSION_GAP_MS = 20 * 60 * 1000;

export function createPlaySessionId(nowMs = Date.now(), lastActivityMs = 0, prevSessionId = ''): string {
  if (prevSessionId && lastActivityMs > 0 && nowMs - lastActivityMs <= SESSION_GAP_MS) {
    return prevSessionId;
  }
  const rand = Math.random().toString(36).slice(2, 8);
  return `sess_${nowMs.toString(36)}_${rand}`;
}

export function computeThresholds(expectedDurationSec: number): {
  startSec: number;
  meaningfulSec: number;
  completeSec: number;
} {
  const dur = Number.isFinite(expectedDurationSec) && expectedDurationSec > 0 ? expectedDurationSec : 0;
  const startSec = 4;
  const meaningfulSec = dur > 0 ? Math.min(30, Math.max(8, Math.round(dur * 0.35))) : 15;
  const completeSec = dur > 0 ? Math.max(15, Math.floor(dur * 0.78)) : 0;
  return { startSec, meaningfulSec, completeSec };
}

export class ListeningSessionTracker {
  private current: ListeningTrackerState | null = null;
  private activeSessionId = '';
  private lastActivityMs = 0;

  getState(): ListeningTrackerState | null {
    return this.current ? { ...this.current } : null;
  }

  getActiveSessionId(): string {
    return this.activeSessionId;
  }

  beginTrack(
    trackId: string,
    expectedDurationSec: number,
    initialPosSec = 0,
    nowMs = Date.now(),
    metadata?: Record<string, unknown>
  ): void {
    this.activeSessionId = createPlaySessionId(nowMs, this.lastActivityMs, this.activeSessionId);
    this.lastActivityMs = nowMs;
    this.current = {
      sessionId: this.activeSessionId,
      trackId,
      eventId: null,
      expectedDurationSec: Math.max(0, Math.round(expectedDurationSec || 0)),
      listenedSec: 0,
      lastObservedPosSec: Math.max(0, initialPosSec || 0),
      startedAtIso: new Date(nowMs).toISOString(),
      recorded: false,
      completedRecorded: false,
      lastFlushedSec: 0,
      lastFlushedStatus: null,
      lastFlushAtMs: 0,
      metadata,
    };
  }

  setEventId(trackId: string, eventId: number): void {
    if (this.current && this.current.trackId === trackId) {
      this.current.eventId = eventId;
    }
  }

  onPause(trackId: string, currentPosSec: number, nowMs = Date.now()): ListeningFlushPayload | null {
    if (!this.current || this.current.trackId !== trackId) return null;
    this.current.lastObservedPosSec = Math.max(0, currentPosSec);
    this.lastActivityMs = nowMs;
    return this.buildFlushIfChanged(false, nowMs);
  }

  onSeek(trackId: string, newPosSec: number): void {
    if (!this.current || this.current.trackId !== trackId) return;
    // Reset baseline without adding jumped interval to listenedSec
    this.current.lastObservedPosSec = Math.max(0, newPosSec);
  }

  tick(
    trackId: string,
    currentPosSec: number,
    expectedDurationSec: number,
    isPlaying: boolean,
    nowMs = Date.now(),
    metadata?: Record<string, unknown>
  ): ListeningFlushPayload | null {
    if (!this.current || this.current.trackId !== trackId) {
      if (!isPlaying) return null;
      this.beginTrack(trackId, expectedDurationSec, currentPosSec, nowMs, metadata);
      return null;
    }
    if (expectedDurationSec > 0 && this.current.expectedDurationSec <= 0) {
      this.current.expectedDurationSec = Math.round(expectedDurationSec);
    }
    if (!isPlaying) {
      this.current.lastObservedPosSec = Math.max(0, currentPosSec);
      return null;
    }
    this.lastActivityMs = nowMs;
    const prev = this.current.lastObservedPosSec;
    this.current.lastObservedPosSec = Math.max(0, currentPosSec);
    if (prev !== null) {
      const delta = currentPosSec - prev;
      // Ignore backwards or seek jumps > 2.6s between UI/audio timer ticks
      if (delta > 0 && delta <= 2.6) {
        this.current.listenedSec += delta;
      }
    }

    const { startSec, completeSec } = computeThresholds(this.current.expectedDurationSec);
    const shouldStartRecord = !this.current.recorded && this.current.listenedSec >= startSec;
    const reachedComplete =
      !this.current.completedRecorded &&
      completeSec > 0 &&
      this.current.listenedSec >= completeSec;
    const periodicDue =
      this.current.recorded &&
      this.current.listenedSec - this.current.lastFlushedSec >= 10 &&
      nowMs - this.current.lastFlushAtMs >= 9000;

    if (shouldStartRecord || reachedComplete || periodicDue) {
      return this.buildFlushIfChanged(reachedComplete, nowMs);
    }
    return null;
  }

  flush(reason: 'complete' | 'skip' | 'switch' | 'unload' | 'repeat-one', nowMs = Date.now()): ListeningFlushPayload | null {
    if (!this.current) return null;
    const forceComplete = reason === 'complete' || reason === 'repeat-one';
    const isSkip = reason === 'skip' || reason === 'switch';
    const payload = this.buildFlushIfChanged(forceComplete, nowMs, isSkip);
    if (reason === 'complete' || reason === 'skip' || reason === 'switch' || reason === 'repeat-one') {
      this.current = null;
    }
    return payload;
  }

  private buildFlushIfChanged(
    forceComplete: boolean,
    nowMs: number,
    isSwitchOrSkip = false
  ): ListeningFlushPayload | null {
    const cur = this.current;
    if (!cur) return null;

    const { startSec, meaningfulSec, completeSec } = computeThresholds(cur.expectedDurationSec);
    const roundedListened = Math.max(0, Math.round(cur.listenedSec));

    // Do not log sub-4s accidental blips unless marking explicit skipped play (>= 1s)
    if (!cur.recorded && roundedListened < startSec && !forceComplete) {
      return null;
    }

    const completed =
      Boolean(cur.completedRecorded) ||
      forceComplete ||
      (completeSec > 0 && roundedListened >= completeSec);

    let status: ListeningEventStatus;
    if (completed) {
      status = 'completed';
    } else if (roundedListened >= meaningfulSec) {
      status = 'meaningful';
    } else if (isSwitchOrSkip) {
      status = 'skipped';
    } else {
      status = 'started';
    }

    const effectiveSec = forceComplete && roundedListened < startSec && cur.expectedDurationSec > 0
      ? Math.min(cur.expectedDurationSec, startSec)
      : Math.max(roundedListened, 1);

    const deltaChanged = effectiveSec !== cur.lastFlushedSec || status !== cur.lastFlushedStatus;
    if (!deltaChanged && cur.recorded) return null;

    const isNewRecord = !cur.recorded;
    cur.recorded = true;
    if (completed) cur.completedRecorded = true;
    cur.lastFlushedSec = effectiveSec;
    cur.lastFlushedStatus = status;
    cur.lastFlushAtMs = nowMs;

    return {
      sessionId: cur.sessionId,
      trackId: cur.trackId,
      eventId: cur.eventId,
      listenedSec: effectiveSec,
      expectedDurationSec: cur.expectedDurationSec,
      status,
      completed,
      estimated: false,
      isNewRecord,
      startedAtIso: cur.startedAtIso,
      metadata: cur.metadata,
    };
  }
}
