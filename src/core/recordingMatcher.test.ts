import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRecordingVersion, rankRecordingCandidates } from './recordingMatcher';

test('classifyRecordingVersion distinguishes original studio tracks from alternate versions without false positives', () => {
  assert.equal(classifyRecordingVersion('Just The Way You Are', 'Bruno Mars'), 'studio');
  assert.equal(classifyRecordingVersion('Live Forever', 'Oasis', 'Live Forever'), 'studio');
  assert.equal(classifyRecordingVersion('Live Forever (Live at Maine Road)', 'Oasis', 'Live Forever'), 'live');
  assert.equal(classifyRecordingVersion('Blinding Lights (Slowed + Reverb)', 'Night Vibes'), 'slowed');
  assert.equal(classifyRecordingVersion('Blinding Lights (Sped Up)', 'TikTok Edits'), 'sped-up');
  assert.equal(classifyRecordingVersion('Blinding Lights (Nightcore)', 'NC'), 'nightcore');
  assert.equal(classifyRecordingVersion('Blinding Lights (Acoustic Cover)', 'Piano Covers'), 'cover');
  assert.equal(classifyRecordingVersion('Blinding Lights (Karaoke Version)', 'Sing King'), 'karaoke');
  assert.equal(classifyRecordingVersion('Blinding Lights (Club Remix)', 'DJ X'), 'remix');
  assert.equal(classifyRecordingVersion('Bohemian Rhapsody - Remastered 2011', 'Queen'), 'remaster');
});

test('rankRecordingCandidates prioritizes original studio track over slowed/remix/live/cover', () => {
  const result = rankRecordingCandidates(
    { title: 'Just The Way You Are', artist: 'Bruno Mars', durationSec: 220 },
    [
      {
        id: 'alt-1',
        provider: 'ytmusic',
        title: 'Just The Way You Are (Slowed + Reverb)',
        artist: 'Bruno Mars',
        durationSec: 255,
      },
      {
        id: 'alt-2',
        provider: 'ytmusic',
        title: 'Just The Way You Are (Live in Tokyo)',
        artist: 'Bruno Mars',
        durationSec: 260,
      },
      {
        id: 'wrong-artist',
        provider: 'ytmusic',
        title: 'Just The Way You Are',
        artist: 'Billy Joel',
        durationSec: 290,
      },
      {
        id: 'orig-studio',
        provider: 'ytmusic',
        title: 'Just The Way You Are',
        artist: 'Bruno Mars',
        album: 'Doo-Wops & Hooligans',
        durationSec: 220,
        officialSource: true,
      },
    ],
    { preferOriginalStudio: true, includeAlternateVersions: true }
  );

  assert.equal(result.bestMatch?.candidate.id, 'orig-studio');
  assert.equal(result.bestMatch?.versionKind, 'studio');
  assert.equal(result.bestMatch?.isStudioOriginal, true);
  assert.equal(result.bestMatch?.confidence, 'high');
});

test('rankRecordingCandidates respects explicit user request for acoustic/remix version', () => {
  const result = rankRecordingCandidates(
    { title: 'Take On Me (Acoustic)', artist: 'a-ha' },
    [
      { id: 'studio', provider: 'ytmusic', title: 'Take On Me', artist: 'a-ha', durationSec: 225 },
      {
        id: 'acoustic',
        provider: 'ytmusic',
        title: 'Take On Me (MTV Unplugged Acoustic)',
        artist: 'a-ha',
        durationSec: 260,
      },
    ],
    { preferOriginalStudio: true, includeAlternateVersions: true }
  );

  assert.equal(result.bestMatch?.candidate.id, 'acoustic');
});
