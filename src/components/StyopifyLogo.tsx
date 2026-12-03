import { useId } from 'react';

interface StyopifyLogoProps {
  size?: number;
  variant?: 'tile' | 'transparent';
  rounded?: boolean;
  className?: string;
}

const BUBBLE_S_PATH =
  'M 526 188 C 655 188, 738 242, 738 318 C 738 370, 696 404, 636 404 C 582 404, 558 374, 514 366 C 482 360, 466 374, 468 394 C 470 422, 526 428, 594 446 C 700 474, 764 522, 764 600 C 764 708, 656 774, 496 774 C 340 774, 232 706, 232 606 C 232 544, 276 502, 344 502 C 402 502, 434 532, 474 560 C 502 578, 540 574, 544 548 C 548 518, 512 504, 432 486 C 322 460, 270 422, 270 354 C 270 256, 376 188, 526 188 Z';

const UPPER_HIGHLIGHT = 'M 412 266 C 362 292, 336 328, 332 366';
const LOWER_HIGHLIGHT = 'M 712 542 C 718 614, 674 674, 596 702';

export function StyopifyLogo({
  size = 32,
  variant = 'tile',
  rounded = true,
  className = '',
}: StyopifyLogoProps) {
  const maskId = useId();

  if (variant === 'transparent') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 1000 1000"
        width={size}
        height={size}
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <defs>
          <mask id={maskId}>
            <rect width="1000" height="1000" fill="#FFFFFF" />
            <path
              fill="none"
              stroke="#000000"
              strokeWidth="40"
              strokeLinecap="round"
              d={UPPER_HIGHLIGHT}
            />
            <path
              fill="none"
              stroke="#000000"
              strokeWidth="40"
              strokeLinecap="round"
              d={LOWER_HIGHLIGHT}
            />
          </mask>
        </defs>
        <path fill="currentColor" mask={`url(#${maskId})`} d={BUBBLE_S_PATH} />
      </svg>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1000 1000"
      width={size}
      height={size}
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect
        width="1000"
        height="1000"
        rx={rounded ? 210 : 0}
        ry={rounded ? 210 : 0}
        fill="#000000"
      />
      <rect
        x="16"
        y="16"
        width="968"
        height="968"
        rx={rounded ? 196 : 0}
        ry={rounded ? 196 : 0}
        fill="none"
        stroke="rgba(255,255,255,0.14)"
        strokeWidth="24"
      />
      <path fill="#FFFFFF" d={BUBBLE_S_PATH} />
      <path
        fill="none"
        stroke="#000000"
        strokeWidth="40"
        strokeLinecap="round"
        d={UPPER_HIGHLIGHT}
      />
      <path
        fill="none"
        stroke="#000000"
        strokeWidth="40"
        strokeLinecap="round"
        d={LOWER_HIGHLIGHT}
      />
    </svg>
  );
}
