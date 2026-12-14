import { useCallback, useEffect, useRef, useState } from 'react';
import { EQ_FREQUENCIES, type TransitionMode } from '../core/types';
import type { StageSourcesConfig } from '../audio/audioEngine';
import { ToggleSwitch } from './ToggleSwitch';

const FREQ_LABELS = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

/* -------------------------------------------------------------------------- */
/* 1. Interactive 10-Band EQ Frequency-Response Graph (Mochy EqGraphEditor)   */
/* -------------------------------------------------------------------------- */
interface EqResponseCanvasProps {
  eqGains: number[];
  eqEnabled: boolean;
  accentColor: string;
  onChangeBand: (index: number, db: number) => void;
}

export function EqResponseCanvas({
  eqGains,
  eqEnabled,
  accentColor,
  onChangeBand,
}: EqResponseCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingIdxRef = useRef<number | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const getBandCoords = useCallback(
    (width: number, height: number) => {
      const padX = 28;
      const padY = 22;
      const usableW = Math.max(10, width - padX * 2);
      const usableH = Math.max(10, height - padY * 2);
      return EQ_FREQUENCIES.map((_, idx) => {
        const gain = eqEnabled ? (eqGains[idx] ?? 0) : 0;
        const x = padX + (idx / (EQ_FREQUENCIES.length - 1)) * usableW;
        const norm = (12 - Math.max(-12, Math.min(12, gain))) / 24;
        const y = padY + norm * usableH;
        return { x, y, gain };
      });
    },
    [eqGains, eqEnabled]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width));
    const h = 190;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Inset charcoal background
    ctx.fillStyle = '#0d0d0e';
    ctx.fillRect(0, 0, w, h);

    const padX = 28;
    const padY = 22;
    const usableH = h - padY * 2;
    const zeroY = padY + usableH / 2;

    // Horizontal dB guide lines (+12, +6, 0, -6, -12)
    [-12, -6, 0, 6, 12].forEach((db) => {
      const y = padY + ((12 - db) / 24) * usableH;
      ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.07)';
      ctx.lineWidth = db === 0 ? 1.2 : 1;
      ctx.beginPath();
      ctx.moveTo(padX - 8, y);
      ctx.lineTo(w - padX + 8, y);
      ctx.stroke();

      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(db > 0 ? `+${db}` : `${db}`, 4, y + 3);
    });

    const pts = getBandCoords(w, h);

    // Vertical band guides & frequency labels
    pts.forEach((p, idx) => {
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p.x, padY);
      ctx.lineTo(p.x, h - padY);
      ctx.stroke();

      ctx.fillStyle = hoveredIdx === idx ? '#ffffff' : 'rgba(255,255,255,0.48)';
      ctx.font = '10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(FREQ_LABELS[idx], p.x, h - 6);
    });

    // Smooth Catmull-Rom / quadratic curve fill under EQ response
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 0; i < pts.length - 1; i++) {
      const xc = (pts[i].x + pts[i + 1].x) / 2;
      const yc = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
    }
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);

    // Fill area back to 0 dB line
    ctx.save();
    ctx.lineTo(pts[pts.length - 1].x, zeroY);
    ctx.lineTo(pts[0].x, zeroY);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padY, 0, h - padY);
    grad.addColorStop(0, eqEnabled ? `${accentColor}44` : 'rgba(161,161,170,0.12)');
    grad.addColorStop(0.5, eqEnabled ? `${accentColor}12` : 'rgba(161,161,170,0.03)');
    grad.addColorStop(1, eqEnabled ? `${accentColor}30` : 'rgba(161,161,170,0.08)');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // Stroke EQ curve
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 0; i < pts.length - 1; i++) {
      const xc = (pts[i].x + pts[i + 1].x) / 2;
      const yc = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
    }
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    ctx.strokeStyle = eqEnabled ? accentColor : 'rgba(161,161,170,0.45)';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Draw interactive draggable nodes
    pts.forEach((p, idx) => {
      const isHot = hoveredIdx === idx || draggingIdxRef.current === idx;
      ctx.beginPath();
      ctx.arc(p.x, p.y, isHot ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = eqEnabled ? (isHot ? '#ffffff' : accentColor) : '#52525b';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0d0d0e';
      ctx.stroke();
    });
  }, [eqGains, eqEnabled, accentColor, hoveredIdx, getBandCoords]);

  const updateFromClientPos = (clientX: number, clientY: number, lockIndex?: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !eqEnabled) return;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const pts = getBandCoords(rect.width, 190);

    let idx = lockIndex ?? draggingIdxRef.current;
    if (idx === null || idx === undefined) {
      let bestDist = Infinity;
      pts.forEach((p, i) => {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < bestDist) {
          bestDist = d;
          idx = i;
        }
      });
    }
    if (idx === null || idx === undefined) return;
    const padY = 22;
    const usableH = 190 - padY * 2;
    const norm = Math.max(0, Math.min(1, (y - padY) / usableH));
    const db = Math.round((12 - norm * 24) * 2) / 2;
    onChangeBand(idx, Math.max(-12, Math.min(12, db)));
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-[var(--styopify-text-muted)]">
        <span>Interactive Frequency-Response Curve (Drag any node directly)</span>
        <span className="font-mono-tabular">{eqEnabled ? '10-Band Active' : 'EQ Bypassed'}</span>
      </div>
      <div
        className="overflow-hidden border border-white/10"
        style={{ borderRadius: 'var(--styopify-radius-sm)', backgroundColor: '#0d0d0e' }}
      >
        <canvas
          ref={canvasRef}
          data-testid="eq-response-canvas"
          className={`w-full block ${eqEnabled ? 'cursor-crosshair' : 'cursor-not-allowed opacity-70'}`}
          style={{ height: '190px' }}
          onPointerDown={(e) => {
            if (!eqEnabled) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const pts = getBandCoords(rect.width, 190);
            const x = e.clientX - rect.left;
            let nearest = 0;
            let best = Infinity;
            pts.forEach((p, i) => {
              const d = Math.abs(p.x - x);
              if (d < best) {
                best = d;
                nearest = i;
              }
            });
            draggingIdxRef.current = nearest;
            setHoveredIdx(nearest);
            e.currentTarget.setPointerCapture(e.pointerId);
            updateFromClientPos(e.clientX, e.clientY, nearest);
          }}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            if (draggingIdxRef.current !== null) {
              updateFromClientPos(e.clientX, e.clientY, draggingIdxRef.current);
              return;
            }
            const pts = getBandCoords(rect.width, 190);
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            let hit: number | null = null;
            pts.forEach((p, i) => {
              if (Math.hypot(p.x - x, p.y - y) < 18) hit = i;
            });
            setHoveredIdx(hit);
          }}
          onPointerUp={(e) => {
            draggingIdxRef.current = null;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onPointerLeave={() => {
            if (draggingIdxRef.current === null) setHoveredIdx(null);
          }}
        />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Interactive 3D Stage Room (Mochy StageRoom.kt / 3D Sims)                */
/* -------------------------------------------------------------------------- */
interface StageRoomCanvasProps {
  enabled: boolean;
  sources: StageSourcesConfig;
  accentColor: string;
  onToggleEnabled: (enabled: boolean) => void;
  onChangeSources: (next: StageSourcesConfig) => void;
}

const SOURCE_META: Array<{ key: keyof StageSourcesConfig; label: string; color: string }> = [
  { key: 'vocals', label: 'Vocals', color: '#4ade80' },
  { key: 'bass', label: 'Bass', color: '#60a5fa' },
  { key: 'instruments', label: 'Instruments', color: '#f472b6' },
];

export function StageRoomCanvas({
  enabled,
  sources,
  accentColor,
  onToggleEnabled,
  onChangeSources,
}: StageRoomCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [yaw, setYaw] = useState(0.45);
  const [pitch, setPitch] = useState(0.32);
  const [activeKey, setActiveKey] = useState<keyof StageSourcesConfig | null>(null);
  const dragModeRef = useRef<{ mode: 'orbit' | 'source'; source?: keyof StageSourcesConfig; lastX: number; lastY: number } | null>(null);

  const project = useCallback(
    (x: number, y: number, z: number, w: number, h: number) => {
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);

      const rx = x * cosY - z * sinY;
      const rz = x * sinY + z * cosY;
      const ry = y * cosP - rz * sinP;
      const fz = y * sinP + rz * cosP;

      const scale = Math.min(w, h) * 0.48;
      const perspective = 2.8 / (2.8 - fz * 0.65);
      return {
        sx: w / 2 + rx * scale * perspective,
        sy: h / 2 - ry * scale * perspective,
        depth: fz,
      };
    },
    [yaw, pitch]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(280, Math.round(rect.width));
    const h = 220;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d0d0e';
    ctx.fillRect(0, 0, w, h);

    // Draw subtle 3D room wireframe cube [-1..1]
    const corners = [
      [-1, -0.65, -1],
      [1, -0.65, -1],
      [1, -0.65, 1],
      [-1, -0.65, 1],
      [-1, 0.65, -1],
      [1, 0.65, -1],
      [1, 0.65, 1],
      [-1, 0.65, 1],
    ].map(([x, y, z]) => project(x, y, z, w, h));

    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];

    ctx.strokeStyle = enabled ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    edges.forEach(([a, b]) => {
      ctx.beginPath();
      ctx.moveTo(corners[a].sx, corners[a].sy);
      ctx.lineTo(corners[b].sx, corners[b].sy);
      ctx.stroke();
    });

    // Floor grid circle around listener
    ctx.beginPath();
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const pt = project(Math.cos(a) * 0.85, -0.65, Math.sin(a) * 0.85, w, h);
      if (i === 0) ctx.moveTo(pt.sx, pt.sy);
      else ctx.lineTo(pt.sx, pt.sy);
    }
    ctx.strokeStyle = enabled ? `${accentColor}44` : 'rgba(255,255,255,0.07)';
    ctx.stroke();

    // Listener head icon at center (0, -0.25, 0)
    const listener = project(0, -0.25, 0, w, h);
    ctx.beginPath();
    ctx.arc(listener.sx, listener.sy, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#27272a';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Sort sound source orbs back-to-front by projected depth
    const orbs = SOURCE_META.map((meta) => {
      const pos = sources[meta.key];
      const proj = project(pos.x, pos.y, pos.z, w, h);
      const shadow = project(pos.x, -0.65, pos.z, w, h);
      return { meta, pos, proj, shadow };
    }).sort((a, b) => a.proj.depth - b.proj.depth);

    orbs.forEach(({ meta, proj, shadow }) => {
      // Floor projection tether
      ctx.strokeStyle = `${meta.color}40`;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(proj.sx, proj.sy);
      ctx.lineTo(shadow.sx, shadow.sy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Orb glow
      const isActive = activeKey === meta.key;
      const r = isActive ? 11 : 9;
      ctx.beginPath();
      ctx.arc(proj.sx, proj.sy, r + 6, 0, Math.PI * 2);
      ctx.fillStyle = enabled ? `${meta.color}28` : 'rgba(161,161,170,0.1)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(proj.sx, proj.sy, r, 0, Math.PI * 2);
      ctx.fillStyle = enabled ? meta.color : '#71717a';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isActive ? '#ffffff' : '#0d0d0e';
      ctx.stroke();

      ctx.fillStyle = '#f4f4f6';
      ctx.font = '600 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(meta.label, proj.sx, proj.sy - r - 6);
    });
  }, [enabled, sources, accentColor, yaw, pitch, activeKey, project]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold">3D Stage Room (Interactive Soundstage)</h3>
          <p className="text-[11px] text-[var(--styopify-text-muted)]">
            Drag any colored orb to pan Vocals, Bass, or Instruments across the room, or drag empty space to rotate the room.
          </p>
        </div>
        <ToggleSwitch
          id="stage-room-toggle"
          size="sm"
          checked={enabled}
          onChange={onToggleEnabled}
          label={enabled ? '3D Stage Active' : 'Bypass'}
        />
      </div>

      <div
        className="overflow-hidden border border-white/10"
        style={{ borderRadius: 'var(--styopify-radius-sm)', backgroundColor: '#0d0d0e' }}
      >
        <canvas
          ref={canvasRef}
          data-testid="stage-room-canvas"
          className="w-full block cursor-grab active:cursor-grabbing"
          style={{ height: '220px' }}
          onPointerDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const y = e.clientY - rect.top;
            let hit: keyof StageSourcesConfig | null = null;
            for (const meta of SOURCE_META) {
              const p = project(sources[meta.key].x, sources[meta.key].y, sources[meta.key].z, rect.width, 220);
              if (Math.hypot(p.sx - x, p.sy - y) < 22) {
                hit = meta.key;
                break;
              }
            }
            if (hit) {
              setActiveKey(hit);
              if (!enabled) onToggleEnabled(true);
              dragModeRef.current = { mode: 'source', source: hit, lastX: e.clientX, lastY: e.clientY };
            } else {
              setActiveKey(null);
              dragModeRef.current = { mode: 'orbit', lastX: e.clientX, lastY: e.clientY };
            }
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const drag = dragModeRef.current;
            if (!drag) return;
            const dx = e.clientX - drag.lastX;
            const dy = e.clientY - drag.lastY;
            drag.lastX = e.clientX;
            drag.lastY = e.clientY;
            if (drag.mode === 'orbit') {
              setYaw((v) => v + dx * 0.01);
              setPitch((v) => Math.max(-0.5, Math.min(1.0, v + dy * 0.008)));
            } else if (drag.source) {
              const cur = sources[drag.source];
              const nextX = Math.max(-0.95, Math.min(0.95, cur.x + dx * 0.008));
              const nextZ = Math.max(-0.95, Math.min(0.95, cur.z - dy * 0.008));
              onChangeSources({
                ...sources,
                [drag.source]: { ...cur, x: Number(nextX.toFixed(2)), z: Number(nextZ.toFixed(2)) },
              });
            }
          }}
          onPointerUp={(e) => {
            dragModeRef.current = null;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-[var(--styopify-text-muted)]">
        <div className="flex flex-wrap items-center gap-3">
          {SOURCE_META.map((m) => (
            <span key={m.key} className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: m.color }} />
              {m.label}: X {sources[m.key].x >= 0 ? '+' : ''}
              {sources[m.key].x.toFixed(2)} · Z {sources[m.key].z >= 0 ? '+' : ''}
              {sources[m.key].z.toFixed(2)}
            </span>
          ))}
        </div>
        <button
          type="button"
          onClick={() =>
            onChangeSources({
              vocals: { x: 0, y: 0.2, z: 0.55 },
              bass: { x: -0.45, y: -0.2, z: -0.25 },
              instruments: { x: 0.5, y: 0.1, z: -0.15 },
            })
          }
          className="px-2.5 py-1 text-[11px] bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded"
        >
          Reset Stage
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Mochy Transition Studio Cards + Pause/Play Transport Fade S-Curve       */
/* -------------------------------------------------------------------------- */
interface TransitionStudioProps {
  transitionMode: TransitionMode;
  crossfadeSec: number;
  transportFadeEnabled: boolean;
  accentColor: string;
  onChangeTransitionMode: (mode: TransitionMode) => void;
  onChangeCrossfadeSec: (sec: number) => void;
  onToggleTransportFade: (enabled: boolean) => void;
}

function WaveformSvg({ variant, active, accentColor }: { variant: 'auto' | 'manual' | 'crossmix' | 'gapless'; active: boolean; accentColor: string }) {
  const stroke = active ? accentColor : 'rgba(255,255,255,0.52)';
  const dim = active ? 'rgba(255,255,255,0.72)' : 'rgba(255,255,255,0.28)';
  const bars = [14, 24, 30, 26, 22, 28, 24, 18, 12, 8, 12, 18, 26, 30, 24, 20, 26, 22, 16];
  return (
    <svg viewBox="0 0 200 54" className="w-full h-12" aria-hidden="true">
      {bars.map((bh, i) => {
        const x = 10 + i * 10;
        const leftPart = i < 9;
        const midOverlap = variant === 'crossmix' && i >= 6 && i <= 12;
        const height = variant === 'gapless' ? 22 : bh;
        return (
          <rect
            key={i}
            x={x}
            y={27 - height / 2}
            width={3}
            height={height}
            rx={1.5}
            fill={midOverlap ? stroke : leftPart ? dim : stroke}
            opacity={midOverlap ? 0.92 : 0.78}
          />
        );
      })}
      {variant !== 'gapless' && (
        <>
          <path
            d={
              variant === 'crossmix'
                ? 'M 8 10 C 75 10, 115 44, 192 44'
                : variant === 'auto'
                  ? 'M 8 10 C 82 10, 98 44, 192 44'
                  : 'M 8 10 L 82 10 L 118 44 L 192 44'
            }
            fill="none"
            stroke={dim}
            strokeWidth="1.6"
          />
          <path
            d={
              variant === 'crossmix'
                ? 'M 8 44 C 85 44, 125 10, 192 10'
                : variant === 'auto'
                  ? 'M 8 44 C 102 44, 118 10, 192 10'
                  : 'M 8 44 L 82 44 L 118 10 L 192 10'
            }
            fill="none"
            stroke={stroke}
            strokeWidth="1.8"
          />
        </>
      )}
    </svg>
  );
}

export function TransitionStudio({
  transitionMode,
  crossfadeSec,
  transportFadeEnabled,
  accentColor,
  onChangeTransitionMode,
  onChangeCrossfadeSec,
  onToggleTransportFade,
}: TransitionStudioProps) {
  const isOff = transitionMode === 'off';
  const normalizedMode =
    transitionMode === 'automix'
      ? 'crossmix'
      : transitionMode === 'crossfade'
        ? 'manual-crossfade'
        : transitionMode;

  return (
    <div className="space-y-4">
      <div
        className="px-4 py-3.5 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] flex items-center justify-between gap-3"
        style={{ borderRadius: 'var(--styopify-radius)' }}
      >
        <div>
          <div className="text-sm font-semibold">Off (Direct cut between tracks)</div>
          <div className="text-[11px] text-[var(--styopify-text-muted)]">
            Disable all automatic crossfade, CrossMix, and gapless overlap curves.
          </div>
        </div>
        <ToggleSwitch
          id="transition-off-toggle"
          size="sm"
          checked={isOff}
          onChange={(off) => onChangeTransitionMode(off ? 'off' : 'crossmix')}
          ariaLabel="Turn music transitions off"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(
          [
            { id: 'auto-crossfade', label: 'Auto Crossfade', variant: 'auto', desc: 'Adaptive 2–6s smooth deck blend' },
            { id: 'manual-crossfade', label: 'Manual Crossfade', variant: 'manual', desc: `Exact ${crossfadeSec}s linear overlap` },
          ] as const
        ).map((card) => {
          const active = normalizedMode === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => onChangeTransitionMode(card.id)}
              aria-pressed={active}
              className="p-4 text-left bg-[var(--styopify-surface)] border transition-colors space-y-2.5"
              style={{
                borderRadius: 'var(--styopify-radius)',
                borderColor: active ? accentColor : 'var(--styopify-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{card.label}</span>
                <span className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                  {active ? 'Active' : card.desc}
                </span>
              </div>
              <div className="p-2.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-xl">
                <WaveformSvg variant={card.variant} active={active} accentColor={accentColor} />
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => onChangeTransitionMode('crossmix')}
          aria-pressed={normalizedMode === 'crossmix'}
          className="sm:col-span-2 p-4 text-left bg-[var(--styopify-surface)] border transition-colors space-y-2.5"
          style={{
            borderRadius: 'var(--styopify-radius)',
            borderColor: normalizedMode === 'crossmix' ? accentColor : 'var(--styopify-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">CrossMix</span>
            <span className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
              Extended musical outro blend ({Math.max(4, crossfadeSec)}s)
            </span>
          </div>
          <div className="p-2.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-xl">
            <WaveformSvg variant="crossmix" active={normalizedMode === 'crossmix'} accentColor={accentColor} />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onChangeTransitionMode('gapless')}
          aria-pressed={normalizedMode === 'gapless'}
          className="p-4 text-left bg-[var(--styopify-surface)] border transition-colors space-y-2.5"
          style={{
            borderRadius: 'var(--styopify-radius)',
            borderColor: normalizedMode === 'gapless' ? accentColor : 'var(--styopify-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">Gapless</span>
            <span className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">0.12s seamless</span>
          </div>
          <div className="p-2.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-xl">
            <WaveformSvg variant="gapless" active={normalizedMode === 'gapless'} accentColor={accentColor} />
          </div>
        </button>
      </div>

      {!isOff && normalizedMode !== 'gapless' && (
        <div className="px-4 py-3 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] space-y-1.5" style={{ borderRadius: 'var(--styopify-radius-sm)' }}>
          <div className="flex justify-between text-xs">
            <label htmlFor="transition-duration-slider">Transition Blend Duration</label>
            <span className="font-mono-tabular">{crossfadeSec}s</span>
          </div>
          <input
            id="transition-duration-slider"
            type="range"
            min={1}
            max={12}
            step={1}
            value={crossfadeSec}
            onChange={(e) => onChangeCrossfadeSec(Number(e.target.value))}
            className="styopify-slider w-full"
          />
        </div>
      )}

      {/* Pause, play, forward and backward transport fade card (matching Screenshot #3) */}
      <div
        className="p-4 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] space-y-3"
        style={{ borderRadius: 'var(--styopify-radius)' }}
      >
        <div className="text-xs font-semibold text-[var(--styopify-text-muted)]">
          Pause, play, forward and backward transitions
        </div>
        <div className="p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-xl">
          <svg viewBox="0 0 260 80" className="w-full h-16" aria-hidden="true">
            <line x1="150" y1="8" x2="150" y2="72" stroke="rgba(255,255,255,0.16)" strokeWidth="1" />
            <path
              d={
                transportFadeEnabled
                  ? 'M 14 20 L 104 20 C 126 20, 134 62, 150 62 L 246 62'
                  : 'M 14 20 L 150 20 L 150 62 L 246 62'
              }
              fill="none"
              stroke={transportFadeEnabled ? accentColor : 'rgba(255,255,255,0.45)'}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <circle cx="150" cy="62" r="4" fill="#ffffff" />
          </svg>
        </div>
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-medium">Enable fade</div>
            <div className="text-[11px] text-[var(--styopify-text-muted)]">
              Applies a 140 ms anti-pop volume ramp when pausing or resuming playback.
            </div>
          </div>
          <ToggleSwitch
            id="transport-fade-toggle"
            size="sm"
            checked={transportFadeEnabled}
            onChange={onToggleTransportFade}
            ariaLabel="Enable play and pause fade"
          />
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Mochy Sound Mixer Twin Vertical L/R Meter Tubes (Real Audio RMS)        */
/* -------------------------------------------------------------------------- */
export function SoundMixerVerticalMeters({
  leftLevel,
  rightLevel,
  isPlaying,
  accentColor,
}: {
  leftLevel: number;
  rightLevel: number;
  isPlaying: boolean;
  accentColor: string;
}) {
  const leftPct = isPlaying ? Math.max(0, Math.min(100, Math.round(leftLevel * 100))) : 0;
  const rightPct = isPlaying ? Math.max(0, Math.min(100, Math.round(rightLevel * 100))) : 0;

  return (
    <div
      className="p-4 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex flex-col items-center justify-between gap-2"
      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
    >
      <div className="text-[11px] font-semibold text-[var(--styopify-text-muted)]">Stereo Output</div>
      <div className="flex items-end gap-3 h-28">
        {[
          { label: 'L', pct: leftPct },
          { label: 'R', pct: rightPct },
        ].map((ch) => (
          <div key={ch.label} className="flex flex-col items-center gap-1.5 h-full">
            <div className="w-5 flex-1 rounded-full bg-white/10 overflow-hidden flex items-end p-0.5">
              <div
                className="w-full rounded-full transition-[height] duration-100"
                style={{
                  height: `${ch.pct}%`,
                  backgroundColor: ch.pct > 92 ? '#ef4444' : accentColor,
                }}
              />
            </div>
            <span className="font-mono-tabular text-[10px] text-[var(--styopify-text-muted)]">{ch.label}</span>
          </div>
        ))}
      </div>
      <div className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
        {isPlaying ? `${leftPct}% · ${rightPct}%` : 'Idle (0%)'}
      </div>
    </div>
  );
}
