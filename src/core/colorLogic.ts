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
