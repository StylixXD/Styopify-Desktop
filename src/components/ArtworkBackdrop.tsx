import { useEffect, useMemo, useState } from 'react';
import type { AppSettings } from '../core/types';
import {
  coverStageLayers,
  getCachedCoverPalette,
  loadCoverPalette,
  paletteFromAccent,
  type CoverPalette,
} from '../core/coverPalette';

const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.86' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.32'/%3E%3C/svg%3E\")";

/**
 * Resolves a cover palette for the active artwork. Returns the cached palette
 * instantly when available so backdrop changes never flash.
 */
export function useCoverPalette(artworkUrl: string, accentColor: string): CoverPalette {
  const key = artworkUrl || `accent:${accentColor}`;
  const [palette, setPalette] = useState<CoverPalette>(
    () => getCachedCoverPalette(key) || paletteFromAccent(accentColor)
  );

  useEffect(() => {
    if (!artworkUrl) {
      setPalette(paletteFromAccent(accentColor));
      return;
    }
    const cached = getCachedCoverPalette(artworkUrl);
    if (cached) {
      setPalette(cached);
      return;
    }
    let cancelled = false;
    void loadCoverPalette(artworkUrl, accentColor).then((next) => {
      if (!cancelled) setPalette(next);
    });
    return () => {
      cancelled = true;
    };
  }, [artworkUrl, accentColor]);

  return palette;
}

interface ArtworkBackdropProps {
  artworkUrl: string;
  palette: CoverPalette;
  settings: AppSettings;
  /** ambient = blurred cover + palette; gradient = palette only; solid = flat deep gradient */
  mode?: 'ambient' | 'gradient' | 'solid';
  /** Where the readability scrim is heaviest. */
  scrim?: 'bottom' | 'center' | 'top' | 'none';
  /** Extra darkening multiplier for the scrim (1 = default). */
  scrimStrength?: number;
  /** Render the artwork sharp and full-bleed instead of blurred. */
  sharp?: boolean;
  className?: string;
}

/**
 * The shared "Cover Stage" backdrop used by every Now Playing deck: a blurred,
 * slightly scaled cover, a palette wash derived from the artwork, a readability
 * scrim and a whisper of film grain. Falls back to a pure palette gradient in
 * Performance Mode, with blur disabled, or when artwork is unavailable.
 */
export function ArtworkBackdrop({
  artworkUrl,
  palette,
  settings,
  mode = 'ambient',
  scrim = 'bottom',
  scrimStrength = 1,
  sharp = false,
  className = '',
}: ArtworkBackdropProps) {
  const [stack, setStack] = useState<string[]>(() => (artworkUrl ? [artworkUrl] : []));

  useEffect(() => {
    if (!artworkUrl) {
      setStack([]);
      return;
    }
    setStack((prev) => {
      if (prev[prev.length - 1] === artworkUrl) return prev;
      return [...prev.slice(-1), artworkUrl];
    });
  }, [artworkUrl]);

  const layers = useMemo(
    () => coverStageLayers(palette, { theme: settings.theme, mode }),
    [palette, settings.theme, mode]
  );

  const useArtwork = Boolean(artworkUrl) && (mode === 'ambient' || sharp);
  const blurPx = sharp || !settings.blurEnabled ? 0 : Math.max(26, Math.min(90, (settings.blurIntensity || 18) * 3.4));
  const dim = sharp
    ? settings.theme === 'light'
      ? 0.9
      : 0.8
    : settings.theme === 'oled'
      ? 0.62
      : settings.theme === 'light'
        ? 0.44
        : 0.52;
  const scrimAlpha =
    scrim === 'none' ? 0 : scrim === 'top' ? 0.7 : scrim === 'center' ? 0.82 : 0.95;

  return (
    <div aria-hidden="true" className={`absolute inset-0 overflow-hidden pointer-events-none ${className}`}>
      {/* Palette base: always present so there is never a white flash. */}
      <div className="absolute inset-0" style={{ background: layers.gradient }} />
      <div className="absolute inset-0" style={{ background: layers.glow, opacity: 0.9 }} />

      {/* Artwork layers cross-fade between tracks. */}
      {useArtwork &&
        stack.map((url, idx) => {
          const isTop = idx === stack.length - 1;
          return (
            <div
              key={`${url}-${idx}`}
              className={`absolute inset-0 transition-opacity duration-[900ms] ease-out will-change-[opacity] ${
                isTop && !sharp && !settings.reducedMotion && !settings.performanceMode
                  ? 'styopify-stage-drift'
                  : ''
              }`}
              style={{
                opacity: isTop ? 1 : 0,
                backgroundImage: `url("${url.replace(/"/g, '%22')}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                filter: `blur(${blurPx}px) saturate(1.28) brightness(${dim})`,
                transform: sharp ? 'scale(1.02)' : 'scale(1.16)',
              }}
            />
          );
        })}

      {useArtwork && sharp && (
        <>
          <div
            className="absolute inset-0"
            style={{ background: 'linear-gradient(to top, rgba(3,3,6,0.72) 0%, rgba(3,3,6,0.18) 42%, transparent 62%)' }}
          />
          <div
            className="absolute inset-0"
            style={{ background: 'linear-gradient(to bottom, rgba(3,3,6,0.45) 0%, transparent 22%)' }}
          />
        </>
      )}

      {/* Readability scrim (the sharp stage brings its own gradients). */}
      {scrim !== 'none' && !sharp && (
        <div
          className="absolute inset-0 transition-opacity duration-700"
          style={{
            opacity: scrimStrength,
            background:
              scrim === 'top'
                ? `linear-gradient(to bottom, rgba(3,3,6,${scrimAlpha}) 0%, rgba(3,3,6,0.45) 38%, transparent 74%)`
                : scrim === 'center'
                  ? `radial-gradient(120% 90% at 50% 50%, transparent 0%, rgba(3,3,6,${scrimAlpha * 0.92}) 100%)`
                  : layers.scrim,
          }}
        />
      )}

      {/* Film grain keeps large flat gradients from banding. */}
      {!settings.performanceMode && (
        <div
          className="absolute inset-0 mix-blend-soft-light"
          style={{ backgroundImage: GRAIN, opacity: settings.theme === 'oled' ? 0.035 : 0.05 }}
        />
      )}
    </div>
  );
}
