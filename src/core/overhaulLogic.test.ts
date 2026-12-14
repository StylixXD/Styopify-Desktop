import test from 'node:test';
import assert from 'node:assert/strict';
import { getContrastInk, hexToRgba, STYOPIFY_PLAYER_STYLES } from './colorLogic';
import { escapeHtmlScriptJson, isSameOriginRequest, stripSecretsDeep } from './securityLogic';
import { cleanOnlineTrackForDisplay, mergeUnifiedOnlineResults, sanitizeDisplayLabel } from './unifiedSearchLogic';
import type { OnlineTrackItem } from './types';

test('getContrastInk returns dark obsidian ink on light accents and white on dark accents', () => {
  assert.equal(getContrastInk('#e4e4e7'), '#09090b');
  assert.equal(getContrastInk('#ffffff'), '#09090b');
  assert.equal(getContrastInk('#7dd3fc'), '#09090b');
  assert.equal(getContrastInk('#18181b'), '#ffffff');
  assert.equal(getContrastInk('#4f46e5'), '#ffffff');
  assert.equal(getContrastInk('#000000'), '#ffffff');
});

test('hexToRgba formats valid hex strings and safely falls back on invalid input', () => {
  assert.equal(hexToRgba('#e4e4e7', 0.5), 'rgba(228, 228, 231, 0.5)');
  assert.equal(hexToRgba('invalid', 0.25), 'rgba(228, 228, 231, 0.25)');
});

test('STYOPIFY_PLAYER_STYLES exposes every Now Playing deck including the Styopify Wave deck', () => {
  assert.equal(STYOPIFY_PLAYER_STYLES.length, 10);
  const ids = new Set(STYOPIFY_PLAYER_STYLES.map((s) => s.id));
  for (const required of [
    'flagship',
    'classic',
    'turntable',
    'ipod',
    'poster',
    'timeline',
    'lyrics',
    'bedside',
    'video',
    'wave',
  ] as const) {
    assert.ok(ids.has(required), `Missing player style: ${required}`);
  }
});

test('escapeHtmlScriptJson prevents </script> breakout XSS and line separator injection', () => {
  const payload = { msg: '</script><script>alert(1)</script>&\u2028\u2029' };
  const escaped = escapeHtmlScriptJson(payload);
  assert.equal(escaped.includes('</script>'), false);
  assert.equal(escaped.includes('<'), false);
  assert.equal(escaped.includes('>'), false);
  assert.equal(escaped.includes('&'), false);
  assert.ok(escaped.includes('\\u003c/script\\u003e'));
  assert.deepEqual(JSON.parse(escaped), payload);
});

test('isSameOriginRequest allows matching host and loopback aliases while rejecting cross-site origins', () => {
  assert.equal(isSameOriginRequest(undefined, 'localhost:3000'), true);
  assert.equal(isSameOriginRequest('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(isSameOriginRequest('http://127.0.0.1:3000', 'localhost:3000'), true);
  assert.equal(isSameOriginRequest('tauri://localhost', '127.0.0.1:3000'), false);
  assert.equal(isSameOriginRequest('https://evil.example', 'localhost:3000'), false);
  assert.equal(isSameOriginRequest('http://127.0.0.1:8080', 'localhost:3000'), false);
});

test('stripSecretsDeep removes nested credential and cookie keys', () => {
  const cleaned = stripSecretsDeep({
    theme: 'dark',
    youtubeCookies: 'SAPISID=secret',
    nested: { apiKey: '123', accessToken: 'abc', safeField: 'ok' },
  }) as Record<string, unknown>;
  assert.equal(cleaned.theme, 'dark');
  assert.equal('youtubeCookies' in cleaned, false);
  assert.deepEqual(cleaned.nested, { safeField: 'ok' });
});

test('sanitizeDisplayLabel and mergeUnifiedOnlineResults strip provider names and deduplicate hits', () => {
  assert.equal(sanitizeDisplayLabel('YouTube Music · 256kbps', 'High Quality'), '256kbps');
  assert.equal(sanitizeDisplayLabel('JioSaavn (320kbps)', 'High Quality'), '(320kbps)');
  assert.equal(sanitizeDisplayLabel('JioSaavn (Saavn HQ)', 'High Quality'), 'High Quality');
  assert.equal(sanitizeDisplayLabel('LRCLIB Synced', 'Synced'), 'Synced');

  const hitA: OnlineTrackItem = {
    id: 'a1',
    provider: 'ytmusic',
    kind: 'song',
    title: 'Midnight City',
    artist: 'M83',
    album: 'YouTube Music',
    durationSec: 243,
    artworkUrl: '',
    streamable: true,
    qualityLabel: 'YouTube Music Opus',
  };
  const hitB: OnlineTrackItem = {
    id: 'b1',
    provider: 'jiosaavn',
    kind: 'song',
    title: 'Midnight City (Remaster)',
    artist: 'M83',
    album: "Hurry Up, We're Dreaming",
    durationSec: 243,
    artworkUrl: 'https://c.saavncdn.com/cover.jpg',
    videoId: 'dX3k_QDnzHE',
    streamable: true,
    qualityLabel: 'JioSaavn 320kbps',
  };

  const merged = mergeUnifiedOnlineResults([[hitA], [hitB]]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'b1');
  assert.equal(merged[0].qualityLabel, '320kbps');
  assert.equal(cleanOnlineTrackForDisplay(hitA).album, '');
});

test('dropImportLogic filters supported audio files cleanly across mixed folder drops', async () => {
  const { isSupportedAudioFilename, filterSupportedAudioFiles } = await import('./dropImportLogic');
  assert.equal(isSupportedAudioFilename('01 - Track.FLAC'), true);
  assert.equal(isSupportedAudioFilename('mix.mp3'), true);
  assert.equal(isSupportedAudioFilename('cover.jpg'), false);
  assert.equal(isSupportedAudioFilename('README.txt'), false);

  const res = filterSupportedAudioFiles([
    { name: 'song1.flac' },
    { name: 'song2.m4a' },
    { name: 'cover.png' },
    { name: 'notes.pdf' },
  ]);
  assert.equal(res.supported.length, 2);
  assert.equal(res.unsupportedCount, 2);
});

test('lyricsRanking cleans noisy song titles and ranks word-synced lyrics highest', async () => {
  const { cleanTrackTitleForLyrics, scoreLyricsCandidate } = await import('./lyricsRanking');
  assert.equal(
    cleanTrackTitleForLyrics("Blinding Lights (Official Audio) [Remastered 2021]"),
    'Blinding Lights'
  );
  assert.equal(
    cleanTrackTitleForLyrics("Ian Pooley ''Chord Memory'' (Radio Edit)"),
    'Ian Pooley Chord Memory'
  );

  const wordSynced = scoreLyricsCandidate({
    provider: 'Better Lyrics',
    synced: true,
    wordSynced: true,
    lyricsRaw: Array.from({ length: 16 }, (_, i) => `[00:${String(i).padStart(2, '0')}.00]<00:${String(i).padStart(2, '0')}.00>Word`).join('\n'),
    providerIndex: 1,
  });
  const lineSynced = scoreLyricsCandidate({
    provider: 'LRCLIB',
    synced: true,
    wordSynced: false,
    lyricsRaw: Array.from({ length: 16 }, (_, i) => `[00:${String(i).padStart(2, '0')}.00]Line ${i}`).join('\n'),
    providerIndex: 0,
  });
  const plainText = scoreLyricsCandidate({
    provider: 'YouTube Lyrics',
    synced: false,
    wordSynced: false,
    lyricsRaw: Array.from({ length: 16 }, (_, i) => `Plain line ${i}`).join('\n'),
    providerIndex: 0,
  });

  assert.ok(wordSynced > lineSynced, 'Word-synced lyrics should outrank line-synced LRC');
  assert.ok(lineSynced > plainText, 'Line-synced LRC should outrank plain text lyrics');
});

test('parseTtmlToLrc keeps adjacent syllable spans joined and preserves spaces between separate words', async () => {
  const { parseTtmlToLrc } = await import('./providerParsers');
  const { parseLrcLyrics } = await import('./lrcParser');

  const ttml = `
    <tt><body><div>
      <p begin="00:27.20" end="00:30.10">
        <span begin="00:27.20">I've</span> <span begin="00:27.50">been</span> <span begin="00:29.10">long</span> <span begin="00:29.40">e</span><span begin="00:29.60">nough</span>
      </p>
      <p begin="00:30.50" end="00:32.00">
        <span begin="00:30.50">May</span><span begin="00:30.70">be</span> <span begin="00:31.00">with</span><span begin="00:31.20">drawals</span>
      </p>
    </div></body></tt>
  `;

  const converted = parseTtmlToLrc(ttml);
  assert.equal(converted.wordSynced, true);

  const parsed = parseLrcLyrics(converted.lrc);
  assert.equal(parsed.mode, 'word-synced');
  assert.equal(parsed.lines.length, 2);
  assert.equal(parsed.lines[0].text, "I've been long enough");
  assert.equal(parsed.lines[0].words.map((w) => w.text).join(''), "I've been long enough");
  assert.equal(parsed.lines[1].text, 'Maybe withdrawals');
  assert.equal(parsed.lines[1].words.map((w) => w.text).join(''), 'Maybe withdrawals');
});
