/**
 * Direct TypeScript port of Mochy Android's `floating/PillLook.kt` (mochy-8.5.2).
 *
 * Computes artwork-derived speech-bubble fill colors with guaranteed WCAG AA
 * foreground contrast (>= 4.5:1) against dark ink (#0D0D0E) or white ink (#FFFFFF),
 * plus waiting-line and soft-label alpha tokens and multi-monitor safe docking math.
 */

export interface PillColors {
  bubbleHex: string;
  inkHex: '#0D0D0E' | '#FFFFFF';
  isDarkInk: boolean;
  waitingInk: string; // alpha 0.42
  softInk: string; // alpha 0.58
  progressInk: string; // alpha 0.9
  trackInk: string; // alpha 0.22
  contrastRatio: number;
}

const DARK_INK_RGB: [number, number, number] = [13, 13, 14]; // #0D0D0E
const LIGHT_INK_RGB: [number, number, number] = [255, 255, 255]; // #FFFFFF
const MIN_CONTRAST = 4.5;

export function parseHexRgb(hex: string | null | undefined): [number, number, number] | null {
  if (!hex) return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return [
      parseInt(cleaned[0] + cleaned[0], 16),
      parseInt(cleaned[1] + cleaned[1], 16),
      parseInt(cleaned[2] + cleaned[2], 16),
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return [
      parseInt(cleaned.slice(0, 2), 16),
      parseInt(cleaned.slice(2, 4), 16),
      parseInt(cleaned.slice(4, 6), 16),
    ];
  }
  return null;
}

export function rgbToHex([r, g, b]: [number, number, number]): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function channelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance([r, g, b]: [number, number, number]): number {
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

export function calculateContrastRatio(
  fg: [number, number, number],
  bg: [number, number, number]
): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function blendRgb(
  base: [number, number, number],
  target: [number, number, number],
  ratio: number
): [number, number, number] {
  const inv = 1 - ratio;
  return [
    Math.round(base[0] * inv + target[0] * ratio),
    Math.round(base[1] * inv + target[1] * ratio),
    Math.round(base[2] * inv + target[2] * ratio),
  ];
}

/**
 * Mirrors Mochy Android `PillColors.from(accent)`:
 * Keeps the artwork accent hue, nudging lighter or darker in 10% steps
 * only as far as needed so ink reads cleanly at >= 4.5:1 contrast.
 */
export function computePillColors(accentHex?: string | null): PillColors {
  const parsed = parseHexRgb(accentHex);
  // Default warm light slate from PillLook.kt (0xFFE8EEF1)
  let fill: [number, number, number] = parsed ?? [232, 238, 241];

  const darkContrast = calculateContrastRatio(DARK_INK_RGB, fill);
  const lightContrast = calculateContrastRatio(LIGHT_INK_RGB, fill);
  const useDarkInk = darkContrast >= lightContrast;
  const inkRgb = useDarkInk ? DARK_INK_RGB : LIGHT_INK_RGB;
  const awayRgb: [number, number, number] = useDarkInk ? [255, 255, 255] : [0, 0, 0];

  let steps = 0;
  let ratio = calculateContrastRatio(inkRgb, fill);
  while (ratio < MIN_CONTRAST && steps < 12) {
    fill = blendRgb(fill, awayRgb, 0.1);
    ratio = calculateContrastRatio(inkRgb, fill);
    steps += 1;
  }

  const inkRgbStr = useDarkInk ? '13, 13, 14' : '255, 255, 255';
  return {
    bubbleHex: rgbToHex(fill),
    inkHex: useDarkInk ? '#0D0D0E' : '#FFFFFF',
    isDarkInk: useDarkInk,
    waitingInk: `rgba(${inkRgbStr}, 0.44)`,
    softInk: `rgba(${inkRgbStr}, 0.62)`,
    progressInk: `rgba(${inkRgbStr}, 0.90)`,
    trackInk: `rgba(${inkRgbStr}, 0.22)`,
    contrastRatio: Number(ratio.toFixed(2)),
  };
}

export interface RectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Keeps the floating pill safely inside visible display bounds even after
 * resolution changes or unplugging a secondary monitor.
 */
export function clampPillPosition(
  pos: { x: number; y: number },
  pillSize: { width: number; height: number },
  workAreas: RectBounds[],
  margin = 12
): { x: number; y: number; dockSide: 'left' | 'right' } {
  const fallback: RectBounds = { x: 0, y: 0, width: 1280, height: 720 };
  const areas = workAreas.length > 0 ? workAreas : [fallback];

  const centerX = pos.x + pillSize.width / 2;
  const centerY = pos.y + pillSize.height / 2;

  // Pick display whose bounds contain the pill center, or the nearest display
  let target = areas[0];
  let bestDist = Infinity;
  for (const area of areas) {
    const inside =
      centerX >= area.x &&
      centerX <= area.x + area.width &&
      centerY >= area.y &&
      centerY <= area.y + area.height;
    if (inside) {
      target = area;
      break;
    }
    const clampedCx = Math.max(area.x, Math.min(area.x + area.width, centerX));
    const clampedCy = Math.max(area.y, Math.min(area.y + area.height, centerY));
    const dist = Math.hypot(centerX - clampedCx, centerY - clampedCy);
    if (dist < bestDist) {
      bestDist = dist;
      target = area;
    }
  }

  const minX = target.x + margin;
  const maxX = Math.max(minX, target.x + target.width - pillSize.width - margin);
  const minY = target.y + margin;
  const maxY = Math.max(minY, target.y + target.height - pillSize.height - margin);

  const clampedX = Math.max(minX, Math.min(maxX, Math.round(pos.x)));
  const clampedY = Math.max(minY, Math.min(maxY, Math.round(pos.y)));
  const dockSide: 'left' | 'right' =
    clampedX + pillSize.width / 2 < target.x + target.width / 2 ? 'left' : 'right';

  return { x: clampedX, y: clampedY, dockSide };
}

/**
 * Docks the floating pill flush against the nearest horizontal screen edge
 * (matching Mochy Android's edge-docking speech bubble behavior).
 */
export function dockPillToEdge(
  pos: { x: number; y: number },
  pillSize: { width: number; height: number },
  workArea: RectBounds,
  margin = 16
): { x: number; y: number; dockSide: 'left' | 'right' } {
  const clamped = clampPillPosition(pos, pillSize, [workArea], margin);
  const dockedX =
    clamped.dockSide === 'left'
      ? workArea.x + margin
      : Math.max(workArea.x + margin, workArea.x + workArea.width - pillSize.width - margin);
  return { x: dockedX, y: clamped.y, dockSide: clamped.dockSide };
}

/**
 * Resizes the floating bubble while preserving the anchored horizontal edge
 * so collapsing/expanding on the right monitor edge stays anchored to the avatar.
 */
export function computeAnchoredResizeBounds(params: {
  currentX: number;
  currentY: number;
  currentWidth: number;
  currentHeight: number;
  nextWidth: number;
  nextHeight: number;
  workAreas: RectBounds[];
  margin?: number;
}): { x: number; y: number; width: number; height: number; dockSide: 'left' | 'right' } {
  const margin = params.margin ?? 12;
  const currentClamped = clampPillPosition(
    { x: params.currentX, y: params.currentY },
    { width: params.currentWidth, height: params.currentHeight },
    params.workAreas,
    margin
  );
  const anchoredX =
    currentClamped.dockSide === 'right'
      ? params.currentX + params.currentWidth - params.nextWidth
      : params.currentX;
  const clampedNext = clampPillPosition(
    { x: anchoredX, y: params.currentY },
    { width: params.nextWidth, height: params.nextHeight },
    params.workAreas,
    margin
  );
  return {
    x: clampedNext.x,
    y: clampedNext.y,
    width: params.nextWidth,
    height: params.nextHeight,
    dockSide: clampedNext.dockSide,
  };
}

/**
 * Docks the floating pill to an explicit monitor edge (`left` or `right`) on the
 * nearest visible display to its current position.
 */
export function dockPillToExplicitEdge(params: {
  currentX: number;
  currentY: number;
  pillSize: { width: number; height: number };
  side: 'left' | 'right';
  workAreas: RectBounds[];
  margin?: number;
}): { x: number; y: number; dockSide: 'left' | 'right' } {
  const margin = params.margin ?? 16;
  const areas =
    params.workAreas.length > 0 ? params.workAreas : [{ x: 0, y: 0, width: 1280, height: 720 }];
  const currentClamped = clampPillPosition(
    { x: params.currentX, y: params.currentY },
    params.pillSize,
    areas,
    margin
  );
  const centerX = currentClamped.x + params.pillSize.width / 2;
  const centerY = currentClamped.y + params.pillSize.height / 2;
  const target =
    areas.find(
      (a) => centerX >= a.x && centerX <= a.x + a.width && centerY >= a.y && centerY <= a.y + a.height
    ) || areas[0];

  const targetX =
    params.side === 'left'
      ? target.x + margin
      : Math.max(target.x + margin, target.x + target.width - params.pillSize.width - margin);
  const clampedFinal = clampPillPosition(
    { x: targetX, y: currentClamped.y },
    params.pillSize,
    [target],
    margin
  );
  return { x: clampedFinal.x, y: clampedFinal.y, dockSide: params.side };
}
