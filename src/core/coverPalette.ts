/**
 * Cover-stage palette extraction.
 *
 * Turns a song's artwork into a small, stable palette (dominant / vibrant /
 * highlight / deep) used to paint the immersive Now Playing backdrop. The
 * palette is intentionally tuned for legibility: we never emit near-white
 * pastels for the deep layer, and we lift the vibrant tone so accents stay
 * readable over a dark cinematic scrim.
 */

export interface CoverPalette {
  /** Most representative colour of the artwork. */
  dominant: string;
  /** Most saturated memorable colour. */
  vibrant: string;
  /** Brightest usable tone (for warm highlights). */
  highlight: string;
  /** Darkened base used for the deepest part of the stage. */
  deep: string;
  /** Soft hairline tone derived from the artwork. */
  border: string;
  /** Whether the artwork is inherently light. */
  isLight: boolean;
  /** True when derived from real pixels (false when using the accent fallback). */
  fromArtwork: boolean;
}

const FALLBACK_HEX = '#e4e4e7';

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function normalizeHex(raw: string): string | null {
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return `#${cleaned
      .split('')
      .map((c) => c + c)
      .join('')
      .toLowerCase()}`;
  }
  return null;
}

export function hexToRgb(hex: string): [number, number, number] {
  const normalized = normalizeHex(hex) ?? FALLBACK_HEX;
  return [
    parseInt(normalized.slice(1, 3), 16),
    parseInt(normalized.slice(3, 5), 16),
    parseInt(normalized.slice(5, 7), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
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
  if (s <= 0) {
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

function tune(
  rgb: [number, number, number],
  targetLuma: number,
  minSat = 0.28,
  maxSat = 0.82
): string {
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const sat = clamp01(s < 0.06 ? s : Math.max(minSat, Math.min(maxSat, s * 1.08)));
  const lum = clamp01(l * 0.35 + targetLuma * 0.65);
  const [r, g, b] = hslToRgb(h, sat, lum);
  return rgbToHex(r, g, b);
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Build a usable palette from a single accent colour (no artwork available yet). */
export function paletteFromAccent(accentHex: string): CoverPalette {
  const accent = normalizeHex(accentHex) || FALLBACK_HEX;
  const rgb = hexToRgb(accent);
  const dominant = tune(rgb, 0.34, 0.24, 0.7);
  const vibrant = tune(rgb, 0.58, 0.45, 0.92);
  const highlight = tune(rgb, 0.78, 0.2, 0.55);
  const deep = tune(rgb, 0.09, 0.18, 0.5);
  return {
    dominant,
    vibrant,
    highlight,
    deep,
    border: tune(rgb, 0.45, 0.12, 0.35),
    isLight: false,
    fromArtwork: false,
  };
}

interface Bucket {
  r: number;
  g: number;
  b: number;
  count: number;
  sat: number;
  luma: number;
}

/**
 * Quantize downsampled RGBA pixels into a cinematic palette. Deterministic and
 * safe for tiny thumbnails.
 */
export function extractCoverPaletteFromPixels(
  rgba: ArrayLike<number>,
  fallbackHex = FALLBACK_HEX
): CoverPalette {
  if (!rgba || rgba.length < 16) return paletteFromAccent(fallbackHex);

  const buckets = new Map<number, Bucket>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a < 96) continue;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    // Ignore crushed blacks and blown highlights; they carry no identity.
    if (l < 0.045 || l > 0.965) continue;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const existing = buckets.get(key);
    if (existing) {
      existing.r += r;
      existing.g += g;
      existing.b += b;
      existing.count += 1;
    } else {
      buckets.set(key, { r, g, b, count: 1, sat: s, luma: l });
    }
    void h;
  }

  if (buckets.size === 0) return paletteFromAccent(fallbackHex);

  const scored = Array.from(buckets.values()).map((bucket) => {
    const r = bucket.r / bucket.count;
    const g = bucket.g / bucket.count;
    const b = bucket.b / bucket.count;
    const [h, s, l] = rgbToHsl(r, g, b);
    // Favour mid-tone, saturated colours that look good behind text.
    const lumaWeight = 1 - Math.abs(l - 0.5) * 1.15;
    const score = bucket.count * (0.3 + s * 2.6) * Math.max(0.12, lumaWeight);
    return { r, g, b, h, s, l, count: bucket.count, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, Math.min(10, scored.length));

  const dominantEntry = top[0];
  const vibrantEntry =
    [...top].sort((a, b) => b.s * Math.sqrt(b.count) - a.s * Math.sqrt(a.count))[0] || dominantEntry;
  const highlightEntry =
    [...top].sort((a, b) => b.l * Math.sqrt(b.count) - a.l * Math.sqrt(a.count))[0] || dominantEntry;

  const dominant = tune([dominantEntry.r, dominantEntry.g, dominantEntry.b], 0.3, 0.22, 0.68);
  const vibrant = tune([vibrantEntry.r, vibrantEntry.g, vibrantEntry.b], 0.56, 0.46, 0.94);
  const highlight = tune([highlightEntry.r, highlightEntry.g, highlightEntry.b], 0.76, 0.18, 0.6);
  const deep = tune([dominantEntry.r, dominantEntry.g, dominantEntry.b], 0.085, 0.16, 0.52);

  return {
    dominant,
    vibrant,
    highlight,
    deep,
    border: tune([dominantEntry.r, dominantEntry.g, dominantEntry.b], 0.52, 0.12, 0.38),
    isLight: relativeLuminance(dominant) > 0.4,
    fromArtwork: true,
  };
}

const paletteCache = new Map<string, CoverPalette>();
const MAX_PALETTE_CACHE = 180;

export function getCachedCoverPalette(key: string): CoverPalette | null {
  return paletteCache.get(key) || null;
}

function rememberPalette(key: string, palette: CoverPalette) {
  paletteCache.set(key, palette);
  if (paletteCache.size > MAX_PALETTE_CACHE) {
    const oldest = paletteCache.keys().next().value;
    if (oldest) paletteCache.delete(oldest);
  }
}

/** Load artwork into an offscreen canvas and extract a palette. Never throws. */
export function loadCoverPalette(
  artworkUrl: string,
  fallbackHex = FALLBACK_HEX
): Promise<CoverPalette> {
  const cleanUrl = artworkUrl.trim();
  const fallback = paletteFromAccent(fallbackHex);
  if (!cleanUrl || typeof document === 'undefined') return Promise.resolve(fallback);

  const cached = paletteCache.get(cleanUrl);
  if (cached) return Promise.resolve(cached);

  const isLocal = cleanUrl.startsWith('/') || cleanUrl.startsWith('data:') || cleanUrl.startsWith('blob:');
  const fetchSrc = isLocal ? cleanUrl : `/api/artwork-proxy?url=${encodeURIComponent(cleanUrl)}`;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    let settled = false;
    const finish = (palette: CoverPalette) => {
      if (settled) return;
      settled = true;
      rememberPalette(cleanUrl, palette);
      resolve(palette);
    };
    const timer = setTimeout(() => finish(fallback), 4500);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(fallback);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        finish(extractCoverPaletteFromPixels(data, fallbackHex));
      } catch {
        finish(fallback);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(fallback);
    };
    img.src = fetchSrc;
  });
}

/** CSS background layers for the stage. */
export function coverStageLayers(
  palette: CoverPalette,
  opts?: { theme?: 'dark' | 'oled' | 'light'; mode?: 'ambient' | 'gradient' | 'solid' }
): { gradient: string; glow: string; scrim: string } {
  const { dominant, vibrant, deep, highlight } = palette;
  const gradient =
    `linear-gradient(168deg, ${deep} 0%, ${dominant} 46%, ${vibrant} 108%)`;
  const glow =
    `radial-gradient(60% 48% at 18% 12%, ${highlight}2e 0%, transparent 62%),` +
    `radial-gradient(52% 44% at 82% 78%, ${vibrant}33 0%, transparent 60%)`;
  const scrim =
    opts?.theme === 'light'
      ? `linear-gradient(to top, rgba(8,8,12,0.86) 0%, rgba(8,8,12,0.5) 42%, rgba(8,8,12,0.12) 70%, transparent 100%)`
      : `linear-gradient(to top, rgba(3,3,6,0.95) 0%, rgba(3,3,6,0.72) 34%, rgba(3,3,6,0.32) 62%, rgba(3,3,6,0.06) 100%)`;
  return { gradient, glow, scrim };
}
