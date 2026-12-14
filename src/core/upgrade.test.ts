import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  isValidDiscordApplicationId,
  resolveStyopifyDiscordAppId,
  STYOPIFY_DISCORD_LOGO_URL,
} from './discordAppConfig';
import { buildLocalTasteProfile, scoreTrackForPersonalTaste } from './localTasteEngine';
import { rankLocalAutoRadioCandidates } from './autoRadio';
import {
  computeTransitionGains,
  evaluateMixGuard,
  planAutoMixTransition,
} from './mixGuard';
import { HEADPHONE_PROFILES, inspectAudioPath } from './audioPathInspector';
import { DEFAULT_AUDIO_CONFIG, type ListeningEvent, type Playlist, type Track } from './types';
import {
  decodeIpcFrames,
  encodeIpcFrame,
  LocalDiscordRpcClient,
  renderDiscordActivity,
} from '../server/providers/discordRpc';

function makeTrack(overrides: Partial<Track> & { id: string; title: string; artist: string }): Track {
  return {
    album: 'Test Album',
    genre: 'Synthwave',
    year: 2024,
    durationSec: 210,
    filePath: `/music/${overrides.id}.flac`,
    format: 'FLAC',
    sampleRate: 44100,
    bitrate: 920000,
    fileSize: 22_000_000,
    artworkUrl: '',
    accentColor: '#38bdf8',
    liked: false,
    playCount: 0,
    addedAt: '2026-01-01T00:00:00.000Z',
    lastPlayedAt: null,
    lyricsRaw: '',
    lyricsProvider: 'Local LRC',
    lyricsOffsetMs: 0,
    sourceType: 'local',
    missing: false,
    ...overrides,
  };
}

// ============================================================================
// 1. Discord Application Config & 5s Pause Clear Grace Period
// ============================================================================

test('resolveStyopifyDiscordAppId validates snowflake IDs and bundles official Styopify Application ID', () => {
  assert.equal(isValidDiscordApplicationId('1577913808691662990'), true);
  assert.equal(isValidDiscordApplicationId('12345'), false);
  assert.equal(isValidDiscordApplicationId('abc123456789012345'), false);
  assert.ok(STYOPIFY_DISCORD_LOGO_URL.startsWith('https://'));

  const bundled = resolveStyopifyDiscordAppId({});
  assert.equal(bundled.source, 'bundled');
  assert.equal(bundled.appId, '1577913808691662990');

  const fromEnv = resolveStyopifyDiscordAppId({
    STYOPIFY_DISCORD_APP_ID: '112233445566778899',
  });
  assert.equal(fromEnv.source, 'env');
  assert.equal(fromEnv.appId, '112233445566778899');

  const fromOverride = resolveStyopifyDiscordAppId(
    { STYOPIFY_DISCORD_APP_ID: '112233445566778899' },
    '998877665544332211'
  );
  assert.equal(fromOverride.source, 'override');
  assert.equal(fromOverride.appId, '998877665544332211');
});

test('LocalDiscordRpcClient honors pause clear grace period and cancels clear on rapid resume', async () => {
  const isWin = process.platform === 'win32';
  const tmpDir = isWin ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'styopify-discord-grace-'));
  const socketPath = isWin
    ? `\\\\.\\pipe\\styopify-discord-grace-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
    : path.join(tmpDir!, 'discord-ipc-0');
  const clearFrames: number[] = [];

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
          const act = (frame.payload.args as { activity?: unknown })?.activity;
          if (act === null) clearFrames.push(Date.now());
          conn.write(
            encodeIpcFrame(1, { cmd: 'SET_ACTIVITY', evt: null, nonce: frame.payload.nonce, data: {} })
          );
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  const client = new LocalDiscordRpcClient({ customCandidates: [socketPath], clearGraceMs: 80 });
  try {
    const renderedPlaying = renderDiscordActivity({
      title: 'Midnight Signal',
      artist: 'Styopify',
      album: 'Pulse',
      durationSec: 180,
      positionSec: 12,
      isPlaying: true,
    });
    const renderedPaused = renderDiscordActivity({
      title: 'Midnight Signal',
      artist: 'Styopify',
      album: 'Pulse',
      durationSec: 180,
      positionSec: 14,
      isPlaying: false,
    });

    await client.setActivity(renderedPlaying, {
      enabled: true,
      isPlaying: true,
      config: { clientId: '123456789012345678', clearOnPause: true },
    });

    // Pause briefly, then resume before 80ms grace expires -> must NOT clear
    await client.setActivity(renderedPaused, {
      enabled: true,
      isPlaying: false,
      config: { clientId: '123456789012345678', clearOnPause: true },
    });
    await new Promise((r) => setTimeout(r, 25));
    await client.setActivity(renderedPlaying, {
      enabled: true,
      isPlaying: true,
      config: { clientId: '123456789012345678', clearOnPause: true },
    });
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(clearFrames.length, 0, 'Rapid resume before grace expires must cancel clear');

    // Pause and let grace period expire -> must send clear frame
    await client.setActivity(renderedPaused, {
      enabled: true,
      isPlaying: false,
      config: { clientId: '123456789012345678', clearOnPause: true },
    });
    const clearDeadline = Date.now() + 700;
    while (clearFrames.length === 0 && Date.now() < clearDeadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(clearFrames.length >= 1, 'Sustained pause after grace period must clear presence');
  } finally {
    client.disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. Local Taste Engine & Personalized Auto Radio
// ============================================================================

test('buildLocalTasteProfile rewards likes/completions/playlists and penalizes early skips & unintended remixes', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z');
  const seed = makeTrack({
    id: 'seed',
    title: 'Solar Echo',
    artist: 'Nova',
    genre: 'Synthwave',
  });
  const lovedCandidate = makeTrack({
    id: 'loved',
    title: 'Starlight Run',
    artist: 'Nova',
    genre: 'Synthwave',
    liked: true,
    playCount: 6,
  });
  const skippedCandidate = makeTrack({
    id: 'skipped',
    title: 'Static Noise',
    artist: 'Drifter',
    genre: 'Synthwave',
    liked: false,
    playCount: 0,
  });
  const remixCandidate = makeTrack({
    id: 'remix',
    title: 'Starlight Run (Nightcore Remix)',
    artist: 'Nova',
    genre: 'Synthwave',
  });

  const tracks = [seed, lovedCandidate, skippedCandidate, remixCandidate];
  const events: ListeningEvent[] = [
    {
      id: 1,
      trackId: 'loved',
      playedAt: '2026-12-01T10:00:00.000Z',
      listenedSec: 205,
      completed: true,
    },
    {
      id: 2,
      trackId: 'loved',
      playedAt: '2026-11-30T10:00:00.000Z',
      listenedSec: 210,
      completed: true,
    },
    {
      id: 3,
      trackId: 'skipped',
      playedAt: '2026-12-01T11:00:00.000Z',
      listenedSec: 7,
      completed: false,
    },
  ];
  const playlists: Playlist[] = [
    {
      id: 'pl-1',
      name: 'Late Night',
      description: '',
      artworkUrl: '',
      sortOrder: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      trackIds: ['loved'],
    },
  ];

  const profile = buildLocalTasteProfile({ tracks, events, playlists, nowMs: now });
  assert.ok(profile.skippedTrackIds.has('skipped'));
  assert.ok(profile.repeatedTrackIds.has('loved'));
  assert.ok(profile.playlistTrackIds.has('loved'));

  const lovedScore = scoreTrackForPersonalTaste(lovedCandidate, profile, { seedTrack: seed });
  const skippedScore = scoreTrackForPersonalTaste(skippedCandidate, profile, { seedTrack: seed });
  const remixScore = scoreTrackForPersonalTaste(remixCandidate, profile, { seedTrack: seed });

  assert.ok(lovedScore > skippedScore + 20, 'Loved/repeated track must score far above early-skipped track');
  assert.ok(lovedScore > remixScore, 'Original studio track should outrank unintended nightcore remix');

  const ranked = rankLocalAutoRadioCandidates(seed, tracks, [], profile);
  assert.equal(ranked[0]?.candidate.id, 'loved');
});

// ============================================================================
// 3. MixGuard 1 Hz Watchdog & AutoMix Planner
// ============================================================================

test('evaluateMixGuard detects stuck mix, audible standby, wrong primary volume, and drifted rate', () => {
  const stuck = evaluateMixGuard({
    mixing: true,
    armed: false,
    resolving: false,
    expectedPrimaryVolume: 1,
    expectedRate: 1,
    primary: { volume: 0.5, playing: true, playbackRate: 1, currentTimeSec: 120 },
    standby: { volume: 0.5, playing: true, playbackRate: 1, currentTimeSec: 5 },
    mixAgeMs: 50_000,
  });
  assert.deepEqual(stuck, ['abort-stuck-mix']);

  const unhealthyIdle = evaluateMixGuard({
    mixing: false,
    armed: false,
    resolving: false,
    expectedPrimaryVolume: 1,
    expectedRate: 1,
    primary: { volume: 0.3, playing: true, playbackRate: 1.08, currentTimeSec: 40 },
    standby: { volume: 0.25, playing: true, playbackRate: 1, currentTimeSec: 2 },
    mixAgeMs: 0,
  });
  assert.ok(unhealthyIdle.includes('silence-standby'));
  assert.ok(unhealthyIdle.includes('restore-primary-volume'));
  assert.ok(unhealthyIdle.includes('restore-primary-rate'));

  const healthy = evaluateMixGuard({
    mixing: false,
    armed: true,
    resolving: false,
    expectedPrimaryVolume: 1,
    expectedRate: 1,
    primary: { volume: 1, playing: true, playbackRate: 1, currentTimeSec: 55 },
    standby: { volume: 0, playing: false, playbackRate: 1, currentTimeSec: 0 },
    mixAgeMs: 0,
  });
  assert.deepEqual(healthy, []);
});

test('planAutoMixTransition protects album boundaries, short tracks, and beat-matches compatible BPMs', () => {
  const albumPlan = planAutoMixTransition({
    outgoing: { id: '1', title: 'Track 1', artist: 'Band', album: 'Concept LP', durationSec: 220 },
    incoming: { id: '2', title: 'Track 2', artist: 'Band', album: 'Concept LP', durationSec: 240 },
    requestedBlendSec: 6,
    mode: 'crossmix',
  });
  assert.equal(albumPlan.strategy, 'gapless');
  assert.equal(albumPlan.blendSec, 0);

  const shortPlan = planAutoMixTransition({
    outgoing: { id: '1', title: 'Interlude', artist: 'Band', album: 'Album A', durationSec: 38 },
    incoming: { id: '2', title: 'Main Song', artist: 'Other', album: 'Album B', durationSec: 210 },
    requestedBlendSec: 5,
    mode: 'crossmix',
  });
  assert.equal(shortPlan.strategy, 'gapless');

  const beatMatched = planAutoMixTransition({
    outgoing: { id: '1', title: 'Club A', artist: 'DJ A', album: 'Mix 1', durationSec: 240, bpm: 124 },
    incoming: { id: '2', title: 'Club B', artist: 'DJ B', album: 'Mix 2', durationSec: 240, bpm: 126 },
    requestedBlendSec: 6,
    mode: 'crossmix',
  });
  assert.equal(beatMatched.strategy, 'automix');
  assert.equal(beatMatched.useFilterSweep, true);
  assert.ok(Math.abs(beatMatched.tempoMatchRatio - 124 / 126) < 0.002);

  const mid = computeTransitionGains(0.5, 'equal-power');
  assert.ok(Math.abs(mid.outGain * mid.outGain + mid.inGain * mid.inGain - 1) < 0.001);
});

// ============================================================================
// 4. Honest Audio Path Inspector & Headphone Profiles
// ============================================================================

test('inspectAudioPath reports resampling accurately and never falsely claims bit-perfect in WebAudio', () => {
  const flac44 = makeTrack({
    id: 'flac-1',
    title: 'Lossless Track',
    artist: 'Studio Artist',
    format: 'FLAC',
    sampleRate: 44100,
    bitrate: 1024000,
  });

  const resampled = inspectAudioPath({
    track: flac44,
    audioConfig: { ...DEFAULT_AUDIO_CONFIG, eqEnabled: true, eqGains: [3, 2, 0, 0, 0, 0, 0, 0, 0, 0] },
    contextSampleRateHz: 48000,
    outputDeviceLabel: 'USB DAC',
    stemsActive: false,
    monoAudio: false,
    crossfadeActive: false,
    platformHint: 'linux',
  });
  assert.equal(resampled.resampling, true);
  assert.equal(resampled.bitPerfectActive, false);
  assert.ok(resampled.resamplingSummary.includes('44.1 kHz'));
  assert.ok(resampled.resamplingSummary.includes('48.0 kHz'));
  assert.ok(resampled.activeEffects.includes('10-Band EQ'));

  const matched = inspectAudioPath({
    track: { ...flac44, sampleRate: 48000 },
    audioConfig: { ...DEFAULT_AUDIO_CONFIG },
    contextSampleRateHz: 48000,
    outputDeviceLabel: 'System Default',
    stemsActive: false,
    monoAudio: false,
    crossfadeActive: false,
    platformHint: 'win32',
  });
  assert.equal(matched.resampling, false);
  assert.equal(matched.bitPerfectActive, false);
  assert.ok(matched.outputPipelineLabel.includes('WASAPI Shared'));

  for (const hp of HEADPHONE_PROFILES) {
    assert.equal(hp.eqGains.length, 10, `${hp.name} must define 10 EQ bands`);
    const maxBoost = Math.max(...hp.eqGains);
    if (maxBoost >= 2) {
      assert.ok(hp.preampDb < 0, `${hp.name} with +${maxBoost} dB boost must include negative anti-clipping preamp`);
    }
  }
});
