import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectRtlText,
  parseLrcLyrics,
  getActiveLyricPosition,
  exportLyricsToLrc,
} from './lrcParser';

test('parses enhanced word-by-word LRC and resolves active word and offset', () => {
  const raw = `[ti:Midnight Solstice]
[ar:Kuroi Wave]
[00:02.00]<00:02.00>Quiet <00:02.60>waves <00:03.20>beneath <00:04.00>the <00:04.40>glass
[00:06.50]<00:06.50>Amber <00:07.10>horizon <00:08.00>holding <00:08.80>still`;

  const parsed = parseLrcLyrics(raw);
  assert.equal(parsed.mode, 'word-synced');
  assert.equal(parsed.isRtl, false);
  assert.equal(parsed.lines.length, 2);
  assert.equal(parsed.lines[0].words.length, 5);

  const posEarly = getActiveLyricPosition(parsed, 1.0, 0);
  assert.equal(posEarly.lineIndex, -1);

  const posMid = getActiveLyricPosition(parsed, 3.4, 0);
  assert.equal(posMid.lineIndex, 0);
  assert.equal(posMid.wordIndex, 2); // "beneath "

  // Positive offset shifts lyrics earlier (as if playback is further ahead)
  const posOffset = getActiveLyricPosition(parsed, 6.2, 500);
  assert.equal(posOffset.lineIndex, 1);
  assert.equal(posOffset.wordIndex, 0);

  const exported = exportLyricsToLrc(parsed, 'Midnight Solstice', 'Kuroi Wave');
  assert.ok(exported.includes('[ti:Midnight Solstice]'));
  assert.ok(exported.includes('<00:02.00>Quiet '));
});

test('detects Arabic RTL lyrics accurately', () => {
  const raw = `[00:01.00]<00:01.00>في <00:01.60>سكون <00:02.30>الليل <00:03.10>تغفو <00:03.90>الرمال
[00:05.50]<00:05.50>ويضيء <00:06.40>الأفق <00:07.20>بنور <00:08.00>هادئ`;

  assert.equal(detectRtlText('سراب الليل'), true);
  assert.equal(detectRtlText('Midnight Solstice'), false);

  const parsed = parseLrcLyrics(raw);
  assert.equal(parsed.mode, 'word-synced');
  assert.equal(parsed.isRtl, true);
  assert.equal(parsed.lines[0].isRtl, true);
});

test('falls back cleanly to unsynced mode for plain text lyrics', () => {
  const raw = `Soft reflections fade away
Beneath the quiet northern sky`;
  const parsed = parseLrcLyrics(raw);
  assert.equal(parsed.mode, 'unsynced');
  assert.equal(parsed.lines.length, 2);
  assert.equal(getActiveLyricPosition(parsed, 10, 0).lineIndex, -1);
});
