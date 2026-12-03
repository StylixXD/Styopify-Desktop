import { useEffect, useState } from 'react';
import {
  AudioLines,
  Captions,
  ChevronDown,
  Heart,
  ListOrdered,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  X,
} from 'lucide-react';
import { STYOPIFY_PLAYER_STYLES } from '../core/colorLogic';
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
  const [showSideLyrics, setShowSideLyrics] = useState(true);
  const [clockText, setClockText] = useState('');
  const [fullscreenVis, setFullscreenVis] = useState(false);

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

  if (!open || !track) return null;

  const style = settings.playerStyle;
  const safeDur = duration > 0 ? duration : track.durationSec || 1;
  const pct = Math.min(100, (currentTime / safeDur) * 100);
  const ambientColor = track.accentColor || settings.accentColor;
  const bgMode = settings.playerBackground || 'ambient';
  const useAmbient =
    bgMode !== 'solid' && settings.blurEnabled && !settings.performanceMode && style !== 'bedside';

  const qualityLine = Array.from(
    new Set(
      [
        track.format || 'AUDIO',
        track.sampleRate > 0 ? `${(track.sampleRate / 1000).toFixed(1)} kHz` : null,
        track.bitrate > 0 ? `${Math.round(track.bitrate / 1000)} kbps` : null,
      ]
        .filter((v): v is string => Boolean(v))
        .map((v) => v.trim())
    )
  ).join(' · ');

  const renderTransport = (compactSize = false) => (
    <div className="flex items-center justify-between gap-4 w-full">
      <button
        type="button"
        onClick={onToggleShuffle}
        aria-label="Toggle shuffle"
        className="p-2 rounded-lg styopify-transition"
        style={{ color: shuffle ? settings.accentColor : 'var(--styopify-text-muted)' }}
      >
        <Shuffle size={compactSize ? 16 : 18} />
      </button>
      <button
        type="button"
        onClick={onPrev}
        aria-label="Previous track"
        className="p-2 hover:opacity-80 styopify-transition"
      >
        <SkipBack size={compactSize ? 20 : 22} />
      </button>
      <button
        type="button"
        onClick={onTogglePlay}
        aria-label={isPlaying ? 'Pause' : 'Play'}
        className={`${
          compactSize ? 'w-12 h-12' : 'w-14 h-14'
        } rounded-full flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 styopify-transition`}
        style={{ backgroundColor: settings.accentColor, color: 'var(--styopify-accent-ink)' }}
      >
        {isPlaying ? (
          <Pause size={compactSize ? 20 : 24} fill="currentColor" />
        ) : (
          <Play size={compactSize ? 20 : 24} fill="currentColor" className="ml-0.5" />
        )}
      </button>
      <button
        type="button"
        onClick={onNext}
        aria-label="Next track"
        className="p-2 hover:opacity-80 styopify-transition"
      >
        <SkipForward size={compactSize ? 20 : 22} />
      </button>
      <button
        type="button"
        onClick={onCycleRepeat}
        aria-label={`Repeat mode ${repeatMode}`}
        className="p-2 rounded-lg styopify-transition"
        style={{ color: repeatMode !== 'off' ? settings.accentColor : 'var(--styopify-text-muted)' }}
      >
        {repeatMode === 'one' ? (
          <Repeat1 size={compactSize ? 16 : 18} />
        ) : (
          <Repeat size={compactSize ? 16 : 18} />
        )}
      </button>
    </div>
  );

  const renderSeekBar = (ariaLabel = 'Now Playing seek bar') => (
    <div className="space-y-1.5 w-full">
      <div className="relative flex items-center">
        <div className="w-full h-1.5 rounded-full bg-[var(--styopify-border)] overflow-hidden pointer-events-none">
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
          className="styopify-slider absolute inset-0 w-full opacity-90"
        />
      </div>
      <div className="flex justify-between font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
        <span>{formatDuration(currentTime)}</span>
        <span>{formatDuration(safeDur)}</span>
      </div>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Expanded Now Playing"
      className="fixed inset-0 z-50 flex flex-col overflow-hidden styopify-page-enter"
      style={{
        backgroundColor: style === 'bedside' ? '#000000' : 'var(--styopify-bg)',
      }}
    >
      {/* Album-Art Ambient / Gradient Backdrop */}
      {useAmbient && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            opacity: bgMode === 'gradient' ? 0.42 : 0.3,
            background:
              bgMode === 'gradient'
                ? `linear-gradient(145deg, ${ambientColor}88 0%, ${settings.accentColor}22 48%, transparent 100%)`
                : `radial-gradient(circle at 24% 32%, ${ambientColor}77 0%, transparent 56%), radial-gradient(circle at 78% 72%, ${settings.accentColor}33 0%, transparent 52%)`,
            filter: bgMode === 'ambient' ? `blur(${Math.max(14, settings.blurIntensity * 2)}px)` : undefined,
          }}
        />
      )}

      {/* Top Header */}
      <header className="relative z-10 flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--styopify-border)]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Collapse Now Playing"
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[var(--styopify-surface)]/80 border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] styopify-transition whitespace-nowrap shrink-0"
          style={{ borderRadius: 'var(--styopify-radius-sm)' }}
        >
          <ChevronDown size={15} /> Back
        </button>

        {/* All 9 Player Styles Switcher */}
        <div
          role="tablist"
          aria-label="Now Playing Layout Style"
          className="flex items-center gap-1 p-1 bg-[var(--styopify-surface)]/85 border border-[var(--styopify-border)] overflow-x-auto max-w-[60vw]"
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
                className="px-2.5 py-1 text-xs font-medium whitespace-nowrap styopify-transition"
                style={{
                  borderRadius: 'calc(var(--styopify-radius-sm) - 2px)',
                  backgroundColor: active ? settings.accentColor : 'transparent',
                  color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {style === 'flagship' && (
            <button
              type="button"
              onClick={() => setShowSideLyrics((v) => !v)}
              aria-pressed={showSideLyrics}
              className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface)]/80 border border-[var(--styopify-border)] flex items-center gap-1.5 whitespace-nowrap"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                color: showSideLyrics ? settings.accentColor : 'var(--styopify-text-muted)',
              }}
            >
              <AudioLines size={14} /> Lyrics
            </button>
          )}
          <button
            type="button"
            onClick={onToggleFloatingLyrics}
            aria-pressed={floatingLyricsOpen}
            aria-label="Toggle floating lyrics overlay"
            className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface)]/80 border border-[var(--styopify-border)] flex items-center gap-1.5 whitespace-nowrap"
            style={{
              borderRadius: 'var(--styopify-radius-sm)',
              color: floatingLyricsOpen ? settings.accentColor : 'var(--styopify-text-muted)',
            }}
          >
            <Captions size={14} /> Pill
          </button>
          <button
            type="button"
            onClick={() => setFullscreenVis(true)}
            aria-label="Open fullscreen audio visualizer"
            className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface)]/80 border border-[var(--styopify-border)] flex items-center gap-1.5 whitespace-nowrap"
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
            className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface)]/80 border border-[var(--styopify-border)] flex items-center gap-1.5 whitespace-nowrap"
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
            className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface)]/80 border border-[var(--styopify-border)] flex items-center gap-1.5 whitespace-nowrap"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <ListOrdered size={14} /> Queue
          </button>
        </div>
      </header>

      {/* Body By Selected Player Style */}
      <div className="relative z-10 flex-1 overflow-y-auto px-6 py-6 flex items-center justify-center">
        {style === 'bedside' ? (
          /* 1. BEDSIDE NIGHT CLOCK */
          <div className="max-w-2xl w-full text-center space-y-8 text-[#e4e4e7]">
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
                <div className="text-sm text-[#8f95a3]">
                  {track.artist} · {track.album}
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
        ) : style === 'turntable' ? (
          /* 2. TURNTABLE VINYL */
          <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
            <div className="flex items-center justify-center relative py-4">
              <div className="relative w-[320px] h-[320px] sm:w-[360px] sm:h-[360px] flex items-center justify-center">
                {/* Matte Vinyl Record */}
                <div
                  className="w-full h-full rounded-full shadow-2xl border border-white/10 flex items-center justify-center styopify-vinyl-spinning relative"
                  style={{
                    animationPlayState: isPlaying && !settings.reducedMotion ? 'running' : 'paused',
                    background:
                      'repeating-radial-gradient(circle at center, #111114 0px, #111114 2px, #1a1a20 3px, #111114 5px)',
                  }}
                >
                  <div className="w-[46%] h-[46%] rounded-full overflow-hidden border-4 border-[#09090b] shadow-lg relative">
                    <TrackArtwork
                      src={track.artworkUrl}
                      alt={track.title}
                      accent={ambientColor}
                      className="w-full h-full rounded-full"
                      iconSize={34}
                    />
                    <div className="absolute inset-0 m-auto w-5 h-5 rounded-full bg-[#09090b] border-2 border-white/30" />
                  </div>
                </div>

                {/* Pivoting Metallic Tonearm */}
                <div
                  aria-hidden="true"
                  className="absolute -top-3 right-3 origin-top-right transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] pointer-events-none"
                  style={{
                    transform: isPlaying ? 'rotate(24deg)' : 'rotate(4deg)',
                  }}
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
                <span className="text-[11px] font-mono-tabular uppercase tracking-widest text-[var(--styopify-text-muted)]">
                  33⅓ RPM · Turntable Deck
                </span>
                <h1 className="font-display text-3xl font-bold tracking-tight mt-1">{track.title}</h1>
                <p className="text-sm text-[var(--styopify-text-muted)] mt-1">
                  {track.artist} · {track.album}
                </p>
                <p className="text-xs font-mono-tabular text-[var(--styopify-text-muted)] mt-2">
                  {qualityLine}
                </p>
              </div>
              {renderSeekBar('Turntable seek')}
              {renderTransport()}
            </div>
          </div>
        ) : style === 'ipod' ? (
          /* 3. IPOD CLICK-WHEEL */
          <div className="flex flex-col items-center justify-center">
            <div className="w-[330px] rounded-[34px] p-5 bg-gradient-to-b from-[#2b2e36] to-[#17181d] border border-white/15 shadow-2xl space-y-5 text-white">
              <div className="rounded-xl bg-[#0b0c10] border border-white/10 p-3.5 space-y-3">
                <div className="flex items-center justify-between text-[11px] text-white/60 border-b border-white/10 pb-1.5">
                  <span>Now Playing</span>
                  <span className="font-mono-tabular">{track.format}</span>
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
                    <div className="text-xs text-white/70 truncate">{track.artist}</div>
                    <div className="text-[11px] text-white/50 truncate">{track.album}</div>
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

              <div className="relative w-[220px] h-[220px] mx-auto rounded-full bg-[#111217] border border-white/15 flex items-center justify-center select-none shadow-inner">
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
                  className="w-[82px] h-[82px] rounded-full bg-[#24262e] border border-white/15 hover:bg-[#2f323d] active:scale-95 styopify-transition flex items-center justify-center"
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
                <div className="font-mono-tabular text-xs uppercase tracking-[0.2em] text-[var(--styopify-text-muted)]">
                  {track.album} · {qualityLine}
                </div>
                <h1 className="font-display text-4xl sm:text-6xl font-extrabold tracking-tight leading-[1.03]">
                  {track.title}
                </h1>
                <p className="font-display text-xl text-[var(--styopify-text-muted)]">{track.artist}</p>
              </div>
              {renderSeekBar('Poster seek')}
              <div className="max-w-sm">{renderTransport()}</div>
            </div>
          </div>
        ) : style === 'timeline' ? (
          /* 5. WAVEFORM TIMELINE */
          <div className="max-w-4xl w-full styopify-card styopify-glass p-8 space-y-7">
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
                  <p className="text-sm text-[var(--styopify-text-muted)] truncate">
                    {track.artist} · {track.album}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onToggleLike(track)}
                aria-label={track.liked ? 'Unlike track' : 'Like track'}
                className="p-2.5 rounded-lg bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              >
                <Heart
                  size={18}
                  fill={track.liked ? settings.accentColor : 'none'}
                  style={track.liked ? { color: settings.accentColor } : undefined}
                />
              </button>
            </div>

            <div className="p-5 bg-[var(--styopify-bg)]/70 border border-[var(--styopify-border)] rounded-[var(--styopify-radius)] space-y-4">
              <SpectrumCanvas
                isPlaying={isPlaying}
                accentColor={settings.accentColor}
                bars={64}
                height={120}
                disabled={settings.performanceMode}
              />
              {renderSeekBar('Timeline seek')}
            </div>

            <div className="max-w-md mx-auto">{renderTransport()}</div>
          </div>
        ) : style === 'lyrics' ? (
          /* 6. FULL-SCREEN LYRICS SPOTLIGHT */
          <div className="max-w-4xl w-full h-full flex flex-col gap-4">
            <div className="flex-1 min-h-0 styopify-card styopify-glass p-6 overflow-hidden">
              <LyricsView
                track={track}
                currentTime={currentTime}
                accentColor={settings.accentColor}
                rtlAuto={settings.rtlLyricsAuto}
                lyricsStyle={settings.lyricsStyle}
                lyricsTextSize={settings.lyricsTextSize}
                lyricsLineSpacing={settings.lyricsLineSpacing}
                lyricsAccentColor={settings.lyricsAccentColor}
                showRomanization={settings.lyricsShowRomanization}
                floatingLyricsOpen={floatingLyricsOpen}
                onToggleFloatingLyrics={onToggleFloatingLyrics}
                onSeek={onSeek}
                onUpdateTrackLyrics={onUpdateTrackLyrics}
                onFetchOnlineLyrics={onFetchOnlineLyrics}
              />
            </div>
            <div className="styopify-card px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0 max-w-[260px]">
                <TrackArtwork
                  src={track.artworkUrl}
                  alt={track.title}
                  accent={ambientColor}
                  className="w-10 h-10 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">{track.title}</div>
                  <div className="text-xs text-[var(--styopify-text-muted)] truncate">{track.artist}</div>
                </div>
              </div>
              <div className="flex-1 min-w-[220px] max-w-md">{renderSeekBar('Lyrics spotlight seek')}</div>
              <div className="w-[210px]">{renderTransport(true)}</div>
            </div>
          </div>
        ) : style === 'video' ? (
          /* 7. CINEMATIC VIDEO CANVAS */
          <div className="max-w-5xl w-full space-y-5">
            <div
              className="relative w-full aspect-video overflow-hidden border border-[var(--styopify-border)] shadow-2xl flex flex-col justify-between p-8"
              style={{
                borderRadius: 'calc(var(--styopify-radius) + 4px)',
                background: `radial-gradient(ellipse at 50% 40%, ${ambientColor}44 0%, #070709 72%)`,
              }}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono-tabular text-[11px] uppercase tracking-widest text-white/60">
                  Cinematic Canvas · {qualityLine}
                </span>
                <button
                  type="button"
                  onClick={() => onToggleLike(track)}
                  aria-label="Favorite track"
                  className="p-2 rounded-full bg-black/40 text-white"
                >
                  <Heart
                    size={16}
                    fill={track.liked ? settings.accentColor : 'none'}
                    style={track.liked ? { color: settings.accentColor } : undefined}
                  />
                </button>
              </div>

              <div className="flex flex-col items-center gap-5 my-auto">
                <TrackArtwork
                  src={track.artworkUrl}
                  alt={track.title}
                  accent={ambientColor}
                  className="w-44 h-44 shadow-2xl"
                  iconSize={48}
                />
                <div className="w-full max-w-xl">
                  <SpectrumCanvas
                    isPlaying={isPlaying}
                    accentColor={settings.accentColor}
                    bars={48}
                    height={56}
                    disabled={settings.performanceMode}
                  />
                </div>
              </div>

              <div className="flex items-end justify-between gap-4">
                <div className="min-w-0">
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-white truncate">
                    {track.title}
                  </h1>
                  <p className="text-sm text-white/70 truncate">
                    {track.artist} · {track.album}
                  </p>
                </div>
                <div className="w-[220px] shrink-0 text-white">{renderTransport(true)}</div>
              </div>
            </div>
            {renderSeekBar('Cinematic canvas seek')}
          </div>
        ) : style === 'classic' ? (
          /* 8. CLASSIC CLEAN CARD */
          <div className="max-w-lg w-full styopify-card styopify-glass p-8 space-y-6 text-center">
            <div className="flex justify-center">
              <TrackArtwork
                src={track.artworkUrl}
                alt={track.title}
                accent={ambientColor}
                className="w-64 h-64 shadow-xl"
                iconSize={42}
              />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight">{track.title}</h1>
              <p className="text-sm text-[var(--styopify-text-muted)] mt-1">
                {track.artist} · {track.album}
              </p>
            </div>
            {renderSeekBar('Classic player seek')}
            {renderTransport()}
          </div>
        ) : (
          /* 9. FLAGSHIP MOCHY SPLIT LAYOUT */
          <div
            className={`w-full max-w-6xl h-full grid gap-8 items-center ${
              showSideLyrics ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1 max-w-xl mx-auto'
            }`}
          >
            <div className="flex flex-col items-center lg:items-start space-y-6">
              <div className="w-full max-w-[380px] aspect-square relative">
                <TrackArtwork
                  src={track.artworkUrl}
                  alt={track.title}
                  accent={ambientColor}
                  className="w-full h-full shadow-2xl"
                  iconSize={56}
                />
              </div>

              <div className="w-full max-w-[380px] space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h1 className="font-display text-2xl font-bold tracking-tight truncate">
                      {track.title}
                    </h1>
                    <p className="text-sm text-[var(--styopify-text-muted)] truncate mt-0.5">
                      {track.artist} · {track.album}
                    </p>
                    <p className="text-xs font-mono-tabular text-[var(--styopify-text-muted)] mt-1">
                      {qualityLine}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleLike(track)}
                    aria-label={track.liked ? 'Unlike track' : 'Like track'}
                    className="p-2 rounded-lg hover:bg-[var(--styopify-surface-elevated)]"
                  >
                    <Heart
                      size={20}
                      fill={track.liked ? settings.accentColor : 'none'}
                      style={track.liked ? { color: settings.accentColor } : undefined}
                    />
                  </button>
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

            {showSideLyrics && (
              <div className="h-[520px] lg:h-[600px] styopify-card styopify-glass p-6 overflow-hidden">
                <LyricsView
                  track={track}
                  currentTime={currentTime}
                  accentColor={settings.accentColor}
                  rtlAuto={settings.rtlLyricsAuto}
                  compact
                  lyricsStyle={settings.lyricsStyle}
                  lyricsTextSize={settings.lyricsTextSize}
                  lyricsLineSpacing={settings.lyricsLineSpacing}
                  lyricsTextAlign={settings.lyricsTextAlign}
                  lyricsAccentColor={settings.lyricsAccentColor}
                  showRomanization={settings.lyricsShowRomanization}
                  showTranslation={settings.lyricsShowTranslation}
                  translationLang={settings.lyricsTranslationLang}
                  floatingLyricsOpen={floatingLyricsOpen}
                  onToggleFloatingLyrics={onToggleFloatingLyrics}
                  onSeek={onSeek}
                  onUpdateTrackLyrics={onUpdateTrackLyrics}
                  onFetchOnlineLyrics={onFetchOnlineLyrics}
                />
              </div>
            )}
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
                <div className="text-xs text-white/65 truncate">{track.artist}</div>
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
