import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Lock,
  Maximize2,
  Minimize2,
  MousePointerClick,
  Pause,
  Play,
  Power,
  SkipBack,
  SkipForward,
  Unlock,
  X,
} from 'lucide-react';
import { romanizeLyricLine } from '../core/desktopParityLogic';
import { FloatingLyricsHoverController } from '../core/floatingLyricsState';
import { parseAnyLyricsToCanonical } from '../core/lyricsEngine';
import { clampPillPosition, computePillColors, dockPillToEdge } from '../core/pillLook';
import type { AppSettings, Track } from '../core/types';
import { TrackArtwork } from './TrackArtwork';

type FloatingScale = AppSettings['floatingLyricsScale'];

interface FloatingLyricsOverlayProps {
  open: boolean;
  track: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration?: number;
  accentColor: string;
  rtlAuto: boolean;
  opacity: number;
  scale: FloatingScale;
  radius?: number;
  shape?: 'circle' | 'rounded';
  dockSide?: 'left' | 'right';
  locked: boolean;
  hideWhenPaused?: boolean;
  clickThrough?: boolean;
  showRomanization?: boolean;
  lyricsAccentColor?: string;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek?: (sec: number) => void;
  onOpenApp?: () => void;
  onUpdatePrefs: (patch: {
    floatingLyricsOpacity?: number;
    floatingLyricsScale?: FloatingScale;
    floatingLyricsRadius?: number;
    floatingLyricsLocked?: boolean;
    floatingLyricsClickThrough?: boolean;
    floatingLyricsDockSide?: 'left' | 'right';
    floatingLyricsShape?: 'circle' | 'rounded';
  }) => void;
}

const STORAGE_KEY = 'styopify:floatingLyricsBubblePos';

function bubbleWidthForScale(scale: FloatingScale): number {
  if (scale === 'wide') return 420;
  if (scale === 'large') return 360;
  if (scale === 'normal') return 316;
  return 276;
}

function nextScale(scale: FloatingScale): FloatingScale {
  const order: FloatingScale[] = ['compact', 'normal', 'large', 'wide'];
  return order[(order.indexOf(scale) + 1) % order.length];
}

function loadSavedBubbleState(
  totalWidth: number,
  fallbackSide: 'left' | 'right'
): { x: number; y: number; side: 'left' | 'right' } {
  if (typeof window === 'undefined') return { x: 860, y: 580, side: fallbackSide };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { x?: number; y?: number; side?: 'left' | 'right' };
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        const clamped = clampPillPosition(
          { x: parsed.x, y: parsed.y },
          { width: totalWidth, height: 120 },
          [{ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }],
          16
        );
        return {
          x: clamped.x,
          y: clamped.y,
          side: parsed.side === 'left' || parsed.side === 'right' ? parsed.side : fallbackSide,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  const initialX = fallbackSide === 'left' ? 16 : window.innerWidth - totalWidth - 16;
  const clamped = clampPillPosition(
    { x: initialX, y: Math.max(24, window.innerHeight - 214) },
    { width: totalWidth, height: 112 },
    [{ x: 0, y: 0, width: window.innerWidth, height: Math.max(220, window.innerHeight - 92) }],
    16
  );
  return { x: clamped.x, y: clamped.y, side: fallbackSide };
}

export function FloatingLyricsOverlay({
  open,
  track,
  isPlaying,
  currentTime,
  duration = 0,
  accentColor,
  rtlAuto,
  opacity,
  scale,
  radius = 22,
  shape = 'circle',
  dockSide = 'right',
  locked,
  hideWhenPaused = false,
  clickThrough = false,
  showRomanization = false,
  lyricsAccentColor = '',
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onOpenApp,
  onUpdatePrefs,
}: FloatingLyricsOverlayProps) {
  const bubbleWidth = bubbleWidthForScale(scale);
  const avatarSize = 54;
  const totalExpandedWidth = bubbleWidth + avatarSize + 18;

  const [state, setState] = useState(() => loadSavedBubbleState(totalExpandedWidth, dockSide));
  const [collapsed, setCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const hoverCtrlRef = useRef<FloatingLyricsHoverController | null>(null);
  const dragStartRef = useRef({ ptrX: 0, ptrY: 0, startX: 0, startY: 0, moved: false });
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const ctrl = new FloatingLyricsHoverController((visible) => {
      setControlsVisible(visible);
    }, 220);
    hoverCtrlRef.current = ctrl;
    return () => {
      ctrl.dispose();
      hoverCtrlRef.current = null;
    };
  }, []);

  // Sync dockSide prop if changed in Settings
  useEffect(() => {
    setState((prev) => {
      if (prev.side === dockSide) return prev;
      if (typeof window === 'undefined') return { ...prev, side: dockSide };
      const w = collapsed ? avatarSize : totalExpandedWidth;
      const x = dockSide === 'left' ? 16 : Math.max(16, window.innerWidth - w - 16);
      return { ...prev, x, side: dockSide };
    });
  }, [dockSide, collapsed, totalExpandedWidth]);

  // Re-dock cleanly to the active screen edge on open, resize, scale, or collapse toggle
  useEffect(() => {
    if (!open) return;
    const dockToViewportEdge = () => {
      const boxW = boxRef.current?.offsetWidth || (collapsed ? avatarSize : totalExpandedWidth);
      const boxH = boxRef.current?.offsetHeight || (collapsed ? avatarSize : 112);
      const safeHeight = Math.max(220, window.innerHeight - 92);
      setState((prev) => {
        const edgeX = prev.side === 'left' ? 16 : Math.max(16, window.innerWidth - boxW - 16);
        const clamped = clampPillPosition(
          { x: edgeX, y: prev.y },
          { width: boxW, height: boxH },
          [{ x: 0, y: 0, width: window.innerWidth, height: safeHeight }],
          16
        );
        return { ...prev, x: edgeX, y: clamped.y };
      });
    };
    dockToViewportEdge();
    window.addEventListener('resize', dockToViewportEdge);
    return () => window.removeEventListener('resize', dockToViewportEdge);
  }, [open, scale, collapsed, totalExpandedWidth]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage errors
    }
  }, [state]);

  // Parse lyrics keyed strictly by track.id + lyricsRaw so switching tracks immediately replaces lines
  const canonical = useMemo(
    () => parseAnyLyricsToCanonical(track?.lyricsRaw || ''),
    [track?.id, track?.lyricsRaw]
  );

  const active = useMemo(() => {
    const lines = canonical.lines;
    if (lines.length === 0) return { lineIndex: -1, wordIndex: -1, waitingIntro: false };
    const tSec = currentTime + (track?.lyricsOffsetMs || 0) / 1000;
    const firstTimed = lines.find((l) => l.timeSec !== null);
    if (firstTimed && firstTimed.timeSec !== null && tSec < Math.max(0, firstTimed.timeSec - 0.15)) {
      return { lineIndex: -1, wordIndex: -1, waitingIntro: true };
    }
    let lineIndex = -1;
    for (let i = 0; i < lines.length; i++) {
      const lineTime = lines[i].timeSec;
      if (lineTime !== null && lineTime <= tSec) lineIndex = i;
      else if (lineTime !== null && lineTime > tSec) break;
    }
    if (lineIndex < 0) return { lineIndex: -1, wordIndex: -1, waitingIntro: false };
    const line = lines[lineIndex];
    let wordIndex = -1;
    if (line.words && line.words.length > 0) {
      for (let w = 0; w < line.words.length; w++) {
        if (line.words[w].startSec <= tSec) wordIndex = w;
        else break;
      }
    }
    return { lineIndex, wordIndex, waitingIntro: false };
  }, [canonical.lines, currentTime, track?.id, track?.lyricsOffsetMs]);

  if (!open) return null;
  if (hideWhenPaused && !isPlaying && !collapsed) return null;

  const activeLine = active.lineIndex >= 0 ? canonical.lines[active.lineIndex] : null;
  const nextLine =
    active.lineIndex >= 0 && active.lineIndex + 1 < canonical.lines.length
      ? canonical.lines[active.lineIndex + 1]
      : active.waitingIntro
        ? canonical.lines[0] || null
        : null;
  const isRtl = rtlAuto && canonical.isRtl;

  // High-contrast WCAG (>= 4.5:1) bubble palette derived from active artwork/accent
  const effectiveAccentHex = lyricsAccentColor || track?.accentColor || accentColor || '#F2C14E';
  const pillColors = computePillColors(effectiveAccentHex);
  const romanizedActive =
    showRomanization && activeLine ? romanizeLyricLine(activeLine.text) : null;
  const effectiveDuration = duration || track?.durationSec || 0;
  const progressPct =
    effectiveDuration > 0 ? Math.max(0, Math.min(100, (currentTime / effectiveDuration) * 100)) : 0;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (locked) return;
    if ((e.target as HTMLElement).closest('button, input, a')) return;
    setDragging(true);
    dragStartRef.current = {
      ptrX: e.clientX,
      ptrY: e.clientY,
      startX: state.x,
      startY: state.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging || locked) return;
    const dx = e.clientX - dragStartRef.current.ptrX;
    const dy = e.clientY - dragStartRef.current.ptrY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragStartRef.current.moved = true;
    }
    const boxW = boxRef.current?.offsetWidth || (collapsed ? avatarSize : totalExpandedWidth);
    const boxH = boxRef.current?.offsetHeight || (collapsed ? avatarSize : 112);
    const clamped = clampPillPosition(
      { x: dragStartRef.current.startX + dx, y: dragStartRef.current.startY + dy },
      { width: boxW, height: boxH },
      [{ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }],
      16
    );
    setState((prev) => ({ ...prev, x: clamped.x, y: clamped.y }));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setDragging(false);
    const boxW = boxRef.current?.offsetWidth || (collapsed ? avatarSize : totalExpandedWidth);
    const boxH = boxRef.current?.offsetHeight || (collapsed ? avatarSize : 112);
    if (dragStartRef.current.moved) {
      setState((prev) => {
        const docked = dockPillToEdge(
          { x: prev.x, y: prev.y },
          { width: boxW, height: boxH },
          { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
          16
        );
        if (docked.dockSide !== prev.side) {
          onUpdatePrefs({ floatingLyricsDockSide: docked.dockSide });
        }
        return { x: docked.x, y: docked.y, side: docked.dockSide };
      });
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const desktopBridge = (
    window as unknown as {
      styopifyDesktop?: {
        openFloatingLyricsWindow?: () => Promise<void> | void;
        setFloatingLyricsClickThrough?: (enabled: boolean) => Promise<void> | void;
        quitApp?: () => void;
      };
    }
  ).styopifyDesktop;

  const textSizeClass =
    scale === 'wide'
      ? 'text-[17px]'
      : scale === 'large'
        ? 'text-[15.5px]'
        : scale === 'normal'
          ? 'text-[14.5px]'
          : 'text-[13.5px]';

  const avatarOnLeft = state.side === 'left';
  const coverRadiusClass = shape === 'circle' ? 'rounded-full' : 'rounded-2xl';
  const clampedOpacity = Math.max(0.55, Math.min(1, opacity));

  const coverAvatar = (
    <button
      type="button"
      onClick={() => {
        if (!dragStartRef.current.moved) {
          setCollapsed((v) => !v);
        }
      }}
      aria-label={collapsed ? 'Expand floating lyrics bubble' : 'Collapse floating lyrics to album bubble'}
      title={collapsed ? 'Expand lyrics bubble' : 'Collapse to album avatar'}
      className={`relative shrink-0 overflow-hidden shadow-xl transition-transform duration-200 hover:scale-105 active:scale-95 pointer-events-auto focus:outline-none focus:ring-2 focus:ring-white/60 ${coverRadiusClass}`}
      style={{
        width: `${avatarSize}px`,
        height: `${avatarSize}px`,
        border: `2px solid ${pillColors.bubbleHex}`,
        boxShadow: '0 10px 26px rgba(0, 0, 0, 0.48)',
      }}
    >
      {track ? (
        <TrackArtwork
          src={track.artworkUrl}
          alt={track.title}
          accent={effectiveAccentHex}
          className={`w-full h-full ${coverRadiusClass}`}
          iconSize={20}
        />
      ) : (
        <div
          className="w-full h-full flex items-center justify-center text-xs font-bold"
          style={{ backgroundColor: pillColors.bubbleHex, color: pillColors.inkHex }}
        >
          ♪
        </div>
      )}
      {isPlaying && (
        <span
          aria-hidden="true"
          className="absolute bottom-1 right-1 w-2.5 h-2.5 rounded-full border border-black/60"
          style={{ backgroundColor: pillColors.bubbleHex }}
        />
      )}
    </button>
  );

  return (
    <div
      ref={boxRef}
      role="region"
      aria-label="Floating Lyrics Bubble"
      data-testid="floating-lyrics-bubble"
      data-dock-side={state.side}
      data-collapsed={collapsed ? 'true' : 'false'}
      data-controls-visible={controlsVisible ? 'true' : 'false'}
      onMouseEnter={() => hoverCtrlRef.current?.pointerEnter()}
      onMouseLeave={() => hoverCtrlRef.current?.pointerLeave()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`fixed z-[55] select-none flex items-center gap-2.5 transition-[transform] duration-200 ${
        clickThrough ? 'pointer-events-none' : ''
      } ${locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'}`}
      style={{
        left: `${state.x}px`,
        top: `${state.y}px`,
        maxWidth: 'calc(100vw - 24px)',
        opacity: clampedOpacity,
      }}
    >
      {avatarOnLeft && coverAvatar}

      {!collapsed && (
        <div
          className="relative flex flex-col justify-between transition-all duration-200"
          style={{
            width: `${bubbleWidth}px`,
            maxWidth: 'calc(100vw - 96px)',
            backgroundColor: pillColors.bubbleHex,
            color: pillColors.inkHex,
            borderRadius: `${Math.max(14, Math.min(30, radius))}px`,
            border: `1px solid ${pillColors.trackInk}`,
            boxShadow: '0 16px 38px rgba(0, 0, 0, 0.44)',
          }}
        >
          {/* Directional SVG Speech Tail pointing directly at the album cover */}
          <svg
            aria-hidden="true"
            width="12"
            height="18"
            viewBox="0 0 12 18"
            className="absolute top-1/2 -translate-y-1/2 pointer-events-none"
            style={
              avatarOnLeft
                ? { left: '-10px', transform: 'translateY(-50%) scaleX(-1)' }
                : { right: '-10px', transform: 'translateY(-50%)' }
            }
          >
            <path d="M0 1 C4 4, 9 7.5, 12 9 C9 10.5, 4 14, 0 17 Z" fill={pillColors.bubbleHex} />
          </svg>

          {/* Lyric Body */}
          <div dir={isRtl ? 'rtl' : 'ltr'} className="px-4 pt-3 pb-2.5 min-h-[62px] flex flex-col justify-center gap-0.5">
            {!track ? (
              <p className="text-xs font-medium" style={{ color: pillColors.softInk }}>
                Play any track to see floating lyrics.
              </p>
            ) : active.waitingIntro ? (
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 py-0.5" aria-label="Instrumental intro">
                  <span
                    className={`w-2 h-2 rounded-full ${isPlaying ? 'animate-bounce' : 'opacity-55'}`}
                    style={{ backgroundColor: pillColors.inkHex, animationDelay: '0ms' }}
                  />
                  <span
                    className={`w-2 h-2 rounded-full ${isPlaying ? 'animate-bounce' : 'opacity-55'}`}
                    style={{ backgroundColor: pillColors.inkHex, animationDelay: '140ms' }}
                  />
                  <span
                    className={`w-2 h-2 rounded-full ${isPlaying ? 'animate-bounce' : 'opacity-55'}`}
                    style={{ backgroundColor: pillColors.inkHex, animationDelay: '280ms' }}
                  />
                </div>
                {nextLine && (
                  <p className="text-xs font-medium truncate" style={{ color: pillColors.waitingInk }}>
                    {nextLine.text}
                  </p>
                )}
              </div>
            ) : activeLine ? (
              <>
                <p className={`font-display font-bold tracking-tight leading-snug ${textSizeClass}`}>
                  {activeLine.words && activeLine.words.length > 0 ? (
                    activeLine.words.map((word, wIdx) => {
                      const wordActiveOrPassed = active.wordIndex >= wIdx;
                      return (
                        <span
                          key={wIdx}
                          className="inline transition-opacity duration-150"
                          style={{
                            color: wordActiveOrPassed ? pillColors.inkHex : pillColors.waitingInk,
                          }}
                        >
                          {word.text}
                        </span>
                      );
                    })
                  ) : (
                    <span>{activeLine.text}</span>
                  )}
                </p>
                {romanizedActive && (
                  <p className="text-[11px] italic truncate" style={{ color: pillColors.softInk }}>
                    {romanizedActive}
                  </p>
                )}
                {nextLine && nextLine !== activeLine && (
                  <p className="text-xs font-medium truncate" style={{ color: pillColors.waitingInk }}>
                    {nextLine.text}
                  </p>
                )}
              </>
            ) : canonical.lines.length > 0 ? (
              <p className={`font-display font-bold leading-snug truncate ${textSizeClass}`}>
                {canonical.lines[0].text}
              </p>
            ) : (
              <div>
                <p className="text-xs font-bold truncate" style={{ color: pillColors.inkHex }}>
                  {track.title}
                </p>
                <p className="text-[11px] truncate" style={{ color: pillColors.softInk }}>
                  No synced lyrics available · {track.artist}
                </p>
              </div>
            )}
          </div>

          {/* Hover-Only Seek Bar & Transport Controls (completely hidden when not hovered) */}
          <div
            aria-hidden={!controlsVisible}
            data-testid="floating-lyrics-controls"
            className={`overflow-hidden transition-all duration-200 ${
              controlsVisible
                ? 'max-h-[72px] opacity-100 pointer-events-auto'
                : 'max-h-0 opacity-0 pointer-events-none'
            }`}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {effectiveDuration > 0 && (
              <div className="px-4 pb-1">
                <div
                  role="slider"
                  tabIndex={controlsVisible ? 0 : -1}
                  aria-label="Floating lyrics playback progress"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(effectiveDuration)}
                  aria-valuenow={Math.round(currentTime)}
                  onClick={(e) => {
                    if (!onSeek) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    onSeek(ratio * effectiveDuration);
                  }}
                  className="h-1 w-full rounded-full overflow-hidden cursor-pointer"
                  style={{ backgroundColor: pillColors.trackInk }}
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-150"
                    style={{ width: `${progressPct}%`, backgroundColor: pillColors.progressInk }}
                  />
                </div>
              </div>
            )}

            <div className="px-3.5 pb-2.5 pt-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={onPrev}
                aria-label="Floating lyrics previous track"
                className="p-1 rounded-full hover:bg-black/15 transition-colors"
                style={{ color: pillColors.inkHex }}
              >
                <SkipBack size={13} />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                disabled={!track}
                aria-label={isPlaying ? 'Floating lyrics pause' : 'Floating lyrics play'}
                className="w-6 h-6 rounded-full flex items-center justify-center disabled:opacity-40 transition-transform active:scale-95"
                style={{
                  backgroundColor: pillColors.inkHex,
                  color: pillColors.bubbleHex,
                }}
              >
                {isPlaying ? (
                  <Pause size={11} fill="currentColor" />
                ) : (
                  <Play size={11} fill="currentColor" className="ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={onNext}
                aria-label="Floating lyrics next track"
                className="p-1 rounded-full hover:bg-black/15 transition-colors"
                style={{ color: pillColors.inkHex }}
              >
                <SkipForward size={13} />
              </button>
            </div>

            <div className="flex items-center gap-0.5">
              {desktopBridge?.openFloatingLyricsWindow ? (
                <button
                  type="button"
                  onClick={() => void desktopBridge.openFloatingLyricsWindow?.()}
                  aria-label="Pop out native desktop floating lyrics window"
                  title="Pop out native always-on-top bubble"
                  className="p-1 rounded-full hover:bg-black/15 transition-colors"
                  style={{ color: pillColors.softInk }}
                >
                  <ExternalLink size={12} />
                </button>
              ) : (
                onOpenApp && (
                  <button
                    type="button"
                    onClick={onOpenApp}
                    aria-label="Open full lyrics screen"
                    title="Open full lyrics"
                    className="p-1 rounded-full hover:bg-black/15 transition-colors"
                    style={{ color: pillColors.softInk }}
                  >
                    <ExternalLink size={12} />
                  </button>
                )
              )}
              <button
                type="button"
                onClick={() => {
                  const next = !clickThrough;
                  onUpdatePrefs({ floatingLyricsClickThrough: next });
                  void desktopBridge?.setFloatingLyricsClickThrough?.(next);
                }}
                aria-label={clickThrough ? 'Disable click-through' : 'Enable click-through'}
                title={clickThrough ? 'Disable click-through' : 'Click-through overlay'}
                className="p-1 rounded-full hover:bg-black/15 transition-colors"
                style={{ color: clickThrough ? pillColors.inkHex : pillColors.softInk }}
              >
                <MousePointerClick size={12} />
              </button>
              <button
                type="button"
                onClick={() => onUpdatePrefs({ floatingLyricsLocked: !locked })}
                aria-label={locked ? 'Unlock floating lyrics position' : 'Lock floating lyrics position'}
                title={locked ? 'Unlock position' : 'Lock position'}
                className="p-1 rounded-full hover:bg-black/15 transition-colors"
                style={{ color: pillColors.softInk }}
              >
                {locked ? <Lock size={12} /> : <Unlock size={12} />}
              </button>
              <button
                type="button"
                onClick={() => onUpdatePrefs({ floatingLyricsScale: nextScale(scale) })}
                aria-label="Cycle floating lyrics bubble size"
                title={`Size: ${scale}`}
                className="p-1 rounded-full hover:bg-black/15 transition-colors"
                style={{ color: pillColors.softInk }}
              >
                {scale === 'wide' ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              </button>
              {desktopBridge?.quitApp && (
                <button
                  type="button"
                  onClick={() => desktopBridge.quitApp?.()}
                  aria-label="Quit Styopify completely"
                  title="Quit Styopify"
                  className="p-1 rounded-full hover:bg-black/15 transition-colors"
                  style={{ color: pillColors.softInk }}
                >
                  <Power size={12} />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Hide floating lyrics bubble"
                title="Hide bubble"
                className="p-1 rounded-full hover:bg-black/15 transition-colors"
                style={{ color: pillColors.softInk }}
              >
                <X size={13} />
              </button>
            </div>
            </div>
          </div>
        </div>
      )}

      {!avatarOnLeft && coverAvatar}
    </div>
  );
}
