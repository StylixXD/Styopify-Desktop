import { useEffect, useRef } from 'react';
import { audioEngine } from '../audio/audioEngine';
import { renderGovernor } from '../core/renderGovernor';
import type { VisualizerColorMode, VisualizerStyle } from '../core/types';

interface SpectrumCanvasProps {
  isPlaying: boolean;
  accentColor: string;
  secondaryColor?: string;
  styleMode?: VisualizerStyle;
  colorMode?: VisualizerColorMode;
  bars?: number;
  sensitivity?: number;
  smoothness?: number;
  quality?: 'low' | 'medium' | 'high';
  height?: number;
  disabled?: boolean;
  demoMode?: boolean;
  className?: string;
}

export function SpectrumCanvas({
  isPlaying,
  accentColor,
  secondaryColor,
  styleMode = 'bars',
  colorMode = 'artwork',
  bars = 48,
  sensitivity = 1.0,
  smoothness = 0.78,
  quality = 'high',
  height = 48,
  disabled = false,
  demoMode = false,
  className = '',
}: SpectrumCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    audioEngine.setAnalyserSmoothness(smoothness);
  }, [smoothness]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId: number | null = null;
    let active = true;
    let phase = 0;
    let lastTs = performance.now();
    let decayRemaining = 0;
    const prevEnergies = new Float32Array(128);
    const frameIntervalMs = quality === 'low' ? 45 : quality === 'medium' ? 24 : 0;

    const isPerfActive = () =>
      disabled ||
      !renderGovernor.isLive() ||
      document.documentElement.classList.contains('performance-mode') ||
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const resolveStroke = (norm: number, intensity: number): string => {
      if (colorMode === 'spectrum') {
        const hue = Math.round(190 + norm * 160);
        return `hsl(${hue}, 82%, ${Math.round(52 + intensity * 18)}%)`;
      }
      if (colorMode === 'monochrome') {
        const l = Math.round(62 + intensity * 30);
        return `hsl(0, 0%, ${l}%)`;
      }
      if (colorMode === 'artwork' && secondaryColor && norm > 0.5) {
        return secondaryColor;
      }
      return accentColor;
    };

    const drawFrame = (ts: number) => {
      if (!active) return;
      if (frameIntervalMs > 0 && ts - lastTs < frameIntervalMs) {
        if ((isPlaying || demoMode) && !isPerfActive() && !document.hidden) {
          rafId = requestAnimationFrame(drawFrame);
        }
        return;
      }
      const dt = Math.min(0.08, Math.max(0.008, (ts - lastTs) / 1000));
      lastTs = ts;
      phase += dt * 2.4;

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const perfDisabled = isPerfActive();
      const livePlaying = !demoMode && isPlaying && !perfDisabled && !document.hidden;
      const freqData = livePlaying ? audioEngine.getFrequencyData() : null;
      const timeData = livePlaying ? audioEngine.getTimeDomainData() : null;

      // Sample normalized energy helper (supports demo preview animation when no audio is playing in Settings preview)
      const getBarEnergy = (i: number, count: number): number => {
        const norm = i / Math.max(1, count - 1);
        let target = 0.06;
        if (freqData && livePlaying) {
          const maxBin = Math.max(1, Math.floor(freqData.length * 0.55));
          const exactBin = Math.pow(norm, 1.85) * maxBin;
          const low = Math.min(maxBin, Math.floor(exactBin));
          const high = Math.min(maxBin, low + 1);
          const frac = exactBin - low;
          const raw = freqData[low] * (1 - frac) + freqData[high] * frac;
          target = Math.min(1, (raw / 255) * sensitivity * (1 + norm * 0.35));
        } else if (demoMode && !perfDisabled) {
          const wave =
            0.35 +
            0.3 * Math.sin(phase * 1.4 + i * 0.38) +
            0.22 * Math.cos(phase * 2.1 - i * 0.21) +
            0.13 * Math.sin(phase * 3.1 + i * 0.7);
          target = Math.max(0.08, Math.min(1, wave * sensitivity));
        }
        const prev = prevEnergies[i] || 0.06;
        const next = livePlaying || demoMode
          ? prev * (smoothness * 0.45) + target * (1 - smoothness * 0.45)
          : Math.max(0.06, prev * 0.84);
        prevEnergies[i] = next;
        return next;
      };

      const count = Math.max(16, Math.min(96, bars));

      if (styleMode === 'waveform') {
        ctx.lineWidth = Math.max(1.8, h > 100 ? 2.5 : 1.8);
        ctx.strokeStyle = resolveStroke(0.4, 0.7);
        ctx.beginPath();
        const samples = timeData ? timeData.length : 128;
        for (let i = 0; i < samples; i++) {
          const x = (i / (samples - 1)) * w;
          let amp = 0;
          if (timeData && livePlaying) {
            amp = ((timeData[i] - 128) / 128) * sensitivity;
          } else if (demoMode && !perfDisabled) {
            const norm = i / samples;
            const env = Math.sin(norm * Math.PI);
            amp =
              env *
              (Math.sin(phase * 3.2 + norm * 18) * 0.42 +
                Math.sin(phase * 5.4 - norm * 9) * 0.22) *
              sensitivity;
          }
          const y = h / 2 + amp * (h * 0.42);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.globalAlpha = livePlaying || demoMode ? 0.92 : 0.3;
        ctx.stroke();

        // Subtle mirrored glow fill
        ctx.globalAlpha = livePlaying || demoMode ? 0.14 : 0.05;
        ctx.lineTo(w, h / 2);
        ctx.lineTo(0, h / 2);
        ctx.closePath();
        ctx.fillStyle = accentColor;
        ctx.fill();
      } else if (styleMode === 'circular' || styleMode === 'radial') {
        const cx = w / 2;
        const cy = h / 2;
        const baseR = Math.min(w, h) * 0.26;
        const maxLen = Math.min(w, h) * 0.22;
        const spokes = Math.min(72, Math.max(24, count));

        for (let i = 0; i < spokes; i++) {
          const norm = i / spokes;
          const angle = norm * Math.PI * 2 - Math.PI / 2;
          const val = getBarEnergy(i, spokes);
          const innerR = styleMode === 'radial' ? baseR * 0.55 : baseR;
          const outerR = innerR + Math.max(3, val * maxLen);
          ctx.strokeStyle = resolveStroke(norm, val);
          ctx.lineWidth = Math.max(2, (Math.PI * 2 * baseR) / spokes * 0.52);
          ctx.lineCap = 'round';
          ctx.globalAlpha = livePlaying || demoMode ? 0.38 + val * 0.62 : 0.22;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
          ctx.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR);
          ctx.stroke();
        }
      } else if (styleMode === 'rings') {
        const cx = w / 2;
        const cy = h / 2;
        const maxR = Math.min(w, h) * 0.45;
        const bands = 5;
        for (let b = 0; b < bands; b++) {
          const val = getBarEnergy(b * 4, 24);
          const r = maxR * (0.22 + (b / bands) * 0.72) + val * maxR * 0.14;
          ctx.strokeStyle = resolveStroke(b / bands, val);
          ctx.lineWidth = 1.5 + val * 3.5;
          ctx.globalAlpha = livePlaying || demoMode ? 0.25 + val * 0.65 : 0.18;
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(4, r), 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (styleMode === 'ambient') {
        const bassVal = getBarEnergy(2, 24);
        const midVal = getBarEnergy(10, 24);
        const highVal = getBarEnergy(18, 24);
        const blobs = [
          { x: w * (0.28 + Math.sin(phase * 0.4) * 0.08), y: h * 0.52, r: Math.max(28, h * (0.45 + bassVal * 0.5)), norm: 0.1, v: bassVal },
          { x: w * (0.52 + Math.cos(phase * 0.5) * 0.08), y: h * 0.48, r: Math.max(24, h * (0.4 + midVal * 0.45)), norm: 0.5, v: midVal },
          { x: w * (0.74 - Math.sin(phase * 0.6) * 0.08), y: h * 0.5, r: Math.max(22, h * (0.35 + highVal * 0.4)), norm: 0.85, v: highVal },
        ];
        for (const blob of blobs) {
          const grad = ctx.createRadialGradient(blob.x, blob.y, 2, blob.x, blob.y, blob.r);
          grad.addColorStop(0, resolveStroke(blob.norm, blob.v));
          grad.addColorStop(1, 'transparent');
          ctx.globalAlpha = livePlaying || demoMode ? 0.24 + blob.v * 0.52 : 0.12;
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(blob.x, blob.y, blob.r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (styleMode === 'minimal') {
        const midY = h / 2;
        const pts = Math.min(48, count);
        ctx.strokeStyle = resolveStroke(0.5, 0.8);
        ctx.lineWidth = 2;
        ctx.globalAlpha = livePlaying || demoMode ? 0.85 : 0.25;
        ctx.beginPath();
        for (let i = 0; i < pts; i++) {
          const x = (i / (pts - 1)) * w;
          const val = getBarEnergy(i, pts);
          const offset = (i % 2 === 0 ? -1 : 1) * val * (h * 0.36);
          if (i === 0) ctx.moveTo(x, midY + offset);
          else ctx.lineTo(x, midY + offset);
        }
        ctx.stroke();
      } else {
        // Default: Crisp 'bars' FFT equalizer
        const gap = Math.max(2, Math.min(4, Math.floor(w / (count * 4))));
        const barW = Math.max(2, (w - gap * (count - 1)) / count);
        for (let i = 0; i < count; i++) {
          const norm = i / Math.max(1, count - 1);
          const val = getBarEnergy(i, count);
          const barH = Math.max(3, val * (h - 4));
          const x = i * (barW + gap);
          const y = h - barH;
          ctx.fillStyle = resolveStroke(norm, val);
          ctx.globalAlpha = livePlaying || demoMode ? 0.34 + val * 0.66 : 0.22;
          ctx.beginPath();
          ctx.roundRect(x, y, barW, barH, Math.min(barW / 2, 3));
          ctx.fill();
        }
      }

      ctx.globalAlpha = 1;

      if ((isPlaying || demoMode) && !perfDisabled && !document.hidden) {
        decayRemaining = 28;
        rafId = requestAnimationFrame(drawFrame);
      } else if (decayRemaining > 0 && !perfDisabled && !document.hidden) {
        decayRemaining -= 1;
        rafId = requestAnimationFrame(drawFrame);
      } else {
        rafId = null;
      }
    };

    const handleVisibility = () => {
      if (document.hidden || !renderGovernor.isLive()) {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else if ((isPlaying || demoMode) && !isPerfActive() && rafId === null) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const unsubGovernor = renderGovernor.subscribe(() => handleVisibility());
    document.addEventListener('visibilitychange', handleVisibility);
    drawFrame(performance.now());
    return () => {
      active = false;
      unsubGovernor();
      document.removeEventListener('visibilitychange', handleVisibility);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [
    isPlaying,
    accentColor,
    secondaryColor,
    styleMode,
    colorMode,
    bars,
    sensitivity,
    quality,
    height,
    disabled,
    demoMode,
  ]);

  const canvasWidth =
    styleMode === 'circular' || styleMode === 'radial' || styleMode === 'rings'
      ? Math.max(360, height * 2)
      : Math.max(360, bars * 10);

  return (
    <canvas
      ref={canvasRef}
      width={canvasWidth}
      height={height}
      data-testid="audio-spectrum-canvas"
      data-visualizer-style={styleMode}
      aria-label={`Live audio ${styleMode} visualizer`}
      className={`w-full block ${className}`}
      style={{ height }}
    />
  );
}
