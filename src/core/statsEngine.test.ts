import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  computeStatsSummary,
  computeStreaks,
  computeYearCalendar,
  dayKey,
  indexPlayLog,
  localDay,
  splitArtists,
  type PlayLogPayload,
} from './statsEngine.ts';
import { ListeningSessionTracker } from './listeningSessionTracker.ts';

const H = 3600;
const DAY = 86400;
const now = new Date();
const todayNoon = Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime() / 1000);

function makeTestLog(
  plays: Array<{
    id: string;
    title: string;
    artist: string;
    album: string;
    genre: string;
    atSec: number;
    listenedSec: number;
    durationSec: number;
    status: 'started' | 'meaningful' | 'completed' | 'skipped';
    estimated: boolean;
    sessionId?: string;
  }>
): PlayLogPayload {
  const sorted = [...plays].sort((a, b) => a.atSec - b.atSec);
  const tracks: PlayLogPayload['tracks'] = [];
  const trackIdxMap = new Map<string, number>();
  const trackIdx: number[] = [];
  const atSec: number[] = [];
  const listenedSec: number[] = [];
  const durationSec: number[] = [];
  const status: PlayLogPayload['status'] = [];
  const estimated: boolean[] = [];
  const sessionId: string[] = [];

  for (const p of sorted) {
    let ti = trackIdxMap.get(p.id);
    if (ti === undefined) {
      ti = tracks.length;
      trackIdxMap.set(p.id, ti);
      tracks.push({
        id: p.id,
        title: p.title,
        artist: p.artist,
        album: p.album,
        genre: p.genre,
        artworkUrl: '',
        durationSec: p.durationSec,
      });
    }
    trackIdx.push(ti);
    atSec.push(p.atSec);
    listenedSec.push(p.listenedSec);
    durationSec.push(p.durationSec);
    status.push(p.status);
    estimated.push(p.estimated);
    sessionId.push(p.sessionId || '');
  }

  return { tracks, trackIdx, atSec, listenedSec, durationSec, status, estimated, sessionId };
}

test('splitArtists splits multi-artist collaborations cleanly without duplicates', () => {
  assert.deepEqual(splitArtists('Pritam & Arijit Singh'), ['Pritam', 'Arijit Singh']);
  assert.deepEqual(splitArtists('Daft Punk feat. Pharrell Williams, Nile Rodgers'), [
    'Daft Punk',
    'Pharrell Williams',
    'Nile Rodgers',
  ]);
  assert.deepEqual(splitArtists('Nujabes'), ['Nujabes']);
});

test('localDay aligns with local calendar date keys', () => {
  const d = localDay(todayNoon);
  const expectedDate = new Date(todayNoon * 1000);
  const expectedKey = `${expectedDate.getFullYear()}-${String(expectedDate.getMonth() + 1).padStart(2, '0')}-${String(
    expectedDate.getDate()
  ).padStart(2, '0')}`;
  assert.equal(dayKey(d), expectedKey);
});

test('computeStatsSummary separates measured vs estimated time, compares prior periods, and computes rankings', () => {
  const log = makeTestLog([
    // Prior 30d window
    {
      id: 't_old',
      title: 'Old Classic',
      artist: 'Veteran',
      album: 'Archive',
      genre: 'Jazz',
      atSec: todayNoon - 40 * DAY,
      listenedSec: 200,
      durationSec: 200,
      status: 'completed',
      estimated: false,
    },
    // Recent 7d window
    {
      id: 't1',
      title: 'Song A',
      artist: 'Artist One',
      album: 'Album Alpha',
      genre: 'Synthwave',
      atSec: todayNoon - 3 * DAY,
      listenedSec: 180,
      durationSec: 180,
      status: 'completed',
      estimated: false,
      sessionId: 's1',
    },
    {
      id: 't1',
      title: 'Song A',
      artist: 'Artist One',
      album: 'Album Alpha',
      genre: 'Synthwave',
      atSec: todayNoon - 3 * DAY + 185,
      listenedSec: 180,
      durationSec: 180,
      status: 'completed',
      estimated: false,
      sessionId: 's1',
    },
    {
      id: 't1',
      title: 'Song A',
      artist: 'Artist One',
      album: 'Album Alpha',
      genre: 'Synthwave',
      atSec: todayNoon - 3 * DAY + 370,
      listenedSec: 180,
      durationSec: 180,
      status: 'completed',
      estimated: false,
      sessionId: 's1',
    },
    {
      id: 't_est',
      title: 'Legacy Unmeasured',
      artist: 'Artist One & Guest',
      album: 'Album Alpha',
      genre: 'Synthwave',
      atSec: todayNoon - 1 * DAY,
      listenedSec: 0,
      durationSec: 0,
      status: 'started',
      estimated: true,
    },
    {
      id: 't_new',
      title: 'Fresh Cut',
      artist: 'Newcomer',
      album: 'Debut LP',
      genre: 'Indie',
      atSec: todayNoon,
      listenedSec: 120,
      durationSec: 240,
      status: 'meaningful',
      estimated: false,
      sessionId: 's2',
    },
  ]);

  const indexed = indexPlayLog(log, todayNoon + 2 * H);
  const week = computeStatsSummary(indexed, '7d');

  assert.equal(week.totals.plays, 5);
  assert.equal(week.totals.hasEstimated, true);
  assert.equal(week.totals.measuredSec, 180 * 3 + 120);
  assert.equal(week.totals.estimatedSec, 210);
  assert.equal(week.topTracks[0].name, 'Song A');
  assert.equal(week.topTracks[0].plays, 3);
  assert.equal(week.onRepeat?.title, 'Song A');
  assert.equal(week.onRepeat?.runCount, 3);
  assert.ok(week.topArtists.some((a) => a.name === 'Guest'));
  assert.ok(week.newArtists.some((a) => a.name === 'Newcomer'));
  assert.equal(week.timeline.unit, 'day');
  assert.equal(week.timeline.buckets.length, 7);

  const todayStats = computeStatsSummary(indexed, 'today');
  assert.equal(todayStats.timeline.unit, 'hour');
  assert.equal(todayStats.totals.plays, 1);

  const monthStats = computeStatsSummary(indexed, '30d');
  assert.equal(monthStats.prevTotals?.plays, 1);

  const allStats = computeStatsSummary(indexed, 'all');
  assert.equal(allStats.totals.plays, 6);
  assert.equal(allStats.prevTotals, null);

  const cal = computeYearCalendar(indexed, now.getFullYear());
  assert.ok(cal.weeks.length >= 52);
  assert.ok(cal.activeDays >= 3);
});

test('computeStreaks computes current and longest consecutive active day runs accurately', () => {
  const s = computeStreaks(new Set([10, 11, 12, 13, 20, 21, 22]), 22);
  assert.equal(s.currentDays, 3);
  assert.equal(s.longestDays, 4);
  assert.equal(s.activeToday, true);

  const broken = computeStreaks(new Set([19]), 22);
  assert.equal(broken.currentDays, 0);
  assert.equal(broken.activeToday, false);
});

test('ListeningSessionTracker accumulates monotonic elapsed seconds, ignores seek jumps, and flushes statuses', () => {
  const tracker = new ListeningSessionTracker();
  tracker.beginTrack('trk-1', 120, 0, 1000, { title: 'Demo Track' });

  // Normal ticks up to 4s trigger started record
  assert.equal(tracker.tick('trk-1', 2, 120, true, 3000), null);
  const startFlush = tracker.tick('trk-1', 4.5, 120, true, 5500);
  assert.ok(startFlush);
  assert.equal(startFlush?.status, 'started');
  assert.equal(startFlush?.listenedSec, 5);
  assert.equal(startFlush?.isNewRecord, true);

  // Seek jump (+50s) must NOT inflate listenedSec
  tracker.onSeek('trk-1', 55);
  assert.equal(tracker.tick('trk-1', 56, 120, true, 6500), null);
  const pauseFlush = tracker.onPause('trk-1', 56, 7000);
  assert.ok(pauseFlush);
  assert.equal(pauseFlush?.listenedSec, 6);

  // Fast skip on a short new track vs completion
  tracker.beginTrack('trk-2', 200, 0, 20000);
  tracker.tick('trk-2', 2.4, 200, true, 22400);
  tracker.tick('trk-2', 4.8, 200, true, 24800);
  const skipFlush = tracker.flush('skip', 25000);
  assert.ok(skipFlush);
  assert.equal(skipFlush?.status, 'skipped');
});
