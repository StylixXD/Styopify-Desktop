import { useState } from 'react';
import { Disc3 } from 'lucide-react';

interface TrackArtworkProps {
  src?: string;
  alt: string;
  accent?: string;
  className?: string;
  iconSize?: number;
}

export function TrackArtwork({
  src,
  alt,
  accent = '#e4e4e7',
  className = 'w-12 h-12',
  iconSize = 20,
}: TrackArtworkProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src) {
    return (
      <div
        className={`relative overflow-hidden flex items-center justify-center shrink-0 ${className}`}
        style={{
          borderRadius: 'var(--styopify-radius-sm)',
          background: `radial-gradient(circle at 30% 25%, ${accent}55, var(--styopify-surface-elevated) 75%)`,
        }}
        aria-label={alt}
      >
        <Disc3 size={iconSize} className="text-[var(--styopify-text-muted)] opacity-75" />
      </div>
    );
  }

  return (
    <div
      className={`overflow-hidden shrink-0 ${className}`}
      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
    >
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailedSrc(src)}
        className="w-full h-full object-cover scale-[1.03]"
      />
    </div>
  );
}
