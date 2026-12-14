export type RenderState = 'live' | 'frozen';

export interface RenderGovernorSnapshot {
  state: RenderState;
  hidden: boolean;
  focused: boolean;
  scrolling: boolean;
  reducedMotion: boolean;
}

type RenderListener = (snapshot: RenderGovernorSnapshot) => void;

class RenderGovernor {
  private started = false;
  private hidden = false;
  private focused = true;
  private scrolling = false;
  private reducedMotion = false;
  private scrollTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<RenderListener>();
  private cleanupFns: Array<() => void> = [];

  start(): () => void {
    if (this.started || typeof window === 'undefined' || typeof document === 'undefined') {
      return () => undefined;
    }
    this.started = true;
    this.hidden = Boolean(document.hidden);
    this.focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
    this.syncReducedMotion();
    this.applyDomAttributes();

    const onVisibility = () => {
      this.hidden = Boolean(document.hidden);
      this.applyDomAttributes();
      this.emit();
    };
    const onFocus = () => {
      this.focused = true;
      this.applyDomAttributes();
      this.emit();
    };
    const onBlur = () => {
      this.focused = false;
      this.applyDomAttributes();
      this.emit();
    };
    const onScroll = () => {
      if (!this.scrolling) {
        this.scrolling = true;
        this.applyDomAttributes();
        this.emit();
      }
      if (this.scrollTimer) clearTimeout(this.scrollTimer);
      this.scrollTimer = setTimeout(() => {
        this.scrollTimer = null;
        if (this.scrolling) {
          this.scrolling = false;
          this.applyDomAttributes();
          this.emit();
        }
      }, 140);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });

    let mql: MediaQueryList | null = null;
    const onMediaChange = () => {
      this.syncReducedMotion();
      this.applyDomAttributes();
      this.emit();
    };
    if (typeof window.matchMedia === 'function') {
      mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      mql.addEventListener?.('change', onMediaChange);
    }

    const cleanup = () => {
      this.started = false;
      if (this.scrollTimer) {
        clearTimeout(this.scrollTimer);
        this.scrollTimer = null;
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('scroll', onScroll, true);
      mql?.removeEventListener?.('change', onMediaChange);
      this.cleanupFns = [];
    };
    this.cleanupFns.push(cleanup);
    return cleanup;
  }

  stop(): void {
    for (const fn of this.cleanupFns) {
      fn();
    }
    this.cleanupFns = [];
  }

  setReducedMotion(reduced: boolean): void {
    if (this.reducedMotion === reduced) return;
    this.reducedMotion = reduced;
    this.applyDomAttributes();
    this.emit();
  }

  private syncReducedMotion(): void {
    if (typeof document === 'undefined') return;
    const osReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const classReduced =
      document.documentElement.classList.contains('performance-mode') ||
      document.documentElement.classList.contains('reduced-motion');
    this.reducedMotion = Boolean(osReduced || classReduced);
  }

  getSnapshot(): RenderGovernorSnapshot {
    const frozen = this.hidden || this.reducedMotion;
    return {
      state: frozen ? 'frozen' : 'live',
      hidden: this.hidden,
      focused: this.focused,
      scrolling: this.scrolling,
      reducedMotion: this.reducedMotion,
    };
  }

  isLive(): boolean {
    return this.getSnapshot().state === 'live';
  }

  subscribe(listener: RenderListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private applyDomAttributes(): void {
    if (typeof document === 'undefined') return;
    const snap = this.getSnapshot();
    const root = document.documentElement;
    root.dataset.renderState = snap.state;
    root.dataset.windowFocus = snap.focused ? 'focused' : 'blurred';
    root.dataset.scrollState = snap.scrolling ? 'scrolling' : 'idle';
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}

export const renderGovernor = new RenderGovernor();
