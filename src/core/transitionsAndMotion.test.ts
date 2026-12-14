import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolvePlaybackTransition } from './playbackStateMachine.ts';
import { computeTransitionPlan } from './desktopParityLogic.ts';
import { evaluateMixGuard } from './mixGuard.ts';
import { applyMotionCssVariables, MOTION_DURATION_MS } from './motionTokens.ts';
import { renderGovernor } from './renderGovernor.ts';

test('resolvePlaybackTransition differentiates manual switch, auto-advance gapless, crossfade, and non-audio updates', () => {
  const autoAdv = resolvePlaybackTransition('auto-advance', { currentPositionSec: 210 });
  assert.equal(autoAdv.shouldTouchAudio, true);
  assert.equal(autoAdv.allowCrossfade, true);
  assert.equal(autoAdv.forceResetToZero, true);
  assert.equal(autoAdv.preservePosition, false);

  const crossfade = resolvePlaybackTransition('crossfade', { currentPositionSec: 205 });
  assert.equal(crossfade.shouldTouchAudio, true);
  assert.equal(crossfade.allowCrossfade, true);

  const metaOnly = resolvePlaybackTransition('metadata-update', { currentPositionSec: 47.2 });
  assert.equal(metaOnly.shouldTouchAudio, false);
  assert.equal(metaOnly.targetPositionSec, 47.2);

  const refresh = resolvePlaybackTransition('stream-refresh', { currentPositionSec: 63.8 });
  assert.equal(refresh.shouldTouchAudio, true);
  assert.equal(refresh.preservePosition, true);
  assert.equal(refresh.targetPositionSec, 63.8);
});

test('computeTransitionPlan and evaluateMixGuard cover crossfade edges safely', () => {
  const planGapless = computeTransitionPlan('gapless', 4, 180, 176, false);
  assert.equal(planGapless.shouldTrigger, false);

  const planCrossfade = computeTransitionPlan('crossfade', 4, 180, 176.2, false);
  assert.equal(planCrossfade.shouldTrigger, true);

  const repairs = evaluateMixGuard({
    mixing: true,
    armed: true,
    resolving: false,
    expectedPrimaryVolume: 1,
    expectedRate: 1,
    primary: { volume: 0.2, playing: true, playbackRate: 1, currentTimeSec: 10 },
    standby: { volume: 0.4, playing: false, playbackRate: 1, currentTimeSec: 0 },
    mixAgeMs: 46_000,
  });
  assert.ok(repairs.includes('abort-stuck-mix'));
});

test('applyMotionCssVariables enforces micro/standard/express timings and instant fallback when reduced', () => {
  const vars = new Map<string, string>();
  const mockRoot = {
    style: {
      setProperty: (k: string, v: string) => vars.set(k, v),
    },
  } as unknown as HTMLElement;

  applyMotionCssVariables(mockRoot, false);
  assert.equal(vars.get('--sty-dur-micro'), `${MOTION_DURATION_MS.micro}ms`);
  assert.equal(vars.get('--sty-dur-standard'), `${MOTION_DURATION_MS.standard}ms`);

  applyMotionCssVariables(mockRoot, true);
  assert.equal(vars.get('--sty-dur-micro'), '1ms');
  assert.equal(vars.get('--sty-dur-standard'), '1ms');
});

test('renderGovernor transitions live/frozen on hidden/reducedMotion and cleans up listeners', () => {
  const docHandlers = new Map<string, Set<() => void>>();
  const winHandlers = new Map<string, Set<() => void>>();
  const mockDoc = {
    hidden: false,
    hasFocus: () => true,
    documentElement: {
      dataset: {} as Record<string, string>,
      classList: { contains: () => false },
    },
    addEventListener: (ev: string, fn: () => void) => {
      const s = docHandlers.get(ev) || new Set();
      s.add(fn);
      docHandlers.set(ev, s);
    },
    removeEventListener: (ev: string, fn: () => void) => {
      docHandlers.get(ev)?.delete(fn);
    },
  };
  const mockWin = {
    addEventListener: (ev: string, fn: () => void) => {
      const s = winHandlers.get(ev) || new Set();
      s.add(fn);
      winHandlers.set(ev, s);
    },
    removeEventListener: (ev: string, fn: () => void) => {
      winHandlers.get(ev)?.delete(fn);
    },
  };
  (globalThis as Record<string, unknown>).document = mockDoc;
  (globalThis as Record<string, unknown>).window = mockWin;

  try {
    const cleanup = renderGovernor.start();
    assert.equal(renderGovernor.getSnapshot().state, 'live');
    assert.equal(mockDoc.documentElement.dataset.renderState, 'live');

    mockDoc.hidden = true;
    for (const fn of docHandlers.get('visibilitychange') || []) fn();
    assert.equal(renderGovernor.getSnapshot().state, 'frozen');
    assert.equal(mockDoc.documentElement.dataset.renderState, 'frozen');

    mockDoc.hidden = false;
    for (const fn of docHandlers.get('visibilitychange') || []) fn();
    assert.equal(renderGovernor.getSnapshot().state, 'live');

    renderGovernor.setReducedMotion(true);
    assert.equal(renderGovernor.getSnapshot().state, 'frozen');
    renderGovernor.setReducedMotion(false);
    assert.equal(renderGovernor.getSnapshot().state, 'live');

    cleanup();
    assert.equal(docHandlers.get('visibilitychange')?.size ?? 0, 0);
  } finally {
    delete (globalThis as Record<string, unknown>).document;
    delete (globalThis as Record<string, unknown>).window;
  }
});
