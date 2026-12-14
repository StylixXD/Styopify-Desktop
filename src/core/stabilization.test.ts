import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  classifyStreamOrDownloadError,
  createStructuredError,
  isStreamUrlExpired,
  parseStreamUrlExpiryMs,
  redactSensitiveUrl,
} from './errorHandling';
import {
  buildAutoRadioSearchQuery,
  extractVerifiedGenres,
  rankLocalAutoRadioCandidates,
  rankOnlineAutoRadioCandidates,
  shouldTriggerAutoRadio,
} from './autoRadio';
import {
  computeFloatingLyricsLineState,
  FloatingLyricsHoverController,
  shouldRenderInAppFloatingBubble,
} from './floatingLyricsState';
import { parseAnyLyricsToCanonical } from './lyricsEngine';
import {
  buildFfmpegCandidatePaths,
  detectFfmpegRuntime,
  selectDownloadStrategy,
  type FfmpegRuntimeInfo,
} from '../server/ffmpegRuntime';
import { STYOPIFY_DISCORD_LOGO_URL } from './discordAppConfig';
import {
  decodeIpcFrames,
  encodeIpcFrame,
  getDiscordIpcCandidates,
  LocalDiscordRpcClient,
  renderDiscordActivity,
} from '../server/providers/discordRpc';
import {
  importLocalPaths,
  resolveAuthorizedTrackFilePath,
  stopAllFolderWatchers,
} from '../server/libraryScanner';
import { getDb, LIBRARY_ROOT } from '../server/db';
import type { OnlineTrackItem, Track } from './types';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: overrides.id || 'trk_1',
    title: overrides.title || 'Midnight Drive',
    artist: overrides.artist || 'Synth Artist',
    album: overrides.album || 'Night Waves',
    genre: overrides.genre ?? 'Synthwave',
    year: overrides.year ?? 2024,
    durationSec: overrides.durationSec ?? 210,
    filePath: overrides.filePath || 'test.mp3',
    format: overrides.format || 'MP3',
    sampleRate: overrides.sampleRate ?? 44100,
    bitrate: overrides.bitrate ?? 320000,
    fileSize: overrides.fileSize ?? 5000000,
    playCount: overrides.playCount ?? 0,
    liked: overrides.liked ?? false,
    accentColor: overrides.accentColor || '#8b5cf6',
    artworkUrl: overrides.artworkUrl ?? '',
    addedAt: overrides.addedAt || new Date().toISOString(),
    lastPlayedAt: overrides.lastPlayedAt ?? null,
    lyricsRaw: overrides.lyricsRaw ?? '',
    lyricsProvider: overrides.lyricsProvider ?? '',
    lyricsOffsetMs: overrides.lyricsOffsetMs ?? 0,
    missing: overrides.missing ?? false,
    sourceType: overrides.sourceType || 'local',
    ...overrides,
  };
}

function makeOnlineItem(overrides: Partial<OnlineTrackItem> = {}): OnlineTrackItem {
  return {
    id: overrides.id || 'online_1',
    kind: overrides.kind || 'song',
    provider: overrides.provider || 'jiosaavn',
    title: overrides.title || 'Electric Horizon',
    artist: overrides.artist || 'Neon Pulse',
    album: overrides.album || 'Synthwave Nights',
    durationSec: overrides.durationSec ?? 220,
    artworkUrl: overrides.artworkUrl || 'https://example.com/art.jpg',
    streamable: overrides.streamable ?? true,
    ...overrides,
  };
}

function createValidPcmWavBuffer(durationSec = 1, sampleRate = 8000, freqHz = 440): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = Math.floor(durationSec * sampleRate);
  const dataSize = numSamples * numChannels * (bitsPerSample / 8);
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buf.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 8000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

// ============================================================================
// 1. Error Handling, Signed URL Redaction & Expiry Classification
// ============================================================================

test('redactSensitiveUrl strips googlevideo.com signed query params, IPs, and tokens', () => {
  const signed =
    'FFmpeg failed on https://rr3---sn-ab5l6nzy.googlevideo.com/videoplayback?expire=1700000000&ip=203.0.113.42&sig=SECRET_SIGNATURE_ABC123&pot=TOKEN999 (HTTP 403)';
  const redacted = redactSensitiveUrl(signed);
  assert.ok(redacted.includes('https://rr3---sn-ab5l6nzy.googlevideo.com/videoplayback?[redacted]'));
  assert.ok(!redacted.includes('203.0.113.42'));
  assert.ok(!redacted.includes('SECRET_SIGNATURE_ABC123'));
  assert.ok(!redacted.includes('TOKEN999'));

  const safeUrl = 'Visit https://github.com/StylixXD/styopify-desktop for updates';
  assert.equal(redactSensitiveUrl(safeUrl), safeUrl);
});

test('parseStreamUrlExpiryMs and isStreamUrlExpired detect past, near-expiry, and future URLs', () => {
  const nowMs = 1_700_000_000_000;
  const expiredUrl = 'https://rr1---sn.googlevideo.com/videoplayback?expire=1699999000&itag=251';
  const nearExpiryUrl = 'https://rr1---sn.googlevideo.com/videoplayback?expire=1700000020&itag=251';
  const futureUrl = 'https://rr1---sn.googlevideo.com/videoplayback?expire=1700003600&itag=251';
  const unsignedUrl = 'https://cdn.example.com/audio/track.mp3';

  assert.equal(parseStreamUrlExpiryMs(expiredUrl), 1_699_999_000_000);
  assert.equal(isStreamUrlExpired(expiredUrl, 45, nowMs), true);
  assert.equal(isStreamUrlExpired(nearExpiryUrl, 45, nowMs), true);
  assert.equal(isStreamUrlExpired(futureUrl, 45, nowMs), false);
  assert.equal(isStreamUrlExpired(unsignedUrl, 45, nowMs), false);
});

test('classifyStreamOrDownloadError maps HTTP 403, expiry, FFmpeg, encoder, permission, and timeout accurately', () => {
  assert.equal(
    classifyStreamOrDownloadError('Server returned 403 Forbidden', { httpStatus: 403 }).code,
    'HTTP_FORBIDDEN'
  );
  assert.equal(
    classifyStreamOrDownloadError('Failed', {
      streamUrl: 'https://rr1.googlevideo.com/videoplayback?expire=1000000000',
    }).code,
    'STREAM_URL_EXPIRED'
  );
  assert.equal(
    classifyStreamOrDownloadError('spawn ffmpeg ENOENT').code,
    'FFMPEG_MISSING'
  );
  assert.equal(
    classifyStreamOrDownloadError("Unknown encoder 'libmp3lame'").code,
    'ENCODER_UNAVAILABLE'
  );
  assert.equal(
    classifyStreamOrDownloadError('EACCES: permission denied, open /root/x.mp3').code,
    'FILE_PERMISSION_DENIED'
  );
  assert.equal(
    classifyStreamOrDownloadError('request timed out after 15000ms').code,
    'NETWORK_TIMEOUT'
  );
  assert.equal(
    classifyStreamOrDownloadError('Invalid data found when processing input').code,
    'UNSUPPORTED_FORMAT'
  );
  const structured = createStructuredError(
    'HTTP_FORBIDDEN',
    'Blocked https://rr2.googlevideo.com/videoplayback?sig=secret&ip=1.2.3.4'
  );
  assert.equal(structured.code, 'HTTP_FORBIDDEN');
  assert.ok(!structured.message.includes('secret'));
  assert.ok(!structured.message.includes('1.2.3.4'));
});

// ============================================================================
// 2. Genre-Based Auto Radio Logic
// ============================================================================

test('shouldTriggerAutoRadio protects playlists, albums, manual Play Next, mid-queue, and Repeat One', () => {
  assert.equal(
    shouldTriggerAutoRadio({
      autoRadioEnabled: true,
      repeatMode: 'off',
      queueLength: 1,
      currentIndex: 0,
      hasManualNextQueued: false,
      originContext: 'standalone',
    }),
    true
  );
  assert.equal(
    shouldTriggerAutoRadio({
      autoRadioEnabled: true,
      repeatMode: 'off',
      queueLength: 1,
      currentIndex: 0,
      hasManualNextQueued: false,
      originContext: 'search',
    }),
    true
  );
  assert.equal(
    shouldTriggerAutoRadio({
      autoRadioEnabled: false,
      repeatMode: 'off',
      queueLength: 1,
      currentIndex: 0,
      hasManualNextQueued: false,
      originContext: 'standalone',
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoRadio({
      autoRadioEnabled: true,
      repeatMode: 'one',
      queueLength: 1,
      currentIndex: 0,
      hasManualNextQueued: false,
      originContext: 'standalone',
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoRadio({
      autoRadioEnabled: true,
      repeatMode: 'off',
      queueLength: 5,
      currentIndex: 1,
      hasManualNextQueued: false,
      originContext: 'standalone',
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoRadio({
      autoRadioEnabled: true,
      repeatMode: 'off',
      queueLength: 1,
      currentIndex: 0,
      hasManualNextQueued: true,
      originContext: 'standalone',
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoRadio({
      autoRadioEnabled: true,
      repeatMode: 'off',
      queueLength: 1,
      currentIndex: 0,
      hasManualNextQueued: false,
      originContext: 'playlist',
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoRadio({
      autoRadioEnabled: true,
      repeatMode: 'off',
      queueLength: 1,
      currentIndex: 0,
      hasManualNextQueued: false,
      originContext: 'album',
    }),
    false
  );
});

test('extractVerifiedGenres filters placeholder labels and never fabricates genres', () => {
  assert.deepEqual(extractVerifiedGenres({ genre: 'Music' }), []);
  assert.deepEqual(extractVerifiedGenres({ genre: 'Unknown' }), []);
  assert.deepEqual(extractVerifiedGenres({ genre: '' }), []);
  assert.deepEqual(extractVerifiedGenres({ genre: 'Synthwave / Retrowave, Chill' }), [
    'synthwave',
    'retrowave',
    'chill',
  ]);
});

test('rankLocalAutoRadioCandidates prioritizes verified matching genre over unrelated tracks and excludes recent IDs', () => {
  const seed = { id: 'seed', title: 'Track A', artist: 'Artist One', genre: 'Synthwave' };
  const tracks = [
    makeTrack({ id: 'seed', title: 'Track A', artist: 'Artist One', genre: 'Synthwave' }),
    makeTrack({ id: 'recent', title: 'Track R', artist: 'Artist Two', genre: 'Synthwave' }),
    makeTrack({ id: 'match_genre', title: 'Neon Sunset', artist: 'Other Artist', genre: 'Synthwave' }),
    makeTrack({ id: 'same_artist', title: 'Acoustic Demo', artist: 'Artist One', genre: 'Folk' }),
    makeTrack({ id: 'unrelated', title: 'Heavy Metal', artist: 'Metal Band', genre: 'Death Metal' }),
  ];

  const ranked = rankLocalAutoRadioCandidates(seed, tracks, ['recent']);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].candidate.id, 'match_genre');
  assert.equal(ranked[1].candidate.id, 'same_artist');
  assert.ok(buildAutoRadioSearchQuery(seed).toLowerCase().includes('synthwave'));
});

test('rankOnlineAutoRadioCandidates filters karaoke/sped-up spam, short clips, and recent titles', () => {
  const seed = { id: 'seed', title: 'Blinding Lights', artist: 'The Weeknd', genre: 'Synthpop' };
  const items = [
    makeOnlineItem({ id: 'short', title: 'Intro Skit', durationSec: 18 }),
    makeOnlineItem({ id: 'spam', title: 'Blinding Lights (Sped Up Karaoke)', durationSec: 190 }),
    makeOnlineItem({ id: 'dup', title: 'Blinding Lights', durationSec: 200 }),
    makeOnlineItem({ id: 'good', title: 'Save Your Tears', artist: 'The Weeknd', album: 'Synthpop Hits', durationSec: 215 }),
  ];
  const ranked = rankOnlineAutoRadioCandidates(seed, items, []);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].candidate.id, 'good');
});

// ============================================================================
// 3. Floating Lyrics Singleton & Hover-Only Controls State Machine
// ============================================================================

test('shouldRenderInAppFloatingBubble enforces singleton overlay (never duplicates native Electron window)', () => {
  assert.equal(shouldRenderInAppFloatingBubble({ open: true, isElectronDesktop: true }), false);
  assert.equal(shouldRenderInAppFloatingBubble({ open: false, isElectronDesktop: false }), false);
  assert.equal(shouldRenderInAppFloatingBubble({ open: true, isElectronDesktop: false }), true);
});

test('computeFloatingLyricsLineState tracks intro waiting, active line, next line, and offset', () => {
  const doc = parseAnyLyricsToCanonical('[00:05.00]First line\n[00:10.00]Second line');
  const intro = computeFloatingLyricsLineState(doc, 2.0, 0);
  assert.equal(intro.waitingIntro, true);
  assert.equal(intro.activeLine, null);
  assert.equal(intro.nextLine?.text, 'First line');

  const first = computeFloatingLyricsLineState(doc, 6.0, 0);
  assert.equal(first.waitingIntro, false);
  assert.equal(first.activeLine?.text, 'First line');
  assert.equal(first.nextLine?.text, 'Second line');

  // Positive offset (+5000ms) advances into second line at t=6s
  const shifted = computeFloatingLyricsLineState(doc, 6.0, 5000);
  assert.equal(shifted.activeLine?.text, 'Second line');
});

test('FloatingLyricsHoverController keeps controls hidden by default, reveals on hover, and hides after delay', async () => {
  const events: boolean[] = [];
  const ctrl = new FloatingLyricsHoverController((visible) => events.push(visible), 40);
  assert.equal(ctrl.isControlsVisible(), false);

  ctrl.pointerEnter();
  assert.equal(ctrl.isControlsVisible(), true);
  assert.deepEqual(events, [true]);

  // Leave and re-enter before leave delay expires -> must stay visible without flicker
  ctrl.pointerLeave();
  await new Promise((r) => setTimeout(r, 15));
  ctrl.pointerEnter();
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(ctrl.isControlsVisible(), true);

  // Leave and wait past delay -> hides cleanly
  ctrl.pointerLeave();
  await new Promise((r) => setTimeout(r, 65));
  assert.equal(ctrl.isControlsVisible(), false);
  assert.deepEqual(events, [true, false]);
  ctrl.dispose();
});

// ============================================================================
// 4. FFmpeg Runtime Discovery & Download Strategy Selection
// ============================================================================

test('buildFfmpegCandidatePaths includes FFMPEG_PATH override, bundled resources, and OS paths', () => {
  const linuxPaths = buildFfmpegCandidatePaths(
    'linux',
    { FFMPEG_PATH: '/custom/bin/ffmpeg' },
    '/opt/Styopify/resources'
  );
  assert.equal(linuxPaths[0], '/custom/bin/ffmpeg');
  assert.ok(linuxPaths.includes('/opt/Styopify/resources/bin/ffmpeg'));
  assert.ok(linuxPaths.includes('/usr/bin/ffmpeg'));

  const winPaths = buildFfmpegCandidatePaths(
    'win32',
    { LOCALAPPDATA: 'C:\\Users\\Demo\\AppData\\Local', ProgramFiles: 'C:\\Program Files' },
    'C:\\Program Files\\Styopify\\resources'
  );
  assert.ok(winPaths.some((p) => p.includes('ffmpeg.exe')));
  assert.ok(winPaths.some((p) => p.includes('WinGet')));
});

test('detectFfmpegRuntime probes real host FFmpeg binary and encoders', async () => {
  const info = await detectFfmpegRuntime(true);
  assert.equal(typeof info.available, 'boolean');
  if (info.available) {
    assert.ok(info.ffmpegPath);
    assert.ok(info.version);
    assert.equal(info.encoders.libmp3lame, true);
    assert.equal(info.encoders.aac, true);
  }
});

test('selectDownloadStrategy selects mp3, aac, remux, direct-save, or unavailable honestly', () => {
  const fullRuntime: FfmpegRuntimeInfo = {
    available: true,
    ffmpegPath: '/usr/bin/ffmpeg',
    ffprobePath: '/usr/bin/ffprobe',
    version: 'ffmpeg 4.4.2',
    encoders: { libmp3lame: true, aac: true, libopus: true, flac: true, libvorbis: true },
    checkedAt: Date.now(),
    diagnostic: 'ok',
  };
  assert.equal(
    selectDownloadStrategy({ runtime: fullRuntime, mimeType: 'audio/mp4', isHls: false, bitrateKbps: 320 }).mode,
    'ffmpeg-mp3'
  );

  const noMp3Runtime: FfmpegRuntimeInfo = {
    ...fullRuntime,
    encoders: { libmp3lame: false, aac: true, libopus: false, flac: false, libvorbis: false },
  };
  assert.equal(
    selectDownloadStrategy({ runtime: noMp3Runtime, mimeType: 'audio/mp4', isHls: true, bitrateKbps: 320 }).mode,
    'ffmpeg-aac'
  );

  const missingRuntime: FfmpegRuntimeInfo = {
    available: false,
    ffmpegPath: null,
    ffprobePath: null,
    version: null,
    encoders: { libmp3lame: false, aac: false, libopus: false, flac: false, libvorbis: false },
    checkedAt: Date.now(),
    diagnostic: 'missing',
  };
  const direct = selectDownloadStrategy({
    runtime: missingRuntime,
    mimeType: 'audio/mp4',
    isHls: false,
    bitrateKbps: 320,
  });
  assert.equal(direct.mode, 'direct-save');
  if (direct.mode === 'direct-save') {
    assert.equal(direct.outputExt, '.m4a');
  }

  const hlsNoFfmpeg = selectDownloadStrategy({
    runtime: missingRuntime,
    mimeType: 'application/vnd.apple.mpegurl',
    isHls: true,
    bitrateKbps: 320,
  });
  assert.equal(hlsNoFfmpeg.mode, 'unavailable');
  if (hlsNoFfmpeg.mode === 'unavailable') {
    assert.equal(hlsNoFfmpeg.code, 'FFMPEG_MISSING');
  }
});

// ============================================================================
// 5. Discord Local IPC Framing, Socket Discovery & Real Unix Socket Handshake
// ============================================================================

test('Discord IPC frame encoder/decoder handles concatenated and split chunks', () => {
  const f1 = encodeIpcFrame(0, { v: 1, client_id: '123456789012345678' });
  const f2 = encodeIpcFrame(1, { cmd: 'SET_ACTIVITY', nonce: 'abc' });
  const combined = Buffer.concat([f1, f2]);
  const partial = combined.subarray(0, f1.length + 5);
  const rest = combined.subarray(f1.length + 5);

  const firstDecode = decodeIpcFrames(partial);
  assert.equal(firstDecode.frames.length, 1);
  assert.equal(firstDecode.frames[0].opcode, 0);
  assert.equal(firstDecode.frames[0].payload.client_id, '123456789012345678');

  const secondDecode = decodeIpcFrames(Buffer.concat([firstDecode.remainder, rest]));
  assert.equal(secondDecode.frames.length, 1);
  assert.equal(secondDecode.frames[0].opcode, 1);
  assert.equal(secondDecode.frames[0].payload.cmd, 'SET_ACTIVITY');
  assert.equal(secondDecode.remainder.length, 0);
});

test('getDiscordIpcCandidates enumerates Linux XDG/Flatpak/Snap and Windows named pipes', () => {
  const linux = getDiscordIpcCandidates('linux', { XDG_RUNTIME_DIR: '/run/user/1000' }, 1000);
  assert.ok(linux.includes('/run/user/1000/discord-ipc-0'));
  assert.ok(linux.includes('/run/user/1000/app/com.discordapp.Discord/discord-ipc-0'));
  assert.ok(linux.includes('/run/user/1000/snap.discord/discord-ipc-0'));
  assert.ok(linux.includes('/tmp/discord-ipc-0'));

  const win = getDiscordIpcCandidates('win32', {});
  assert.equal(win.length, 10);
  assert.equal(win[0], '\\\\?\\pipe\\discord-ipc-0');
  assert.equal(win[9], '\\\\?\\pipe\\discord-ipc-9');
});

function createTestIpcEndpoint(prefix: string): { socketPath: string; cleanup: () => void } {
  if (process.platform === 'win32') {
    return {
      socketPath: `\\\\.\\pipe\\${prefix}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      cleanup: () => {},
    };
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  return {
    socketPath: path.join(tmpDir, 'discord-ipc-0'),
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }),
  };
}

test('LocalDiscordRpcClient completes real Unix socket handshake READY and SET_ACTIVITY, and clears cleanly', async () => {
  const { socketPath, cleanup } = createTestIpcEndpoint('styopify-discord-ipc');
  const receivedFrames: Array<{ opcode: number; payload: Record<string, unknown> }> = [];

  const server = net.createServer((conn) => {
    conn.on('error', () => {
      // Ignore client-initiated disconnect during teardown
    });
    let buf: Buffer = Buffer.alloc(0);
    conn.on('data', (chunk) => {
      buf = Buffer.concat([buf, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
      const { frames, remainder } = decodeIpcFrames(buf);
      buf = remainder;
      for (const frame of frames) {
        receivedFrames.push(frame);
        if (conn.destroyed || !conn.writable) continue;
        if (frame.opcode === 0) {
          // Respond with Discord READY event
          conn.write(encodeIpcFrame(1, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 } }));
        } else if (frame.opcode === 1 && frame.payload.cmd === 'SET_ACTIVITY') {
          conn.write(
            encodeIpcFrame(1, {
              cmd: 'SET_ACTIVITY',
              evt: null,
              nonce: frame.payload.nonce,
              data: { ok: true },
            })
          );
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(socketPath, resolve));

  const client = new LocalDiscordRpcClient({ customCandidates: [socketPath] });
  try {
    const rendered = renderDiscordActivity({
      title: 'Neon Highway',
      artist: 'Styopify Band',
      album: 'Night Drive',
      artworkUrl: '/api/tracks/local-1/artwork',
      durationSec: 200,
      positionSec: 30,
      isPlaying: true,
    });
    assert.equal(rendered.largeImageKey, STYOPIFY_DISCORD_LOGO_URL);

    // Zero-config: empty user clientId automatically resolves bundled Styopify Application ID
    const connectedStatus = await client.setActivity(rendered, {
      enabled: true,
      isPlaying: true,
      config: { clientId: '' },
    });
    assert.equal(connectedStatus.clientIdConfigured, true);
    assert.equal(connectedStatus.connected, true);
    assert.equal(connectedStatus.handshakeVerified, true);
    assert.equal(connectedStatus.socketPath, socketPath);
    assert.equal(connectedStatus.lastError, null);
    assert.ok(receivedFrames.some((f) => f.opcode === 0 && f.payload.client_id === '1577913808691662990'));
    const activityFrame = receivedFrames.find(
      (f) =>
        f.opcode === 1 &&
        f.payload.cmd === 'SET_ACTIVITY' &&
        (f.payload.args as { activity?: Record<string, unknown> | null })?.activity != null
    );
    assert.ok(activityFrame);
    const sentActivity = (activityFrame!.payload.args as { activity: Record<string, unknown> }).activity;
    assert.equal('name' in sentActivity, false, 'SET_ACTIVITY must omit forbidden name property');
    assert.equal(sentActivity.type, 2);

    // Clear activity cleanly
    client.clearActivity();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      receivedFrames.some(
        (f) =>
          f.opcode === 1 &&
          f.payload.cmd === 'SET_ACTIVITY' &&
          (f.payload.args as { activity?: unknown })?.activity === null
      )
    );
  } finally {
    client.disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    cleanup();
  }
});

test('LocalDiscordRpcClient detects SET_ACTIVITY schema errors, falls back when type is rejected, and clamps short labels', async () => {
  const shortRendered = renderDiscordActivity({
    title: 'X',
    artist: 'Y',
    album: 'Z',
    artworkUrl: 'http://127.0.0.1:3000/cover.png',
    durationSec: 120,
    positionSec: 5,
    isPlaying: true,
  });
  assert.ok(shortRendered.details.length >= 2);
  assert.ok((shortRendered.largeImageText || '').length >= 2);
  assert.equal(shortRendered.largeImageKey, STYOPIFY_DISCORD_LOGO_URL);

  const { socketPath, cleanup } = createTestIpcEndpoint('styopify-discord-fallback');
  const activitiesSent: Array<Record<string, unknown>> = [];

  const server = net.createServer((conn) => {
    conn.on('error', () => {});
    let buf: Buffer = Buffer.alloc(0);
    conn.on('data', (chunk) => {
      buf = Buffer.concat([buf, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
      const { frames, remainder } = decodeIpcFrames(buf);
      buf = remainder;
      for (const frame of frames) {
        if (conn.destroyed || !conn.writable) continue;
        if (frame.opcode === 0) {
          conn.write(encodeIpcFrame(1, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 } }));
        } else if (frame.opcode === 1 && frame.payload.cmd === 'SET_ACTIVITY') {
          const act = (frame.payload.args as { activity?: Record<string, unknown> | null })?.activity;
          if (act) activitiesSent.push(act);
          if (act && 'type' in act) {
            conn.write(
              encodeIpcFrame(1, {
                cmd: 'SET_ACTIVITY',
                evt: 'ERROR',
                nonce: frame.payload.nonce,
                data: { code: 4000, message: 'Invalid payload: child "activity" fails because ["type" is not allowed]' },
              })
            );
          } else {
            conn.write(
              encodeIpcFrame(1, {
                cmd: 'SET_ACTIVITY',
                evt: null,
                nonce: frame.payload.nonce,
                data: { ok: true },
              })
            );
          }
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  const client = new LocalDiscordRpcClient({ customCandidates: [socketPath] });
  try {
    const status = await client.setActivity(shortRendered, {
      enabled: true,
      isPlaying: true,
    });
    assert.equal(status.connected, true);
    assert.equal(status.lastError, null);
    assert.equal(activitiesSent.length, 2);
    assert.equal('type' in activitiesSent[0], true);
    assert.equal('type' in activitiesSent[1], false);
  } finally {
    client.disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    cleanup();
  }
});

// ============================================================================
// 6. Local Music Import (Index-in-Place, Copy, Unicode/Spaces, Duplicates, Errors)
// ============================================================================

test('importLocalPaths supports Unicode filenames, Index-in-Place authorization, Copy mode, duplicates, and error reporting', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'styopify-import-test-'));
  const runNonce = Date.now() % 10000;
  const wavName = `Café Test Song — 日本語 (${runNonce}).wav`;
  const wavPath = path.join(tempRoot, wavName);
  const badPath = path.join(tempRoot, 'notes.txt');
  const missingPath = path.join(tempRoot, 'does-not-exist.mp3');
  fs.writeFileSync(wavPath, createValidPcmWavBuffer(1, 8000, 300 + (runNonce % 400)));
  fs.writeFileSync(badPath, 'not audio');

  const createdTrackIds: string[] = [];
  const createdCopiedFiles: string[] = [];
  try {
    // 1. Index-in-Place import with Unicode filename + invalid & missing files
    const inPlace = await importLocalPaths([wavPath, badPath, missingPath], {
      mode: 'in-place',
      watchFolder: false,
    });
    assert.equal(inPlace.addedCount, 1);
    assert.equal(inPlace.failedCount, 2);
    assert.ok(inPlace.errors.some((e) => e.code === 'UNSUPPORTED_FORMAT'));
    assert.ok(inPlace.errors.some((e) => e.code === 'IMPORT_FAILED'));
    createdTrackIds.push(...inPlace.importedIds);

    // Confirm authorized path resolution permits streaming the indexed external file
    const resolved = resolveAuthorizedTrackFilePath(wavPath);
    assert.equal(resolved, path.resolve(wavPath));

    // 2. Duplicate re-import must be detected instead of creating duplicate row
    const duplicateRes = await importLocalPaths([wavPath], {
      mode: 'in-place',
      watchFolder: false,
    });
    assert.equal(duplicateRes.addedCount, 0);
    assert.equal(duplicateRes.duplicateCount, 1);

    // 3. Copy mode copies a distinct file into managed LIBRARY_ROOT/imports
    const wav2Path = path.join(tempRoot, `Copy Mode Track — Étude (${runNonce}).wav`);
    const wav2Buf = createValidPcmWavBuffer(1.2, 8000, 500 + (runNonce % 400));
    fs.writeFileSync(wav2Path, wav2Buf);
    const copyRes = await importLocalPaths([wav2Path], {
      mode: 'copy',
      watchFolder: false,
    });
    assert.equal(copyRes.addedCount, 1);
    createdTrackIds.push(...copyRes.importedIds);

    const db = getDb();
    const row = db
      .prepare('SELECT file_path FROM tracks WHERE id = ?')
      .get(copyRes.importedIds[0]) as { file_path: string } | undefined;
    assert.ok(row?.file_path.startsWith('imports'));
    const copiedAbs = path.resolve(LIBRARY_ROOT, row!.file_path);
    assert.equal(fs.existsSync(copiedAbs), true);
    createdCopiedFiles.push(copiedAbs);
  } finally {
    stopAllFolderWatchers();
    const db = getDb();
    for (const id of createdTrackIds) {
      db.prepare('DELETE FROM track_source_identities WHERE track_id = ?').run(id);
      db.prepare('DELETE FROM tracks_fts WHERE track_id = ?').run(id);
      db.prepare('DELETE FROM tracks WHERE id = ?').run(id);
    }
    db.prepare('DELETE FROM watched_folders WHERE path = ?').run(path.resolve(tempRoot));
    for (const f of createdCopiedFiles) {
      try {
        fs.unlinkSync(f);
      } catch {
        // ignore
      }
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
