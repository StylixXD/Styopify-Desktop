import test from 'node:test';
import assert from 'node:assert/strict';
import { rankLyricsCandidates } from './lyricsEngine';
import { computeWordFillProgress, extrapolatePlaybackTime } from './lyricsSyncClock';
import { StreamPrefetchController } from './prefetchController';
import { parseInnerTubeSearch } from './providerParsers';

test('StreamPrefetchController debounces hover, deduplicates completed items, and cancels cleanly', async () => {
  const ctrl = new StreamPrefetchController();
  let calls = 0;

  const targetA = {
    id: 'ytm:abc12345',
    provider: 'ytmusic' as const,
    title: 'Naina Da Kya Kasoor',
    artist: 'Amit Trivedi',
    videoId: 'abc12345',
  };

  assert.equal(ctrl.shouldPrefetch(targetA, 1000), true);
  ctrl.scheduleHover(targetA, async () => {
    calls += 1;
    return { ok: true };
  }, 50);
  ctrl.cancelHover(targetA);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls, 0);

  ctrl.trigger(targetA, async () => {
    calls += 1;
    return { ok: true };
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls, 1);
  assert.equal(ctrl.shouldPrefetch(targetA, Date.now()), false);
  ctrl.clear();
});

test('extrapolatePlaybackTime and computeWordFillProgress produce bounded smooth 60fps positions', () => {
  assert.equal(
    extrapolatePlaybackTime(
      { audioSec: 12.5, anchorMs: 1000, playbackRate: 1, isPlaying: false, durationSec: 200 },
      5000
    ),
    12.5
  );

  // Advances linearly at rate * elapsed, clamped safely at 1.5s runaway bound
  assert.equal(
    extrapolatePlaybackTime(
      { audioSec: 10, anchorMs: 1000, playbackRate: 1.5, isPlaying: true, durationSec: 200 },
      1400
    ),
    10.6
  );
  assert.equal(
    extrapolatePlaybackTime(
      { audioSec: 10, anchorMs: 1000, playbackRate: 1, isPlaying: true, durationSec: 200 },
      9000
    ),
    11.5
  );

  assert.equal(computeWordFillProgress(1.0, 1.2, 2.0, undefined, undefined), 0);
  const midProgress = computeWordFillProgress(1.6, 1.2, 2.0, undefined, undefined);
  assert.ok(Math.abs(midProgress - 0.5) < 1e-9, `Expected ~0.5 word progress, got ${midProgress}`);
  assert.equal(computeWordFillProgress(2.5, 1.2, 2.0, undefined, undefined), 1);
});

test('parseInnerTubeSearch strips comma/separator tokens so empty albums never render as "Artist · ,"', () => {
  const payload = {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: 'xyz98765432' },
                              flexColumns: [
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: 'Lag Ja Gale' }] },
                                  },
                                },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: {
                                      runs: [
                                        { text: 'Lata Mangeshkar' },
                                        { text: ', ' },
                                        { text: ' · ' },
                                        { text: '3:42' },
                                      ],
                                    },
                                  },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };

  const parsed = parseInnerTubeSearch(payload);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].artist, 'Lata Mangeshkar');
  assert.equal(parsed[0].album, '');
});

test('rankLyricsCandidates prefers exact-duration match and rejects severely mismatched intro/video cuts', () => {
  const ranked = rankLyricsCandidates(
    { title: 'Sample Song', artist: 'Test Artist', durationSec: 200 },
    [
      {
        provider: 'LRCLIB',
        providerIndex: 0,
        format: 'lrc',
        rawContent: '[00:05.00]Line one\n[00:10.00]Line two\n[00:15.00]Line three\n[00:20.00]Line four',
        matchedTitle: 'Sample Song',
        matchedArtist: 'Test Artist',
        matchedDurationSec: 218,
      },
      {
        provider: 'SimpMusic',
        providerIndex: 1,
        format: 'lrc',
        rawContent: '[00:02.00]Line one\n[00:07.00]Line two\n[00:12.00]Line three\n[00:17.00]Line four',
        matchedTitle: 'Sample Song',
        matchedArtist: 'Test Artist',
        matchedDurationSec: 201,
      },
    ]
  );

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].candidate.provider, 'SimpMusic');
});
