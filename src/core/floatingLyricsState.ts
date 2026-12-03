import type { CanonicalLyricsDocument, CanonicalLyricLine } from './lyricsEngine';

export interface FloatingLyricsActiveState {
  lineIndex: number;
  wordIndex: number;
  waitingIntro: boolean;
  activeLine: CanonicalLyricLine | null;
  nextLine: CanonicalLyricLine | null;
}

/**
 * Enforces the singleton Floating Lyrics rule:
 * - In Electron desktop mode, the native always-on-top BrowserWindow is the ONLY floating lyrics overlay.
 *   The in-app React FloatingLyricsOverlay MUST NOT render simultaneously.
 * - In plain web browser mode (no Electron bridge), the in-app React FloatingLyricsOverlay is the single overlay.
 */
export function shouldRenderInAppFloatingBubble(params: {
  open: boolean;
  isElectronDesktop: boolean;
}): boolean {
  if (!params.open) return false;
  if (params.isElectronDesktop) return false;
  return true;
}

/**
 * Computes active line, next line, and active word index for synchronized lyrics.
 */
export function computeFloatingLyricsLineState(
  canonical: CanonicalLyricsDocument,
  currentTimeSec: number,
  offsetMs = 0
): FloatingLyricsActiveState {
  const lines = canonical.lines;
  if (lines.length === 0) {
    return {
      lineIndex: -1,
      wordIndex: -1,
      waitingIntro: false,
      activeLine: null,
      nextLine: null,
    };
  }

  const tSec = Math.max(0, currentTimeSec) + offsetMs / 1000;
  const firstTimed = lines.find((l) => l.timeSec !== null);
  if (firstTimed && firstTimed.timeSec !== null && tSec < Math.max(0, firstTimed.timeSec - 0.15)) {
    return {
      lineIndex: -1,
      wordIndex: -1,
      waitingIntro: true,
      activeLine: null,
      nextLine: lines[0] || null,
    };
  }

  let lineIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    const lineTime = lines[i].timeSec;
    if (lineTime !== null && lineTime <= tSec) lineIndex = i;
    else if (lineTime !== null && lineTime > tSec) break;
  }

  if (lineIndex < 0) {
    return {
      lineIndex: -1,
      wordIndex: -1,
      waitingIntro: false,
      activeLine: null,
      nextLine: lines[0] || null,
    };
  }

  const activeLine = lines[lineIndex];
  const nextLine = lineIndex + 1 < lines.length ? lines[lineIndex + 1] : null;
  let wordIndex = -1;
  if (activeLine.words && activeLine.words.length > 0) {
    for (let w = 0; w < activeLine.words.length; w++) {
      if (activeLine.words[w].startSec <= tSec) wordIndex = w;
      else break;
    }
  }

  return {
    lineIndex,
    wordIndex,
    waitingIntro: false,
    activeLine,
    nextLine,
  };
}

/**
 * Deterministic hover visibility controller for Floating Lyrics controls:
 * - Default state: controls HIDDEN (lyrics-only minimal bubble)
 * - Pointer enters bubble/controls: controls appear IMMEDIATELY
 * - Pointer leaves bubble/controls: waits `leaveDelayMs` (default 220ms) before hiding
 *   to prevent flicker when moving between lyrics text and playback buttons.
 */
export class FloatingLyricsHoverController {
  private hovered = false;
  private controlsVisible = false;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly leaveDelayMs: number;
  private readonly onChange: (visible: boolean) => void;

  constructor(onChange: (visible: boolean) => void, leaveDelayMs = 220) {
    this.onChange = onChange;
    this.leaveDelayMs = Math.max(0, leaveDelayMs);
  }

  pointerEnter(): void {
    this.hovered = true;
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (!this.controlsVisible) {
      this.controlsVisible = true;
      this.onChange(true);
    }
  }

  pointerLeave(): void {
    this.hovered = false;
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
    }
    if (this.leaveDelayMs === 0) {
      if (this.controlsVisible) {
        this.controlsVisible = false;
        this.onChange(false);
      }
      return;
    }
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (!this.hovered && this.controlsVisible) {
        this.controlsVisible = false;
        this.onChange(false);
      }
    }, this.leaveDelayMs);
  }

  forceHide(): void {
    this.hovered = false;
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.controlsVisible) {
      this.controlsVisible = false;
      this.onChange(false);
    }
  }

  isControlsVisible(): boolean {
    return this.controlsVisible;
  }

  dispose(): void {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }
}
