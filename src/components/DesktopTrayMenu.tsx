import {
  AudioLines,
  Download,
  Moon,
  Pause,
  PictureInPicture2,
  Play,
  Search,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import { STYOPIFY_PLAYER_STYLES } from '../core/colorLogic';
import type { NavPage, PlayerStyle, Track } from '../core/types';
import { TrackArtwork } from './TrackArtwork';

interface DesktopTrayMenuProps {
  open: boolean;
  track: Track | null;
  isPlaying: boolean;
  playerStyle: PlayerStyle;
  floatingLyricsOpen: boolean;
  miniPlayerOpen: boolean;
  sleepTimerRemainingSec: number | null;
  activeDownloadsCount: number;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleFloatingLyrics: () => void;
  onToggleMiniPlayer: () => void;
  onSetSleepTimer: (minutes: number | null) => void;
  onChangePlayerStyle: (style: PlayerStyle) => void;
  onNavigate: (page: NavPage) => void;
}

export function DesktopTrayMenu({
  open,
  track,
  isPlaying,
  playerStyle,
  floatingLyricsOpen,
  miniPlayerOpen,
  sleepTimerRemainingSec,
  activeDownloadsCount,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onToggleFloatingLyrics,
  onToggleMiniPlayer,
  onSetSleepTimer,
  onChangePlayerStyle,
  onNavigate,
}: DesktopTrayMenuProps) {
  if (!open) return null;

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Styopify Desktop Tray & Command Palette"
      className="fixed inset-0 z-[60] bg-black/55 styopify-glass flex items-start justify-center pt-16 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg styopify-card-float bg-[var(--styopify-surface)] shadow-2xl overflow-hidden styopify-page-enter"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--styopify-border)]">
          <div className="flex items-center gap-2">
            <Sparkles size={15} style={{ color: 'var(--styopify-accent)' }} />
            <h2 className="font-display text-sm font-semibold">Desktop Tray & Quick Controls</h2>
          </div>
          <div className="flex items-center gap-2">
            <kbd className="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text-muted)] border border-[var(--styopify-border)]">
              Ctrl+Shift+P
            </kbd>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Desktop Tray menu"
              className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5">
          {/* Now Playing Mini Transport */}
          <div
            className="p-3.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center justify-between gap-3"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <TrackArtwork
                src={track?.artworkUrl || ''}
                alt={track?.title || 'No track'}
                accent={track?.accentColor}
                className="w-11 h-11 shrink-0"
              />
              <div className="min-w-0">
                <div className="text-sm font-semibold truncate">
                  {track ? track.title : 'Nothing playing'}
                </div>
                <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                  {track ? track.artist : 'Choose a song from Home or Search'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onPrev}
                aria-label="Tray previous track"
                className="p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded-lg"
              >
                <SkipBack size={16} />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                disabled={!track}
                aria-label={isPlaying ? 'Tray pause' : 'Tray play'}
                className="w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-40"
                style={{ backgroundColor: 'var(--styopify-accent)', color: 'var(--styopify-accent-ink)' }}
              >
                {isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={onNext}
                aria-label="Tray next track"
                className="p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded-lg"
              >
                <SkipForward size={16} />
              </button>
            </div>
          </div>

          {/* Desktop Overlays */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onToggleFloatingLyrics}
              className="px-3.5 py-2.5 text-left border flex items-center justify-between gap-2 styopify-transition"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                borderColor: floatingLyricsOpen ? 'var(--styopify-accent)' : 'var(--styopify-border)',
                backgroundColor: floatingLyricsOpen ? 'var(--styopify-accent-soft)' : 'var(--styopify-surface-elevated)',
              }}
            >
              <span className="flex items-center gap-2 text-xs font-medium">
                <AudioLines size={14} /> Floating Lyrics
              </span>
              <span className="font-mono-tabular text-[10px] text-[var(--styopify-text-muted)]">
                {floatingLyricsOpen ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleMiniPlayer}
              className="px-3.5 py-2.5 text-left border flex items-center justify-between gap-2 styopify-transition"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                borderColor: miniPlayerOpen ? 'var(--styopify-accent)' : 'var(--styopify-border)',
                backgroundColor: miniPlayerOpen ? 'var(--styopify-accent-soft)' : 'var(--styopify-surface-elevated)',
              }}
            >
              <span className="flex items-center gap-2 text-xs font-medium">
                <PictureInPicture2 size={14} /> Mini-Player
              </span>
              <span className="font-mono-tabular text-[10px] text-[var(--styopify-text-muted)]">
                {miniPlayerOpen ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>

          {/* Sleep Timer */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium">
                <Moon size={13} /> Sleep Timer
              </span>
              <span className="font-mono-tabular text-[var(--styopify-text-muted)]">
                {sleepTimerRemainingSec !== null ? `Stops in ${formatTimer(sleepTimerRemainingSec)}` : 'Off'}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {[null, 15, 30, 60].map((mins) => {
                const active =
                  mins === null
                    ? sleepTimerRemainingSec === null
                    : sleepTimerRemainingSec !== null && Math.ceil(sleepTimerRemainingSec / 60) <= mins && Math.ceil(sleepTimerRemainingSec / 60) > (mins === 15 ? 0 : mins === 30 ? 15 : 30);
                return (
                  <button
                    key={String(mins)}
                    type="button"
                    onClick={() => onSetSleepTimer(mins)}
                    className="py-1.5 text-xs font-medium border styopify-transition"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      borderColor: active ? 'var(--styopify-accent)' : 'var(--styopify-border)',
                      backgroundColor: active ? 'var(--styopify-accent)' : 'var(--styopify-surface-elevated)',
                      color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text)',
                    }}
                  >
                    {mins === null ? 'Off' : `${mins} min`}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Player Style Switcher (All 9 Styles) */}
          <div className="space-y-2">
            <div className="text-xs font-medium">Player Style</div>
            <div className="grid grid-cols-3 gap-1.5">
              {STYOPIFY_PLAYER_STYLES.map((styleOpt) => {
                const active = playerStyle === styleOpt.id;
                return (
                  <button
                    key={styleOpt.id}
                    type="button"
                    onClick={() => onChangePlayerStyle(styleOpt.id)}
                    className="px-2.5 py-1.5 text-xs font-medium border truncate styopify-transition"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      borderColor: active ? 'var(--styopify-accent)' : 'var(--styopify-border)',
                      backgroundColor: active ? 'var(--styopify-accent)' : 'var(--styopify-surface-elevated)',
                      color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text)',
                    }}
                  >
                    {styleOpt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Jumps */}
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--styopify-border)]">
            <button
              type="button"
              onClick={() => {
                onNavigate('search');
                onClose();
              }}
              className="px-3 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <Search size={12} /> Search
            </button>
            <button
              type="button"
              onClick={() => {
                onNavigate('downloads');
                onClose();
              }}
              className="px-3 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <Download size={12} /> Downloads{activeDownloadsCount > 0 ? ` (${activeDownloadsCount})` : ''}
            </button>
            <button
              type="button"
              onClick={() => {
                onNavigate('audiolab');
                onClose();
              }}
              className="px-3 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <Sliders size={12} /> Audio Lab
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
