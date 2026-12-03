export interface YouTubeDeckProgress {
  currentTime: number;
  duration: number;
  buffered: number;
}

export interface YouTubeDeckCallbacks {
  onPlaying: () => void;
  onPaused: () => void;
  onBuffering: () => void;
  onEnded: () => void;
  onProgress: (progress: YouTubeDeckProgress) => void;
  onError: (message: string) => void;
}

interface YTPlayerInstance {
  loadVideoById: (args: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (args: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  setPlaybackRate: (rate: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getVideoLoadedFraction: () => number;
  getPlayerState: () => number;
  getIframe: () => HTMLIFrameElement;
  destroy: () => void;
}

interface YTGlobal {
  Player: new (
    element: HTMLElement | string,
    options: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTGlobal;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiLoadPromise: Promise<YTGlobal> | null = null;

function loadYouTubeIframeApi(): Promise<YTGlobal> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser window unavailable'));
  }
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (ytApiLoadPromise) return ytApiLoadPromise;

  ytApiLoadPromise = new Promise<YTGlobal>((resolve, reject) => {
    const timeout = setTimeout(() => {
      ytApiLoadPromise = null;
      reject(new Error('Timed out loading YouTube audio player API'));
    }, 10000);

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout);
      prevReady?.();
      if (window.YT && typeof window.YT.Player === 'function') {
        resolve(window.YT);
      } else {
        ytApiLoadPromise = null;
        reject(new Error('YouTube audio API loaded without Player constructor'));
      }
    };

    const existing = document.querySelector<HTMLScriptElement>('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        clearTimeout(timeout);
        ytApiLoadPromise = null;
        reject(new Error('Failed to load YouTube audio script'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiLoadPromise;
}

/**
 * Seamless browser-side YouTube IFrame audio deck used automatically when server-side
 * direct streams are geo-blocked or rate-limited. Runs from the user's own browser session
 * using verified official videoIds so studio tracks play reliably without mismatches.
 */
export class YouTubeEmbedDeck {
  private player: YTPlayerInstance | null = null;
  private hostContainer: HTMLDivElement | null = null;
  private ready = false;
  private active = false;
  private candidates: string[] = [];
  private candidateIdx = 0;
  private currentVideoId: string | null = null;
  private pendingStartSec = 0;
  private pendingAutoplay = false;
  private volume = 0.85;
  private muted = false;
  private playbackRate = 1;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private loadSeq = 0;
  private callbacks: YouTubeDeckCallbacks;

  constructor(callbacks: YouTubeDeckCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureHostContainer(): HTMLElement {
    if (this.hostContainer && document.body.contains(this.hostContainer)) {
      return this.hostContainer;
    }
    const wrapper = document.createElement('div');
    wrapper.setAttribute('aria-hidden', 'true');
    wrapper.style.position = 'fixed';
    wrapper.style.bottom = '0';
    wrapper.style.right = '0';
    wrapper.style.width = '240px';
    wrapper.style.height = '135px';
    wrapper.style.opacity = '0.001';
    wrapper.style.pointerEvents = 'none';
    wrapper.style.zIndex = '-1';
    wrapper.style.overflow = 'hidden';

    const mount = document.createElement('div');
    wrapper.appendChild(mount);
    document.body.appendChild(wrapper);
    this.hostContainer = wrapper;
    return mount;
  }

  private startPolling() {
    this.stopPolling();
    this.pollTimer = setInterval(() => {
      if (!this.active || !this.ready || !this.player) return;
      try {
        const currentTime = Number(this.player.getCurrentTime()) || 0;
        const duration = Number(this.player.getDuration()) || 0;
        const fraction = Number(this.player.getVideoLoadedFraction()) || 0;
        this.callbacks.onProgress({
          currentTime,
          duration,
          buffered: duration > 0 ? duration * fraction : 0,
        });
      } catch {
        // Ignore transient YT player bridge errors
      }
    }, 250);
  }

  private stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private clearStartupWatchdog() {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
  }

  private armStartupWatchdog(expectedSeq: number, expectedIdx: number) {
    this.clearStartupWatchdog();
    if (!this.pendingAutoplay) return;
    this.startupTimer = setTimeout(() => {
      if (!this.active || this.loadSeq !== expectedSeq || this.candidateIdx !== expectedIdx) return;
      try {
        const state = this.player?.getPlayerState();
        // If already playing (1), buffering (3), or paused intentionally (2), do not interrupt
        if (state === 1 || state === 2 || state === 3) return;
      } catch {
        // Fall through to next candidate
      }
      this.tryNextCandidateOrFail();
    }, 8500);
  }

  private applyVolumeAndRate() {
    if (!this.ready || !this.player) return;
    try {
      this.player.setVolume(Math.round(Math.max(0, Math.min(1, this.volume)) * 100));
      if (this.muted) {
        this.player.mute();
      } else {
        this.player.unMute();
      }
      this.player.setPlaybackRate(Math.max(0.5, Math.min(2, this.playbackRate || 1)));
    } catch {
      // Ignore if player not fully initialized
    }
  }

  private ensureIframeAutoplayAttr() {
    try {
      const iframe = this.player?.getIframe();
      if (iframe) {
        iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
        iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        iframe.setAttribute('tabindex', '-1');
      }
    } catch {
      // Ignore
    }
  }

  private loadCandidate(index: number) {
    const vid = this.candidates[index];
    if (!vid || !this.player || !this.ready) return;
    this.candidateIdx = index;
    this.currentVideoId = vid;
    this.applyVolumeAndRate();
    try {
      if (this.pendingAutoplay) {
        this.player.loadVideoById({ videoId: vid, startSeconds: this.pendingStartSec || 0 });
        this.armStartupWatchdog(this.loadSeq, index);
      } else {
        this.player.cueVideoById({ videoId: vid, startSeconds: this.pendingStartSec || 0 });
      }
      this.startPolling();
    } catch {
      this.tryNextCandidateOrFail();
    }
  }

  private tryNextCandidateOrFail() {
    this.clearStartupWatchdog();
    if (!this.active) return;
    const nextIdx = this.candidateIdx + 1;
    if (nextIdx < this.candidates.length) {
      this.loadCandidate(nextIdx);
      return;
    }
    this.stopPolling();
    this.callbacks.onError('Unable to stream this track right now. Try retrying or skipping to the next track.');
  }

  async load(
    videoIds: string[],
    autoplay: boolean,
    startSec = 0,
    volume = 0.85,
    muted = false,
    playbackRate = 1
  ): Promise<void> {
    const cleanIds = Array.from(new Set(videoIds.filter((v) => /^[a-zA-Z0-9_-]{6,20}$/.test(v))));
    if (cleanIds.length === 0) {
      this.callbacks.onError('Unable to stream this track right now. Try retrying or skipping to the next track.');
      return;
    }

    const seq = ++this.loadSeq;
    this.active = true;
    this.candidates = cleanIds;
    this.candidateIdx = 0;
    this.currentVideoId = cleanIds[0];
    this.pendingStartSec = Math.max(0, startSec || 0);
    this.pendingAutoplay = autoplay;
    this.volume = volume;
    this.muted = muted;
    this.playbackRate = playbackRate;

    if (this.player && this.ready) {
      this.loadCandidate(0);
      return;
    }

    try {
      const YT = await loadYouTubeIframeApi();
      if (!this.active || this.loadSeq !== seq) return;

      if (this.player && this.ready) {
        this.loadCandidate(0);
        return;
      }

      const mount = this.ensureHostContainer();
      const firstId = cleanIds[0];
      // Only pass origin over HTTPS; passing http://127.0.0.1 causes YouTube Error 153 in Electron
      const origin =
        typeof window !== 'undefined' && window.location.protocol === 'https:'
          ? window.location.origin
          : undefined;

      this.player = new YT.Player(mount, {
        width: '240',
        height: '135',
        videoId: firstId,
        playerVars: {
          autoplay: autoplay ? 1 : 0,
          controls: 0,
          disablekb: 1,
          enablejsapi: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          ...(origin ? { origin } : {}),
        },
        events: {
          onReady: () => {
            this.ready = true;
            this.ensureIframeAutoplayAttr();
            if (!this.active) {
              try {
                this.player?.stopVideo();
              } catch {
                // ignore
              }
              return;
            }
            this.applyVolumeAndRate();
            if (this.currentVideoId && this.currentVideoId !== firstId) {
              this.loadCandidate(this.candidateIdx);
              return;
            }
            if (this.pendingStartSec > 0) {
              try {
                this.player?.seekTo(this.pendingStartSec, true);
              } catch {
                // ignore
              }
            }
            if (this.pendingAutoplay) {
              try {
                this.player?.playVideo();
                this.armStartupWatchdog(this.loadSeq, this.candidateIdx);
              } catch {
                // ignore
              }
            }
            this.startPolling();
          },
          onStateChange: (e) => {
            if (!this.active) return;
            // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
            if (e.data === 1) {
              this.clearStartupWatchdog();
              this.applyVolumeAndRate();
              this.startPolling();
              this.callbacks.onPlaying();
            } else if (e.data === 2) {
              this.clearStartupWatchdog();
              this.callbacks.onPaused();
            } else if (e.data === 3) {
              this.callbacks.onBuffering();
            } else if (e.data === 0) {
              this.clearStartupWatchdog();
              this.stopPolling();
              this.callbacks.onEnded();
            }
          },
          onError: () => {
            if (!this.active) return;
            this.tryNextCandidateOrFail();
          },
        },
      });
    } catch {
      if (!this.active || this.loadSeq !== seq) return;
      this.callbacks.onError('Unable to stream this track right now. Try retrying or skipping to the next track.');
    }
  }

  play() {
    if (!this.active || !this.ready || !this.player) return;
    this.pendingAutoplay = true;
    try {
      this.applyVolumeAndRate();
      this.player.playVideo();
      this.startPolling();
    } catch {
      // ignore
    }
  }

  pause() {
    if (!this.ready || !this.player) return;
    this.pendingAutoplay = false;
    try {
      this.player.pauseVideo();
    } catch {
      // ignore
    }
  }

  stop() {
    this.active = false;
    this.pendingAutoplay = false;
    this.currentVideoId = null;
    this.clearStartupWatchdog();
    this.stopPolling();
    if (this.ready && this.player) {
      try {
        this.player.pauseVideo();
        this.player.stopVideo();
      } catch {
        // ignore
      }
    }
  }

  seek(timeSec: number) {
    if (!this.active || !this.ready || !this.player) return;
    try {
      this.player.seekTo(Math.max(0, timeSec), true);
    } catch {
      // ignore
    }
  }

  setVolume(vol01: number, muted: boolean) {
    this.volume = Math.max(0, Math.min(1, vol01));
    this.muted = muted;
    this.applyVolumeAndRate();
  }

  setPlaybackRate(rate: number) {
    this.playbackRate = Math.max(0.5, Math.min(2, rate || 1));
    this.applyVolumeAndRate();
  }

  isActive(): boolean {
    return this.active && Boolean(this.currentVideoId);
  }

  getCurrentVideoId(): string | null {
    return this.currentVideoId;
  }
}
