import { computeTransitionPlan } from '../core/desktopParityLogic';
import {
  computeTransitionGains,
  evaluateMixGuard,
  planAutoMixTransition,
  type TransitionCurveKind,
} from '../core/mixGuard';
import { PlaybackGenerationGuard, resolvePlaybackTransition } from '../core/playbackStateMachine';
import {
  EQ_FREQUENCIES,
  type AppSettings,
  type PlaybackTransitionReason,
  type Track,
  type TransitionMode,
} from '../core/types';
import { YouTubeEmbedDeck } from './youtubeEmbedDeck';

export interface PlaybackSnapshot {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  buffered: number;
  loading: boolean;
  error: string | null;
  spatialPan: number;
  activeDeck: 0 | 1;
  crossfading: boolean;
}

export interface AudioMeterSnapshot {
  rmsDb: number;
  peakDb: number;
  lufs: number;
  clipping: boolean;
  leftLevel: number;
  rightLevel: number;
  busLevels: {
    vocals: number;
    bass: number;
    instruments: number;
    master: number;
  };
}

export interface StageSourcesConfig {
  vocals: { x: number; y: number; z: number };
  bass: { x: number; y: number; z: number };
  instruments: { x: number; y: number; z: number };
}

export interface MixerBusState {
  gain: number; // 0..1.5
  pan: number; // -1..1
  muted: boolean;
  solo: boolean;
}

export interface AudioMixerConfig {
  enabled: boolean;
  vocals: MixerBusState;
  bass: MixerBusState;
  instruments: MixerBusState;
  masterGain: number; // 0..1.5
}

export const DEFAULT_MIXER_CONFIG: AudioMixerConfig = {
  enabled: false,
  vocals: { gain: 1, pan: 0, muted: false, solo: false },
  bass: { gain: 1, pan: 0, muted: false, solo: false },
  instruments: { gain: 1, pan: 0, muted: false, solo: false },
  masterGain: 1,
};

type Listener = (snap: PlaybackSnapshot) => void;

function createReverbImpulse(ctx: AudioContext, durationSec = 2.1, decay = 2.4): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * durationSec);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const channelData = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      channelData[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return impulse;
}

function formatFriendlyPlaybackError(err: unknown): string | null {
  if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') {
    return null;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/aborted|interrupted by a new load/i.test(msg)) {
    return null;
  }
  if (/notallowed|user didn't interact|gesture/i.test(msg)) {
    return 'Click Play to start audio playback.';
  }
  // Any other media failure is recoverable by the player: surface it through the
  // playback-error callback so the same recording is retried instead of replacing
  // the selected track or advancing the queue.
  return null;
}

class StyopifyAudioEngine {
  private decks: [HTMLAudioElement, HTMLAudioElement];
  private pendingSeekSec: [number | null, number | null] = [null, null];
  private activeDeck: 0 | 1 = 0;
  private preloadedTrackId: string | null = null;
  private preloadedUrl: string | null = null;
  private crossfadeTimer: ReturnType<typeof setTimeout> | null = null;
  private stallWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private stallRecoveryTrackId: string | null = null;
  private stallRecoveryCount = 0;
  private gaplessEnabled = true;
  private transitionMode: TransitionMode = 'crossfade';
  private transitionTriggeredTrackId: string | null = null;
  private transitionCallback: (() => boolean) | null = null;
  private loadGuard = new PlaybackGenerationGuard();

  // Playback behavior & Audio Lab DSP state
  private pauseOnMute = false;
  private skipSilence = false;
  private transportFadeEnabled = true;
  private monoAudio = false;
  private stageEnabled = false;
  private stageSources: StageSourcesConfig = {
    vocals: { x: 0, y: 0.2, z: 0.55 },
    bass: { x: -0.45, y: -0.2, z: -0.25 },
    instruments: { x: 0.5, y: 0.1, z: -0.15 },
  };
  private silenceAccumMs = 0;
  private lastSilenceCheckTs = 0;
  private mixerConfig: AudioMixerConfig = { ...DEFAULT_MIXER_CONFIG };
  private pauseFadeTimer: ReturnType<typeof setTimeout> | null = null;

  private ctx: AudioContext | null = null;
  private sourceNodes: [MediaElementAudioSourceNode, MediaElementAudioSourceNode] | null = null;
  private deckGains: [GainNode, GainNode] | null = null;
  private preampNode: GainNode | null = null;
  private bassNode: BiquadFilterNode | null = null;
  private eqNodes: BiquadFilterNode[] = [];

  // Multi-bus Audio FX Mixer nodes (Bass <250Hz, Vocals 300-3400Hz, Instruments >2400Hz)
  private busFilters: {
    bass: BiquadFilterNode;
    vocals: BiquadFilterNode;
    instruments: BiquadFilterNode;
  } | null = null;
  private busGains: {
    bass: GainNode;
    vocals: GainNode;
    instruments: GainNode;
    bypass: GainNode;
  } | null = null;
  private busPanners: {
    bass: StereoPannerNode;
    vocals: StereoPannerNode;
    instruments: StereoPannerNode;
  } | null = null;
  private busAnalysers: {
    bass: AnalyserNode;
    vocals: AnalyserNode;
    instruments: AnalyserNode;
  } | null = null;
  private busSumNode: GainNode | null = null;
  private busMeterBuf: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(256 * 4));
  private eqTailNode: AudioNode | null = null;
  private stemBusesConnected = false;
  private convolverConnected = false;

  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private panner: StereoPannerNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private channelSplitter: ChannelSplitterNode | null = null;
  private leftAnalyser: AnalyserNode | null = null;
  private rightAnalyser: AnalyserNode | null = null;
  private freqBuffer: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(128));
  private timeByteBuffer: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));
  private timeBuffer: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(512 * 4));

  private listeners = new Set<Listener>();
  private endedCallback: (() => void) | null = null;
  private crossfadeRevertCallback: ((trackId: string) => void) | null = null;
  private playbackErrorCallback: ((trackId: string, resumeSec: number) => void) | null = null;
  private mediaActionCallbacks: {
    onNext?: () => void;
    onPrev?: () => void;
  } = {};

  private currentTrackId: string | null = null;
  private currentTrackMeta: Track | null = null;
  private mixStartedAtMs = 0;
  private mixGuardTimer: ReturnType<typeof setInterval> | null = null;
  private mixGuardRepairs = 0;
  private lastMixGuardRepair: string | null = null;
  private lastTransitionReason: string | null = null;
  private audioConfig: AppSettings['audioConfig'] | null = null;
  private volume = 0.85;
  private muted = false;
  private orbitRaf: number | null = null;
  private orbitPhase = 0;
  private lastOrbitTs = 0;

  private snapshot: PlaybackSnapshot = {
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    buffered: 0,
    loading: false,
    error: null,
    spatialPan: 0,
    activeDeck: 0,
    crossfading: false,
  };

  private activeMode: 'html5' | 'youtube' = 'html5';
  private ytDeck: YouTubeEmbedDeck;

  constructor() {
    this.decks = [this.createDeck(0), this.createDeck(1)];
    this.ytDeck = new YouTubeEmbedDeck({
      onPlaying: () => {
        if (this.activeMode !== 'youtube') return;
        this.updateSnapshot({ isPlaying: true, loading: false, error: null });
        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'playing';
        }
      },
      onPaused: () => {
        if (this.activeMode !== 'youtube') return;
        this.updateSnapshot({ isPlaying: false });
        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'paused';
        }
      },
      onBuffering: () => {
        if (this.activeMode !== 'youtube') return;
        this.updateSnapshot({ loading: true });
      },
      onEnded: () => {
        if (this.activeMode !== 'youtube') return;
        this.updateSnapshot({ isPlaying: false });
        this.endedCallback?.();
      },
      onProgress: ({ currentTime, duration, buffered }) => {
        if (this.activeMode !== 'youtube') return;
        this.updateSnapshot({
          currentTime,
          duration: duration > 0 ? duration : this.snapshot.duration,
          buffered,
        });
      },
      onError: () => {
        if (this.activeMode !== 'youtube') return;
        this.updateSnapshot({
          isPlaying: false,
          loading: false,
          crossfading: false,
          error: null,
        });
        if (this.currentTrackId && this.playbackErrorCallback) {
          this.playbackErrorCallback(this.currentTrackId, this.snapshot.currentTime);
          return;
        }
        this.updateSnapshot({ error: 'Playback could not start for this recording.' });
      },
    });
  }

  private applyPendingSeek(deckIndex: 0 | 1, el: HTMLAudioElement) {
    const target = this.pendingSeekSec[deckIndex];
    if (target === null) return;
    if (el.readyState < 1) return;
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : target;
    const clamped = Math.max(0, Math.min(dur, target));
    try {
      el.currentTime = clamped;
      this.pendingSeekSec[deckIndex] = null;
      if (this.activeDeck === deckIndex) {
        this.updateSnapshot({ currentTime: clamped });
      }
    } catch {
      // Wait for canplay if metadata wasn't seekable yet
    }
  }

  private createDeck(deckIndex: 0 | 1): HTMLAudioElement {
    const el = new Audio();
    el.preload = 'metadata';
    el.crossOrigin = 'anonymous';

    el.addEventListener('timeupdate', () => {
      if (this.activeDeck !== deckIndex) return;
      const buffered =
        el.buffered.length > 0 ? el.buffered.end(el.buffered.length - 1) : this.snapshot.buffered;
      const currentTime = el.currentTime || 0;
      const duration = Number.isFinite(el.duration) ? el.duration : this.snapshot.duration;
      this.updateSnapshot({
        currentTime,
        duration,
        buffered,
      });

      // Conservative Skip Silence detection (OFF by default: <= -54 dB, sustained >= 1800ms,
      // never during first 6s or last 12s, and never seeks past duration - 3s)
      if (
        this.skipSilence &&
        !el.paused &&
        this.analyser &&
        duration > 24 &&
        currentTime >= 6 &&
        currentTime < duration - 12
      ) {
        const now = performance.now();
        const dt = this.lastSilenceCheckTs ? Math.min(500, now - this.lastSilenceCheckTs) : 0;
        this.lastSilenceCheckTs = now;
        const meter = this.getPeakLevelDb();
        if (meter.rmsDb <= -54) {
          this.silenceAccumMs += dt;
          if (this.silenceAccumMs >= 1800) {
            this.silenceAccumMs = 0;
            try {
              const nextPos = Math.min(duration - 3, currentTime + 0.55);
              if (nextPos > currentTime + 0.1) {
                el.currentTime = nextPos;
              }
            } catch {
              // ignore seek error
            }
          }
        } else {
          this.silenceAccumMs = 0;
        }
      } else {
        this.silenceAccumMs = 0;
        this.lastSilenceCheckTs = 0;
      }

      // Automatic Crossfade / CrossMix transition trigger before track ends (never fires for off/gapless)
      if (
        !el.paused &&
        this.transitionCallback &&
        this.currentTrackId &&
        this.transitionTriggeredTrackId !== this.currentTrackId
      ) {
        const plan = computeTransitionPlan(
          this.transitionMode,
          this.audioConfig?.crossfadeSec ?? 3,
          duration,
          currentTime
        );
        if (plan.shouldTrigger) {
          // Only mark the cycle as transitioned when the caller actually accepted
          // the handoff (next recording prepared). Otherwise the track must reach
          // its natural 'ended' event and advance normally instead of stalling.
          const outgoingTrackId = this.currentTrackId;
          const accepted = this.transitionCallback ? this.transitionCallback() : false;
          if (accepted) {
            this.transitionTriggeredTrackId = outgoingTrackId;
          }
        }
      }
    });

    el.addEventListener('loadedmetadata', () => {
      this.clearStallWatchdog();
      this.applyPendingSeek(deckIndex, el);
      if (this.activeDeck !== deckIndex) return;
      this.updateSnapshot({
        duration: Number.isFinite(el.duration) ? el.duration : this.snapshot.duration,
        loading: false,
        error: null,
      });
    });

    el.addEventListener('playing', () => {
      this.clearStallWatchdog();
      this.applyPendingSeek(deckIndex, el);
      if (this.activeDeck !== deckIndex) return;
      this.updateSnapshot({ isPlaying: true, loading: false, error: null });
      this.startSpatialLoopIfNeeded();
      this.startMixGuard();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
    });

    el.addEventListener('pause', () => {
      this.clearStallWatchdog();
      if (this.activeDeck !== deckIndex) return;
      this.updateSnapshot({ isPlaying: false });
      this.stopSpatialLoop();
      this.stopMixGuard();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
    });

    el.addEventListener('waiting', () => {
      if (this.activeDeck !== deckIndex) return;
      this.updateSnapshot({ loading: true });
      this.armStallWatchdog(deckIndex);
    });

    el.addEventListener('canplay', () => {
      this.clearStallWatchdog();
      this.applyPendingSeek(deckIndex, el);
      if (this.activeDeck !== deckIndex) return;
      this.updateSnapshot({ loading: false });
    });

    el.addEventListener('ended', () => {
      this.clearStallWatchdog();
      if (this.activeDeck !== deckIndex) return;
      this.updateSnapshot({ isPlaying: false });
      this.stopSpatialLoop();
      this.stopMixGuard();
      // Single-advance guard: if an overlapping transition already dispatched for this exact track cycle,
      // do NOT fire endedCallback a second time and skip a song. If the handoff
      // never actually started (incoming deck still silent), fall through so the
      // queue advances instead of stalling at the end of the recording.
      if (this.currentTrackId && this.transitionTriggeredTrackId === this.currentTrackId) {
        const incoming = this.standbyEl;
        const handoffStarted =
          this.activeMode === 'youtube' ||
          (this.transitionTriggeredTrackId !== null && this.activeDeck !== deckIndex) ||
          !incoming.paused ||
          incoming.currentTime > 0;
        if (handoffStarted) return;
      }

      // Premature end of a proxied online stream is a recoverable source failure,
      // not a completed song: re-resolve the same recording at the same position
      // instead of advancing the queue. Local files keep their normal end.
      const mediaDuration = Number.isFinite(el.duration) ? el.duration : this.snapshot.duration;
      const src = el.currentSrc || el.getAttribute('src') || '';
      const proxiedOnline = src.includes('/api/providers/stream-proxy');
      if (
        proxiedOnline &&
        this.currentTrackId &&
        this.playbackErrorCallback &&
        mediaDuration > 20 &&
        el.currentTime > 0 &&
        el.currentTime < mediaDuration - 3 &&
        this.stallRecoveryCount < 2
      ) {
        this.stallRecoveryTrackId = this.currentTrackId;
        this.stallRecoveryCount += 1;
        this.updateSnapshot({ isPlaying: false, loading: true });
        this.playbackErrorCallback(this.currentTrackId, el.currentTime);
        return;
      }

      this.endedCallback?.();
    });

    el.addEventListener('error', () => {
      this.clearStallWatchdog();
      if (this.activeDeck !== deckIndex) return;
      if (!el.getAttribute('src')) return;
      const resumePos = el.currentTime > 0 ? el.currentTime : this.snapshot.currentTime;
      if (this.currentTrackId && this.playbackErrorCallback) {
        this.playbackErrorCallback(this.currentTrackId, resumePos);
        return;
      }
      this.updateSnapshot({
        isPlaying: false,
        loading: false,
        error: 'This recording could not be streamed from its source.',
      });
    });

    return el;
  }

  private get activeEl(): HTMLAudioElement {
    return this.decks[this.activeDeck];
  }

  private get standbyDeckIndex(): 0 | 1 {
    return this.activeDeck === 0 ? 1 : 0;
  }

  private get standbyEl(): HTMLAudioElement {
    return this.decks[this.standbyDeckIndex];
  }

  private ensureGraph() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const sourceA = ctx.createMediaElementSource(this.decks[0]);
    const sourceB = ctx.createMediaElementSource(this.decks[1]);
    const deckGainA = ctx.createGain();
    const deckGainB = ctx.createGain();
    deckGainA.gain.value = this.activeDeck === 0 ? 1 : 0;
    deckGainB.gain.value = this.activeDeck === 1 ? 1 : 0;

    const preamp = ctx.createGain();
    const bass = ctx.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = 90;
    bass.gain.value = 0;

    const eqNodes = EQ_FREQUENCIES.map((freq, idx) => {
      const f = ctx.createBiquadFilter();
      f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.25;
      f.gain.value = 0;
      return f;
    });

    // Multi-bus Audio FX Mixer stage (bypassable with zero coloration when disabled)
    const bassBusFilter = ctx.createBiquadFilter();
    bassBusFilter.type = 'lowpass';
    bassBusFilter.frequency.value = 260;

    const vocalsBusFilter = ctx.createBiquadFilter();
    vocalsBusFilter.type = 'bandpass';
    vocalsBusFilter.frequency.value = 1350;
    vocalsBusFilter.Q.value = 0.75;

    const instBusFilter = ctx.createBiquadFilter();
    instBusFilter.type = 'highpass';
    instBusFilter.frequency.value = 2400;

    const bassBusGain = ctx.createGain();
    const vocalsBusGain = ctx.createGain();
    const instBusGain = ctx.createGain();
    const bypassGain = ctx.createGain();

    const bassBusPan = ctx.createStereoPanner();
    const vocalsBusPan = ctx.createStereoPanner();
    const instBusPan = ctx.createStereoPanner();

    const bassBusAnalyser = ctx.createAnalyser();
    const vocalsBusAnalyser = ctx.createAnalyser();
    const instBusAnalyser = ctx.createAnalyser();
    bassBusAnalyser.fftSize = 256;
    vocalsBusAnalyser.fftSize = 256;
    instBusAnalyser.fftSize = 256;

    const busSum = ctx.createGain();

    const dryGain = ctx.createGain();
    dryGain.gain.value = 1;
    const wetGain = ctx.createGain();
    wetGain.gain.value = 0;
    const convolver = ctx.createConvolver();
    convolver.buffer = createReverbImpulse(ctx);

    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;

    const masterGain = ctx.createGain();
    masterGain.gain.value = this.muted ? 0 : this.volume;
    masterGain.channelCount = this.monoAudio ? 1 : 2;
    masterGain.channelCountMode = this.monoAudio ? 'explicit' : 'max';

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.8;
    this.freqBuffer = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    this.timeByteBuffer = new Uint8Array(new ArrayBuffer(analyser.fftSize));
    this.timeBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));

    const channelSplitter = ctx.createChannelSplitter(2);
    const leftAnalyser = ctx.createAnalyser();
    const rightAnalyser = ctx.createAnalyser();
    leftAnalyser.fftSize = 256;
    rightAnalyser.fftSize = 256;

    // Wire dual-deck DSP graph
    sourceA.connect(deckGainA);
    sourceB.connect(deckGainB);
    deckGainA.connect(preamp);
    deckGainB.connect(preamp);

    preamp.connect(bass);
    let prev: AudioNode = bass;
    for (const node of eqNodes) {
      prev.connect(node);
      prev = node;
    }

    // Wire bypass path by default; connect 3-bus crossover & stereo convolver ONLY when active
    // to keep WebAudio DSP CPU overhead minimal and prevent buffer underruns / crackling.
    prev.connect(bypassGain);
    bypassGain.connect(busSum);

    bassBusFilter.connect(bassBusGain);
    bassBusGain.connect(bassBusPan);
    bassBusPan.connect(bassBusAnalyser);

    vocalsBusFilter.connect(vocalsBusGain);
    vocalsBusGain.connect(vocalsBusPan);
    vocalsBusPan.connect(vocalsBusAnalyser);

    instBusFilter.connect(instBusGain);
    instBusGain.connect(instBusPan);
    instBusPan.connect(instBusAnalyser);

    busSum.connect(dryGain);
    convolver.connect(wetGain);

    dryGain.connect(panner);
    wetGain.connect(panner);

    panner.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(analyser);
    masterGain.connect(channelSplitter);
    channelSplitter.connect(leftAnalyser, 0);
    channelSplitter.connect(rightAnalyser, 1);
    analyser.connect(ctx.destination);

    this.ctx = ctx;
    this.sourceNodes = [sourceA, sourceB];
    this.deckGains = [deckGainA, deckGainB];
    this.preampNode = preamp;
    this.bassNode = bass;
    this.eqNodes = eqNodes;
    this.eqTailNode = prev;
    this.stemBusesConnected = false;
    this.convolverConnected = false;
    this.busFilters = { bass: bassBusFilter, vocals: vocalsBusFilter, instruments: instBusFilter };
    this.busGains = { bass: bassBusGain, vocals: vocalsBusGain, instruments: instBusGain, bypass: bypassGain };
    this.busPanners = { bass: bassBusPan, vocals: vocalsBusPan, instruments: instBusPan };
    this.busAnalysers = { bass: bassBusAnalyser, vocals: vocalsBusAnalyser, instruments: instBusAnalyser };
    this.busSumNode = busSum;
    this.dryGain = dryGain;
    this.wetGain = wetGain;
    this.convolver = convolver;
    this.panner = panner;
    this.compressor = compressor;
    this.masterGain = masterGain;
    this.analyser = analyser;
    this.channelSplitter = channelSplitter;
    this.leftAnalyser = leftAnalyser;
    this.rightAnalyser = rightAnalyser;

    this.updateDspBypassRouting();
    this.applyMixerConfig(this.mixerConfig);
    if (this.audioConfig) {
      this.applyAudioConfig(this.audioConfig);
    }
    this.applyStageRouting();
  }

  private updateDspBypassRouting() {
    if (!this.ctx || !this.eqTailNode || !this.busFilters || !this.busAnalysers || !this.busSumNode) {
      return;
    }

    const needStems = Boolean(this.mixerConfig.enabled || this.stageEnabled);
    if (needStems && !this.stemBusesConnected) {
      try {
        this.eqTailNode.connect(this.busFilters.bass);
        this.eqTailNode.connect(this.busFilters.vocals);
        this.eqTailNode.connect(this.busFilters.instruments);
        this.busAnalysers.bass.connect(this.busSumNode);
        this.busAnalysers.vocals.connect(this.busSumNode);
        this.busAnalysers.instruments.connect(this.busSumNode);
        this.stemBusesConnected = true;
      } catch {
        // Ignore duplicate connection errors
      }
    } else if (!needStems && this.stemBusesConnected) {
      try {
        this.eqTailNode.disconnect(this.busFilters.bass);
      } catch {}
      try {
        this.eqTailNode.disconnect(this.busFilters.vocals);
      } catch {}
      try {
        this.eqTailNode.disconnect(this.busFilters.instruments);
      } catch {}
      try {
        this.busAnalysers.bass.disconnect(this.busSumNode);
      } catch {}
      try {
        this.busAnalysers.vocals.disconnect(this.busSumNode);
      } catch {}
      try {
        this.busAnalysers.instruments.disconnect(this.busSumNode);
      } catch {}
      this.stemBusesConnected = false;
    }

    if (this.convolver) {
      const needReverb = Boolean(
        this.stageEnabled || ((this.audioConfig?.reverbMix ?? 0) > 0.001)
      );
      if (needReverb && !this.convolverConnected) {
        try {
          this.busSumNode.connect(this.convolver);
          this.convolverConnected = true;
        } catch {
          // Ignore duplicate connection errors
        }
      } else if (!needReverb && this.convolverConnected) {
        try {
          this.busSumNode.disconnect(this.convolver);
        } catch {}
        this.convolverConnected = false;
      }
    }
  }

  private updateSnapshot(patch: Partial<PlaybackSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) {
      fn(this.snapshot);
    }
  }

  getSnapshot(): PlaybackSnapshot {
    return this.snapshot;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onEnded(cb: () => void) {
    this.endedCallback = cb;
  }

  onPlaybackError(cb: ((trackId: string, resumeSec: number) => void) | null) {
    this.playbackErrorCallback = cb;
  }

  hasLoadedSource(): boolean {
    if (this.activeMode === 'youtube') {
      return this.ytDeck.isActive();
    }
    return Boolean(this.activeEl.getAttribute('src'));
  }

  clearError() {
    if (this.snapshot.error) {
      this.updateSnapshot({ error: null });
    }
  }

  reportError(message: string) {
    this.updateSnapshot({
      isPlaying: false,
      loading: false,
      crossfading: false,
      error: message,
    });
  }

  onTransitionRequest(cb: (() => boolean) | null) {
    this.transitionCallback = cb;
  }

  /**
   * True when the standby deck already holds decodable audio for `trackId`.
   * Used to decide whether an overlap/gapless handoff is safe; a false result
   * simply lets the current track play to its natural end.
   */
  isTrackPreloaded(trackId: string): boolean {
    if (!trackId || this.activeMode === 'youtube') return false;
    return (
      this.preloadedTrackId === trackId &&
      this.preloadedUrl !== null &&
      this.standbyEl.readyState >= 2 &&
      !this.standbyEl.error
    );
  }

  setGaplessEnabled(enabled: boolean) {
    this.gaplessEnabled = enabled;
  }

  setTransitionMode(mode: TransitionMode) {
    this.transitionMode = mode;
  }

  setPlaybackRate(rate: number) {
    const safe = Math.max(0.5, Math.min(2.0, Number(rate) || 1));
    this.decks[0].playbackRate = safe;
    this.decks[1].playbackRate = safe;
    if (this.audioConfig) {
      this.audioConfig = { ...this.audioConfig, playbackSpeed: safe };
    }
  }

  setPlaybackBehaviors(opts: {
    pauseOnMute?: boolean;
    skipSilence?: boolean;
    transportFadeEnabled?: boolean;
    monoAudio?: boolean;
  }) {
    if (opts.pauseOnMute !== undefined) this.pauseOnMute = opts.pauseOnMute;
    if (opts.skipSilence !== undefined) this.skipSilence = opts.skipSilence;
    if (opts.transportFadeEnabled !== undefined) {
      this.transportFadeEnabled = opts.transportFadeEnabled;
    }
    if (opts.monoAudio !== undefined) {
      this.setMonoAudio(opts.monoAudio);
    }
  }

  setMonoAudio(enabled: boolean) {
    this.monoAudio = Boolean(enabled);
    if (this.masterGain) {
      try {
        this.masterGain.channelCount = this.monoAudio ? 1 : 2;
        this.masterGain.channelCountMode = this.monoAudio ? 'explicit' : 'max';
      } catch {
        // Ignore if runtime locks channel count
      }
    }
  }

  setStageConfig(enabled: boolean, sources?: StageSourcesConfig) {
    this.stageEnabled = Boolean(enabled);
    if (sources) {
      this.stageSources = {
        vocals: { ...sources.vocals },
        bass: { ...sources.bass },
        instruments: { ...sources.instruments },
      };
    }
    this.applyStageRouting();
  }

  private applyStageRouting() {
    this.updateDspBypassRouting();
    if (!this.ctx || !this.busGains || !this.busPanners || !this.busSumNode) return;
    if (!this.stageEnabled) {
      this.applyMixerConfig(this.mixerConfig);
      if (this.audioConfig) {
        const now = this.ctx.currentTime;
        const mix = Math.max(0, Math.min(1, this.audioConfig.reverbMix || 0));
        if (this.dryGain && this.wetGain) {
          this.dryGain.gain.setTargetAtTime(1 - mix * 0.45, now, 0.04);
          this.wetGain.gain.setTargetAtTime(mix * 0.85, now, 0.04);
        }
      }
      return;
    }
    // When 3D Stage Room is active, route through the 3-bus crossover and map (x, y, z)
    // source orb coordinates to real stereo pan and distance attenuation + room depth reverb.
    const now = this.ctx.currentTime;
    const distanceGain = (s: { x: number; y: number; z: number }) => {
      const dist = Math.sqrt(s.x * s.x + s.y * s.y + s.z * s.z);
      return Math.max(0.45, Math.min(1.35, 1.25 - dist * 0.42));
    };
    this.busGains.bypass.gain.setTargetAtTime(0, now, 0.04);
    this.busGains.vocals.gain.setTargetAtTime(distanceGain(this.stageSources.vocals), now, 0.04);
    this.busGains.bass.gain.setTargetAtTime(distanceGain(this.stageSources.bass), now, 0.04);
    this.busGains.instruments.gain.setTargetAtTime(distanceGain(this.stageSources.instruments), now, 0.04);

    this.busPanners.vocals.pan.setTargetAtTime(Math.max(-1, Math.min(1, this.stageSources.vocals.x)), now, 0.04);
    this.busPanners.bass.pan.setTargetAtTime(Math.max(-1, Math.min(1, this.stageSources.bass.x)), now, 0.04);
    this.busPanners.instruments.pan.setTargetAtTime(Math.max(-1, Math.min(1, this.stageSources.instruments.x)), now, 0.04);
    this.busSumNode.gain.setTargetAtTime(1, now, 0.04);

    if (this.dryGain && this.wetGain) {
      const avgDepth =
        (Math.abs(this.stageSources.vocals.z) +
          Math.abs(this.stageSources.bass.z) +
          Math.abs(this.stageSources.instruments.z)) /
        3;
      const stageMix = Math.max(this.audioConfig?.reverbMix ?? 0, Math.min(0.48, 0.1 + avgDepth * 0.35));
      this.dryGain.gain.setTargetAtTime(1 - stageMix * 0.4, now, 0.05);
      this.wetGain.gain.setTargetAtTime(stageMix * 0.75, now, 0.05);
    }
  }

  applyMixerConfig(cfg: AudioMixerConfig) {
    this.mixerConfig = {
      enabled: cfg.enabled,
      vocals: { ...cfg.vocals },
      bass: { ...cfg.bass },
      instruments: { ...cfg.instruments },
      masterGain: cfg.masterGain,
    };
    if (!this.ctx || !this.busGains || !this.busPanners || !this.busSumNode) return;
    this.updateDspBypassRouting();
    if (this.stageEnabled && !cfg.enabled) {
      this.applyStageRouting();
      return;
    }
    const now = this.ctx.currentTime;

    if (!cfg.enabled) {
      this.busGains.bypass.gain.setTargetAtTime(1, now, 0.03);
      this.busGains.bass.gain.setTargetAtTime(0, now, 0.03);
      this.busGains.vocals.gain.setTargetAtTime(0, now, 0.03);
      this.busGains.instruments.gain.setTargetAtTime(0, now, 0.03);
      this.busSumNode.gain.setTargetAtTime(1, now, 0.03);
      return;
    }

    const anySolo = cfg.bass.solo || cfg.vocals.solo || cfg.instruments.solo;
    const resolveGain = (bus: MixerBusState) => {
      if (bus.muted) return 0;
      if (anySolo && !bus.solo) return 0;
      return Math.max(0, Math.min(1.8, bus.gain));
    };

    this.busGains.bypass.gain.setTargetAtTime(0, now, 0.03);
    this.busGains.bass.gain.setTargetAtTime(resolveGain(cfg.bass), now, 0.03);
    this.busGains.vocals.gain.setTargetAtTime(resolveGain(cfg.vocals), now, 0.03);
    this.busGains.instruments.gain.setTargetAtTime(resolveGain(cfg.instruments), now, 0.03);

    this.busPanners.bass.pan.setTargetAtTime(Math.max(-1, Math.min(1, cfg.bass.pan)), now, 0.03);
    this.busPanners.vocals.pan.setTargetAtTime(Math.max(-1, Math.min(1, cfg.vocals.pan)), now, 0.03);
    this.busPanners.instruments.pan.setTargetAtTime(Math.max(-1, Math.min(1, cfg.instruments.pan)), now, 0.03);

    this.busSumNode.gain.setTargetAtTime(Math.max(0, Math.min(1.6, cfg.masterGain)), now, 0.03);
  }

  getMixerConfig(): AudioMixerConfig {
    return this.mixerConfig;
  }

  setMediaActionCallbacks(cbs: { onNext?: () => void; onPrev?: () => void }) {
    this.mediaActionCallbacks = cbs;
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', () => void this.play());
        navigator.mediaSession.setActionHandler('pause', () => this.pause());
        navigator.mediaSession.setActionHandler('nexttrack', () => this.mediaActionCallbacks.onNext?.());
        navigator.mediaSession.setActionHandler('previoustrack', () => this.mediaActionCallbacks.onPrev?.());
        navigator.mediaSession.setActionHandler('seekto', (details) => {
          if (typeof details.seekTime === 'number') {
            this.seek(details.seekTime);
          }
        });
      } catch {
        // Headless browsers may restrict mediaSession handlers
      }
    }
  }

  preloadNextTrack(track: Track | null) {
    // Preloading the standby deck is side-effect free and lets the next queue item
    // start instantly. It must never depend on the gapless flag alone.
    if (this.snapshot.crossfading) return;
    if (!track || (track.missing && !track.streamUrl) || (track.sourceType === 'online' && !track.streamUrl)) {
      this.preloadedTrackId = null;
      this.preloadedUrl = null;
      return;
    }

    const url = track.streamUrl || `/api/audio/${encodeURIComponent(track.id)}`;
    if (url.startsWith('yt-embed://')) return;
    const resolvedHref = new URL(url, window.location.origin).href;
    if (this.preloadedTrackId === track.id && this.preloadedUrl === resolvedHref) return;

    const standby = this.standbyEl;
    if (!standby.paused) return;

    standby.preload = 'auto';
    standby.src = url;
    standby.load();
    this.preloadedTrackId = track.id;
    this.preloadedUrl = resolvedHref;
  }

  private clearCrossfadeTimer() {
    if (this.crossfadeTimer) {
      clearTimeout(this.crossfadeTimer);
      this.crossfadeTimer = null;
    }
    this.mixStartedAtMs = 0;
  }

  private clearStallWatchdog() {
    if (this.stallWatchdogTimer) {
      clearTimeout(this.stallWatchdogTimer);
      this.stallWatchdogTimer = null;
    }
  }

  /**
   * Watchdog for an active deck that stopped delivering audio (e.g. an upstream
   * proxy stream that terminates a few seconds before the media duration). The
   * same recording is re-resolved at the preserved playback position; the queue
   * is never advanced and the track identity never changes.
   */
  private armStallWatchdog(deckIndex: number) {
    if (deckIndex !== this.activeDeck) return;
    this.clearStallWatchdog();
    const trackId = this.currentTrackId;
    if (!trackId || this.activeMode !== 'html5') return;
    this.stallWatchdogTimer = setTimeout(() => {
      this.stallWatchdogTimer = null;
      if (deckIndex !== this.activeDeck || this.activeMode !== 'html5') return;
      if (!this.currentTrackId || this.currentTrackId !== trackId) return;
      const el = this.decks[deckIndex];
      if (el.paused || el.readyState >= 3 || !el.getAttribute('src')) return;
      if (this.stallRecoveryTrackId !== trackId) {
        this.stallRecoveryTrackId = trackId;
        this.stallRecoveryCount = 0;
      }
      if (this.stallRecoveryCount >= 2) return;
      this.stallRecoveryCount += 1;
      this.playbackErrorCallback?.(trackId, el.currentTime || this.snapshot.currentTime);
    }, 12_000);
  }

  private startMixGuard() {
    if (this.mixGuardTimer !== null) return;
    this.mixGuardTimer = setInterval(() => {
      this.runMixGuardTick();
    }, 1000);
  }

  private stopMixGuard() {
    if (this.mixGuardTimer !== null) {
      clearInterval(this.mixGuardTimer);
      this.mixGuardTimer = null;
    }
  }

  private runMixGuardTick() {
    if (this.activeMode !== 'html5') return;
    const primaryIdx = this.activeDeck;
    const standbyIdx = this.standbyDeckIndex;
    const primaryEl = this.decks[primaryIdx];
    const standbyEl = this.decks[standbyIdx];
    const expectedRate = Math.max(0.5, Math.min(2.0, this.audioConfig?.playbackSpeed || 1));
    const primaryGain = this.deckGains ? this.deckGains[primaryIdx].gain.value : 1;
    const standbyGain = this.deckGains ? this.deckGains[standbyIdx].gain.value : 0;

    const repairs = evaluateMixGuard({
      mixing: this.snapshot.crossfading,
      armed: Boolean(this.preloadedTrackId),
      resolving: this.snapshot.loading,
      expectedPrimaryVolume: 1,
      expectedRate,
      primary: {
        volume: primaryGain,
        playing: !primaryEl.paused,
        playbackRate: primaryEl.playbackRate || 1,
        currentTimeSec: primaryEl.currentTime || 0,
      },
      standby: {
        volume: standbyGain,
        playing: !standbyEl.paused,
        playbackRate: standbyEl.playbackRate || 1,
        currentTimeSec: standbyEl.currentTime || 0,
      },
      mixAgeMs:
        this.snapshot.crossfading && this.mixStartedAtMs > 0
          ? Date.now() - this.mixStartedAtMs
          : 0,
    });

    if (repairs.length === 0) return;

    for (const repair of repairs) {
      this.mixGuardRepairs += 1;
      this.lastMixGuardRepair = repair;
      if (repair === 'abort-stuck-mix') {
        this.clearCrossfadeTimer();
        standbyEl.pause();
        standbyEl.currentTime = 0;
        if (this.deckGains && this.ctx) {
          const now = this.ctx.currentTime;
          this.deckGains[primaryIdx].gain.cancelScheduledValues(now);
          this.deckGains[standbyIdx].gain.cancelScheduledValues(now);
          this.deckGains[primaryIdx].gain.setValueAtTime(1, now);
          this.deckGains[standbyIdx].gain.setValueAtTime(0, now);
        }
        this.updateSnapshot({ crossfading: false });
      } else if (repair === 'silence-standby') {
        standbyEl.pause();
        if (this.deckGains && this.ctx) {
          this.deckGains[standbyIdx].gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
        }
      } else if (repair === 'restore-primary-volume') {
        if (this.deckGains && this.ctx) {
          this.deckGains[primaryIdx].gain.setTargetAtTime(1, this.ctx.currentTime, 0.03);
        }
      } else if (repair === 'restore-primary-rate') {
        primaryEl.playbackRate = expectedRate;
      }
    }
  }

  /**
   * Immediately halts outgoing playback before an async stream resolution starts
   * so manual track switches never keep playing the previous track for seconds.
   */
  prepareManualTrackSwitch(targetTrack?: Track | null) {
    this.clearCrossfadeTimer();
    this.stopMixGuard();
    if (this.pauseFadeTimer) {
      clearTimeout(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }
    this.loadGuard.next();
    this.transitionTriggeredTrackId = null;
    this.stopSpatialLoop();

    if (this.activeMode === 'youtube') {
      this.ytDeck.stop();
    }
    this.decks[0].pause();
    this.decks[1].pause();

    if (this.deckGains && this.ctx) {
      const now = this.ctx.currentTime;
      this.deckGains[0].gain.cancelScheduledValues(now);
      this.deckGains[1].gain.cancelScheduledValues(now);
      this.deckGains[this.activeDeck].gain.setValueAtTime(1, now);
      this.deckGains[this.standbyDeckIndex].gain.setValueAtTime(0, now);
    }

    if (targetTrack) {
      this.currentTrackId = targetTrack.id;
      this.currentTrackMeta = targetTrack;
      this.updateMediaSessionMetadata(targetTrack);
    }

    this.updateSnapshot({
      isPlaying: false,
      loading: true,
      error: null,
      crossfading: false,
      currentTime: 0,
      duration: targetTrack?.durationSec || 0,
      buffered: 0,
    });
  }

  async loadTrack(
    track: Track,
    autoplay = false,
    startSec = 0,
    reason: PlaybackTransitionReason = 'select-new'
  ) {
    const decision = resolvePlaybackTransition(reason, {
      currentPositionSec: this.snapshot.currentTime,
      savedPositionSec: startSec,
      requestedStartSec: startSec,
    });
    if (!decision.shouldTouchAudio) {
      this.updateMediaSessionMetadata(track);
      return;
    }

    const effectiveStartSec = decision.targetPositionSec;
    this.clearStallWatchdog();
    this.stallRecoveryTrackId = null;
    this.stallRecoveryCount = 0;
    const loadToken = this.loadGuard.next();
    const previousTrackId = this.currentTrackId;
    const previousTrackMeta = this.currentTrackMeta;
    this.currentTrackId = track.id;
    this.currentTrackMeta = track;
    this.transitionTriggeredTrackId = null;
    const url = track.streamUrl || `/api/audio/${encodeURIComponent(track.id)}`;

    if (url.startsWith('yt-embed://')) {
      this.clearCrossfadeTimer();
      this.decks[0].pause();
      this.decks[1].pause();
      this.stopSpatialLoop();
      this.activeMode = 'youtube';

      const primaryVid = url.slice('yt-embed://'.length).trim();
      const candidates = [primaryVid, ...(track.backupVideoIds || [])].filter(Boolean);
      const rate = Math.max(0.5, Math.min(2.0, this.audioConfig?.playbackSpeed || 1));

      this.updateSnapshot({
        loading: true,
        error: null,
        duration: track.durationSec || 0,
        currentTime: effectiveStartSec,
        crossfading: false,
      });
      this.updateMediaSessionMetadata(track);
      await this.ytDeck.load(candidates, autoplay, effectiveStartSec, this.volume, this.muted, rate);
      return;
    }

    if (this.activeMode === 'youtube') {
      this.ytDeck.stop();
      this.activeMode = 'html5';
    }

    const resolvedHref = new URL(url, window.location.origin).href;

    if (track.missing && !track.streamUrl) {
      this.activeEl.pause();
      this.standbyEl.pause();
      this.updateSnapshot({
        isPlaying: false,
        loading: false,
        currentTime: 0,
        duration: track.durationSec || 0,
        crossfading: false,
        error: `Local audio file "${track.filePath}" is missing from disk. Rescan library or restore the file.`,
      });
      return;
    }

    const baseCrossfadeSec = Math.max(0, Math.min(12, this.audioConfig?.crossfadeSec ?? 3));
    const plannerMode: 'crossmix' | 'auto-crossfade' | 'manual-crossfade' | 'gapless' | 'off' =
      this.transitionMode === 'off'
        ? 'off'
        : this.transitionMode === 'gapless'
          ? 'gapless'
          : this.transitionMode === 'crossmix' || this.transitionMode === 'automix'
            ? 'crossmix'
            : this.transitionMode === 'manual-crossfade' || this.transitionMode === 'crossfade'
              ? 'manual-crossfade'
              : 'auto-crossfade';

    let crossfadeSec = baseCrossfadeSec;
    let transitionCurve: TransitionCurveKind = 'equal-power';

    if (previousTrackMeta && previousTrackMeta.id !== track.id) {
      const plan = planAutoMixTransition({
        outgoing: {
          id: previousTrackMeta.id,
          title: previousTrackMeta.title,
          artist: previousTrackMeta.artist,
          album: previousTrackMeta.album,
          durationSec: previousTrackMeta.durationSec || this.snapshot.duration || 0,
        },
        incoming: {
          id: track.id,
          title: track.title,
          artist: track.artist,
          album: track.album,
          durationSec: track.durationSec || 0,
        },
        requestedBlendSec:
          plannerMode === 'crossmix'
            ? Math.max(3.5, Math.min(9, baseCrossfadeSec || 5.5))
            : plannerMode === 'auto-crossfade'
              ? Math.max(2, Math.min(6, baseCrossfadeSec || 3.5))
              : baseCrossfadeSec,
        mode: plannerMode,
        respectAlbumBoundaries: true,
      });
      crossfadeSec = plan.blendSec;
      transitionCurve = plan.curve;
      this.lastTransitionReason = plan.reason;
    } else if (plannerMode === 'off' || plannerMode === 'gapless') {
      crossfadeSec = 0;
    }

    const canOverlapCrossfade =
      decision.allowCrossfade &&
      autoplay &&
      crossfadeSec >= 0.35 &&
      previousTrackId !== null &&
      previousTrackId !== track.id &&
      !this.activeEl.paused &&
      this.activeEl.currentTime > 0.2;

    const canPreparedSwap =
      decision.allowCrossfade &&
      this.preloadedTrackId === track.id &&
      this.preloadedUrl === resolvedHref &&
      this.standbyEl.readyState >= 1 &&
      !this.standbyEl.error;

    this.clearCrossfadeTimer();

    if (canOverlapCrossfade || canPreparedSwap) {
      const outgoingIdx = this.activeDeck;
      const incomingIdx = this.standbyDeckIndex;
      const outgoingEl = this.decks[outgoingIdx];
      const incomingEl = this.decks[incomingIdx];

      if (incomingEl.src !== resolvedHref) {
        this.pendingSeekSec[incomingIdx] = effectiveStartSec > 0 ? effectiveStartSec : 0;
        incomingEl.src = url;
        incomingEl.load();
      } else {
        this.pendingSeekSec[incomingIdx] = null;
        if (incomingEl.readyState >= 1) {
          incomingEl.currentTime = effectiveStartSec;
        } else {
          this.pendingSeekSec[incomingIdx] = effectiveStartSec;
        }
      }
      incomingEl.playbackRate = Math.max(0.5, Math.min(2.0, this.audioConfig?.playbackSpeed || 1));

      this.activeDeck = incomingIdx;
      this.preloadedTrackId = null;
      this.preloadedUrl = null;

      this.updateSnapshot({
        loading: !canPreparedSwap,
        error: null,
        duration: track.durationSec || (Number.isFinite(incomingEl.duration) ? incomingEl.duration : 0),
        currentTime: effectiveStartSec,
        activeDeck: incomingIdx,
        crossfading: canOverlapCrossfade,
      });

      this.updateMediaSessionMetadata(track);

      if (autoplay) {
        this.ensureGraph();
        if (this.ctx && this.ctx.state === 'suspended') {
          await this.ctx.resume();
        }
        if (!this.loadGuard.isCurrent(loadToken)) return;

        if (canOverlapCrossfade && this.deckGains && this.ctx) {
          // Verify incoming deck has buffered enough audio before fading out the outgoing deck
          if (incomingEl.readyState < 2) {
            await new Promise<void>((resolveReady) => {
              let settled = false;
              const done = () => {
                if (settled) return;
                settled = true;
                incomingEl.removeEventListener('canplay', done);
                incomingEl.removeEventListener('error', done);
                clearTimeout(readyTimer);
                resolveReady();
              };
              const readyTimer = setTimeout(done, 1200);
              incomingEl.addEventListener('canplay', done, { once: true });
              incomingEl.addEventListener('error', done, { once: true });
            });
            if (!this.loadGuard.isCurrent(loadToken)) return;
          }

          const now = this.ctx.currentTime;
          const outGain = this.deckGains[outgoingIdx].gain;
          const inGain = this.deckGains[incomingIdx].gain;
          this.mixStartedAtMs = Date.now();

          outGain.cancelScheduledValues(now);
          inGain.cancelScheduledValues(now);

          // Sample equal-power / S-curve envelope so crossfade loudness remains smooth
          const STEPS = 32;
          const outCurve = new Float32Array(STEPS);
          const inCurve = new Float32Array(STEPS);
          const startOut = Math.max(0.001, outGain.value);
          for (let i = 0; i < STEPS; i++) {
            const g = computeTransitionGains(i / (STEPS - 1), transitionCurve);
            outCurve[i] = Math.max(0.0001, g.outGain * startOut);
            inCurve[i] = Math.max(0.0001, g.inGain);
          }

          outGain.setValueCurveAtTime(outCurve, now, crossfadeSec);
          inGain.setValueCurveAtTime(inCurve, now, crossfadeSec);

          this.crossfadeTimer = setTimeout(() => {
            outgoingEl.pause();
            outgoingEl.currentTime = 0;
            this.mixStartedAtMs = 0;
            this.updateSnapshot({ crossfading: false });
          }, Math.round(crossfadeSec * 1000) + 80);
        } else {
          outgoingEl.pause();
          outgoingEl.currentTime = 0;
          if (this.deckGains && this.ctx) {
            const now = this.ctx.currentTime;
            this.deckGains[outgoingIdx].gain.setValueAtTime(0, now);
            this.deckGains[incomingIdx].gain.setValueAtTime(1, now);
          }
        }

        try {
          await incomingEl.play();
        } catch (err) {
          if (!this.loadGuard.isCurrent(loadToken)) return;
          const friendly = formatFriendlyPlaybackError(err);
          if (friendly) {
            this.updateSnapshot({
              isPlaying: false,
              loading: false,
              crossfading: false,
              error: friendly,
            });
          } else if (this.currentTrackId && this.playbackErrorCallback) {
            this.playbackErrorCallback(this.currentTrackId, this.snapshot.currentTime);
          }
        }
      } else {
        outgoingEl.pause();
        this.updateSnapshot({ loading: false, crossfading: false });
      }
      return;
    }

    // Standard single-deck load with deferred seek & explicit same-track restart support
    this.standbyEl.pause();
    if (this.deckGains && this.ctx) {
      const now = this.ctx.currentTime;
      this.deckGains[this.activeDeck].gain.cancelScheduledValues(now);
      this.deckGains[this.standbyDeckIndex].gain.cancelScheduledValues(now);
      this.deckGains[this.activeDeck].gain.setValueAtTime(1, now);
      this.deckGains[this.standbyDeckIndex].gain.setValueAtTime(0, now);
    }

    this.updateSnapshot({
      loading: true,
      error: null,
      duration: track.durationSec || (Number.isFinite(this.activeEl.duration) ? this.activeEl.duration : 0),
      currentTime: effectiveStartSec,
      crossfading: false,
    });

    const deckIdx = this.activeDeck;
    const isSameSrc = this.activeEl.src === resolvedHref;

    if (!isSameSrc) {
      // Queue seek BEFORE calling load() so loadedmetadata/canplay restores exact position reliably
      this.pendingSeekSec[deckIdx] = effectiveStartSec > 0 ? effectiveStartSec : null;
      this.activeEl.src = url;
      this.activeEl.load();
    } else if (decision.forceResetToZero) {
      this.pendingSeekSec[deckIdx] = null;
      if (this.activeEl.readyState >= 1) {
        this.activeEl.currentTime = 0;
      } else {
        this.pendingSeekSec[deckIdx] = 0;
      }
    } else if (effectiveStartSec > 0 && Math.abs((this.activeEl.currentTime || 0) - effectiveStartSec) > 0.75) {
      if (this.activeEl.readyState >= 1) {
        this.activeEl.currentTime = effectiveStartSec;
      } else {
        this.pendingSeekSec[deckIdx] = effectiveStartSec;
      }
    }

    if (this.audioConfig) {
      this.activeEl.playbackRate = Math.max(0.5, Math.min(2.0, this.audioConfig.playbackSpeed || 1));
    }

    this.updateMediaSessionMetadata(track);

    if (autoplay) {
      await this.play();
    } else {
      this.updateSnapshot({ loading: false });
    }
  }

  private updateMediaSessionMetadata(track: Track) {
    if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist,
          album: track.album,
          artwork: track.artworkUrl
            ? [{ src: track.artworkUrl, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        });
      } catch {
        // Ignore if unsupported
      }
    }
  }

  async play() {
    if (this.activeMode === 'youtube') {
      if (!this.ytDeck.isActive()) {
        if (this.currentTrackId && this.playbackErrorCallback) {
          this.playbackErrorCallback(this.currentTrackId, this.snapshot.currentTime);
        }
        return;
      }
      this.ytDeck.play();
      return;
    }

    if (!this.activeEl.getAttribute('src')) {
      if (this.currentTrackId && this.playbackErrorCallback) {
        this.playbackErrorCallback(this.currentTrackId, this.snapshot.currentTime);
      }
      return;
    }

    this.ensureGraph();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (this.pauseFadeTimer) {
      clearTimeout(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }

    if (this.deckGains && this.ctx && !this.snapshot.crossfading) {
      const now = this.ctx.currentTime;
      this.deckGains[this.activeDeck].gain.setTargetAtTime(1, now, 0.02);
      this.deckGains[this.standbyDeckIndex].gain.setTargetAtTime(0, now, 0.02);
    }

    const targetVol = this.muted ? 0 : this.volume;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      if (this.transportFadeEnabled && targetVol > 0) {
        this.masterGain.gain.setValueAtTime(0.0001, now);
        this.masterGain.gain.linearRampToValueAtTime(targetVol, now + 0.14);
      } else {
        this.masterGain.gain.setValueAtTime(targetVol, now);
      }
    }

    try {
      await this.activeEl.play();
    } catch (err) {
      const friendly = formatFriendlyPlaybackError(err);
      if (friendly) {
        this.updateSnapshot({
          isPlaying: false,
          loading: false,
          error: friendly,
        });
      } else if (this.currentTrackId && this.playbackErrorCallback) {
        this.playbackErrorCallback(this.currentTrackId, this.snapshot.currentTime);
      }
    }
  }

  pause() {
    this.clearCrossfadeTimer();
    if (this.pauseFadeTimer) {
      clearTimeout(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }
    if (this.activeMode === 'youtube') {
      this.ytDeck.pause();
      return;
    }
    if (this.transportFadeEnabled && this.masterGain && this.ctx && !this.activeEl.paused) {
      const now = this.ctx.currentTime;
      const currentGain = Math.max(0.0001, this.masterGain.gain.value);
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(currentGain, now);
      this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.12);
      this.updateSnapshot({ isPlaying: false, crossfading: false });
      this.pauseFadeTimer = setTimeout(() => {
        this.pauseFadeTimer = null;
        this.activeEl.pause();
        this.standbyEl.pause();
        if (this.masterGain && this.ctx) {
          this.masterGain.gain.setValueAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime);
        }
      }, 125);
      return;
    }
    this.activeEl.pause();
    this.standbyEl.pause();
    if (this.snapshot.crossfading) {
      this.updateSnapshot({ crossfading: false });
    }
  }

  async togglePlay() {
    if (this.activeMode === 'youtube') {
      if (this.snapshot.isPlaying) {
        this.pause();
      } else {
        await this.play();
      }
      return;
    }
    if (this.activeEl.paused) {
      await this.play();
    } else {
      this.pause();
    }
  }

  seek(timeSec: number) {
    if (this.activeMode === 'youtube') {
      const dur = this.snapshot.duration || 0;
      const clamped = dur > 0 ? Math.max(0, Math.min(dur, timeSec)) : Math.max(0, timeSec);
      this.ytDeck.seek(clamped);
      this.updateSnapshot({ currentTime: clamped });
      return;
    }
    const dur = Number.isFinite(this.activeEl.duration)
      ? this.activeEl.duration
      : this.snapshot.duration;
    const clamped = Math.max(0, Math.min(dur || 0, timeSec));
    if (this.activeEl.readyState >= 1) {
      this.activeEl.currentTime = clamped;
      this.pendingSeekSec[this.activeDeck] = null;
    } else {
      this.pendingSeekSec[this.activeDeck] = clamped;
    }
    this.updateSnapshot({ currentTime: clamped });
  }

  setVolume(vol: number, muted: boolean) {
    this.volume = Math.max(0, Math.min(1, vol));
    this.muted = muted;
    this.ytDeck.setVolume(this.volume, this.muted);
    const effective = this.muted ? 0 : this.volume;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(effective, this.ctx.currentTime, 0.02);
    } else {
      this.decks[0].volume = effective;
      this.decks[1].volume = effective;
    }
    if (this.pauseOnMute && (this.muted || effective === 0) && this.snapshot.isPlaying) {
      this.pause();
    }
  }

  applyAudioConfig(cfg: AppSettings['audioConfig']) {
    this.audioConfig = { ...cfg };
    const rate = Math.max(0.5, Math.min(2.0, cfg.playbackSpeed || 1));
    this.decks[0].playbackRate = rate;
    this.decks[1].playbackRate = rate;
    this.ytDeck.setPlaybackRate(rate);

    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    if (this.preampNode) {
      const linearPreamp = Math.pow(10, (cfg.preampDb || 0) / 20);
      this.preampNode.gain.setTargetAtTime(linearPreamp, now, 0.03);
    }

    if (this.bassNode) {
      this.bassNode.gain.setTargetAtTime(cfg.eqEnabled ? cfg.bassBoost || 0 : 0, now, 0.03);
    }

    this.eqNodes.forEach((node, idx) => {
      const gain = cfg.eqEnabled ? (cfg.eqGains[idx] ?? 0) : 0;
      node.gain.setTargetAtTime(Math.max(-12, Math.min(12, gain)), now, 0.03);
    });

    this.updateDspBypassRouting();
    if (this.dryGain && this.wetGain) {
      const mix = Math.max(0, Math.min(1, cfg.reverbMix || 0));
      this.dryGain.gain.setTargetAtTime(1 - mix * 0.45, now, 0.04);
      this.wetGain.gain.setTargetAtTime(mix * 0.85, now, 0.04);
    }

    if (this.panner) {
      if (cfg.spatialMode === 'off') {
        this.stopSpatialLoop();
        this.panner.pan.setTargetAtTime(0, now, 0.04);
        this.updateSnapshot({ spatialPan: 0 });
      } else if (cfg.spatialMode === '3d') {
        this.stopSpatialLoop();
        const az = Math.max(-1, Math.min(1, cfg.spatialAzimuth || 0));
        this.panner.pan.setTargetAtTime(az, now, 0.04);
        this.updateSnapshot({ spatialPan: az });
      } else if (cfg.spatialMode === '8d') {
        this.startSpatialLoopIfNeeded();
      }
    }
  }

  private startSpatialLoopIfNeeded() {
    if (this.audioConfig?.spatialMode !== '8d' || this.activeEl.paused || !this.panner || !this.ctx) {
      return;
    }
    if (this.orbitRaf !== null) return;
    this.lastOrbitTs = performance.now();

    const step = (ts: number) => {
      if (this.audioConfig?.spatialMode !== '8d' || this.activeEl.paused || !this.panner || !this.ctx) {
        this.orbitRaf = null;
        return;
      }
      const dt = (ts - this.lastOrbitTs) / 1000;
      this.lastOrbitTs = ts;
      const speedHz = this.audioConfig.spatialSpeed || 0.16;
      this.orbitPhase += dt * speedHz * Math.PI * 2;
      const pan = Math.sin(this.orbitPhase) * 0.88;
      this.panner.pan.setTargetAtTime(pan, this.ctx.currentTime, 0.04);
      this.orbitRaf = requestAnimationFrame(step);
    };

    this.orbitRaf = requestAnimationFrame(step);
  }

  private stopSpatialLoop() {
    if (this.orbitRaf !== null) {
      cancelAnimationFrame(this.orbitRaf);
      this.orbitRaf = null;
    }
  }

  setAnalyserSmoothness(smoothing: number) {
    if (this.analyser) {
      this.analyser.smoothingTimeConstant = Math.max(0.3, Math.min(0.95, smoothing));
    }
  }

  getFrequencyData(): Uint8Array {
    if (!this.analyser || this.activeEl.paused || this.activeMode !== 'html5') {
      this.freqBuffer.fill(0);
      return this.freqBuffer;
    }
    this.analyser.getByteFrequencyData(this.freqBuffer);
    return this.freqBuffer;
  }

  getTimeDomainData(): Uint8Array {
    if (!this.analyser || this.activeEl.paused || this.activeMode !== 'html5') {
      this.timeByteBuffer.fill(128);
      return this.timeByteBuffer;
    }
    this.analyser.getByteTimeDomainData(this.timeByteBuffer);
    return this.timeByteBuffer;
  }

  private measureAnalyserRms(analyser: AnalyserNode | undefined): number {
    if (!analyser || this.activeEl.paused) return 0;
    analyser.getFloatTimeDomainData(this.busMeterBuf);
    let sumSq = 0;
    for (let i = 0; i < this.busMeterBuf.length; i++) {
      const s = this.busMeterBuf[i];
      sumSq += s * s;
    }
    return Math.min(1, Math.sqrt(sumSq / this.busMeterBuf.length) * 3.2);
  }

  getPeakLevelDb(): AudioMeterSnapshot {
    if (!this.analyser || this.activeEl.paused || this.activeMode !== 'html5') {
      return {
        rmsDb: -60,
        peakDb: -60,
        lufs: -60,
        clipping: false,
        leftLevel: 0,
        rightLevel: 0,
        busLevels: { vocals: 0, bass: 0, instruments: 0, master: 0 },
      };
    }
    this.analyser.getFloatTimeDomainData(this.timeBuffer);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.timeBuffer.length; i++) {
      const s = Math.abs(this.timeBuffer[i]);
      sumSq += s * s;
      if (s > peak) peak = s;
    }
    const rms = Math.sqrt(sumSq / this.timeBuffer.length);
    const rmsDb = rms > 0.0001 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
    const peakDb = peak > 0.0001 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
    // Approximate momentary EBU R128 integrated loudness offset (-0.691 dB K-weighting approximation)
    const lufs = rmsDb > -59 ? Math.max(-60, rmsDb - 0.691) : -60;

    const masterLvl = Math.min(1, rms * 3.2);
    const leftLvl = this.leftAnalyser ? this.measureAnalyserRms(this.leftAnalyser) : masterLvl;
    const rightLvl = this.rightAnalyser ? this.measureAnalyserRms(this.rightAnalyser) : masterLvl;

    return {
      rmsDb: Number(rmsDb.toFixed(1)),
      peakDb: Number(peakDb.toFixed(1)),
      lufs: Number(lufs.toFixed(1)),
      clipping: peak >= 0.98,
      leftLevel: this.monoAudio ? masterLvl : leftLvl,
      rightLevel: this.monoAudio ? masterLvl : rightLvl,
      busLevels: {
        bass: this.measureAnalyserRms(this.busAnalysers?.bass),
        vocals: this.measureAnalyserRms(this.busAnalysers?.vocals),
        instruments: this.measureAnalyserRms(this.busAnalysers?.instruments),
        master: masterLvl,
      },
    };
  }

  async setOutputDevice(deviceId: string): Promise<{ ok: boolean; message: string }> {
    const sinkTarget = deviceId === 'default' ? '' : deviceId;
    const el0 = this.decks[0] as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    const el1 = this.decks[1] as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    if (typeof el0.setSinkId !== 'function') {
      return {
        ok: false,
        message: 'Output device routing is unavailable in this browser runtime; system default output is used.',
      };
    }
    try {
      await Promise.all([el0.setSinkId(sinkTarget), el1.setSinkId?.(sinkTarget)]);
      return { ok: true, message: 'Audio output device switched on both playback decks.' };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to switch audio output device.',
      };
    }
  }

  getContextSampleRate(): number {
    return this.ctx?.sampleRate || 48000;
  }

  getMixGuardStats(): { repairsApplied: number; lastRepair: string | null; lastTransitionReason: string | null } {
    return {
      repairsApplied: this.mixGuardRepairs,
      lastRepair: this.lastMixGuardRepair,
      lastTransitionReason: this.lastTransitionReason,
    };
  }

  getCurrentTrackId() {
    return this.currentTrackId;
  }

  /**
   * Compatibility shim: the newer app shell reads a live playback clock for
   * floating lyrics / stats. Cool's engine owns the same state, so expose it.
   */
  getLivePlaybackClock(): {
    currentTime: number;
    duration: number;
    playbackRate: number;
    isPlaying: boolean;
    trackId: string | null;
  } {
    if (this.activeMode === 'youtube') {
      return {
        currentTime: this.snapshot.currentTime || 0,
        duration: this.snapshot.duration || 0,
        playbackRate: Math.max(0.5, Math.min(2, this.audioConfig?.playbackSpeed || 1)),
        isPlaying: this.snapshot.isPlaying,
        trackId: this.currentTrackId,
      };
    }
    const el = this.activeEl;
    const realDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : this.snapshot.duration;
    return {
      currentTime: Number.isFinite(el.currentTime) ? el.currentTime : this.snapshot.currentTime || 0,
      duration: realDur || 0,
      playbackRate: Math.max(0.5, Math.min(2, this.audioConfig?.playbackSpeed || 1)),
      isPlaying: !el.paused && !el.ended,
      trackId: this.currentTrackId,
    };
  }

  /** Compatibility shim: Cool's engine has no crossfade-revert path. */
  onCrossfadeRevert(cb: ((trackId: string) => void) | null): void {
    this.crossfadeRevertCallback = cb;
  }

  /** Compatibility shim: no AutoAdvanceCoordinator in Cool's engine. */
  resetAutoAdvanceForRepeatOne(): void {
    // Repeat-one is enforced by the app shell; nothing to reset here.
  }
}

export const audioEngine = new StyopifyAudioEngine();
