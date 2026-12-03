import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackGenerationGuard, resolvePlaybackTransition } from './playbackStateMachine';

test('non-playback UI/data changes never touch audio or restart position', () => {
  for (const reason of ['metadata-update', 'lyrics-update', 'artwork-update', 'style-change'] as const) {
    const decision = resolvePlaybackTransition(reason, { currentPositionSec: 84.5 });
    assert.equal(decision.shouldTouchAudio, false);
    assert.equal(decision.targetPositionSec, 84.5);
    assert.equal(decision.forceResetToZero, false);
    assert.equal(decision.preservePosition, true);
  }
});

test('reselect-current and restart explicitly force reset to 0:00', () => {
  for (const reason of ['reselect-current', 'restart'] as const) {
    const decision = resolvePlaybackTransition(reason, { currentPositionSec: 120 });
    assert.equal(decision.shouldTouchAudio, true);
    assert.equal(decision.targetPositionSec, 0);
    assert.equal(decision.forceResetToZero, true);
    assert.equal(decision.allowCrossfade, false);
  }
});

test('restore, stream-refresh, and retry preserve saved or active playback position', () => {
  const restore = resolvePlaybackTransition('restore', { currentPositionSec: 0, savedPositionSec: 92.4 });
  assert.equal(restore.shouldTouchAudio, true);
  assert.equal(restore.targetPositionSec, 92.4);
  assert.equal(restore.preservePosition, true);

  const refresh = resolvePlaybackTransition('stream-refresh', { currentPositionSec: 64.2, savedPositionSec: 30 });
  assert.equal(refresh.shouldTouchAudio, true);
  assert.equal(refresh.targetPositionSec, 64.2);
  assert.equal(refresh.forceResetToZero, false);

  const retry = resolvePlaybackTransition('retry', { currentPositionSec: 0, savedPositionSec: 47.8 });
  assert.equal(retry.shouldTouchAudio, true);
  assert.equal(retry.targetPositionSec, 47.8);
});

test('PlaybackGenerationGuard rejects stale asynchronous loads after track switches', () => {
  const guard = new PlaybackGenerationGuard();
  const t1 = guard.next();
  assert.equal(guard.isCurrent(t1), true);
  const t2 = guard.next();
  assert.equal(guard.isCurrent(t1), false);
  assert.equal(guard.isCurrent(t2), true);
});
