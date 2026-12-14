export const MOTION_DURATION_MS = {
  micro: 110,
  standard: 180,
  express: 260,
  hero: 360,
} as const;

export const MOTION_EASE = {
  smooth: 'cubic-bezier(0.22, 1, 0.36, 1)',
  crisp: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  gentle: 'cubic-bezier(0.25, 0.1, 0.25, 1)',
  spring: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
} as const;

export function isMotionReduced(opts?: {
  performanceMode?: boolean;
  reducedMotion?: boolean;
}): boolean {
  if (opts?.performanceMode || opts?.reducedMotion) return true;
  if (typeof document !== 'undefined') {
    if (
      document.documentElement.classList.contains('performance-mode') ||
      document.documentElement.classList.contains('reduced-motion')
    ) {
      return true;
    }
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }
  return false;
}

export function applyMotionCssVariables(
  root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null,
  reduced = false
): void {
  if (!root) return;
  root.style.setProperty('--sty-dur-micro', reduced ? '1ms' : `${MOTION_DURATION_MS.micro}ms`);
  root.style.setProperty('--sty-dur-standard', reduced ? '1ms' : `${MOTION_DURATION_MS.standard}ms`);
  root.style.setProperty('--sty-dur-express', reduced ? '1ms' : `${MOTION_DURATION_MS.express}ms`);
  root.style.setProperty('--sty-dur-hero', reduced ? '1ms' : `${MOTION_DURATION_MS.hero}ms`);
  root.style.setProperty('--sty-ease-smooth', MOTION_EASE.smooth);
  root.style.setProperty('--sty-ease-crisp', MOTION_EASE.crisp);
  root.style.setProperty('--sty-ease-gentle', MOTION_EASE.gentle);
  root.style.setProperty('--sty-ease-spring', MOTION_EASE.spring);
}
