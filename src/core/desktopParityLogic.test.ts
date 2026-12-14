import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampFloatingPosition,
  computeTransitionPlan,
  parseExternalPlaylistText,
  parseYouTubePlaylistId,
  romanizeLyricLine,
} from './desktopParityLogic';

test('parseYouTubePlaylistId extracts playlist IDs from standard, music, and watch URLs', () => {
  assert.equal(
    parseYouTubePlaylistId('https://www.youtube.com/playlist?list=PL1234567890abcdef'),
    'PL1234567890abcdef'
  );
  assert.equal(
    parseYouTubePlaylistId('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDCLAK5uy_n12345'),
    'RDCLAK5uy_n12345'
  );
  assert.equal(parseYouTubePlaylistId('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'), null);
});

test('clampFloatingPosition keeps floating windows inside viewport margins', () => {
  const clampedLow = clampFloatingPosition(-120, -40, 320, 160, 1280, 720);
  assert.deepEqual(clampedLow, { x: 12, y: 12 });

  const clampedHigh = clampFloatingPosition(1500, 900, 320, 160, 1280, 720);
  assert.deepEqual(clampedHigh, { x: 948, y: 548 });
});

test('computeTransitionPlan triggers pre-end transitions for crossfade, automix, and gapless', () => {
  const cross = computeTransitionPlan('crossfade', 6, 180, 174.5);
  assert.equal(cross.shouldTrigger, true);
  assert.equal(cross.effectiveFadeSec, 6);

  const notYet = computeTransitionPlan('crossfade', 6, 180, 120);
  assert.equal(notYet.shouldTrigger, false);

  const automix = computeTransitionPlan('automix', 5, 180, 175.2);
  assert.equal(automix.shouldTrigger, true);
  assert.equal(automix.effectiveFadeSec, 5);

  const crossmix = computeTransitionPlan('crossmix', 6, 180, 174.5);
  assert.equal(crossmix.shouldTrigger, true);
  assert.equal(crossmix.effectiveFadeSec, 6);

  const autoCrossfade = computeTransitionPlan('auto-crossfade', 4, 180, 176.2);
  assert.equal(autoCrossfade.shouldTrigger, true);
  assert.equal(autoCrossfade.effectiveFadeSec, 4);

  const manualCrossfade = computeTransitionPlan('manual-crossfade', 8, 180, 172.5);
  assert.equal(manualCrossfade.shouldTrigger, true);
  assert.equal(manualCrossfade.effectiveFadeSec, 8);

  const gapless = computeTransitionPlan('gapless', 0, 180, 179.9);
  assert.equal(gapless.shouldTrigger, false);
  assert.equal(gapless.effectiveFadeSec, 0);

  const zeroFade = computeTransitionPlan('crossfade', 0, 180, 179.5);
  assert.equal(zeroFade.shouldTrigger, false);
  assert.equal(zeroFade.effectiveFadeSec, 0);

  const seekingNearEnd = computeTransitionPlan('crossfade', 6, 180, 177.0, true);
  assert.equal(seekingNearEnd.shouldTrigger, false);

  const off = computeTransitionPlan('off', 8, 180, 179.9);
  assert.equal(off.shouldTrigger, false);
  assert.equal(off.effectiveFadeSec, 0);
});

test('parseExternalPlaylistText imports M3U8, CSV, and JSON entries without dropping tracks', () => {
  const m3u = `#EXTM3U
#EXTINF:200,The Weeknd - Blinding Lights
/music/blinding.mp3
#EXTINF:215,Daft Punk - Instant Crush
/music/instant-crush.flac`;
  const m3uEntries = parseExternalPlaylistText(m3u);
  assert.equal(m3uEntries.length, 2);
  assert.equal(m3uEntries[0].artist, 'The Weeknd');
  assert.equal(m3uEntries[0].title, 'Blinding Lights');

  const csv = `Title,Artist,Album,Duration
"Midnight City","M83","Hurry Up, We're Dreaming",243
"Nightcall","Kavinsky","OutRun",258`;
  const csvEntries = parseExternalPlaylistText(csv);
  assert.equal(csvEntries.length, 2);
  assert.equal(csvEntries[0].title, 'Midnight City');
  assert.equal(csvEntries[0].artist, 'M83');
  assert.equal(csvEntries[0].album, "Hurry Up, We're Dreaming");
  assert.equal(csvEntries[1].title, 'Nightcall');

  const json = JSON.stringify([
    { title: 'Starboy', artist: 'The Weeknd' },
    { name: 'Resonance', artist: 'HOME' },
  ]);
  const jsonEntries = parseExternalPlaylistText(json);
  assert.equal(jsonEntries.length, 2);
  assert.equal(jsonEntries[1].title, 'Resonance');
});

test('romanizeLyricLine transliterates Hangul, Kana, and Cyrillic while returning null for pure Latin', () => {
  assert.equal(romanizeLyricLine('Hello world'), null);
  const ko = romanizeLyricLine('사랑해');
  assert.ok(ko && /^[a-z\s]+$/i.test(ko));
  const ja = romanizeLyricLine('さよなら');
  assert.equal(ja, 'sayonara');
  const ru = romanizeLyricLine('привет');
  assert.equal(ru, 'privet');
});
