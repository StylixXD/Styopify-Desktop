import { useEffect, useRef, useState } from 'react';
import { GripHorizontal, Maximize2, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { clampFloatingPosition } from '../core/desktopParityLogic';
import { formatDuration } from '../core/queueLogic';
import type { Track } from '../core/types';
import { TrackArtwork } from './TrackArtwork';

interface MiniPlayerProps {
  track: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  accentColor: string;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onExpand: () => void;
  onClose: () => void;
}

const MINI_POS_STORAGE_KEY = 'styopify:miniPlayerPos';

function loadInitialMiniPos(): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 940, y: 520 };
  try {
    const raw = window.localStorage.getItem(MINI_POS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { x?: number; y?: number };
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampFloatingPosition(
          parsed.x,
          parsed.y,
          312,
          148,
          window.innerWidth,
          window.innerHeight
        );
      }
    }
  } catch {
    // ignore storage errors
  }
  return clampFloatingPosition(
    window.innerWidth - 336,
    window.innerHeight - 236,
    312,
    148,
    window.innerWidth,
    window.innerHeight
  );
}

export function MiniPlayer({
  track,
  isPlaying,
  currentTime,
  duration,
  accentColor,
  onTogglePlay,
  onPrev,
  onNext,
  onExpand,
  onClose,
}: MiniPlayerProps) {
  const [pos, setPos] = useState(loadInitialMiniPos);
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ ptrX: 0, ptrY: 0, startX: 0, startY: 0 });
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleResize = () => {
      const boxW = boxRef.current?.offsetWidth || 312;
      const boxH = boxRef.current?.offsetHeight || 148;
      setPos((prev) =>
        clampFloatingPosition(prev.x, prev.y, boxW, boxH, window.innerWidth, window.innerHeight)
      );
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(MINI_POS_STORAGE_KEY, JSON.stringify(pos));
    } catch {
      // ignore storage quota errors
    }
  }, [pos]);

  if (!track) return null;
  const safeDur = duration > 0 ? duration : track.durationSec || 1;
  const pct = Math.min(100, (currentTime / safeDur) * 100);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, a')) return;
    setDragging(true);
    dragStartRef.current = {
      ptrX: e.clientX,
      ptrY: e.clientY,
      startX: pos.x,
      startY: pos.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const dx = e.clientX - dragStartRef.current.ptrX;
    const dy = e.clientY - dragStartRef.current.ptrY;
    const boxW = boxRef.current?.offsetWidth || 312;
    const boxH = boxRef.current?.offsetHeight || 148;
    setPos(
      clampFloatingPosition(
        dragStartRef.current.startX + dx,
        dragStartRef.current.startY + dy,
        boxW,
        boxH,
        window.innerWidth,
        window.innerHeight
      )
    );
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging) {
      setDragging(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  return (
    <div
      ref={boxRef}
      role="region"
      aria-label="Floating Mini-Player"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="fixed z-40 w-[312px] max-w-[calc(100vw-24px)] styopify-card-float styopify-glass shadow-2xl overflow-hidden select-none cursor-grab active:cursor-grabbing"
      style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
    >
      {/* Subtle Drag Header Bar */}
      <div className="px-3 py-1.5 border-b border-[var(--styopify-border)]/70 flex items-center justify-between gap-2 text-[11px] text-[var(--styopify-text-muted)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal size={13} className="shrink-0 opacity-70" />
          <span className="truncate font-medium">Mini Player</span>
        </div>
        <div
          className="flex items-center gap-0.5 shrink-0"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onExpand}
            aria-label="Expand Now Playing from mini-player"
            title="Expand Now Playing"
            className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] hover:bg-[var(--styopify-surface-elevated)] rounded"
          >
            <Maximize2 size={12} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close mini-player"
            title="Close mini-player"
            className="p-1 text-[var(--styopify-text-muted)] hover:text-red-400 hover:bg-[var(--styopify-surface-elevated)] rounded"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="p-3 flex items-center gap-3">
        <TrackArtwork
          src={track.artworkUrl}
          alt={track.title}
          accent={track.accentColor}
          className="w-12 h-12 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold truncate">{track.title}</div>
          <div className="text-xs text-[var(--styopify-text-muted)] truncate">{track.artist}</div>
          <div className="text-[11px] font-mono-tabular text-[var(--styopify-text-muted)] mt-0.5">
            {formatDuration(currentTime)} / {formatDuration(safeDur)}
          </div>
        </div>
      </div>

      <div
        className="px-3 pb-2.5 flex items-center justify-center gap-4"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onPrev}
          aria-label="Mini-player previous track"
          className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded"
        >
          <SkipBack size={16} />
        </button>
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Mini-player pause' : 'Mini-player play'}
          className="w-8 h-8 rounded-full flex items-center justify-center"
          style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
        >
          {isPlaying ? (
            <Pause size={15} fill="currentColor" />
          ) : (
            <Play size={15} fill="currentColor" className="ml-0.5" />
          )}
        </button>
        <button
          type="button"
          onClick={onNext}
          aria-label="Mini-player next track"
          className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded"
        >
          <SkipForward size={16} />
        </button>
      </div>

      <div className="h-1 w-full bg-[var(--styopify-border)]">
        <div className="h-full" style={{ width: `${pct}%`, backgroundColor: accentColor }} />
      </div>
    </div>
  );
}
