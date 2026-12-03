import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSmartShuffleOrder,
  buildStandardShuffleOrder,
  drawNextFromShuffleBag,
  inferTrackMoodCluster,
  type PersistentShuffleBag,
} from './smartShuffle';
import type { ListeningEvent, Track } from './types';

function makeTrack(id: string, artist: string, album: string, overrides: Partial<Track> = {}): Track {
  return {
    id,
    title: `Track ${id}`,
    artist,
    album,
    genre: 'Pop',
    year: 2024,
    durationSec: 200,
    filePath: `${id}.mp3`,
    format: 'MP3',
    sampleRate: 44100,
    bitrate: 320000,
    fileSize: 5000000,
    artworkUrl: '',
    accentColor: '#e4e4e7',
    liked: false,
    playCount: 0,
    addedAt: '2026-01-01T00:00:00Z',
    lastPlayedAt: null,
    lyricsRaw: '',
    lyricsProvider: 'Local LRC',
    lyricsOffsetMs: 0,
    sourceType: 'local',
    missing: false,
    ...overrides,
  };
}

test('buildStandardShuffleOrder pins current track first, preserves Play Next order, and contains no duplicates', () => {
  const ids = ['t1', 't2', 't3', 't4', 't5', 't6'];
  const order = buildStandardShuffleOrder(ids, 't1', ['t5', 't6'], 42);
  assert.equal(order[0], 't1');
  assert.equal(order[1], 't5');
  assert.equal(order[2], 't6');
  assert.equal(order.length, 6);
  assert.equal(new Set(order).size, 6);
});

test('buildSmartShuffleOrder avoids back-to-back same artist when diverse artists exist', () => {
  const tracks = [
    makeTrack('a1', 'Artist A', 'Album 1'),
    makeTrack('a2', 'Artist A', 'Album 1'),
    makeTrack('a3', 'Artist A', 'Album 1'),
    makeTrack('b1', 'Artist B', 'Album 2'),
    makeTrack('c1', 'Artist C', 'Album 3'),
    makeTrack('d1', 'Artist D', 'Album 4'),
  ];
  const map = new Map(tracks.map((t) => [t.id, t]));
  const order = buildSmartShuffleOrder(
    tracks.map((t) => t.id),
    map,
    'a1',
    {
      mode: 'smart',
      strength: 0.9,
      artistDiversity: true,
      albumDiversity: true,
      avoidRecent: true,
      preferUnplayed: false,
      seed: 123,
    }
  );

  assert.equal(order[0], 'a1');
  assert.equal(new Set(order).size, tracks.length);
  const secondArtist = map.get(order[1])?.artist;
  assert.notEqual(secondArtist, 'Artist A');
});

test('buildSmartShuffleOrder prioritizes long-unplayed, highly-rated, mood-consistent tracks over recently skipped ones', () => {
  const now = Date.now();
  const twentyDaysAgo = new Date(now - 20 * 24 * 3600 * 1000).toISOString();
  const tenMinsAgo = new Date(now - 10 * 60 * 1000).toISOString();

  const tracks = [
    makeTrack('cur', 'Nujabes', 'Modal Soul', { genre: 'Lo-Fi Chill' }),
    makeTrack('gem', 'J Dilla', 'Donuts', {
      genre: 'Chill Ambient',
      liked: true,
      lastPlayedAt: twentyDaysAgo,
      playCount: 4,
    }),
    makeTrack('recentHeavy', 'Slipknot', 'Iowa', {
      genre: 'Heavy Metal',
      liked: false,
      lastPlayedAt: tenMinsAgo,
      playCount: 15,
    }),
    makeTrack('skipped', 'Other Artist', 'Other Album', {
      genre: 'Metal',
      liked: false,
      lastPlayedAt: tenMinsAgo,
      playCount: 8,
    }),
  ];
  const history: ListeningEvent[] = [
    { id: 1, trackId: 'gem', playedAt: twentyDaysAgo, listenedSec: 198, completed: true },
    { id: 2, trackId: 'skipped', playedAt: tenMinsAgo, listenedSec: 9, completed: false },
    { id: 3, trackId: 'skipped', playedAt: tenMinsAgo, listenedSec: 12, completed: false },
  ];
  const map = new Map(tracks.map((t) => [t.id, t]));

  assert.equal(inferTrackMoodCluster(tracks[0]), 'chill');
  assert.equal(inferTrackMoodCluster(tracks[1]), 'chill');
  assert.equal(inferTrackMoodCluster(tracks[2]), 'heavy');

  const order = buildSmartShuffleOrder(
    tracks.map((t) => t.id),
    map,
    'cur',
    {
      mode: 'smart',
      strength: 0.95,
      artistDiversity: true,
      albumDiversity: true,
      avoidRecent: true,
      preferUnplayed: false,
      moodConsistency: true,
      listeningHistory: history,
      skippedTrackIds: ['skipped'],
      seed: 17,
    }
  );

  assert.equal(order[0], 'cur');
  assert.equal(order[1], 'gem');
  assert.equal(order.length, 4);
  assert.equal(new Set(order).size, 4);
});

test('drawNextFromShuffleBag exhausts every track once before refilling (no early repeats)', () => {
  const tracks = [
    makeTrack('t1', 'A', 'Al1'),
    makeTrack('t2', 'B', 'Al2'),
    makeTrack('t3', 'C', 'Al3'),
    makeTrack('t4', 'D', 'Al4'),
  ];
  const map = new Map(tracks.map((t) => [t.id, t]));
  const queueIds = tracks.map((t) => t.id);

  let bag: PersistentShuffleBag = { mode: 'smart', remainingIds: [], playedIds: ['t1'] };
  const drawnFirstPass: string[] = ['t1'];
  let current = 't1';

  for (let i = 0; i < 3; i++) {
    const step = drawNextFromShuffleBag(queueIds, bag, map, current, {
      mode: 'smart',
      strength: 0.7,
      artistDiversity: true,
      albumDiversity: true,
      avoidRecent: true,
      preferUnplayed: false,
      seed: 7 + i,
    });
    assert.ok(step.nextTrackId);
    assert.equal(step.bagRefilled, false);
    drawnFirstPass.push(step.nextTrackId);
    bag = step.updatedBag;
    current = step.nextTrackId;
  }

  assert.equal(new Set(drawnFirstPass).size, 4);

  const refillStep = drawNextFromShuffleBag(queueIds, bag, map, current, {
    mode: 'smart',
    strength: 0.7,
    artistDiversity: true,
    albumDiversity: true,
    avoidRecent: true,
    preferUnplayed: false,
    seed: 99,
  });
  assert.equal(refillStep.bagRefilled, true);
  assert.ok(refillStep.nextTrackId);
  assert.notEqual(refillStep.nextTrackId, current);
});
