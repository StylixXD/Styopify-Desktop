import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface HorizontalShelfProps {
  title: string;
  subtitle?: string;
  headingId?: string;
  trailingAction?: ReactNode;
  children: ReactNode;
  accentColor?: string;
}

/**
 * Accessible horizontal scrolling shelf rail with Left/Right navigation arrows,
 * keyboard arrow support, smooth trackpad swipe, and pointer drag-to-scroll.
 */
export function HorizontalShelf({
  title,
  subtitle,
  headingId,
  trailingAction,
  children,
}: HorizontalShelfProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const dragStateRef = useRef<{ active: boolean; startX: number; scrollLeft: number; dragged: boolean }>({
    active: false,
    startX: 0,
    scrollLeft: 0,
    dragged: false,
  });

  const syncBounds = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    setCanScrollLeft(el.scrollLeft > 3);
    setCanScrollRight(el.scrollLeft < maxScroll - 3);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    syncBounds();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncBounds) : null;
    ro?.observe(el);
    window.addEventListener('resize', syncBounds);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncBounds);
    };
  }, [syncBounds, children]);

  const scrollByStep = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const step = Math.max(280, Math.round(el.clientWidth * 0.78));
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 id={headingId} className="font-display text-lg font-semibold truncate">
            {title}
          </h3>
          {subtitle && (
            <div className="text-xs text-[var(--styopify-text-muted)] truncate">{subtitle}</div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {trailingAction}
          <div className="flex items-center gap-1" role="group" aria-label={`Scroll ${title}`}>
            <button
              type="button"
              onClick={() => scrollByStep(-1)}
              disabled={!canScrollLeft}
              aria-label={`Scroll ${title} left`}
              className="w-7 h-7 rounded-full border border-[var(--styopify-border)] bg-[var(--styopify-surface)] text-[var(--styopify-text)] hover:bg-[var(--styopify-surface-elevated)] disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-opacity cursor-pointer"
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              onClick={() => scrollByStep(1)}
              disabled={!canScrollRight}
              aria-label={`Scroll ${title} right`}
              className="w-7 h-7 rounded-full border border-[var(--styopify-border)] bg-[var(--styopify-surface)] text-[var(--styopify-text)] hover:bg-[var(--styopify-surface-elevated)] disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-opacity cursor-pointer"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={trackRef}
        tabIndex={0}
        role="region"
        aria-label={title}
        onScroll={syncBounds}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            scrollByStep(1);
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            scrollByStep(-1);
          }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !trackRef.current) return;
          dragStateRef.current = {
            active: true,
            startX: e.clientX,
            scrollLeft: trackRef.current.scrollLeft,
            dragged: false,
          };
        }}
        onPointerMove={(e) => {
          const st = dragStateRef.current;
          if (!st.active || !trackRef.current) return;
          const dx = e.clientX - st.startX;
          if (Math.abs(dx) > 6) {
            st.dragged = true;
            trackRef.current.scrollLeft = st.scrollLeft - dx;
          }
        }}
        onPointerUp={() => {
          dragStateRef.current.active = false;
        }}
        onPointerCancel={() => {
          dragStateRef.current.active = false;
        }}
        onClickCapture={(e) => {
          if (dragStateRef.current.dragged) {
            dragStateRef.current.dragged = false;
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        className="styopify-horizontal-rail flex items-stretch gap-3 overflow-x-auto scroll-smooth pb-1.5 select-none focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] rounded-xl"
      >
        {children}
      </div>
    </section>
  );
}
