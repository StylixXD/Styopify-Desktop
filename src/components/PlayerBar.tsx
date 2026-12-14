import {
  AudioLines,
  Captions,
  Heart,
  ListOrdered,
  Maximize2,
  PanelTop,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatDuration } from '../core/queueLogic';
import { describeTrackAudio } from '../core/trackMeta';
import type { AppSettings, RepeatMode, Track, VisualizerStyle } from '../core/types';
import { TrackArtwork } from './TrackArtwork';
import { SpectrumCanvas } from './SpectrumCanvas';

interface PlayerBarProps {
  track: Track | null;
  settings?: AppSettings;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  accentColor: string;
  showWaveform: boolean;
  visualizerStyle?: VisualizerStyle;
  performanceMode: boolean;
  queueOpen: boolean;
  floatingLyricsOpen: boolean;
  autoRadioLabel?: string | null;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: (track: Track) => void;
  onExpandPlayer: () => void;
  onToggleMiniPlayer: () => void;
  onToggleFloatingLyrics: () => void;
  onOpenTrayMenu: () => void;
  onToggleQueue: () => void;
  onOpenLyrics: () => void;
  onOpenAudioLab: () => void;
}

export function PlayerBar({
  track,
  settings,
  isPlaying,
  currentTime,
  duration,
  volume,
  muted,
  shuffle,
  repeatMode,
  accentColor,
  showWaveform,
  visualizerStyle = 'waveform',
  performanceMode,
  queueOpen,
  floatingLyricsOpen,
  autoRadioLabel,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onExpandPlayer,
  onToggleMiniPlayer,
  onToggleFloatingLyrics,
  onOpenTrayMenu,
  onToggleQueue,
  onOpenLyrics,
  onOpenAudioLab,
}: PlayerBarProps) {
  const safeDuration = duration > 0 ? duration : track?.durationSec || 0;
  const progressPct = safeDuration > 0 ? Math.min(100, (currentTime / safeDuration) * 100) : 0;
  const qualityLine = describeTrackAudio(track);

  const showArtwork = settings?.playerBarShowArtwork !== false;
  const showLike = settings?.playerBarShowLike !== false;
  const showShuffle = settings?.playerBarShowShuffle !== false;
  const showRepeat = settings?.playerBarShowRepeat !== false;
  const showQueue = settings?.playerBarShowQueue !== false;
  const showStudio = settings?.playerBarShowStudio !== false;
  const showVisualizer = settings?.playerBarShowVisualizer !== false;
  const showVolume = settings?.playerBarShowVolume !== false;
  const showTime = settings?.playerBarShowTime !== false;
  const showQuality = settings?.playerBarShowQuality !== false;
  const progressStyle = settings?.playerBarProgressStyle ?? 'wave';
  const density = settings?.playerBarDensity ?? 'comfortable';
  const barHeight = density === 'compact' ? 76 : density === 'spacious' ? 112 : 96;
  const artworkSize = density === 'compact' ? 40 : density === 'spacious' ? 56 : 48;
  const autoHide = settings?.playerBarAutoHide === true;
  const useWaveSeek = progressStyle === 'wave' && showWaveform && !performanceMode;
  // ---- shared render blocks -------------------------------------------------

  const renderTrackInfoBlock = () => (
    <div className="flex items-center gap-2.5 flex-1 min-w-0 max-w-[320px]">
      {track ? (
        <>
          {showArtwork && (
            <button
              type="button"
              onClick={onExpandPlayer}
              aria-label={`Open Now Playing for ${track.title}`}
              className="group relative shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] rounded-lg"
            >
              <TrackArtwork
                src={track.artworkUrl}
                alt={`${track.title} album cover`}
                accent={track.accentColor}
                className={`${
                  artworkSize === 40 ? 'w-10 h-10' : artworkSize === 56 ? 'w-14 h-14' : 'w-12 h-12'
                }`}
              />
              <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white styopify-transition rounded-[var(--styopify-radius-sm)]">
                <Maximize2 size={15} />
              </span>
            </button>
          )}

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={onExpandPlayer}
              className="block max-w-full text-left font-medium text-sm text-[var(--styopify-text)] hover:underline truncate"
            >
              {track.title}
            </button>
            <div className="text-xs text-[var(--styopify-text-muted)] truncate flex items-center gap-1.5">
              <span className="truncate">{track.artist}</span>
              {autoRadioLabel && (
                <span
                  className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--styopify-accent-soft)] shrink-0"
                  style={{ color: accentColor }}
                >
                  {autoRadioLabel}
                </span>
              )}
              {!autoRadioLabel && showQuality && qualityLine && (
                <>
                  <span aria-hidden="true" className="hidden xl:inline">·</span>
                  <span className="font-mono-tabular shrink-0 hidden xl:inline">
                    {qualityLine}
                  </span>
                </>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="text-xs text-[var(--styopify-text-muted)] truncate">Select a track to start playback</div>
      )}
    </div>
  );

  const renderLikeButton = () =>
    showLike && track ? (
      <button
        type="button"
        onClick={() => onToggleLike(track)}
        aria-label={track.liked ? `Remove ${track.title} from liked music` : `Like ${track.title}`}
        className="p-1.5 shrink-0 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
      >
        <Heart
          size={16}
          fill={track.liked ? accentColor : 'none'}
          style={track.liked ? { color: accentColor } : undefined}
        />
      </button>
    ) : null;

  const renderTransportControls = ({ squarePlay = false, minimal = false }: { squarePlay?: boolean; minimal?: boolean } = {}) => (
    <div className="player-transport flex items-center gap-3">
      {!minimal && showShuffle && (
        <button
          type="button"
          onClick={onToggleShuffle}
          aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
          aria-pressed={shuffle}
          className="p-1.5 rounded-lg styopify-transition focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
          style={{ color: shuffle ? accentColor : 'var(--styopify-text-muted)' }}
        >
          <Shuffle size={15} />
        </button>
      )}

      <button
        type="button"
        onClick={onPrev}
        aria-label="Previous track"
        className="p-1.5 text-[var(--styopify-text)] hover:opacity-80 styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
      >
        <SkipBack size={18} />
      </button>

      <button
        type="button"
        onClick={onTogglePlay}
        disabled={!track}
        aria-label={isPlaying ? 'Pause playback' : 'Play track'}
        className={`player-play rounded-full flex items-center justify-center shadow-sm hover:scale-105 active:scale-95 disabled:opacity-40 styopify-transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--styopify-accent)] ${
          squarePlay
            ? density === 'compact'
              ? 'w-10 h-10'
              : 'w-12 h-12'
            : density === 'compact'
              ? 'w-9 h-9'
              : density === 'spacious'
                ? 'w-12 h-12'
                : 'w-11 h-11'
        }`}
        style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
      >
        {isPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" className="ml-0.5" />}
      </button>

      <button
        type="button"
        onClick={onNext}
        aria-label="Next track"
        className="p-1.5 text-[var(--styopify-text)] hover:opacity-80 styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
      >
        <SkipForward size={18} />
      </button>

      {!minimal && showRepeat && (
        <button
          type="button"
          onClick={onCycleRepeat}
          aria-label={`Repeat mode: ${repeatMode}`}
          className="p-1.5 rounded-lg styopify-transition focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
          style={{ color: repeatMode !== 'off' ? accentColor : 'var(--styopify-text-muted)' }}
        >
          {repeatMode === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
        </button>
      )}
    </div>
  );

  const renderSeekRow = () => {
    return (
      <div className="w-full flex items-center gap-2.5">
        {showTime && (
          <span className="font-mono-tabular text-[11px] text-[var(--styopify-text-muted)] w-10 text-right">
            {formatDuration(currentTime)}
          </span>
        )}
        <div className="relative flex-1 flex items-center h-4">
          {useWaveSeek ? (
            <div className="relative w-full h-3.5 flex items-center pointer-events-none">
              <div className="w-full h-1 rounded-full bg-[var(--styopify-border)]" />
              <div
                className="absolute left-0 top-0 bottom-0 overflow-hidden"
                style={{ width: `${progressPct}%` }}
              >
                <svg
                  className={`w-[calc(100%+24px)] h-3.5 ${isPlaying ? 'styopify-wave-track' : ''}`}
                  aria-hidden="true"
                >
                  <defs>
                    <pattern id="styopify-seek-wave" width="24" height="14" patternUnits="userSpaceOnUse">
                      <path
                        d="M 0 7 Q 6 1.6 12 7 T 24 7"
                        fill="none"
                        stroke={accentColor}
                        strokeWidth="2.5"
                        strokeLinecap="round"
                      />
                    </pattern>
                  </defs>
                  <rect x="0" y="0" width="100%" height="14" fill="url(#styopify-seek-wave)" />
                </svg>
              </div>
            </div>
          ) : (
            <div className="w-full h-1 rounded-full bg-[var(--styopify-border)] overflow-hidden pointer-events-none">
              <div
                className="h-full rounded-full transition-[width] duration-150"
                style={{ width: `${progressPct}%`, backgroundColor: accentColor }}
              />
            </div>
          )}
          <input
            type="range"
            aria-label="Playback seek position"
            min={0}
            max={safeDuration || 1}
            step={0.1}
            value={Math.min(currentTime, safeDuration || 1)}
            onChange={(e) => onSeek(Number(e.target.value))}
            className={`${useWaveSeek ? 'styopify-slider-overlay' : 'styopify-slider'} absolute inset-0 w-full`}
          />
        </div>
        {showTime && (
          <span className="font-mono-tabular text-[11px] text-[var(--styopify-text-muted)] w-10">
            {formatDuration(safeDuration)}
          </span>
        )}
      </div>
    );
  };

  const renderRightUtils = () => (
    <div className="flex items-center justify-end gap-0.5 lg:gap-1 shrink-0">
      {showVisualizer && showWaveform && !performanceMode && (
        <div className="w-16 sm:w-20 hidden sm:block mr-1">
          <SpectrumCanvas
            isPlaying={isPlaying}
            accentColor={accentColor}
            styleMode={visualizerStyle === 'minimal' ? 'waveform' : visualizerStyle === 'bars' ? 'waveform' : visualizerStyle}
            bars={20}
            height={24}
            disabled={performanceMode}
          />
        </div>
      )}

      <button
        type="button"
        onClick={onToggleFloatingLyrics}
        aria-label={floatingLyricsOpen ? 'Hide floating lyrics' : 'Show floating lyrics'}
        aria-pressed={floatingLyricsOpen}
        title="Floating Lyrics (F)"
        className="p-1.5 lg:p-2 styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
        style={{ color: floatingLyricsOpen ? accentColor : 'var(--styopify-text-muted)' }}
      >
        <Captions size={16} />
      </button>

      {showStudio && (
        <>
          <button
            type="button"
            onClick={onOpenLyrics}
            aria-label="Open synchronized lyrics studio"
            title="Lyrics Studio (L)"
            className="p-1.5 lg:p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
          >
            <AudioLines size={16} />
          </button>

          <button
            type="button"
            onClick={onOpenAudioLab}
            aria-label="Open Audio Lab equalizer and DSP"
            title="Audio Lab"
            className="p-1.5 lg:p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
          >
            <Sliders size={16} />
          </button>
        </>
      )}

      {showQueue && (
        <button
          type="button"
          onClick={onToggleQueue}
          aria-label={queueOpen ? 'Close playback queue' : 'Open playback queue'}
          aria-pressed={queueOpen}
          title="Queue (Q)"
          className="p-1.5 lg:p-2 styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
          style={{ color: queueOpen ? accentColor : 'var(--styopify-text-muted)' }}
        >
          <ListOrdered size={16} />
        </button>
      )}

      <button
        type="button"
        onClick={onToggleMiniPlayer}
        aria-label="Toggle compact mini-player"
        title="Mini-Player (M)"
        className="hidden xl:inline-flex p-1.5 lg:p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
      >
        <PictureInPicture2 size={16} />
      </button>

      <button
        type="button"
        onClick={onOpenTrayMenu}
        aria-label="Open Desktop & Floating quick menu"
        title="Desktop & Floating Controls (Ctrl+Shift+P)"
        className="hidden lg:inline-flex p-1.5 lg:p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
      >
        <PanelTop size={15} />
      </button>

      {showVolume && (
        <div className="flex items-center gap-1 pl-0.5">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] styopify-transition rounded-lg"
          >
            {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <input
            type="range"
            aria-label="Master volume"
            min={0}
            max={1}
            step={0.01}
            value={muted ? 0 : volume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            className="styopify-slider w-14 xl:w-20"
          />
        </div>
      )}

      <button
        type="button"
        onClick={onExpandPlayer}
        disabled={!track}
        aria-label="Expand Now Playing view"
        title="Now Playing"
        className="p-1.5 lg:p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] disabled:opacity-40 styopify-transition rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
      >
        <Maximize2 size={16} />
      </button>
    </div>
  );

  // Classic
  return (
    <footer
      aria-label="Playback Controls"
      data-testid="player-bar"
      className={`styopify-player shrink-0 w-full max-w-full overflow-hidden border-t border-[var(--styopify-border)] bg-[var(--styopify-surface)]/95 styopify-glass px-3 lg:px-4 flex items-center justify-between gap-3 lg:gap-4 relative z-20 styopify-transition ${
        autoHide ? 'opacity-45 hover:opacity-100 focus-within:opacity-100' : ''
      }`}
      style={{ height: barHeight }}
    >
      {renderTrackInfoBlock()}

      {/* Center: Transport & Real Seekbar */}
      <div
        className={`flex flex-col items-center gap-1.5 flex-[1.35] min-w-[240px] ${
          settings?.playerBarCentered ? 'max-w-[620px]' : 'max-w-[520px]'
        }`}
      >
        {renderTransportControls()}
        {renderSeekRow()}
      </div>

      {/* Right: Spectrum, Studio Quick Access & Volume */}
      {renderRightUtils()}
    </footer>
  );
}
