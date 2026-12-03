import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addToQueue,
  playNextInQueue,
  removeFromQueue,
  reorderQueue,
  shuffleQueuePreservingCurrent,
  getNextTrackId,
  getPreviousTrackId,
  formatDuration,
} from './queueLogic';

test('queue add, playNext, remove, and reorder work deterministically', () => {
  let q = ['t1', 't2', 't3'];
  q = addToQueue(q, 't4');
  assert.deepEqual(q, ['t1', 't2', 't3', 't4']);

  q = playNextInQueue(q, 't1', 't4');
  assert.deepEqual(q, ['t1', 't4', 't2', 't3']);

  q = reorderQueue(q, 3, 1);
  assert.deepEqual(q, ['t1', 't3', 't4', 't2']);

  q = removeFromQueue(q, 2);
  assert.deepEqual(q, ['t1', 't3', 't2']);
});

test('shuffle keeps currently playing track at index 0', () => {
  const q = ['t1', 't2', 't3', 't4', 't5'];
  const shuffled = shuffleQueuePreservingCurrent(q, 't3', () => 0.1);
  assert.equal(shuffled[0], 't3');
  assert.equal(shuffled.length, q.length);
  assert.deepEqual([...shuffled].sort(), [...q].sort());
});

test('repeat modes and previous-track threshold behave accurately', () => {
  const q = ['t1', 't2', 't3'];
  assert.equal(getNextTrackId(q, 't3', 'off', false), null);
  assert.equal(getNextTrackId(q, 't3', 'all', false), 't1');
  assert.equal(getNextTrackId(q, 't2', 'one', false), 't2');
  assert.equal(getNextTrackId(q, 't2', 'one', true), 't3');

  assert.deepEqual(getPreviousTrackId(q, 't2', 8.0, 'off'), {
    trackId: 't2',
    restartCurrent: true,
  });
  assert.deepEqual(getPreviousTrackId(q, 't2', 1.2, 'off'), {
    trackId: 't1',
    restartCurrent: false,
  });
  assert.deepEqual(getPreviousTrackId(q, 't1', 0.5, 'all'), {
    trackId: 't3',
    restartCurrent: false,
  });
  assert.equal(formatDuration(185), '3:05');
  assert.equal(formatDuration(3665), '1:01:05');
});
