import type { PlayerStyle } from './types';

export interface PlayerStyleDescriptor {
  id: PlayerStyle;
  label: string;
  tagline: string;
}

export const STYOPIFY_PLAYER_STYLES: readonly PlayerStyleDescriptor[] = [
  { id: 'flagship', label: 'Flagship', tagline: 'Split artwork & synced lyrics' },
  { id: 'classic', label: 'Classic', tagline: 'Balanced centered album cover' },
  { id: 'turntable', label: 'Turntable', tagline: 'Spinning vinyl LP & tonearm' },
  { id: 'ipod', label: 'iPod', tagline: 'Tactile monochrome click-wheel' },
  { id: 'poster', label: 'Poster', tagline: 'Editorial oversized typography' },
  { id: 'timeline', label: 'Timeline', tagline: 'Live waveform scrub & chapters' },
  { id: 'lyrics', label: 'Lyrics', tagline: 'Full-screen karaoke spotlight' },
  { id: 'bedside', label: 'Bedside', tagline: 'Pure OLED night clock' },
  { id: 'video', label: 'Canvas', tagline: 'Cinematic widescreen stage' },
  { id: 'wave', label: 'Wave', tagline: 'Full-bleed cover with a liquid wave scrubber' },
] as const;

export const STYOPIFY_ACCENT_SWATCHES = [
  { name: 'Styopify Silver (Default)', hex: '#e4e4e7' },
  { name: 'Obsidian Graphite', hex: '#a1a1aa' },
  { name: 'Nordic Ice', hex: '#7dd3fc' },
  { name: 'Studio Sage', hex: '#6ee7b7' },
  { name: 'Warm Sand', hex: '#f59e0b' },
  { name: 'Rose Quartz', hex: '#fb7185' },
  { name: 'Cobalt Ink', hex: '#60a5fa' },
] as const;

/**
 * Computes WCAG 2.1 relative luminance for a 6-digit hex color and returns
 * high-contrast ink (`#09090b` for light fills, `#ffffff` for dark fills).
 */
export function getContrastInk(hex: string): '#09090b' | '#ffffff' {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return '#09090b';
  }
  const r = parseInt(cleaned.slice(0, 2), 16) / 255;
  const g = parseInt(cleaned.slice(2, 4), 16) / 255;
  const b = parseInt(cleaned.slice(4, 6), 16) / 255;

  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.42 ? '#09090b' : '#ffffff';
}

export function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `rgba(228, 228, 231, ${alpha})`;
  }
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

/**
 * Quantizes downsampled RGBA pixels into a vibrant, readable artwork accent hex
 * without falling back to random string hashes.
 */
export function extractVibrantAccentFromPixels(
  rgba: ArrayLike<number>,
  fallbackHex = '#e4e4e7'
): string {
  if (!rgba || rgba.length < 4) return fallbackHex;

  const buckets = new Map<
    number,
    { rSum: number; gSum: number; bSum: number; count: number; score: number }
  >();
  let totalR = 0;
  let totalG = 0;
  let totalB = 0;
  let totalCount = 0;

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a < 128) continue;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const maxCh = Math.max(r, g, b);
    const minCh = Math.min(r, g, b);

    totalR += r;
    totalG += g;
    totalB += b;
    totalCount += 1;

    // Skip very dark crushed shadows and near-white blown highlights
    if (maxCh < 26 || minCh > 236) continue;

    const [, sat, luma] = rgbToHsl(r, g, b);
    const lumaWeight = 1 - Math.abs(luma - 0.54) * 1.35;
    const pixelWeight = (0.35 + sat * 3.8) * Math.max(0.15, lumaWeight);

    const bucketKey = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const entry = buckets.get(bucketKey) || { rSum: 0, gSum: 0, bSum: 0, count: 0, score: 0 };
    entry.rSum += r;
    entry.gSum += g;
    entry.bSum += b;
    entry.count += 1;
    entry.score += pixelWeight;
    buckets.set(bucketKey, entry);
  }

  let picked: [number, number, number] | null = null;
  if (buckets.size > 0) {
    let bestScore = -1;
    for (const bucket of buckets.values()) {
      if (bucket.score > bestScore) {
        bestScore = bucket.score;
        picked = [
          Math.round(bucket.rSum / bucket.count),
          Math.round(bucket.gSum / bucket.count),
          Math.round(bucket.bSum / bucket.count),
        ];
      }
    }
  } else if (totalCount > 0) {
    picked = [
      Math.round(totalR / totalCount),
      Math.round(totalG / totalCount),
      Math.round(totalB / totalCount),
    ];
  }

  if (!picked) return fallbackHex;

  // Lift lightness/saturation slightly so accents remain readable on both dark obsidian and light surfaces
  const [h, s, l] = rgbToHsl(picked[0], picked[1], picked[2]);
  const tunedSat = s < 0.08 ? s : Math.max(0.42, Math.min(0.88, s * 1.1));
  const tunedLuma = Math.max(0.48, Math.min(0.72, l < 0.35 ? 0.58 : l));
  const [rOut, gOut, bOut] = hslToRgb(h, tunedSat, tunedLuma);
  return (
    '#' +
    [rOut, gOut, bOut]
      .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0'))
      .join('')
  );
}
