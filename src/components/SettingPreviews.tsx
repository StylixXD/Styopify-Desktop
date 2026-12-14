import { useEffect, useState } from 'react';
import { Disc3, Music2, Play, Radio, Sliders } from 'lucide-react';
import { computePillColors } from '../core/pillLook';
import { SpectrumCanvas } from './SpectrumCanvas';
import type {
  FontFamilyOption,
  LyricsAnimationStyle,
  LyricsTextAlign,
  PlayerStyle,
  TransitionMode,
  VisualizerColorMode,
  VisualizerStyle,
} from '../core/types';

interface BlurPreviewProps {
  blurEnabled: boolean;
  blurIntensity: number;
  surfaceOpacity: number;
  cornerRadius: number;
  accentColor: string;
}

export function BlurSettingPreview({
  blurEnabled,
  blurIntensity,
  surfaceOpacity,
  cornerRadius,
  accentColor,
}: BlurPreviewProps) {
  return (
    <div
      className="relative overflow-hidden h-28 border border-[var(--styopify-border)] flex items-center justify-center p-4"
      style={{ borderRadius: `${cornerRadius}px` }}
    >
      {/* Colorful artwork-like backdrop shapes so blur intensity is immediately visible */}
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          background: `radial-gradient(circle at 18% 30%, ${accentColor}cc 0%, transparent 52%), radial-gradient(circle at 82% 72%, #6366f1aa 0%, transparent 55%), linear-gradient(135deg, #18181f 0%, #09090d 100%)`,
        }}
      />
      <div
        aria-hidden="true"
        className="absolute left-6 top-3 w-14 h-14 rounded-full opacity-80"
        style={{ backgroundColor: accentColor }}
      />
      <div
        aria-hidden="true"
        className="absolute right-10 bottom-2 w-20 h-10 rounded-full opacity-70 bg-indigo-400"
      />

      <div
        className="relative z-10 w-full max-w-xs px-4 py-2.5 border border-white/15 flex items-center justify-between gap-3"
        style={{
          borderRadius: `${Math.max(6, cornerRadius - 2)}px`,
          backgroundColor: `rgba(14, 14, 20, ${Math.max(0.35, Math.min(0.95, surfaceOpacity))})`,
          backdropFilter: blurEnabled ? `blur(${blurIntensity}px)` : 'none',
          WebkitBackdropFilter: blurEnabled ? `blur(${blurIntensity}px)` : 'none',
        }}
      >
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white truncate">Liquid Glass Surface</div>
          <div className="text-[10px] text-zinc-300 font-mono-tabular">
            {blurEnabled ? `Blur ${blurIntensity}px` : 'Blur Off'} · Opacity{' '}
            {Math.round(surfaceOpacity * 100)}%
          </div>
        </div>
        <span
          className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center"
          style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
        >
          <Play size={11} fill="currentColor" className="ml-0.5" />
        </span>
      </div>
    </div>
  );
}

interface LyricsPreviewProps {
  style: LyricsAnimationStyle;
  align: LyricsTextAlign;
  textSize: 'sm' | 'md' | 'lg' | 'xl';
  showRomanization: boolean;
  showTranslation: boolean;
  accentColor: string;
}

const DEMO_WORDS = ['Midnight', 'lights', 'are', 'fading', 'into', 'sound'];

export function LyricsSettingPreview({
  style,
  align,
  textSize,
  showRomanization,
  showTranslation,
  accentColor,
}: LyricsPreviewProps) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const prefersReduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    if (prefersReduced) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setStep((s) => (s + 1) % (DEMO_WORDS.length + 2));
    }, 520);
    return () => window.clearInterval(timer);
  }, []);

  const alignClass =
    align === 'left' ? 'text-left' : align === 'right' ? 'text-right' : 'text-center';
  const sizeClass =
    textSize === 'sm'
      ? 'text-sm'
      : textSize === 'md'
        ? 'text-base'
        : textSize === 'xl'
          ? 'text-xl'
          : 'text-lg';

  return (
    <div
      className={`p-4 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-1.5 ${alignClass}`}
      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
    >
      <div className="text-[11px] text-[var(--styopify-text-muted)] opacity-55">
        Hold on to the rhythm in the dark
      </div>
      <div
        className={`font-display font-bold leading-snug transition-all duration-300 ${sizeClass}`}
        style={
          style === 'glow'
            ? { textShadow: `0 0 18px ${accentColor}77` }
            : style === 'slide'
              ? { transform: 'translateX(4px)' }
              : undefined
        }
      >
        {style === 'plain' || style === 'boring' ? (
          <span style={{ color: style === 'boring' ? 'var(--styopify-text)' : accentColor }}>
            {DEMO_WORDS.join(' ')}
          </span>
        ) : (
          DEMO_WORDS.map((word, idx) => {
            const passed = idx < step;
            const current = idx === step;
            return (
              <span
                key={word}
                className="inline-block mr-1.5 transition-all duration-200"
                style={
                  current
                    ? {
                        color: accentColor,
                        transform:
                          style === 'apple' || style === 'motion'
                            ? 'translateY(-1px) scale(1.04)'
                            : undefined,
                        textShadow:
                          style === 'karaoke' || style === 'glow' || style === 'apple'
                            ? `0 0 14px ${accentColor}66`
                            : undefined,
                      }
                    : passed
                      ? { color: 'var(--styopify-text)' }
                      : { color: 'var(--styopify-text)', opacity: style === 'fade' ? 0.62 : 0.76 }
                }
              >
                {word}
              </span>
            );
          })
        )}
      </div>
      {showRomanization && (
        <div className="text-[11px] italic text-[var(--styopify-text-muted)]">
          mid-night lights are fad-ing in-to sound
        </div>
      )}
      {showTranslation && (
        <div className="text-[11px] text-[var(--styopify-text-muted)]">
          Translation · Las luces de medianoche se funden en sonido
        </div>
      )}
    </div>
  );
}

interface VisualizerPreviewProps {
  style: VisualizerStyle;
  colorMode: VisualizerColorMode;
  barCount: number;
  sensitivity: number;
  smoothness: number;
  quality: 'low' | 'medium' | 'high';
  accentColor: string;
}

export function VisualizerSettingPreview({
  style,
  colorMode,
  barCount,
  sensitivity,
  smoothness,
  quality,
  accentColor,
}: VisualizerPreviewProps) {
  return (
    <div
      className="p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-2"
      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
    >
      <div className="flex items-center justify-between text-[11px] text-[var(--styopify-text-muted)]">
        <span>Live Visualizer Preview ({style})</span>
        <span className="font-mono-tabular">
          {barCount} bands · {colorMode} · {quality}
        </span>
      </div>
      <SpectrumCanvas
        isPlaying={true}
        demoMode={true}
        accentColor={accentColor}
        styleMode={style}
        colorMode={colorMode}
        bars={barCount}
        sensitivity={sensitivity}
        smoothness={smoothness}
        quality={quality}
        height={110}
      />
    </div>
  );
}

interface CrossfadePreviewProps {
  transitionMode: TransitionMode;
  crossfadeSec: number;
  accentColor: string;
}

export function CrossfadeSettingPreview({
  transitionMode,
  crossfadeSec,
  accentColor,
}: CrossfadePreviewProps) {
  const overlapPct =
    transitionMode === 'off'
      ? 0
      : transitionMode === 'gapless'
        ? 6
        : transitionMode === 'crossmix' || transitionMode === 'automix'
          ? Math.max(24, Math.min(54, (crossfadeSec || 5) * 5))
          : Math.max(14, Math.min(48, (crossfadeSec || 3) * 4));

  const modeLabel =
    transitionMode === 'crossmix'
      ? 'CrossMix'
      : transitionMode === 'auto-crossfade'
        ? 'Auto Crossfade'
        : transitionMode === 'manual-crossfade'
          ? 'Manual Crossfade'
          : transitionMode === 'automix'
            ? 'CrossMix'
            : transitionMode;

  return (
    <div
      className="p-3.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-2"
      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
    >
      <div className="flex items-center justify-between text-[11px] text-[var(--styopify-text-muted)]">
        <span>Dual-Deck Transition Curve</span>
        <span className="font-mono-tabular capitalize">
          {modeLabel}
          {transitionMode !== 'off' && transitionMode !== 'gapless' ? ` · ${crossfadeSec}s` : ''}
        </span>
      </div>
      <div className="relative h-10 flex items-center">
        <div
          className="h-5 rounded-l-md flex items-center pl-2 text-[10px] font-medium text-white/90"
          style={{
            width: `${50 + overlapPct / 2}%`,
            background: `linear-gradient(90deg, ${accentColor}bb 65%, ${accentColor}15 100%)`,
          }}
        >
          Deck A (Current)
        </div>
        <div
          className="h-5 rounded-r-md flex items-center justify-end pr-2 text-[10px] font-medium text-white/90 absolute right-0"
          style={{
            width: `${50 + overlapPct / 2}%`,
            background: `linear-gradient(90deg, rgba(129,140,248,0.12) 0%, rgba(129,140,248,0.85) 35%)`,
          }}
        >
          Deck B (Next)
        </div>
      </div>
    </div>
  );
}

interface FloatingBubblePreviewProps {
  opacity: number;
  radius: number;
  scale: 'compact' | 'normal' | 'large' | 'wide';
  accentColor: string;
  clickThrough: boolean;
  shape?: 'circle' | 'rounded';
  dockSide?: 'left' | 'right';
}

export function FloatingBubblePreview({
  opacity,
  radius,
  scale,
  accentColor,
  clickThrough,
  shape = 'circle',
  dockSide = 'right',
}: FloatingBubblePreviewProps) {
  const pill = computePillColors(accentColor || '#F2C14E');
  const avatarOnLeft = dockSide === 'left';

  const avatar = (
    <div
      className={`w-12 h-12 shrink-0 flex items-center justify-center shadow-lg ${
        shape === 'circle' ? 'rounded-full' : 'rounded-2xl'
      }`}
      style={{
        background: `linear-gradient(135deg, ${accentColor} 0%, #3b82f6 100%)`,
        border: `2px solid ${pill.bubbleHex}`,
        color: pill.inkHex,
      }}
    >
      <Music2 size={18} />
    </div>
  );

  return (
    <div
      className="relative overflow-hidden p-5 border border-white/10 flex items-center justify-center"
      style={{
        borderRadius: 'var(--styopify-radius-sm)',
        background: 'radial-gradient(circle at 20% 20%, rgba(255,255,255,0.06), #0d0d0e 70%)',
      }}
    >
      <div
        className="flex items-center gap-2.5 max-w-md w-full justify-center"
        style={{ opacity: Math.max(0.55, Math.min(1, opacity)) }}
      >
        {avatarOnLeft && avatar}

        <div
          className="relative flex-1 max-w-xs px-4 py-2.5 shadow-xl transition-all duration-200"
          style={{
            borderRadius: `${Math.max(14, Math.min(30, radius))}px`,
            backgroundColor: pill.bubbleHex,
            color: pill.inkHex,
            border: `1px solid ${pill.trackInk}`,
          }}
        >
          <svg
            aria-hidden="true"
            width="12"
            height="18"
            viewBox="0 0 12 18"
            className="absolute top-1/2 -translate-y-1/2"
            style={
              avatarOnLeft
                ? { left: '-10px', transform: 'translateY(-50%) scaleX(-1)' }
                : { right: '-10px', transform: 'translateY(-50%)' }
            }
          >
            <path d="M0 1 C4 4, 9 7.5, 12 9 C9 10.5, 4 14, 0 17 Z" fill={pill.bubbleHex} />
          </svg>
          <div
            className={`font-display font-bold truncate ${
              scale === 'wide' || scale === 'large' ? 'text-sm' : 'text-xs'
            }`}
          >
            And when you smile, the whole world stops
          </div>
          <div className="text-[10px] truncate mt-0.5" style={{ color: pill.softInk }}>
            Floating Bubble · {scale} · {Math.round(opacity * 100)}%
            {clickThrough ? ' · Click-through' : ''}
          </div>
        </div>

        {!avatarOnLeft && avatar}
      </div>
    </div>
  );
}

interface PlayerStylePreviewProps {
  style: PlayerStyle;
  accentColor: string;
}

export function PlayerStyleSettingPreview({ style, accentColor }: PlayerStylePreviewProps) {
  return (
    <div
      className="p-3.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-4"
      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
    >
      <div
        className={`w-16 h-16 shrink-0 flex items-center justify-center border border-white/10 ${
          style === 'turntable' || style === 'ipod' ? 'rounded-full' : 'rounded-xl'
        }`}
        style={{
          background:
            style === 'bedside'
              ? '#050507'
              : `radial-gradient(circle at 30% 30%, ${accentColor}bb, #18181f 75%)`,
        }}
      >
        {style === 'turntable' ? (
          <Disc3 size={26} className="text-white animate-spin" style={{ animationDuration: '8s' }} />
        ) : style === 'bedside' ? (
          <span className="font-mono-tabular text-xs font-bold text-white">12:04</span>
        ) : style === 'video' ? (
          <Radio size={22} className="text-white" />
        ) : (
          <Sliders size={20} className="text-white" />
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-xs font-semibold capitalize">{style} Player Deck</div>
        <div className="text-[11px] text-[var(--styopify-text-muted)]">
          Switching player styles updates the live Now Playing layout immediately without interrupting playback.
        </div>
        <div className="h-1.5 rounded-full bg-[var(--styopify-border)] overflow-hidden max-w-[180px]">
          <div className="h-full w-2/3 rounded-full" style={{ backgroundColor: accentColor }} />
        </div>
      </div>
    </div>
  );
}

export function TypographySettingPreview({ fontFamily }: { fontFamily: FontFamilyOption }) {
  return (
    <div
      className="p-3.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-1"
      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
    >
      <div className="font-display text-base font-bold tracking-tight">
        Styopify Soundstage · 03:42
      </div>
      <div className="text-xs text-[var(--styopify-text-muted)]">
        Active pairing: <span className="font-medium text-[var(--styopify-text)]">{fontFamily}</span> — crisp hierarchy for titles, albums, and tabular timecodes.
      </div>
    </div>
  );
}
