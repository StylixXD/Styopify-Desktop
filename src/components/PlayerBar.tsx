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
import type { RepeatMode, Track } from '../core/types';
import { TrackArtwork } from './TrackArtwork';
import { SpectrumCanvas } from './SpectrumCanvas';

interface PlayerBarProps {
  track: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  accentColor: string;
  showWaveform: boolean;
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
  isPlaying,
  currentTime,
  duration,
  volume,
  muted,
  shuffle,
  repeatMode,
  accentColor,
  showWaveform,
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

  return (
    <footer
      aria-label="Playback Controls"
      data-testid="player-bar"
      className="h-[80px] shrink-0 w-full max-w-full overflow-hidden border-t border-[var(--styopify-border)] bg-[var(--styopify-surface)]/95 styopify-glass px-3 lg:px-4 flex items-center justify-between gap-3 lg:gap-4 relative z-20"
    >
      {/* Left: Active Track Info */}
      <div className="flex items-center gap-2.5 flex-1 min-w-0 max-w-[320px]">
        {track ? (
          <>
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
                className="w-12 h-12"
              />
              <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white styopify-transition rounded-[var(--styopify-radius-sm)]">
                <Maximize2 size={15} />
              </span>
            </button>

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
                {!autoRadioLabel && track.bitrate > 0 && (
                  <>
                    <span aria-hidden="true" className="hidden xl:inline">·</span>
                    <span className="font-mono-tabular shrink-0 hidden xl:inline">
                      {Math.round(track.bitrate / 1000)} kbps
                    </span>
                  </>
                )}
              </div>
            </div>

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
          </>
        ) : (
          <div className="text-xs text-[var(--styopify-text-muted)] truncate">Select a track to start playback</div>
        )}
      </div>

      {/* Center: Transport & Real Seekbar */}
      <div className="flex flex-col items-center gap-1.5 flex-[1.35] min-w-[240px] max-w-[520px]">
        <div className="flex items-center gap-3">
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
            className="w-9 h-9 rounded-full flex items-center justify-center shadow-sm hover:scale-105 active:scale-95 disabled:opacity-40 styopify-transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--styopify-accent)]"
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

          <button
            type="button"
            onClick={onCycleRepeat}
            aria-label={`Repeat mode: ${repeatMode}`}
            className="p-1.5 rounded-lg styopify-transition focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)]"
            style={{ color: repeatMode !== 'off' ? accentColor : 'var(--styopify-text-muted)' }}
          >
            {repeatMode === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
          </button>
        </div>

        <div className="w-full flex items-center gap-2.5">
          <span className="font-mono-tabular text-[11px] text-[var(--styopify-text-muted)] w-10 text-right">
            {formatDuration(currentTime)}
          </span>
          <div className="relative flex-1 flex items-center">
            <div className="w-full h-1 rounded-full bg-[var(--styopify-border)] overflow-hidden pointer-events-none">
              <div
                className="h-full rounded-full"
                style={{ width: `${progressPct}%`, backgroundColor: accentColor }}
              />
            </div>
            <input
              type="range"
              aria-label="Playback seek position"
              min={0}
              max={safeDuration || 1}
              step={0.1}
              value={Math.min(currentTime, safeDuration || 1)}
              onChange={(e) => onSeek(Number(e.target.value))}
              className="styopify-slider absolute inset-0 w-full opacity-90"
            />
          </div>
          <span className="font-mono-tabular text-[11px] text-[var(--styopify-text-muted)] w-10">
            {formatDuration(safeDuration)}
          </span>
        </div>
      </div>

      {/* Right: Spectrum, Studio Quick Access & Volume */}
      <div className="flex items-center justify-end gap-0.5 lg:gap-1 shrink-0">
        {showWaveform && !performanceMode && (
          <div className="w-12 hidden 2xl:block mr-1">
            <SpectrumCanvas
              isPlaying={isPlaying}
              accentColor={accentColor}
              bars={10}
              height={22}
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
    </footer>
  );
}
