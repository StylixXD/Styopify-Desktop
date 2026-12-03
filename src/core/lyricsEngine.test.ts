import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAnyLyricsToCanonical,
  parseLrcToCanonical,
  parseQrcToCanonical,
  parseTtmlToCanonical,
  rankLyricsCandidates,
  serializeCanonicalToEnhancedLrc,
} from './lyricsEngine';

test('parseTtmlToCanonical preserves word/syllable timing, duet speakers, and background vocals', () => {
  const ttml = `<?xml version="1.0" encoding="UTF-8"?>
  <tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xml:lang="en">
    <body>
      <div itunes:songPart="Chorus">
        <p begin="00:10.000" end="00:13.500" ttm:agent="v1">
          <span begin="00:10.000" end="00:10.600">When </span>
          <span begin="00:10.600" end="00:11.200">I </span>
          <span begin="00:11.200" end="00:12.000">see </span>
          <span begin="00:12.000" end="00:13.200">your face</span>
          <span ttm:role="x-bg"><span begin="00:12.400" end="00:13.400">(yeah)</span></span>
        </p>
        <p begin="00:14.000" end="00:16.500" ttm:agent="v2">
          <span begin="00:14.000" end="00:14.800">There's </span>
          <span begin="00:14.800" end="00:16.400">not a thing</span>
        </p>
      </div>
    </body>
  </tt>`;

  const doc = parseTtmlToCanonical(ttml);
  assert.equal(doc.format, 'ttml');
  assert.ok(doc.timing === 'word' || doc.timing === 'syllable');
  assert.equal(doc.hasDuet, true);
  assert.equal(doc.hasBackgroundVocals, true);
  assert.equal(doc.lines.length, 3);
  assert.equal(doc.lines[0].speaker, 'v1');
  assert.equal(doc.lines[1].isBackground, true);
  assert.equal(doc.lines[2].speaker, 'v2');
  assert.ok((doc.lines[0].words?.length || 0) >= 4);

  const serialized = serializeCanonicalToEnhancedLrc(doc);
  assert.match(serialized, /\[00:10\.00\]/);
  assert.match(serialized, /<00:10\.60>/);
});

test('parseLrcToCanonical parses standard LRC and Enhanced LRC with word timestamps', () => {
  const elrc = `[00:05.00]<00:05.00>Hello <00:05.50>world\n[00:08.00]<00:08.00>Second <00:08.80>line`;
  const doc = parseLrcToCanonical(elrc);
  assert.equal(doc.timing, 'word');
  assert.equal(doc.lines.length, 2);
  assert.equal(doc.lines[0].words?.length, 2);
  assert.equal(doc.lines[0].words?.[1].text.trim(), 'world');
  assert.equal(doc.lines[0].words?.[1].startSec, 5.5);

  const std = parseAnyLyricsToCanonical('[00:01.00]Line one\n[00:04.50]Line two');
  assert.equal(std.timing, 'line');
  assert.equal(std.lines.length, 2);
  assert.equal(std.lines[1].timeSec, 4.5);
});

test('parseQrcToCanonical converts QQ Music millisecond word brackets cleanly', () => {
  const qrc = `[1000,3000]Hello(1000,500) world(1500,800)\n[4500,2500]Next(4500,600) line(5100,900)`;
  const doc = parseQrcToCanonical(qrc);
  assert.equal(doc.format, 'qrc');
  assert.ok(doc.timing === 'word' || doc.timing === 'syllable');
  assert.equal(doc.lines.length, 2);
  assert.equal(doc.lines[0].timeSec, 1);
  assert.equal(doc.lines[0].words?.[1].startSec, 1.5);
});

test('rankLyricsCandidates: identity-first ranking prevents wrong word-synced track from beating exact line-synced track', () => {
  const ranked = rankLyricsCandidates(
    {
      title: 'Just The Way You Are',
      artist: 'Bruno Mars',
      durationSec: 220,
      preferWordSync: true,
    },
    [
      {
        provider: 'YouLyPlus',
        providerIndex: 0,
        format: 'elrc',
        matchedTitle: 'Just The Way You Are',
        matchedArtist: 'Billy Joel',
        matchedDurationSec: 290,
        rawContent:
          '[00:10.00]<00:10.00>Dont <00:10.50>go <00:11.00>changing\n[00:15.00]<00:15.00>To <00:15.50>try <00:16.00>and <00:16.50>please <00:17.00>me',
      },
      {
        provider: 'LRCLIB',
        providerIndex: 4,
        format: 'lrc',
        matchedTitle: 'Just the Way You Are',
        matchedArtist: 'Bruno Mars',
        matchedDurationSec: 221,
        rawContent:
          '[00:08.00]Oh her eyes her eyes\n[00:11.50]Make the stars look like theyre not shinin\n[00:15.00]Her hair her hair\n[00:18.50]Falls perfectly without her tryin',
      },
    ]
  );

  assert.ok(ranked.length >= 1);
  assert.equal(ranked[0].candidate.provider, 'LRCLIB');
  assert.equal(ranked[0].candidate.matchedArtist, 'Bruno Mars');
});

test('rankLyricsCandidates prefers word-synced over line-synced when recording identity matches equally', () => {
  const ranked = rankLyricsCandidates(
    {
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      durationSec: 200,
      preferWordSync: true,
    },
    [
      {
        provider: 'LRCLIB',
        providerIndex: 2,
        format: 'lrc',
        matchedTitle: 'Blinding Lights',
        matchedArtist: 'The Weeknd',
        matchedDurationSec: 200,
        rawContent: '[00:10.00]Yeah I been tryna call\n[00:14.00]I been on my own for long enough\n[00:18.00]Maybe you can show me how to love',
      },
      {
        provider: 'Unison',
        providerIndex: 1,
        format: 'elrc',
        matchedTitle: 'Blinding Lights',
        matchedArtist: 'The Weeknd',
        matchedDurationSec: 200,
        attribution: 'Unison · synced by contributor',
        rawContent:
          '[00:10.00]<00:10.00>Yeah <00:10.50>I <00:11.00>been <00:11.50>tryna <00:12.00>call\n[00:14.00]<00:14.00>I <00:14.50>been <00:15.00>on <00:15.50>my <00:16.00>own\n[00:18.00]<00:18.00>Maybe <00:18.80>you <00:19.20>can <00:19.60>show',
      },
    ]
  );

  assert.equal(ranked[0].candidate.provider, 'Unison');
  assert.equal(ranked[0].candidate.attribution, 'Unison · synced by contributor');
});
