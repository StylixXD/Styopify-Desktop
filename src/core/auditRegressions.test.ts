import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { extractVibrantAccentFromPixels } from './colorLogic';
import { computeTransitionPlan } from './desktopParityLogic';
import { isSupportedAudioFilename } from './dropImportLogic';
import {
  buildMediaRequestHeaders,
  DEFAULT_MEDIA_USER_AGENT,
  resolveRedirectTargetUrl,
  shouldAttemptBoundedRefresh,
} from './errorHandling';
import {
  extractArtistTokens,
  formatTrackTechSummary,
  groupTracksByAlbum,
  groupTracksByArtist,
} from './libraryGrouping';
import {
  clampPillPosition,
  computeAnchoredResizeBounds,
  computePillColors,
  dockPillToExplicitEdge,
} from './pillLook';
import { AutoAdvanceCoordinator } from './playbackStateMachine';
import { peekNextQueueTrackId } from './queueLogic';
import { isPathConfined } from './securityLogic';
import { scoreTitleArtistMatch } from './spotdlLogic';
import { TrackLikeController } from './trackLikes';
import type { Track } from './types';
import { getListeningStats, runMigrations } from '../server/db';
import {
  clearYouTubeCookies,
  getYouTubeCookiesStatus,
  saveYouTubeCookies,
} from '../server/providers/youtubeCookies';

test('buildMediaRequestHeaders omits Origin/Referer for mobile clients and includes them only when flagged', () => {
  const ytUrl = 'https://rr3---sn-gwpa-qxaz.googlevideo.com/videoplayback?expire=1999999999';
  const mobileHeaders = buildMediaRequestHeaders({
    url: ytUrl,
    requiresOriginHeaders: false,
  });
  assert.equal(mobileHeaders['User-Agent'], DEFAULT_MEDIA_USER_AGENT);
  assert.equal('Origin' in mobileHeaders, false);
  assert.equal('Referer' in mobileHeaders, false);

  const webHeaders = buildMediaRequestHeaders({
    url: ytUrl,
    userAgent: 'CustomUA/1.0',
    requiresOriginHeaders: true,
    rangeHeader: 'bytes=0-1023',
  });
  assert.equal(webHeaders['User-Agent'], 'CustomUA/1.0');
  assert.equal(webHeaders.Origin, 'https://www.youtube.com');
  assert.equal(webHeaders.Referer, 'https://www.youtube.com/');
  assert.equal(webHeaders.Range, 'bytes=0-1023');

  const nonYtHeaders = buildMediaRequestHeaders({
    url: 'https://aac.saavncdn.com/123/test.mp4',
    requiresOriginHeaders: true,
  });
  assert.equal('Origin' in nonYtHeaders, false);
});

test('resolveRedirectTargetUrl handles relative URLs safely and rejects non-HTTP schemes', () => {
  assert.equal(
    resolveRedirectTargetUrl('https://tracks.monochrome.st/abc', '/cdn/file.flac'),
    'https://tracks.monochrome.st/cdn/file.flac'
  );
  assert.equal(resolveRedirectTargetUrl('https://tracks.monochrome.st/abc', 'javascript:alert(1)'), null);
  assert.equal(resolveRedirectTargetUrl('https://tracks.monochrome.st/abc', 'file:///etc/passwd'), null);
  assert.equal(resolveRedirectTargetUrl('https://tracks.monochrome.st/abc', null), null);
});

test('shouldAttemptBoundedRefresh permits one refresh on 403/expired URLs and blocks endless retry loops', () => {
  assert.equal(
    shouldAttemptBoundedRefresh({
      refreshesUsed: 0,
      maxRefreshes: 1,
      errorCode: 'HTTP_FORBIDDEN',
      retryable: true,
      shouldInvalidateUrl: true,
    }),
    true
  );
  assert.equal(
    shouldAttemptBoundedRefresh({
      refreshesUsed: 1,
      maxRefreshes: 1,
      errorCode: 'HTTP_FORBIDDEN',
      retryable: true,
      shouldInvalidateUrl: true,
    }),
    false
  );
  assert.equal(
    shouldAttemptBoundedRefresh({
      refreshesUsed: 0,
      maxRefreshes: 1,
      errorCode: 'UNSUPPORTED_FORMAT',
      retryable: false,
      shouldInvalidateUrl: false,
    }),
    false
  );
});

test('scoreTitleArtistMatch rewards co-credited composers and penalizes covers/remixes/wrong artists', () => {
  const exactCoCredit = scoreTitleArtistMatch(
    'Dekha Tumko Jabse',
    'THE 9TEEN, Sandesh Shandilya',
    'Dekha Tumko Jabse',
    'Sandesh Shandilya, THE 9TEEN',
    112,
    113
  );
  const partialComposer = scoreTitleArtistMatch(
    'Dekha Tumko Jabse',
    'THE 9TEEN, Sandesh Shandilya',
    'Dekha Tumko Jabse',
    'Sandesh Shandilya',
    112,
    112
  );
  const coverMismatch = scoreTitleArtistMatch(
    'Dekha Tumko Jabse',
    'THE 9TEEN, Sandesh Shandilya',
    'Dekha Tumko Jabse (Lofi Cover)',
    'Random DJ',
    112,
    185
  );

  assert.ok(exactCoCredit >= 70, `Expected high score for exact co-credit, got ${exactCoCredit}`);
  assert.ok(partialComposer >= 55, `Expected solid score for matching composer, got ${partialComposer}`);
  assert.ok(coverMismatch < 20, `Expected cover/wrong-artist penalty, got ${coverMismatch}`);
});

test('AutoAdvanceCoordinator prevents duplicate queue advances across pre-end transition and ended event', () => {
  const coord = new AutoAdvanceCoordinator();
  coord.beginTrack('track-1', 1);
  assert.equal(coord.tryClaimAdvance('track-1', 1), true);
  assert.equal(coord.hasClaimed('track-1', 1), true);
  assert.equal(coord.tryClaimAdvance('track-1', 1), false);

  // Repeat-one or next generation resets cleanly
  coord.beginTrack('track-1', 2);
  assert.equal(coord.tryClaimAdvance('track-1', 2), true);
  coord.reset();
  assert.equal(coord.hasClaimed('track-1', 2), false);
});

test('computeTransitionPlan never cuts off gapless/off/seeking playback prematurely', () => {
  assert.equal(computeTransitionPlan('gapless', 5, 210, 209.9).shouldTrigger, false);
  assert.equal(computeTransitionPlan('off', 5, 210, 209.9).shouldTrigger, false);
  assert.equal(computeTransitionPlan('crossfade', 0, 210, 209.5).shouldTrigger, false);
  assert.equal(computeTransitionPlan('crossfade', 4, 210, 208.5, true).shouldTrigger, false);

  const activeFade = computeTransitionPlan('crossfade', 4, 210, 207.5, false);
  assert.equal(activeFade.shouldTrigger, true);
  assert.ok(activeFade.effectiveFadeSec >= 3.5);
});

test('peekNextQueueTrackId predicts shuffle bag order without mutating the bag', () => {
  const bag = ['t3', 't2', 't4'];
  const peeked = peekNextQueueTrackId({
    queue: ['t1', 't2', 't3', 't4'],
    currentTrackId: 't1',
    repeatMode: 'off',
    shuffle: true,
    shuffleRemainingIds: bag,
  });
  assert.equal(peeked, 't3');
  assert.deepEqual(bag, ['t3', 't2', 't4']);

  assert.equal(
    peekNextQueueTrackId({
      queue: ['t1', 't2'],
      currentTrackId: 't1',
      repeatMode: 'one',
      shuffle: true,
      shuffleRemainingIds: ['t2'],
    }),
    't1'
  );
});

test('dropImportLogic accepts WebM/AIFF/ALAC and isPathConfined handles Windows case-insensitivity', () => {
  for (const name of ['audio.webm', 'master.AIFF', 'tape.aif', 'lossless.alac']) {
    assert.equal(isSupportedAudioFilename(name), true, `Expected ${name} to be accepted`);
  }
  assert.equal(
    isPathConfined('D:\\Music\\Library', 'd:\\music\\library\\Album\\Song.flac', '\\'),
    true
  );
  assert.equal(
    isPathConfined('/home/ashu/Music', '/home/ashu/music/Song.flac', '/'),
    false
  );
});

test('TrackLikeController serializes rapid toggles and rolls back cleanly on save failure', async () => {
  const baseTrack: Track = {
    id: 'trk-like-1',
    title: 'Test Track',
    artist: 'Test Artist',
    album: 'Album',
    genre: 'Pop',
    year: 2024,
    durationSec: 180,
    filePath: '/tmp/test.mp3',
    format: 'MP3',
    sampleRate: 44100,
    bitrate: 320000,
    fileSize: 1024,
    artworkUrl: '',
    accentColor: '#e4e4e7',
    liked: false,
    playCount: 0,
    addedAt: '',
    lastPlayedAt: null,
    lyricsRaw: '',
    lyricsProvider: '',
    lyricsOffsetMs: 0,
    sourceType: 'local',
    missing: false,
    streamUrl: '',
    externalId: '',
    providerId: '',
  };

  const observed: boolean[] = [];
  let resolveFirst!: (t: Track) => void;
  let saveCalls = 0;
  const ctrl = new TrackLikeController(
    (t) =>
      new Promise<Track>((resolve) => {
        saveCalls += 1;
        if (saveCalls === 1) {
          resolveFirst = resolve;
        } else {
          resolve({ ...t });
        }
      }),
    (t) => observed.push(t.liked)
  );

  const p1 = ctrl.toggle(baseTrack);
  // Allow the queued microtask to start the in-flight save request before second toggle
  await Promise.resolve();
  const p2 = ctrl.toggle(baseTrack);
  resolveFirst({ ...baseTrack, liked: true });
  const finalTrack = await Promise.all([p1, p2]).then((r) => r[1]);
  assert.equal(finalTrack.liked, false);
  assert.equal(saveCalls, 2);
  assert.deepEqual(observed.slice(0, 2), [true, false]);

  const rollbackObserved: boolean[] = [];
  const failCtrl = new TrackLikeController(
    async () => {
      throw new Error('DB unavailable');
    },
    (t) => rollbackObserved.push(t.liked)
  );
  await assert.rejects(() => failCtrl.toggle(baseTrack));
  assert.deepEqual(rollbackObserved, [true, false]);
});

test('extractVibrantAccentFromPixels selects dominant vibrant accent and guarantees readable pill contrast', () => {
  // 4x1 strip: crushed shadow, blown highlight, and 2 vibrant crimson/rose pixels
  const rgba = new Uint8ClampedArray([
    8, 8, 8, 255,
    250, 250, 250, 255,
    225, 45, 95, 255,
    220, 40, 90, 255,
  ]);
  const hex = extractVibrantAccentFromPixels(rgba, '#e4e4e7');
  assert.match(hex, /^#[0-9a-f]{6}$/i);
  assert.notEqual(hex.toLowerCase(), '#e4e4e7');

  const pill = computePillColors(hex);
  assert.ok(pill.contrastRatio >= 4.5, `Expected WCAG AA >= 4.5 contrast, got ${pill.contrastRatio}`);
});

test('youtubeCookies filters expired Netscape entries and rejects completely expired exports', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sty-cookies-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new DatabaseSync(dbPath);
  runMigrations(db);

  const pastExp = Math.floor(Date.now() / 1000) - 3600;
  const futureExp = Math.floor(Date.now() / 1000) + 86400 * 30;
  const expiredOnly = [
    '# Netscape HTTP Cookie File',
    `.youtube.com\tTRUE\t/\tTRUE\t${pastExp}\tSAPISID\texpired_val`,
  ].join('\n');
  const expiredRes = saveYouTubeCookies(db, expiredOnly);
  assert.equal(expiredRes.ok, false);
  assert.match(expiredRes.error || '', /expired/i);

  const mixed = [
    '# Netscape HTTP Cookie File',
    `.youtube.com\tTRUE\t/\tTRUE\t${pastExp}\tOLD\tstale`,
    `.youtube.com\tTRUE\t/\tTRUE\t${futureExp}\tSAPISID\tvalid_sapisid`,
    `.youtube.com\tTRUE\t/\tTRUE\t${futureExp}\tSID\tvalid_sid`,
  ].join('\n');
  const saved = saveYouTubeCookies(db, mixed);
  assert.equal(saved.ok, true);
  assert.equal(saved.status.configured, true);
  assert.equal(saved.status.cookieCount, 2);
  assert.equal(saved.status.expiredCount, 1);
  assert.ok(saved.status.earliestExpiryIso);

  const cleared = clearYouTubeCookies(db);
  assert.equal(cleared.configured, false);
  assert.equal(getYouTubeCookiesStatus(db).configured, false);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('getListeningStats aggregates all 7-day history events without truncation', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sty-stats-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new DatabaseSync(dbPath);
  runMigrations(db);

  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO tracks (id, title, artist, album, genre, duration_sec, file_path, format, sample_rate, bitrate, file_size, added_at, source_type)
     VALUES ('t-stats-1', 'Stats Song', 'Stats Artist', 'Album', 'Pop', 180, 'online://t-stats-1', 'AAC', 44100, 128000, 0, ?, 'online')`
  ).run(nowIso);

  for (let i = 0; i < 65; i++) {
    db.prepare(
      'INSERT INTO listening_history (track_id, played_at, listened_sec, completed) VALUES (?, ?, ?, ?)'
    ).run('t-stats-1', nowIso, 60, 1);
  }

  const stats = getListeningStats(db);
  assert.equal(stats.totalPlays, 65);
  assert.equal(stats.totalListenedSec, 65 * 60);
  const totalDailyPlays = (stats.dailyActivity || []).reduce((acc, d) => acc + d.plays, 0);
  assert.equal(totalDailyPlays, 65);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Floating Pill multi-monitor clamp, anchored right-edge resize, and explicit docking math', () => {
  const monitors = [
    { x: 0, y: 0, width: 1920, height: 1040 },
    { x: 1920, y: 0, width: 2560, height: 1400 },
  ];

  // Pill whose center is on secondary monitor stays on secondary monitor
  const onSecond = clampPillPosition({ x: 2050, y: 120 }, { width: 430, height: 132 }, monitors);
  assert.ok(onSecond.x >= 1920);
  assert.equal(onSecond.dockSide, 'left');

  // Collapsing right-docked 440px bubble to 76px avatar keeps right edge anchored
  const collapsedRight = computeAnchoredResizeBounds({
    currentX: 1920 - 440 - 16,
    currentY: 800,
    currentWidth: 440,
    currentHeight: 138,
    nextWidth: 76,
    nextHeight: 76,
    workAreas: monitors,
    margin: 12,
  });
  assert.equal(collapsedRight.x + collapsedRight.width, 1920 - 16);
  assert.equal(collapsedRight.dockSide, 'right');

  // Explicit left/right docking snaps to active monitor edge
  const dockedLeft = dockPillToExplicitEdge({
    currentX: 3900,
    currentY: 500,
    pillSize: { width: 400, height: 130 },
    side: 'left',
    workAreas: monitors,
    margin: 16,
  });
  assert.equal(dockedLeft.x, 1920 + 16);
  assert.equal(dockedLeft.dockSide, 'left');
});

test('libraryGrouping normalizes albums/co-artists and never outputs 0.0 kHz or 0 kbps', () => {
  assert.deepEqual(extractArtistTokens('Pritam, Arijit Singh feat. Shilpa Rao'), [
    'Pritam',
    'Arijit Singh',
    'Shilpa Rao',
  ]);
  const base: Track = {
    id: 'g-1',
    title: 'Song One',
    artist: 'THE 9TEEN, Sandesh Shandilya',
    album: 'Single',
    genre: 'Pop',
    year: 2024,
    durationSec: 112,
    filePath: 'online://g-1',
    format: 'AAC',
    sampleRate: 0,
    bitrate: 0,
    fileSize: 0,
    artworkUrl: '',
    accentColor: '#e4e4e7',
    liked: false,
    playCount: 0,
    addedAt: '',
    lastPlayedAt: null,
    lyricsRaw: '',
    lyricsProvider: '',
    lyricsOffsetMs: 0,
    sourceType: 'online',
    missing: false,
    streamUrl: '',
    externalId: '',
    providerId: 'ytmusic',
  };
  const tracks: Track[] = [
    base,
    { ...base, id: 'g-2', title: 'Song Two', artist: 'sandesh shandilya', album: 'single ', sampleRate: 44100, bitrate: 320000, format: 'MP3' },
  ];
  const albums = groupTracksByAlbum(tracks);
  assert.equal(albums.length, 1);
  assert.equal(albums[0].count, 2);

  const artists = groupTracksByArtist(tracks);
  const sandesh = artists.find((a) => a.key === 'sandesh shandilya');
  assert.ok(sandesh);
  assert.equal(sandesh.count, 2);

  assert.equal(formatTrackTechSummary(base), 'AAC');
  assert.equal(formatTrackTechSummary(tracks[1]), 'MP3 · 44.1 kHz · 320 kbps');
});
