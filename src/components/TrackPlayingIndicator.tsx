export function TrackPlayingIndicator({
  isPlaying,
  color = 'var(--styopify-accent)',
  size = 'sm',
}: {
  isPlaying: boolean;
  color?: string;
  size?: 'sm' | 'md';
}) {
  const heightCls = size === 'md' ? 'h-4' : 'h-3';
  return (
    <span
      aria-hidden="true"
      className={`styopify-eq-bars inline-flex items-end gap-[2px] ${heightCls} ${isPlaying ? 'is-playing' : ''}`}
    >
      <span className="styopify-eq-bar w-[2.5px] rounded-full" style={{ backgroundColor: color, animationDelay: '0ms' }} />
      <span className="styopify-eq-bar w-[2.5px] rounded-full" style={{ backgroundColor: color, animationDelay: '160ms' }} />
      <span className="styopify-eq-bar w-[2.5px] rounded-full" style={{ backgroundColor: color, animationDelay: '320ms' }} />
    </span>
  );
}
