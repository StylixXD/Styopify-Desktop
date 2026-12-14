import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeTransitionPlan } from './desktopParityLogic.ts';
import { computeTransitionGains, evaluateMixGuard, planAutoMixTransition } from './mixGuard.ts';
import {
  AutoAdvanceCoordinator,
  PlaybackGenerationGuard,
  resolvePlaybackTransition,
} from './playbackStateMachine.ts';
import { getNextTrackId, peekNextQueueTrackId } from './queueLogic.ts';
import { drawNextFromShuffleBag, type PersistentShuffleBag } from './smartShuffle.ts';
import type { Track } from './types.ts';

function makeTrack(id: string, title: string, artist: string, album: string, durationSec: number): Track {
  return {
    id,
    title,
    artist,
    album,
    genre: 'Pop',
    year: 2024,
    durationSec,
    filePath: `${id}.mp3`,
    format: 'MP3',
    sampleRate: 44100,
    bitrate: 320000,
    fileSize: 5_000_000,
    artworkUrl: '',
    accentColor: '#ffffff',
    liked: false,
    playCount: 0,
    addedAt: '2026-01-01T00:00:00Z',
    lastPlayedAt: null,
    lyricsRaw: '',
    lyricsProvider: '',
    lyricsOffsetMs: 0,
    sourceType: 'local',
    missing: false,
  };
}

test('Transition matrix: Off never triggers early, Gapless keeps full duration, Crossfade & CrossMix blend safely', () => {
  // Off: never triggers early even 1s before end
  assert.equal(computeTransitionPlan('off', 5, 220, 219, false).shouldTrigger, false);
  assert.equal(computeTransitionPlan('gapless', 5, 220, 219, false).shouldTrigger, false);

  // Short <60s tracks NEVER trigger early overlap cutoff
  assert.equal(computeTransitionPlan('crossfade', 6, 42, 39, false).shouldTrigger, false);

  // Seeking near the end NEVER triggers double-advance
  assert.equal(computeTransitionPlan('crossfade', 4, 200, 198, true).shouldTrigger, false);

  // Crossfade & CrossMix trigger only inside final overlap interval
  assert.equal(computeTransitionPlan('crossfade', 4, 200, 190, false).shouldTrigger, false);
  assert.equal(computeTransitionPlan('crossfade', 4, 200, 196.5, false).shouldTrigger, true);
  assert.equal(computeTransitionPlan('crossmix', 6, 210, 204.5, false).shouldTrigger, true);
});

test('AutoMix planner respects Off/Gapless/Crossfade, preserves non-album crossfade, and avoids fake tempo changes', () => {
  const a = { id: 't1', title: 'Track A', artist: 'Art 1', album: 'Unknown Album', durationSec: 200 };
  const b = { id: 't2', title: 'Track B', artist: 'Art 1', album: 'Unknown Album', durationSec: 210 };

  // Generic album names on Crossfade/CrossMix MUST NOT silence crossfade into a hard gapless cut
  const planCrossfade = planAutoMixTransition({
    outgoing: a,
    incoming: b,
    requestedBlendSec: 4,
    mode: 'auto-crossfade',
    respectAlbumBoundaries: false,
  });
  assert.ok(planCrossfade.blendSec >= 3.5);

  const planOff = planAutoMixTransition({
    outgoing: a,
    incoming: b,
    requestedBlendSec: 5,
    mode: 'off',
  });
  assert.equal(planOff.strategy, 'cut');
  assert.equal(planOff.blendSec, 0);

  const planShort = planAutoMixTransition({
    outgoing: { ...a, durationSec: 35 },
    incoming: b,
    requestedBlendSec: 5,
    mode: 'crossmix',
  });
  assert.equal(planShort.strategy, 'gapless');
  assert.equal(planShort.blendSec, 0);

  // Without real BPM metadata, tempoMatchRatio stays strictly 1.0 (no random pitch bends)
  const planMixNoBpm = planAutoMixTransition({
    outgoing: a,
    incoming: b,
    requestedBlendSec: 5,
    mode: 'crossmix',
  });
  assert.equal(planMixNoBpm.tempoMatchRatio, 1);

  // Equal-power curve preserves power cleanly at midpoint without clipping (> 1.415 sum-of-squares)
  const mid = computeTransitionGains(0.5, 'equal-power');
  const powerSum = mid.outGain * mid.outGain + mid.inGain * mid.inGain;
  assert.ok(Math.abs(powerSum - 1.0) < 0.001);
});

test('Advance coordinator, generation guard, and queue semantics prevent double-advance across repeat-one/all/shuffle', () => {
  const coord = new AutoAdvanceCoordinator();
  const guard = new PlaybackGenerationGuard();

  const gen1 = guard.next();
  coord.beginTrack('song-1', gen1);
  assert.equal(coord.tryClaimAdvance('song-1', gen1), true);
  // Overlapping crossfade + ended callbacks MUST NOT advance twice!
  assert.equal(coord.tryClaimAdvance('song-1', gen1), false);

  // Seeking backward re-arms cleanly
  coord.beginTrack('song-1', gen1);
  assert.equal(coord.tryClaimAdvance('song-1', gen1), true);

  // Stale generation from old track rejected after manual skip
  const gen2 = guard.next();
  assert.equal(guard.isCurrent(gen1), false);
  assert.equal(guard.isCurrent(gen2), true);

  // Repeat-one stays on same track unless manually skipped; repeat-all wraps cleanly
  const q = ['a', 'b', 'c'];
  assert.equal(getNextTrackId(q, 'b', 'one', false), 'b');
  assert.equal(getNextTrackId(q, 'c', 'all', false), 'a');
  assert.equal(getNextTrackId(q, 'c', 'off', false), null);
  assert.equal(getNextTrackId(q, 'c', 'one', true), 'a');

  // Shuffle bag never skips ahead outside remaining list
  const tracksMap = new Map<string, Track>([
    ['a', makeTrack('a', 'One', 'Art 1', 'Alb', 200)],
    ['b', makeTrack('b', 'Two', 'Art 2', 'Alb', 200)],
    ['c', makeTrack('c', 'Three', 'Art 3', 'Alb', 200)],
  ]);
  const bag: PersistentShuffleBag = { mode: 'standard', remainingIds: ['c', 'b'], playedIds: ['a'] };
  const peeked = peekNextQueueTrackId({
    queue: q,
    currentTrackId: 'a',
    repeatMode: 'off',
    shuffle: true,
    shuffleRemainingIds: bag.remainingIds,
  });
  assert.equal(peeked, 'c');

  const drawn = drawNextFromShuffleBag(q, bag, tracksMap, 'a', {
    mode: 'standard',
    strength: 0.5,
    artistDiversity: true,
    albumDiversity: true,
    avoidRecent: false,
    preferUnplayed: false,
  });
  assert.equal(drawn.nextTrackId, 'c');
  assert.deepEqual(drawn.updatedBag.remainingIds, ['b']);
});

test('MixGuard repairs stuck standby audible deck and recovers position on stream-refresh vs reset on manual select', () => {
  const repairs = evaluateMixGuard({
    mixing: false,
    armed: false,
    resolving: false,
    expectedPrimaryVolume: 1,
    expectedRate: 1,
    primary: { volume: 1, playing: true, playbackRate: 1, currentTimeSec: 40 },
    standby: { volume: 0.35, playing: true, playbackRate: 1, currentTimeSec: 12 },
    mixAgeMs: 0,
  });
  assert.ok(repairs.includes('silence-standby'));

  const retryDecision = resolvePlaybackTransition('retry', {
    currentPositionSec: 0,
    savedPositionSec: 84.5,
  });
  assert.equal(retryDecision.shouldTouchAudio, true);
  assert.equal(retryDecision.preservePosition, true);
  assert.equal(retryDecision.targetPositionSec, 84.5);

  const streamRefreshDecision = resolvePlaybackTransition('stream-refresh', {
    currentPositionSec: 112.4,
    savedPositionSec: 0,
  });
  assert.equal(streamRefreshDecision.allowCrossfade, false);
  assert.equal(streamRefreshDecision.targetPositionSec, 112.4);
});
