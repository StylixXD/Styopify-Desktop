import test from 'node:test';
import assert from 'node:assert/strict';
import { describeTrackAudio } from './trackMeta';
import type { Track } from './types';

function makeTrack(patch: Partial<Track>): Track {
  return {
    id: 't1',
    title: 'Test',
    artist: 'Artist',
    album: 'Album',
    genre: '',
    year: null,
    durationSec: 200,
    filePath: '',
    format: '',
    sampleRate: 0,
    bitrate: 0,
    fileSize: 0,
    artworkUrl: '',
    accentColor: '#e4e4e7',
    liked: false,
    playCount: 0,
    addedAt: '2026-01-01T00:00:00.000Z',
    lastPlayedAt: null,
    lyricsRaw: '',
    lyricsProvider: '',
    lyricsOffsetMs: 0,
    sourceType: 'local',
    missing: false,
    ...patch,
  };
}

test('describeTrackAudio reports real local codec, rate and bitrate', () => {
  const label = describeTrackAudio(
    makeTrack({ sourceType: 'local', format: 'flac', sampleRate: 48000, bitrate: 921000 })
  );
  assert.equal(label, 'FLAC · 48 kHz · 921 kbps');
});

test('describeTrackAudio hides generic online labels instead of inventing metadata', () => {
  assert.equal(describeTrackAudio(makeTrack({ sourceType: 'online', format: 'stream' })), null);
  assert.equal(describeTrackAudio(makeTrack({ sourceType: 'online', format: 'unknown' })), null);
  assert.equal(describeTrackAudio(makeTrack({ sourceType: 'online' })), null);
});

test('describeTrackAudio keeps honest provider-stated online quality only', () => {
  assert.equal(
    describeTrackAudio(makeTrack({ sourceType: 'online', format: '320 kbps AAC' })),
    '320 kbps AAC'
  );
  assert.equal(describeTrackAudio(makeTrack({ sourceType: 'online', format: 'AAC' })), 'AAC');
});
