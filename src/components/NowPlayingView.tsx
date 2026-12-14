import { useEffect, useId, useMemo, useState } from 'react';
import {
  Captions,
  ChevronDown,
  Heart,
  ListOrdered,
  Maximize2,
  Pause,
  Play,
  Quote,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  X,
} from 'lucide-react';
import { STYOPIFY_PLAYER_STYLES } from '../core/colorLogic';
import { findActiveLyricState, parseAnyLyricsToCanonical } from '../core/lyricsEngine';
import { formatDuration } from '../core/queueLogic';
import type {
  AppSettings,
  LyricsCandidateSummary,
  LyricsProviderAttempt,
  PlayerStyle,
  RepeatMode,
  Track,
  VisualizerStyle,
} from '../core/types';
import { ArtworkBackdrop, useCoverPalette } from './ArtworkBackdrop';
import { TrackArtwork } from './TrackArtwork';
import { SpectrumCanvas } from './SpectrumCanvas';
import { LyricsView } from './LyricsView';

interface NowPlayingViewProps {
  open: boolean;
  track: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  settings: AppSettings;
  floatingLyricsOpen: boolean;
  onClose: () => void;
  onChangeStyle: (style: PlayerStyle) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: (track: Track) => void;
  onToggleFloatingLyrics: () => void;
  onOpenQueue: () => void;
  onOpenAudioLab: () => void;
  onUpdateTrackLyrics: (trackId: string, lyricsRaw: string, provider: string, offsetMs: number) => Promise<void>;
  onFetchOnlineLyrics: (
    track: Track,
    forceRefresh?: boolean
  ) => Promise<{
    ok: boolean;
    message: string;
    attempts?: LyricsProviderAttempt[];
    candidates?: LyricsCandidateSummary[];
    attribution?: string;
  }>;
  onChangeVisualizerStyle?: (style: VisualizerStyle) => void;
}

const WAVE_WIDTH = 1000;
const WAVE_HEIGHT = 34;
const WAVE_AMPLITUDE = 6;
const WAVE_WAVELENGTH = 132;

function waveYAt(x: number): number {
  return (
    WAVE_HEIGHT / 2 -
    Math.sin((x / WAVE_WAVELENGTH) * Math.PI * 2) * WAVE_AMPLITUDE
  );
}

function buildWavePath(width = WAVE_WIDTH): string {
  let d = `M 0 ${waveYAt(0).toFixed(2)}`;
  for (let x = 2; x <= width; x += 2) {
    d += ` L ${x} ${waveYAt(x).toFixed(2)}`;
  }
  return d;
}

/** Liquid sine-wave scrubber used by the Wave deck and the Player Bar. */
export function WaveSeek({
  currentTime,
  duration,
  onSeek,
  accentColor,
  ariaLabel = 'Wave seek bar',
  compact = false,
  isPlaying = false,
}: {
  currentTime: number;
  duration: number;
  onSeek: (sec: number) => void;
  accentColor: string;
  ariaLabel?: string;
  compact?: boolean;
  isPlaying?: boolean;
}) {
  const clipId = useId().replace(/:/g, '');
  const safeDur = duration > 0 ? duration : 1;
  const pct = Math.max(0, Math.min(1, currentTime / safeDur));
  const path = useMemo(() => buildWavePath(), []);
  const knobY = waveYAt(pct * WAVE_WIDTH);
  const knobTopPct = (knobY / WAVE_HEIGHT) * 100;
  const height = compact ? 26 : 40;

  return (
    <div className="relative w-full group/wave" data-testid="wave-seek">
      <div className="relative w-full" style={{ height }}>
        <svg
          viewBox={`0 0 ${WAVE_WIDTH} ${WAVE_HEIGHT}`}
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full overflow-visible"
          aria-hidden="true"
        >
          <defs>
            <clipPath id={clipId}>
              <rect x="0" y="0" width={WAVE_WIDTH * pct} height={WAVE_HEIGHT} />
            </clipPath>
          </defs>
          <path
            d={path}
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={compact ? 3 : 4.5}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={path}
            fill="none"
            stroke="#F6EEDF"
            strokeWidth={compact ? 3.4 : 5.5}
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            clipPath={`url(#${clipId})`}
            style={{ filter: isPlaying ? `drop-shadow(0 0 8px ${accentColor}77)` : undefined }}
          />
        </svg>
        <span
          aria-hidden="true"
          className="absolute rounded-full border-2 shadow-lg transition-[left,top] duration-150 ease-linear"
          style={{
            left: `${pct * 100}%`,
            top: `${knobTopPct}%`,
            width: compact ? 12 : 17,
            height: compact ? 12 : 17,
            transform: 'translate(-50%, -50%)',
            backgroundColor: '#F6EEDF',
            borderColor: 'rgba(255,255,255,0.92)',
            boxShadow: `0 0 16px ${accentColor}66`,
          }}
        />
        <input
          type="range"
          aria-label={ariaLabel}
          min={0}
          max={safeDur}
          step={0.1}
          value={Math.min(currentTime, safeDur)}
          onChange={(e) => onSeek(Number(e.target.value))}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </div>
      <div className="flex justify-between font-mono-tabular text-[11px] text-white/55 mt-0.5">
        <span>{formatDuration(currentTime)}</span>
        <span>-{formatDuration(Math.max(0, safeDur - currentTime))}</span>
      </div>
    </div>
  );
}

export function NowPlayingView({
  open,
  track,
  isPlaying,
  currentTime,
  duration,
  shuffle,
  repeatMode,
  settings,
  floatingLyricsOpen,
  onClose,
  onChangeStyle,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onToggleFloatingLyrics,
  onOpenQueue,
  onOpenAudioLab,
  onUpdateTrackLyrics,
  onFetchOnlineLyrics,
  onChangeVisualizerStyle,
}: NowPlayingViewProps) {
  const [clockText, setClockText] = useState('');
  const [fullscreenVis, setFullscreenVis] = useState(false);
  const [quoteCopied, setQuoteCopied] = useState(false);

  const artworkUrl = track?.artworkUrl || '';
  const palette = useCoverPalette(artworkUrl, settings.accentColor);

  useEffect(() => {
    if (!open || settings.playerStyle !== 'bedside') return;
    const updateClock = () => {
      const now = new Date();
      setClockText(
        now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
      );
    };
    updateClock();
    const t = setInterval(updateClock, 1000);
    return () => clearInterval(t);
  }, [open, settings.playerStyle]);

  const style = settings.playerStyle;
  const safeDur = duration > 0 ? duration : track?.durationSec || 1;
  const pct = Math.min(100, (currentTime / safeDur) * 100);
  const ambientColor = palette.vibrant || track?.accentColor || settings.accentColor;
  const bgMode = settings.playerBackground || 'ambient';
  const stageMode: 'ambient' | 'gradient' | 'solid' =
    settings.performanceMode || bgMode === 'solid'
      ? 'solid'
      : bgMode === 'gradient'
        ? 'gradient'
        : 'ambient';
  const artistLine = track?.artist?.trim() || '';
  const albumLine = track?.album?.trim() || '';
  const subLine = [artistLine, albumLine].filter(Boolean).join(' · ');

  const canonicalLyrics = useMemo(
    () => (track?.lyricsRaw ? parseAnyLyricsToCanonical(track.lyricsRaw) : null),
    [track?.lyricsRaw]
  );

  const activeLyric = useMemo(() => {
    if (!track || !canonicalLyrics || canonicalLyrics.lines.length === 0) return null;
    const state = findActiveLyricState(canonicalLyrics, currentTime, track.lyricsOffsetMs || 0);
    const line = state.lineIndex >= 0 ? canonicalLyrics.lines[state.lineIndex] : null;
    return line && line.text.trim() ? line.text.trim() : null;
  }, [canonicalLyrics, track?.lyricsOffsetMs, currentTime]);

  if (!open || !track) return null;

  const handleCopyQuote = () => {
    const quote = activeLyric
      ? `“${activeLyric}” — ${track.title} · ${track.artist}`
      : `${track.title} — ${track.artist}`;
    try {
      void navigator.clipboard?.writeText(quote).then(
        () => {
          setQuoteCopied(true);
          window.setTimeout(() => setQuoteCopied(false), 1600);
        },
        () => undefined
      );
    } catch {
      /* clipboard unavailable: keep the deck silent */
    }
  };

  const glassChip =
    'px-2.5 py-1.5 text-xs font-medium bg-black/35 border border-white/12 text-white/70 hover:text-white hover:bg-black/50 backdrop-blur-md styopify-transition whitespace-nowrap';

  const renderTransport = (compactSize = false, squarePlay = false, includeModes = true) => (
    <div className="flex items-center justify-between gap-4 w-full">
      {includeModes ? (
        <button
          type="button"
          onClick={onToggleShuffle}
          aria-label="Toggle shuffle"
          className="p-2 rounded-full text-white/60 hover:text-white hover:bg-white/10 styopify-transition"
          style={{ color: shuffle ? settings.accentColor : undefined }}
        >
          <Shuffle size={compactSize ? 16 : 18} />
        </button>
      ) : (
        <span className="w-9" aria-hidden="true" />
      )}
      <button
        type="button"
        onClick={onPrev}
        aria-label="Previous track"
        className="p-2.5 text-white/85 hover:text-white styopify-transition"
      >
        <SkipBack size={compactSize ? 20 : 22} />
      </button>
      <button
        type="button"
        onClick={onTogglePlay}
        aria-label={isPlaying ? 'Pause' : 'Play'}
        className={`${
          compactSize ? (squarePlay ? 'w-14 h-12' : 'w-12 h-12') : squarePlay ? 'w-[68px] h-[58px]' : 'w-14 h-14'
        } ${squarePlay ? 'rounded-[18px]' : 'rounded-full'} flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 styopify-transition`}
        style={{
          backgroundColor: settings.accentColor,
          color: 'var(--styopify-accent-ink)',
          boxShadow: `0 10px 34px ${settings.accentColor}33`,
        }}
      >
        {isPlaying ? (
          <Pause size={compactSize ? 20 : squarePlay ? 30 : 24} fill="currentColor" />
        ) : (
          <Play size={compactSize ? 20 : squarePlay ? 30 : 24} fill="currentColor" className="ml-0.5" />
        )}
      </button>
      <button
        type="button"
        onClick={onNext}
        aria-label="Next track"
        className="p-2.5 text-white/85 hover:text-white styopify-transition"
      >
        <SkipForward size={compactSize ? 20 : 22} />
      </button>
      {includeModes ? (
        <button
          type="button"
          onClick={onCycleRepeat}
          aria-label={`Repeat mode ${repeatMode}`}
          className="p-2 rounded-full text-white/60 hover:text-white hover:bg-white/10 styopify-transition"
          style={{ color: repeatMode !== 'off' ? settings.accentColor : undefined }}
        >
          {repeatMode === 'one' ? (
            <Repeat1 size={compactSize ? 16 : 18} />
          ) : (
            <Repeat size={compactSize ? 16 : 18} />
          )}
        </button>
      ) : (
        <span className="w-9" aria-hidden="true" />
      )}
    </div>
  );

  const renderSeekBar = (ariaLabel = 'Now Playing seek bar') => (
    <div className="space-y-1.5 w-full">
      <div className="relative flex items-center">
        <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden pointer-events-none">
          <div
            className="h-full rounded-full"
            style={{ width: `${pct}%`, backgroundColor: settings.accentColor }}
          />
        </div>
        <input
          type="range"
          aria-label={ariaLabel}
          min={0}
          max={safeDur}
          step={0.1}
          value={Math.min(currentTime, safeDur)}
          onChange={(e) => onSeek(Number(e.target.value))}
          className="styopify-slider-overlay absolute inset-0 w-full"
        />
      </div>
      <div className="flex justify-between font-mono-tabular text-xs text-white/55">
        <span>{formatDuration(currentTime)}</span>
        <span>{formatDuration(safeDur)}</span>
      </div>
    </div>
  );

  const renderWaveSeek = (ariaLabel = 'Wave seek bar') => (
    <WaveSeek
      currentTime={currentTime}
      duration={safeDur}
      onSeek={onSeek}
      accentColor={settings.accentColor}
      ariaLabel={ariaLabel}
      isPlaying={isPlaying}
    />
  );

  const renderLike = (size = 19) => (
    <button
      type="button"
      onClick={() => onToggleLike(track)}
      aria-label={track.liked ? 'Unlike track' : 'Like track'}
      className="p-2.5 rounded-full bg-black/30 border border-white/12 text-white/80 hover:text-white hover:bg-black/50 backdrop-blur-md styopify-transition"
    >
      <Heart
        size={size}
        fill={track.liked ? settings.accentColor : 'none'}
        style={track.liked ? { color: settings.accentColor } : undefined}
      />
    </button>
  );

  const lyricsStage = (
    <div className="relative flex-1 min-h-0 w-full max-w-6xl mx-auto px-5 sm:px-10 pt-14 pb-16">
      <LyricsView
        track={track}
        currentTime={currentTime}
        accentColor={settings.accentColor}
        rtlAuto={settings.rtlLyricsAuto}
        minimal
        lyricsStyle={settings.lyricsStyle}
        lyricsTextSize={settings.lyricsTextSize}
        lyricsLineSpacing={settings.lyricsLineSpacing}
        lyricsTextAlign={settings.lyricsTextAlign}
        lyricsAccentColor={settings.lyricsAccentColor}
        showRomanization={false}
        showTranslation={false}
        onSeek={onSeek}
        onUpdateTrackLyrics={onUpdateTrackLyrics}
        onFetchOnlineLyrics={onFetchOnlineLyrics}
      />
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Expanded Now Playing"
      className="fixed inset-0 z-50 flex flex-col overflow-hidden styopify-page-enter text-white"
      style={{ backgroundColor: '#040406' }}
    >
      {style === 'bedside' ? (
        <>
          <div className="absolute inset-0 opacity-30">
            <ArtworkBackdrop
              artworkUrl={artworkUrl}
              palette={palette}
              settings={{ ...settings, performanceMode: true }}
              mode="ambient"
              scrim="center"
              scrimStrength={0.8}
            />
          </div>
          <div className="absolute inset-0 bg-black/48" />
        </>
      ) : (
        <ArtworkBackdrop
          artworkUrl={artworkUrl}
          palette={palette}
          settings={settings}
          mode={stageMode}
          scrim={style === 'lyrics' ? 'center' : 'bottom'}
          sharp={style === 'wave'}
        />
      )}
      {style === 'lyrics' && (
        <div aria-hidden="true" className="absolute inset-0 bg-black/25 pointer-events-none" />
      )}

      {style === 'lyrics' ? (
        /* Lyrics stage: zero persistent chrome. Back + variant switcher fade in on hover/focus only. */
        <header className="absolute top-0 left-0 right-0 z-30 p-3 opacity-0 hover:opacity-100 focus-within:opacity-100 transition-opacity duration-300">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              aria-label="Collapse Now Playing"
              className={`${glassChip} flex items-center gap-1.5 shrink-0`}
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <ChevronDown size={15} /> Back
            </button>

            <div
              role="tablist"
              aria-label="Now Playing Layout Style"
              className="flex items-center gap-0.5 p-0.5 bg-black/35 border border-white/10 backdrop-blur-md overflow-x-auto"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              {STYOPIFY_PLAYER_STYLES.map((opt) => {
                const active = style === opt.id;
                return (
                  <button
                    key={opt.id}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => onChangeStyle(opt.id)}
                    className="px-2.5 py-1 text-xs font-medium whitespace-nowrap styopify-transition rounded-[6px]"
                    style={{
                      backgroundColor: active ? settings.accentColor : 'transparent',
                      color: active ? 'var(--styopify-accent-ink)' : 'rgba(255,255,255,0.62)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </header>
      ) : (
        /* Top Header */
        <header
          className={`relative z-20 flex items-center justify-between gap-2 px-4 py-3 ${
            style === 'wave'
              ? 'opacity-0 hover:opacity-100 focus-within:opacity-100 transition-opacity duration-300'
              : ''
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Collapse Now Playing"
            className={`${glassChip} flex items-center gap-1.5 shrink-0`}
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <ChevronDown size={15} /> Back
          </button>

          <div
            role="tablist"
            aria-label="Now Playing Layout Style"
            className="flex items-center gap-0.5 p-0.5 bg-black/35 border border-white/10 backdrop-blur-md overflow-x-auto max-w-[58vw]"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            {STYOPIFY_PLAYER_STYLES.map((opt) => {
              const active = style === opt.id;
              return (
                <button
                  key={opt.id}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => onChangeStyle(opt.id)}
                  className="px-2.5 py-1 text-xs font-medium whitespace-nowrap styopify-transition rounded-[6px]"
                  style={{
                    backgroundColor: active ? settings.accentColor : 'transparent',
                    color: active ? 'var(--styopify-accent-ink)' : 'rgba(255,255,255,0.62)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onToggleFloatingLyrics}
              aria-pressed={floatingLyricsOpen}
              aria-label="Toggle floating lyrics overlay"
              className={glassChip}
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                color: floatingLyricsOpen ? settings.accentColor : undefined,
              }}
            >
              <Captions size={14} /> Pill
            </button>
            <button
              type="button"
              onClick={() => setFullscreenVis(true)}
              aria-label="Open fullscreen audio visualizer"
              className={`${glassChip} hidden sm:flex`}
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <Maximize2 size={13} /> Visualizer
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAudioLab();
              }}
              className={`${glassChip} hidden md:flex`}
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <Sliders size={14} /> DSP
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenQueue();
              }}
              className={glassChip}
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <ListOrdered size={14} /> Queue
            </button>
          </div>
        </header>
      )}

      {/* Body By Selected Player Style */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        {style === 'bedside' ? (
          /* 1. BEDSIDE NIGHT CLOCK */
          <div className="flex-1 flex items-center justify-center px-6 pb-10">
            <div className="max-w-2xl w-full text-center space-y-8 text-[#e9e6df]">
              <div className="font-display font-bold tracking-tight font-mono-tabular text-7xl sm:text-8xl opacity-90">
                {clockText || '00:00'}
              </div>
              <div className="flex items-center justify-center gap-4">
                <TrackArtwork
                  src={track.artworkUrl}
                  alt={track.title}
                  accent={ambientColor}
                  className="w-16 h-16 opacity-85"
                />
                <div className="text-left">
                  <div className="font-display text-xl font-semibold">{track.title}</div>
                  <div className="text-sm text-white/45">
                    {subLine}
                  </div>
                </div>
              </div>
              <div className="max-w-md mx-auto space-y-4">
                {renderSeekBar('Bedside seek')}
                <div className="flex items-center justify-center gap-8 pt-1">
                  <button type="button" onClick={onPrev} aria-label="Bedside previous track" className="p-3 opacity-75 hover:opacity-100">
                    <SkipBack size={22} />
                  </button>
                  <button
                    type="button"
                    onClick={onTogglePlay}
                    aria-label={isPlaying ? 'Bedside pause' : 'Bedside play'}
                    className="w-14 h-14 rounded-full flex items-center justify-center"
                    style={{ backgroundColor: settings.accentColor, color: 'var(--styopify-accent-ink)' }}
                  >
                    {isPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" className="ml-0.5" />}
                  </button>
                  <button type="button" onClick={onNext} aria-label="Bedside next track" className="p-3 opacity-75 hover:opacity-100">
                    <SkipForward size={22} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : style === 'turntable' ? (
          /* 2. TURNTABLE VINYL */
          <div className="flex-1 flex items-center justify-center px-6 pb-10">
            <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
              <div className="flex items-center justify-center relative py-4">
                <div className="absolute inset-0 m-auto w-[300px] h-[300px] rounded-full blur-3xl opacity-45" style={{ backgroundColor: ambientColor }} />
                <div className="relative w-[300px] h-[300px] sm:w-[360px] sm:h-[360px] flex items-center justify-center">
                  <div
                    className="w-full h-full rounded-full shadow-2xl border border-white/10 flex items-center justify-center styopify-vinyl-spinning relative"
                    style={{
                      animationPlayState: isPlaying && !settings.reducedMotion ? 'running' : 'paused',
                      background:
                        'repeating-radial-gradient(circle at center, #0c0c10 0px, #0c0c10 2px, #191920 3px, #0c0c10 5px)',
                    }}
                  >
                    <div className="w-[46%] h-[46%] rounded-full overflow-hidden border-4 border-[#08080b] shadow-lg relative">
                      <TrackArtwork
                        src={track.artworkUrl}
                        alt={track.title}
                        accent={ambientColor}
                        className="w-full h-full rounded-full"
                        iconSize={34}
                      />
                      <div className="absolute inset-0 m-auto w-5 h-5 rounded-full bg-[#08080b] border-2 border-white/30" />
                    </div>
                  </div>

                  <div
                    aria-hidden="true"
                    className="absolute -top-3 right-3 origin-top-right transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] pointer-events-none"
                    style={{ transform: isPlaying ? 'rotate(24deg)' : 'rotate(4deg)' }}
                  >
                    <div className="w-8 h-8 rounded-full bg-[#27272a] border border-white/20 shadow-lg flex items-center justify-center ml-auto">
                      <div className="w-3 h-3 rounded-full bg-[#71717a]" />
                    </div>
                    <div className="w-1.5 h-44 bg-gradient-to-b from-[#d4d4d8] via-[#a1a1aa] to-[#52525b] mx-auto -mt-2 rounded-full shadow-md" />
                    <div className="w-4 h-7 bg-[#27272a] border border-white/25 rounded-sm mx-auto -mt-1 rotate-12" />
                  </div>
                </div>
              </div>

              <div className="space-y-6 max-w-md mx-auto lg:mx-0 w-full">
                <div>
                  <span className="text-[11px] font-mono-tabular uppercase tracking-widest text-white/45">
                    33⅓ RPM · Turntable Deck
                  </span>
                  <h1 className="font-display text-3xl font-bold tracking-tight mt-1">{track.title}</h1>
                  <p className="text-sm text-white/55 mt-1">
                    {subLine}
                  </p>
                </div>
                {renderSeekBar('Turntable seek')}
                {renderTransport()}
              </div>
            </div>
          </div>
        ) : style === 'ipod' ? (
          /* 3. IPOD CLICK-WHEEL */
          <div className="flex-1 flex items-center justify-center px-4 pb-10">
            <div
              className="w-[330px] rounded-[34px] p-5 border border-white/15 shadow-2xl space-y-5 text-white"
              style={{
                background: `linear-gradient(160deg, ${palette.dominant} 0%, ${palette.deep} 55%, #0b0b10 100%)`,
                boxShadow: `0 40px 90px rgba(0,0,0,0.6), 0 0 70px ${palette.vibrant}22`,
              }}
            >
              <div className="rounded-xl bg-black/55 border border-white/10 p-3.5 space-y-3 backdrop-blur-md">
                <div className="flex items-center justify-between text-[11px] text-white/60 border-b border-white/10 pb-1.5">
                  <span>Now Playing</span>
                </div>
                <div className="flex items-center gap-3">
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    accent={ambientColor}
                    className="w-20 h-20"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-sm font-semibold truncate">{track.title}</div>
                    <div className="text-xs text-white/70 truncate">{artistLine}</div>
                    {albumLine && <div className="text-[11px] text-white/50 truncate">{albumLine}</div>}
                  </div>
                </div>
                <div className="space-y-1 pt-1">
                  <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div className="h-full" style={{ width: `${pct}%`, backgroundColor: settings.accentColor }} />
                  </div>
                  <div className="flex justify-between font-mono-tabular text-[10px] text-white/60">
                    <span>{formatDuration(currentTime)}</span>
                    <span>-{formatDuration(Math.max(0, safeDur - currentTime))}</span>
                  </div>
                </div>
              </div>

              <div className="relative w-[220px] h-[220px] mx-auto rounded-full bg-black/55 border border-white/15 flex items-center justify-center select-none shadow-inner">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Click wheel menu"
                  className="absolute top-3.5 text-[11px] font-semibold tracking-widest text-white/75 hover:text-white px-3 py-1"
                >
                  MENU
                </button>
                <button
                  type="button"
                  onClick={onPrev}
                  aria-label="Click wheel previous"
                  className="absolute left-3.5 p-2 text-white/75 hover:text-white"
                >
                  <SkipBack size={18} />
                </button>
                <button
                  type="button"
                  onClick={onNext}
                  aria-label="Click wheel next"
                  className="absolute right-3.5 p-2 text-white/75 hover:text-white"
                >
                  <SkipForward size={18} />
                </button>
                <button
                  type="button"
                  onClick={onTogglePlay}
                  aria-label="Click wheel play pause"
                  className="absolute bottom-3.5 p-2 text-white/75 hover:text-white"
                >
                  {isPlaying ? <Pause size={18} /> : <Play size={18} />}
                </button>

                <button
                  type="button"
                  onClick={() => onToggleLike(track)}
                  aria-label="Click wheel center select favorite"
                  className="w-[82px] h-[82px] rounded-full bg-white/10 border border-white/15 hover:bg-white/20 active:scale-95 styopify-transition flex items-center justify-center"
                >
                  <Heart
                    size={20}
                    fill={track.liked ? settings.accentColor : 'none'}
                    style={track.liked ? { color: settings.accentColor } : undefined}
                  />
                </button>
              </div>
            </div>
          </div>
        ) : style === 'poster' ? (
          /* 4. EDITORIAL POSTER */
          <div className="flex-1 flex items-end justify-center px-6 sm:px-10 pb-10">
            <div className="max-w-5xl w-full grid grid-cols-1 md:grid-cols-12 gap-8 items-end">
              <div className="md:col-span-5">
                <TrackArtwork
                  src={track.artworkUrl}
                  alt={track.title}
                  accent={ambientColor}
                  className="w-full aspect-square shadow-2xl"
                  iconSize={64}
                />
              </div>
              <div className="md:col-span-7 space-y-6">
                <div className="space-y-2">
                  <div className="font-mono-tabular text-xs uppercase tracking-[0.2em] text-white/45">
                    {albumLine}
                  </div>
                  <h1 className="font-display text-4xl sm:text-6xl font-extrabold tracking-tight leading-[1.03]">
                    {track.title}
                  </h1>
                  <p className="font-display text-xl text-white/55">{artistLine}</p>
                </div>
                {renderSeekBar('Poster seek')}
                <div className="max-w-sm">{renderTransport()}</div>
              </div>
            </div>
          </div>
        ) : style === 'timeline' ? (
          /* 5. WAVEFORM TIMELINE */
          <div className="flex-1 flex items-center justify-center px-6 pb-10">
            <div className="max-w-4xl w-full space-y-7">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    accent={ambientColor}
                    className="w-16 h-16 shrink-0"
                  />
                  <div className="min-w-0">
                    <h1 className="font-display text-2xl font-bold truncate">{track.title}</h1>
                    <p className="text-sm text-white/55 truncate">
                      {subLine}
                    </p>
                  </div>
                </div>
                {renderLike(18)}
              </div>

              <div className="space-y-4 border-y border-white/10 py-5">
                <SpectrumCanvas
                  isPlaying={isPlaying}
                  accentColor={settings.accentColor}
                  secondaryColor={ambientColor}
                  styleMode={settings.visualizerStyle || 'waveform'}
                  colorMode={settings.visualizerColorMode || 'artwork'}
                  bars={settings.visualizerBarCount || 64}
                  sensitivity={settings.visualizerSensitivity ?? 1}
                  smoothness={settings.visualizerSmoothness ?? 0.78}
                  quality={settings.visualizerQuality || 'high'}
                  height={120}
                  disabled={settings.performanceMode}
                />
                {renderSeekBar('Timeline seek')}
              </div>

              <div className="max-w-md mx-auto">{renderTransport()}</div>
            </div>
          </div>
        ) : style === 'lyrics' ? (
          /* 6. FULL-SCREEN LYRICS STAGE — cover-blended, zero chrome */
          <>
            {lyricsStage}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/60 via-black/20 to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-black/70 via-black/25 to-transparent"
            />
          </>
        ) : style === 'video' ? (
          /* 7. CINEMATIC VIDEO CANVAS */
          <div className="flex-1 flex items-center justify-center px-4 sm:px-6 pb-8">
            <div className="max-w-5xl w-full space-y-5">
              <div
                className="relative w-full aspect-video overflow-hidden border border-white/10 shadow-2xl flex flex-col justify-between p-6 sm:p-8"
                style={{
                  borderRadius: 'calc(var(--styopify-radius) + 6px)',
                  background: `radial-gradient(ellipse at 50% 42%, ${ambientColor}44 0%, rgba(5,5,8,0.7) 72%)`,
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono-tabular text-[11px] uppercase tracking-widest text-white/55">
                    Cinematic Canvas
                  </span>
                  {renderLike(16)}
                </div>

                <div className="flex flex-col items-center gap-5 my-auto">
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    accent={ambientColor}
                    className="w-40 h-40 sm:w-44 sm:h-44 shadow-2xl"
                    iconSize={48}
                  />
                  <div className="w-full max-w-xl">
                    <SpectrumCanvas
                      isPlaying={isPlaying}
                      accentColor={settings.accentColor}
                      secondaryColor={ambientColor}
                      styleMode={settings.visualizerStyle || 'waveform'}
                      colorMode={settings.visualizerColorMode || 'artwork'}
                      bars={settings.visualizerBarCount || 48}
                      sensitivity={settings.visualizerSensitivity ?? 1}
                      smoothness={settings.visualizerSmoothness ?? 0.78}
                      quality={settings.visualizerQuality || 'high'}
                      height={56}
                      disabled={settings.performanceMode}
                    />
                  </div>
                </div>

                <div className="flex items-end justify-between gap-4">
                  <div className="min-w-0">
                    <h1 className="font-display text-2xl sm:text-3xl font-bold truncate">
                      {track.title}
                    </h1>
                    <p className="text-sm text-white/65 truncate">
                      {subLine}
                    </p>
                  </div>
                  <div className="w-[220px] shrink-0">{renderTransport(true)}</div>
                </div>
              </div>
              {renderWaveSeek('Cinematic canvas seek')}
            </div>
          </div>
        ) : style === 'classic' ? (
          /* 8. CLASSIC CLEAN — floating cover over the cover stage */
          <div className="flex-1 flex items-center justify-center px-6 pb-10">
            <div className="max-w-lg w-full space-y-6 text-center">
              <div className="flex justify-center">
                <div className="relative">
                  <div
                    aria-hidden="true"
                    className="absolute -inset-6 rounded-[32px] blur-3xl opacity-40"
                    style={{ backgroundColor: ambientColor }}
                  />
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    accent={ambientColor}
                    className="relative w-56 h-56 sm:w-64 sm:h-64 shadow-2xl rounded-[18px]"
                    iconSize={42}
                  />
                </div>
              </div>
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight">{track.title}</h1>
                <p className="text-sm text-white/55 mt-1">
                  {subLine}
                </p>
              </div>
              {renderSeekBar('Classic player seek')}
              {renderTransport()}
            </div>
          </div>
        ) : style === 'wave' ? (
          /* 10. WAVE — full-bleed cover, live lyric, liquid scrubber */
          <div className="flex-1 flex flex-col justify-end min-h-0">
            <div className="w-full max-w-3xl mx-auto px-6 pb-6 pt-16 space-y-4">
              <div className="min-h-[28px] flex items-end">
                {activeLyric && (
                  <p className="font-display text-lg sm:text-xl font-semibold text-white/95 drop-shadow-[0_2px_18px_rgba(0,0,0,0.8)]">
                    {activeLyric}
                  </p>
                )}
              </div>

              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight truncate drop-shadow-[0_2px_18px_rgba(0,0,0,0.8)]">
                    {track.title}
                  </h1>
                  <p className="text-sm font-medium uppercase tracking-[0.14em] text-white/70 mt-1 truncate">
                    {artistLine}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {renderLike()}
                  <button
                    type="button"
                    onClick={handleCopyQuote}
                    aria-label="Copy the current lyric as a quote"
                    title={quoteCopied ? 'Quote copied' : 'Copy lyric quote'}
                    className="relative p-2.5 rounded-full bg-black/30 border border-white/12 text-white/80 hover:text-white hover:bg-black/50 backdrop-blur-md styopify-transition"
                    style={quoteCopied ? { color: settings.accentColor } : undefined}
                  >
                    <Quote size={19} />
                    {quoteCopied && (
                      <span className="absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/80 border border-white/15 px-2.5 py-1 text-[10px] font-medium text-white/85">
                        Copied
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {renderWaveSeek('Wave deck seek')}

              <div className="max-w-md mx-auto pt-1">{renderTransport(false, true, false)}</div>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={onToggleShuffle}
                  aria-label="Toggle shuffle"
                  className="py-3 rounded-[18px] bg-black/40 border backdrop-blur-md flex items-center justify-center text-white/75 hover:text-white styopify-transition"
                  style={{
                    borderColor: shuffle ? `${settings.accentColor}88` : 'rgba(255,255,255,0.12)',
                    color: shuffle ? settings.accentColor : undefined,
                  }}
                >
                  <Shuffle size={17} />
                </button>
                <button
                  type="button"
                  onClick={onOpenQueue}
                  aria-label="Open playback queue"
                  className="py-3 rounded-[18px] backdrop-blur-md flex items-center justify-center styopify-transition"
                  style={{
                    backgroundColor: `${settings.accentColor}2e`,
                    border: `1px solid ${settings.accentColor}66`,
                    color: settings.accentColor,
                  }}
                >
                  <ListOrdered size={17} />
                </button>
                <button
                  type="button"
                  onClick={onCycleRepeat}
                  aria-label={`Repeat mode ${repeatMode}`}
                  className="py-3 rounded-[18px] bg-black/40 border backdrop-blur-md flex items-center justify-center text-white/75 hover:text-white styopify-transition"
                  style={{
                    borderColor: repeatMode !== 'off' ? `${settings.accentColor}88` : 'rgba(255,255,255,0.12)',
                    color: repeatMode !== 'off' ? settings.accentColor : undefined,
                  }}
                >
                  {repeatMode === 'one' ? <Repeat1 size={17} /> : <Repeat size={17} />}
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* 9. FLAGSHIP SPLIT — borderless cover stage + lyrics */
          <div className="flex-1 min-h-0 flex items-center justify-center px-4 sm:px-6 pb-6">
            <div className="w-full max-w-6xl h-full grid gap-6 lg:gap-10 items-center grid-cols-1 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
              <div className="flex flex-col items-center lg:items-start space-y-5 w-full">
                <div className="w-full max-w-[360px] aspect-square relative mx-auto lg:mx-0">
                  {!settings.performanceMode && !settings.reducedMotion && isPlaying && (
                    <div
                      aria-hidden="true"
                      className="styopify-artwork-aura absolute -inset-5 rounded-[calc(var(--styopify-radius)+14px)] blur-2xl pointer-events-none"
                      style={{ background: `radial-gradient(circle, ${ambientColor}88 0%, transparent 70%)` }}
                    />
                  )}
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    accent={ambientColor}
                    className="relative w-full h-full shadow-2xl rounded-[16px]"
                    iconSize={56}
                  />
                </div>

                <div className="w-full max-w-[360px] mx-auto lg:mx-0 space-y-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h1 className="font-display text-2xl font-bold tracking-tight truncate">
                        {track.title}
                      </h1>
                      <p className="text-sm text-white/55 truncate mt-0.5">
                        {subLine}
                      </p>
                    </div>
                    {renderLike(20)}
                  </div>

                  {!settings.performanceMode && settings.visualizerEnabled !== false && (
                    <SpectrumCanvas
                      isPlaying={isPlaying}
                      accentColor={ambientColor}
                      secondaryColor={settings.accentColor}
                      styleMode={settings.visualizerStyle || 'bars'}
                      colorMode={settings.visualizerColorMode || 'artwork'}
                      bars={settings.visualizerBarCount || 48}
                      sensitivity={settings.visualizerSensitivity ?? 1}
                      smoothness={settings.visualizerSmoothness ?? 0.78}
                      quality={settings.visualizerQuality || 'high'}
                      height={56}
                      disabled={settings.performanceMode}
                    />
                  )}

                  {renderSeekBar('Now Playing seek bar')}
                  {renderTransport()}
                </div>
              </div>

              <div className="hidden lg:block h-[72vh] max-h-[640px] min-h-[380px] overflow-hidden">
                {lyricsStage}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Fullscreen Audio-Reactive Visualizer Overlay */}
      {fullscreenVis && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen Audio Visualizer"
          className="fixed inset-0 z-[60] bg-[#060609]/95 backdrop-blur-xl flex flex-col justify-between p-6 text-white"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <TrackArtwork
                src={track.artworkUrl}
                alt={track.title}
                accent={ambientColor}
                className="w-11 h-11 shrink-0"
                iconSize={16}
              />
              <div className="min-w-0">
                <div className="font-display font-bold truncate">{track.title}</div>
                {artistLine && <div className="text-xs text-white/65 truncate">{artistLine}</div>}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                ['bars', 'waveform', 'circular', 'rings', 'ambient', 'radial', 'minimal'] as VisualizerStyle[]
              ).map((m) => {
                const active = (settings.visualizerStyle || 'bars') === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeVisualizerStyle?.(m)}
                    className="px-2.5 py-1 text-xs capitalize border"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      borderColor: active ? settings.accentColor : 'rgba(255,255,255,0.15)',
                      backgroundColor: active ? settings.accentColor : 'rgba(255,255,255,0.06)',
                      color: active ? 'var(--styopify-accent-ink)' : 'rgba(255,255,255,0.75)',
                    }}
                  >
                    {m}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setFullscreenVis(false)}
                aria-label="Close fullscreen visualizer"
                className="p-2 ml-2 rounded-lg bg-white/10 hover:bg-white/20"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="flex-1 flex items-center justify-center my-6">
            <div className="w-full max-w-5xl">
              <SpectrumCanvas
                isPlaying={isPlaying}
                accentColor={ambientColor}
                secondaryColor={settings.accentColor}
                styleMode={settings.visualizerStyle || 'bars'}
                colorMode={settings.visualizerColorMode || 'artwork'}
                bars={settings.visualizerBarCount || 64}
                sensitivity={settings.visualizerSensitivity ?? 1.15}
                smoothness={settings.visualizerSmoothness ?? 0.78}
                quality={settings.visualizerQuality || 'high'}
                height={360}
                disabled={false}
              />
            </div>
          </div>

          <div className="max-w-md mx-auto w-full">{renderTransport(true)}</div>
        </div>
      )}
    </div>
  );
}
