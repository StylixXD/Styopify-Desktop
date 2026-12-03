import type { AppSettings } from './types';

export interface SettingsTransport {
  savePatch: (patch: Partial<AppSettings>) => Promise<AppSettings>;
}

/**
 * Authoritative, race-free settings persistence controller.
 *
 * Prevents the settings-reset bug by:
 * 1. Maintaining a single merged in-memory snapshot immediately on every user edit.
 * 2. Coalescing rapid edits (e.g. slider drags or rapid toggle flips) into a queued patch.
 * 3. Executing backend PATCH requests strictly sequentially (never concurrently).
 * 4. Guarding state reconciliation with a monotonic revision counter so an older HTTP
 *    response can NEVER overwrite newer local edits made while the request was in flight.
 */
export class SettingsPersistenceController {
  private current: AppSettings;
  private revision = 0;
  private queuedPatch: Partial<AppSettings> = {};
  private inFlight = false;
  private waitResolvers: Array<() => void> = [];
  private listeners = new Set<(next: AppSettings) => void>();
  private errorListeners = new Set<(err: Error) => void>();
  private transport: SettingsTransport;

  constructor(initial: AppSettings, transport: SettingsTransport) {
    this.current = { ...initial };
    this.transport = transport;
  }

  getSnapshot(): AppSettings {
    return this.current;
  }

  getRevision(): number {
    return this.revision;
  }

  hasPendingWrites(): boolean {
    return this.inFlight || Object.keys(this.queuedPatch).length > 0;
  }

  subscribe(listener: (next: AppSettings) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onError(listener: (err: Error) => void): () => void {
    this.errorListeners.add(listener);
    return () => {
      this.errorListeners.delete(listener);
    };
  }

  /**
   * Hydrates from authoritative SQLite storage on startup or after backup restore.
   * Preserves any edits that happened concurrently after hydration began.
   */
  hydrateFromServer(serverSettings: AppSettings, forceOverwrite = false): AppSettings {
    if (forceOverwrite) {
      this.queuedPatch = {};
      this.revision += 1;
      this.current = { ...serverSettings };
    } else if (this.hasPendingWrites()) {
      // Preserve in-flight local edits on top of freshly hydrated server settings
      this.current = { ...serverSettings, ...this.queuedPatch };
    } else {
      this.current = { ...serverSettings };
    }
    this.emit();
    return this.current;
  }

  /**
   * Applies a partial settings update optimistically and queues a serialized
   * backend persistence write. Resolves once the queued write cycle completes.
   */
  applyPatch(patch: Partial<AppSettings>): Promise<AppSettings> {
    const cleanPatch: Partial<AppSettings> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) {
        (cleanPatch as Record<string, unknown>)[key] = value;
      }
    }
    if (Object.keys(cleanPatch).length === 0) {
      return Promise.resolve(this.current);
    }

    this.revision += 1;
    this.current = { ...this.current, ...cleanPatch };
    this.queuedPatch = { ...this.queuedPatch, ...cleanPatch };
    this.emit();

    return new Promise<AppSettings>((resolve) => {
      this.waitResolvers.push(() => resolve(this.current));
      if (!this.inFlight) {
        void this.flushLoop();
      }
    });
  }

  async flush(): Promise<AppSettings> {
    if (!this.hasPendingWrites()) return this.current;
    return new Promise<AppSettings>((resolve) => {
      this.waitResolvers.push(() => resolve(this.current));
      if (!this.inFlight) {
        void this.flushLoop();
      }
    });
  }

  private emit() {
    const snap = this.current;
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private emitError(err: Error) {
    for (const listener of this.errorListeners) {
      listener(err);
    }
  }

  private async flushLoop(): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      while (Object.keys(this.queuedPatch).length > 0) {
        const batch = this.queuedPatch;
        const sentRevision = this.revision;
        this.queuedPatch = {};

        let saved: AppSettings | null = null;
        let lastErr: Error | null = null;

        // Retry once on transient network hiccup before surfacing error
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            saved = await this.transport.savePatch(batch);
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err instanceof Error ? err : new Error(String(err));
          }
        }

        if (saved) {
          // Only replace full state if no newer edits arrived while this batch was in flight.
          // If newer edits arrived, merge them ON TOP of the authoritative server snapshot!
          if (this.revision === sentRevision) {
            this.current = { ...saved };
          } else {
            this.current = { ...saved, ...this.queuedPatch };
          }
          this.emit();
        } else if (lastErr) {
          this.emitError(lastErr);
        }
      }
    } finally {
      this.inFlight = false;
      const resolvers = this.waitResolvers;
      this.waitResolvers = [];
      for (const resolve of resolvers) {
        resolve();
      }
      // If a write arrived right as we finished, kick off another pass
      if (Object.keys(this.queuedPatch).length > 0) {
        void this.flushLoop();
      }
    }
  }
}
