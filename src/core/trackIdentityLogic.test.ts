import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  areTracksConservativeMatch,
  buildDeterministicTrackFilename,
  buildInFlightKey,
  extractSourceIdentities,
  extractVersionTags,
} from './trackIdentityLogic';
import {
  findExistingTrackForImport,
  importPlaylistItemsTransactional,
  migrateLegacyDatabaseIfNeeded,
  recordTrackSourceIdentities,
  runMigrations,
} from '../server/db';
import {
  cancelOrDeleteDownloadJob,
  enqueueDownloadJobDetailed,
  releaseInFlightKey,
} from '../server/downloadManager';
import { indexAudioFile } from '../server/libraryScanner';

function createTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styopify-dedup-test-'));
  const libDir = path.join(dir, 'library');
  fs.mkdirSync(libDir, { recursive: true });
  const dbPath = path.join(dir, 'styopify.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db);
  return {
    dir,
    libDir,
    db,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function writeFakeAudioFile(libDir: string, relName: string, content: string): string {
  const full = path.join(libDir, relName);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, Buffer.from(content, 'utf8'));
  return full;
}

// Scenario 1: Importing the same Spotify track URL twice
test('1. Importing the same Spotify track URL twice reuses existing track with zero duplicates', async () => {
  const env = createTempEnv();
  try {
    const url = 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=abc123';
    const first = importPlaylistItemsTransactional(env.db, {
      playlistName: 'Single Import',
      libraryRoot: env.libDir,
      items: [
        {
          title: 'Never Gonna Give You Up',
          artist: 'Rick Astley',
          durationSec: 213,
          sourceUrl: url,
          spotifyId: '4cOdK2wGLETKBW3PvgPWqT',
          provider: 'spotdl',
        },
      ],
    });
    assert.equal(first.addedCount, 1);
    assert.equal(first.alreadyInLibraryCount, 0);

    const second = importPlaylistItemsTransactional(env.db, {
      playlistName: 'Single Import Again',
      libraryRoot: env.libDir,
      items: [
        {
          title: 'Never Gonna Give You Up',
          artist: 'Rick Astley',
          durationSec: 213,
          sourceUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=different999',
          spotifyId: '4cOdK2wGLETKBW3PvgPWqT',
          provider: 'spotdl',
        },
      ],
    });
    assert.equal(second.addedCount, 0);
    assert.equal(second.alreadyInLibraryCount, 1);
    assert.equal(second.trackIds[0], first.trackIds[0]);

    const total = env.db.prepare('SELECT COUNT(*) AS c FROM tracks').get() as { c: number };
    assert.equal(total.c, 1);
  } finally {
    env.cleanup();
  }
});

// Scenario 2: Importing the same Spotify playlist URL twice (preserving order, no duplicate playlist entries)
test('2. Importing the same Spotify playlist twice reuses tracks and preserves order without duplicates', () => {
  const env = createTempEnv();
  try {
    const playlistItems = [
      { title: 'Get Lucky', artist: 'Daft Punk', durationSec: 248, spotifyId: 'sp11111111111111111111', provider: 'spotdl' },
      { title: 'Instant Crush', artist: 'Daft Punk', durationSec: 337, spotifyId: 'sp22222222222222222222', provider: 'spotdl' },
      { title: 'Lose Yourself to Dance', artist: 'Daft Punk', durationSec: 353, spotifyId: 'sp33333333333333333333', provider: 'spotdl' },
    ];

    const r1 = importPlaylistItemsTransactional(env.db, {
      playlistName: 'RAM Favorites',
      libraryRoot: env.libDir,
      items: playlistItems,
    });
    assert.equal(r1.addedCount, 3);
    assert.equal(r1.alreadyInLibraryCount, 0);

    // Re-import into same playlist
    const r2 = importPlaylistItemsTransactional(env.db, {
      playlistName: 'RAM Favorites',
      existingPlaylistId: r1.playlistId,
      libraryRoot: env.libDir,
      items: playlistItems,
    });
    assert.equal(r2.addedCount, 0);
    assert.equal(r2.alreadyInLibraryCount, 3);
    assert.deepEqual(r2.trackIds, r1.trackIds);

    const trackCount = env.db.prepare('SELECT COUNT(*) AS c FROM tracks').get() as { c: number };
    const plTrackCount = env.db
      .prepare('SELECT COUNT(*) AS c FROM playlist_tracks WHERE playlist_id = ?')
      .get(r1.playlistId) as { c: number };
    assert.equal(trackCount.c, 3);
    assert.equal(plTrackCount.c, 3);
  } finally {
    env.cleanup();
  }
});

// Scenario 3: Importing the same YouTube / YouTube Music URL twice
test('3. Importing the same YouTube / YouTube Music URL twice reuses existing track', () => {
  const env = createTempEnv();
  try {
    const r1 = importPlaylistItemsTransactional(env.db, {
      playlistName: 'YT Import 1',
      libraryRoot: env.libDir,
      items: [
        {
          title: 'Just The Way You Are',
          artist: 'Bruno Mars',
          durationSec: 220,
          sourceUrl: 'https://www.youtube.com/watch?v=LjhCEhWiKXk',
          videoId: 'LjhCEhWiKXk',
          provider: 'ytmusic',
        },
      ],
    });
    const r2 = importPlaylistItemsTransactional(env.db, {
      playlistName: 'YT Import 2',
      libraryRoot: env.libDir,
      items: [
        {
          title: 'Just The Way You Are (Official Music Video)',
          artist: 'Bruno Mars',
          durationSec: 220,
          sourceUrl: 'https://music.youtube.com/watch?v=LjhCEhWiKXk&si=xyz',
          provider: 'ytmusic',
        },
      ],
    });
    assert.equal(r1.addedCount, 1);
    assert.equal(r2.addedCount, 0);
    assert.equal(r2.alreadyInLibraryCount, 1);
    assert.equal(r2.trackIds[0], r1.trackIds[0]);
  } finally {
    env.cleanup();
  }
});

// Scenario 4: Importing the same song via two different URL formats (youtu.be short link vs watch?v=)
test('4. Same song via two different URL shapes resolves to one canonical identity', () => {
  const a = extractSourceIdentities({
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    sourceUrl: 'https://youtu.be/4NRXx6U8ABQ?t=12&si=abc',
  });
  const b = extractSourceIdentities({
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    sourceUrl: 'https://music.youtube.com/watch?v=4NRXx6U8ABQ&feature=share',
  });
  assert.equal(a[0]?.sourceKey, 'youtube:4NRXx6U8ABQ');
  assert.equal(b[0]?.sourceKey, 'youtube:4NRXx6U8ABQ');
});

// Scenario 5: Importing the same song from two different providers (Spotify + YouTube Music)
test('5. Same song imported from Spotify then YouTube Music matches conservatively and links both source identities', async () => {
  const env = createTempEnv();
  try {
    const file = writeFakeAudioFile(env.libDir, 'downloads/daft_punk_get_lucky.mp3', 'fake-mp3-audio-payload-1');
    const spIds = extractSourceIdentities({
      title: 'Get Lucky',
      artist: 'Daft Punk',
      spotifyId: '2Foc5Q5nqNiosCNqttzHof',
    });
    const indexed = await indexAudioFile(file, {
      title: 'Get Lucky',
      artist: 'Daft Punk',
      album: 'Random Access Memories',
      identities: spIds,
      dbOverride: env.db,
      libraryRootOverride: env.libDir,
    });
    assert.equal(indexed.status, 'added');

    // Now request download of the same song from YouTube Music
    const dl = enqueueDownloadJobDetailed(env.db, {
      title: 'Get Lucky (Official Audio)',
      artist: 'Daft Punk - Topic',
      videoId: '5NV6Rdv1a3I',
      provider: 'ytmusic',
      libraryRootOverride: env.libDir,
      skipAutoPump: true,
    });
    assert.equal(dl.deduplicated, true);
    assert.equal(dl.reason, 'already-in-library');
    assert.equal(dl.existingTrackId, indexed.trackId);

    // Verify both spotify AND youtube identities now map to the same single track
    const ytLookup = findExistingTrackForImport(
      env.db,
      { title: '', artist: '', videoId: '5NV6Rdv1a3I' },
      { libraryRoot: env.libDir }
    );
    assert.equal(ytLookup?.track.id, indexed.trackId);
  } finally {
    env.cleanup();
  }
});

// Scenario 6: Triggering two simultaneous duplicate download requests
test('6. Concurrent duplicate download requests collapse into a single in-flight job', () => {
  const env = createTempEnv();
  try {
    const first = enqueueDownloadJobDetailed(env.db, {
      title: 'Starboy',
      artist: 'The Weeknd',
      videoId: '34Na4j8AVgA',
      libraryRootOverride: env.libDir,
      skipAutoPump: true,
    });
    const second = enqueueDownloadJobDetailed(env.db, {
      title: 'Starboy',
      artist: 'The Weeknd',
      sourceUrl: 'https://www.youtube.com/watch?v=34Na4j8AVgA',
      libraryRootOverride: env.libDir,
      skipAutoPump: true,
    });

    assert.equal(first.deduplicated, false);
    assert.equal(second.deduplicated, true);
    assert.equal(second.reason, 'in-flight');
    assert.equal(second.job.id, first.job.id);

    const dlCount = env.db.prepare('SELECT COUNT(*) AS c FROM downloads').get() as { c: number };
    assert.equal(dlCount.c, 1);

    cancelOrDeleteDownloadJob(env.db, first.job.id);
  } finally {
    env.cleanup();
  }
});

// Scenario 7: Importing two genuinely different songs with the same title (different duration/artist)
test('7. Two different songs with the same title are kept separate', () => {
  assert.equal(
    areTracksConservativeMatch(
      { title: 'Dreams', artist: 'Fleetwood Mac', durationSec: 257 },
      { title: 'Dreams', artist: 'The Cranberries', durationSec: 271 }
    ),
    false
  );
  // Same artist + same title but completely different length (>8s difference) -> conservative no-merge
  assert.equal(
    areTracksConservativeMatch(
      { title: 'Intro', artist: 'The xx', durationSec: 127 },
      { title: 'Intro', artist: 'The xx', durationSec: 245 }
    ),
    false
  );
});

// Scenario 8: Importing two different artists with the same song title
test('8. Same title by two different artists creates two distinct library tracks', () => {
  const env = createTempEnv();
  try {
    const res = importPlaylistItemsTransactional(env.db, {
      playlistName: 'Hello Mix',
      libraryRoot: env.libDir,
      items: [
        { title: 'Hello', artist: 'Adele', durationSec: 295 },
        { title: 'Hello', artist: 'Lionel Richie', durationSec: 251 },
      ],
    });
    assert.equal(res.addedCount, 2);
    assert.equal(res.alreadyInLibraryCount, 0);
    assert.equal(res.trackIds.length, 2);
  } finally {
    env.cleanup();
  }
});

// Scenario 9: Live vs studio version of the same song
test('9. Live vs Studio versions are never merged as duplicates', () => {
  assert.deepEqual(extractVersionTags('Hotel California (Live on MTV 1994)'), ['live']);
  assert.deepEqual(extractVersionTags('Hotel California'), []);
  assert.equal(
    areTracksConservativeMatch(
      { title: 'Hotel California (Live on MTV 1994)', artist: 'Eagles', durationSec: 432 },
      { title: 'Hotel California', artist: 'Eagles', durationSec: 391 }
    ),
    false
  );
});

// Scenario 10: Remastered vs original version (and remix / acoustic / radio edit / instrumental)
test('10. Remastered, Remix, Acoustic, Radio Edit, and Instrumental versions are kept distinct from originals', () => {
  assert.equal(
    areTracksConservativeMatch(
      { title: 'Bohemian Rhapsody - Remastered 2011', artist: 'Queen', durationSec: 354 },
      { title: 'Bohemian Rhapsody', artist: 'Queen', durationSec: 354 }
    ),
    false
  );
  assert.equal(
    areTracksConservativeMatch(
      { title: 'Levitating (Remix)', artist: 'Dua Lipa', durationSec: 203 },
      { title: 'Levitating', artist: 'Dua Lipa', durationSec: 203 }
    ),
    false
  );
  assert.equal(
    areTracksConservativeMatch(
      { title: 'Take On Me (Acoustic)', artist: 'a-ha', durationSec: 225 },
      { title: 'Take On Me', artist: 'a-ha', durationSec: 225 }
    ),
    false
  );
  assert.equal(
    areTracksConservativeMatch(
      { title: 'Bad Guy (Instrumental)', artist: 'Billie Eilish', durationSec: 194 },
      { title: 'Bad Guy', artist: 'Billie Eilish', durationSec: 194 }
    ),
    false
  );
});

// Scenario 11: Failed download followed by retry leaves no stale lock or broken identity
test('11. Failed download releases in-flight lock so retry can proceed cleanly', () => {
  const env = createTempEnv();
  try {
    const req = {
      title: 'Midnight City',
      artist: 'M83',
      videoId: 'dX3k_QDnzHE',
      libraryRootOverride: env.libDir,
      skipAutoPump: true,
    };
    const first = enqueueDownloadJobDetailed(env.db, req);
    assert.equal(first.deduplicated, false);

    // Simulate job failure and lock release
    const key = buildInFlightKey(req);
    env.db.prepare("UPDATE downloads SET status = 'failed', error = 'Network timeout' WHERE id = ?").run(first.job.id);
    releaseInFlightKey(key, first.job.id);

    // No false identity was recorded in track_source_identities
    const idCount = env.db.prepare('SELECT COUNT(*) AS c FROM track_source_identities').get() as { c: number };
    assert.equal(idCount.c, 0);

    // Re-requesting succeeds (queues fresh job without thinking it is in-flight or already downloaded)
    const second = enqueueDownloadJobDetailed(env.db, req);
    assert.equal(second.deduplicated, false);
    assert.equal(second.reason, 'queued');
    cancelOrDeleteDownloadJob(env.db, second.job.id);
  } finally {
    env.cleanup();
  }
});

// Scenario 12: Existing track record whose local audio file was deleted from disk
test('12. Missing local audio file allows repair download and updates existing track row in-place', async () => {
  const env = createTempEnv();
  try {
    const origPath = writeFakeAudioFile(env.libDir, 'downloads/fix_me.mp3', 'original-bytes');
    const ids = extractSourceIdentities({ title: 'Instant Crush', artist: 'Daft Punk', videoId: 'a5uQMwRMHcs' });
    const indexed = await indexAudioFile(origPath, {
      title: 'Instant Crush',
      artist: 'Daft Punk',
      identities: ids,
      dbOverride: env.db,
      libraryRootOverride: env.libDir,
    });
    assert.equal(indexed.status, 'added');

    // Delete the local audio file from disk
    fs.unlinkSync(origPath);

    // Next download detects the missing file and queues a repair targeting the SAME trackId
    const repairJob = enqueueDownloadJobDetailed(env.db, {
      title: 'Instant Crush',
      artist: 'Daft Punk',
      videoId: 'a5uQMwRMHcs',
      libraryRootOverride: env.libDir,
      skipAutoPump: true,
    });
    assert.equal(repairJob.deduplicated, false);
    assert.equal(repairJob.reason, 'repairing-missing-file');
    assert.equal(repairJob.existingTrackId, indexed.trackId);

    // Complete repair by indexing newly downloaded file with repairTrackId
    const repairedPath = writeFakeAudioFile(env.libDir, 'downloads/repaired_instant_crush.mp3', 'restored-bytes');
    const repaired = await indexAudioFile(repairedPath, {
      title: 'Instant Crush',
      artist: 'Daft Punk',
      repairTrackId: indexed.trackId,
      identities: ids,
      dbOverride: env.db,
      libraryRootOverride: env.libDir,
    });
    assert.equal(repaired.status, 'repaired');
    assert.equal(repaired.trackId, indexed.trackId);

    const total = env.db.prepare('SELECT COUNT(*) AS c FROM tracks').get() as { c: number };
    assert.equal(total.c, 1);

    cancelOrDeleteDownloadJob(env.db, repairJob.job.id);
  } finally {
    env.cleanup();
  }
});

// Bonus: Deterministic filenames never depend on Date.now()
test('Deterministic filenames are stable across repeated calls and exclude timestamps', () => {
  const ids = extractSourceIdentities({ title: 'Get Lucky', artist: 'Daft Punk', videoId: '5NV6Rdv1a3I' });
  const f1 = buildDeterministicTrackFilename({ title: 'Get Lucky', artist: 'Daft Punk', bitrateKbps: 320, identities: ids });
  const f2 = buildDeterministicTrackFilename({ title: 'Get Lucky', artist: 'Daft Punk', bitrateKbps: 320, identities: ids });
  assert.equal(f1, f2);
  assert.doesNotMatch(f1, /_\d{13}\.mp3$/);
});

// Bonus: Safe non-destructive migration from legacy mochy-desktop.sqlite -> styopify.sqlite
test('Safe one-time migration copies mochy-desktop.sqlite and .mochy-vault.key without deleting legacy files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'styopify-migrate-test-'));
  try {
    const legacyDb = path.join(dir, 'mochy-desktop.sqlite');
    const legacyKey = path.join(dir, '.mochy-vault.key');
    const db = new DatabaseSync(legacyDb);
    runMigrations(db);
    db.prepare(
      `INSERT INTO playlists (id, name, description, artwork_url, sort_order, created_at, updated_at)
       VALUES ('pl-legacy', 'My Legacy Playlist', 'Preserved', '', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`
    ).run();
    db.close();
    fs.writeFileSync(legacyKey, 'a'.repeat(64), 'utf8');

    const res = migrateLegacyDatabaseIfNeeded(dir);
    assert.equal(res.migrated, true);
    assert.equal(fs.existsSync(path.join(dir, 'styopify.sqlite')), true);
    assert.equal(fs.existsSync(path.join(dir, '.styopify-vault.key')), true);
    assert.equal(fs.existsSync(legacyDb), true); // Non-destructive!

    const migratedDb = new DatabaseSync(path.join(dir, 'styopify.sqlite'));
    const row = migratedDb.prepare("SELECT name FROM playlists WHERE id = 'pl-legacy'").get() as { name: string };
    assert.equal(row.name, 'My Legacy Playlist');
    migratedDb.close();

    // Calling again is a safe no-op
    const res2 = migrateLegacyDatabaseIfNeeded(dir);
    assert.equal(res2.migrated, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Bonus: recordTrackSourceIdentities links multiple sources cleanly
test('recordTrackSourceIdentities maps multiple providers to one track without error', () => {
  const env = createTempEnv();
  try {
    const r = importPlaylistItemsTransactional(env.db, {
      playlistName: 'Multi',
      libraryRoot: env.libDir,
      items: [{ title: 'Veridis Quo', artist: 'Daft Punk', durationSec: 344 }],
    });
    const tid = r.trackIds[0];
    recordTrackSourceIdentities(env.db, tid, [
      { sourceKey: 'spotify:2LD2gT7gwAurzdQD6ORds1', provider: 'spotify', sourceId: '2LD2gT7gwAurzdQD6ORds1' },
      { sourceKey: 'youtube:TCd6PfxOy0Y', provider: 'youtube', sourceId: 'TCd6PfxOy0Y' },
    ]);
    const rows = env.db.prepare('SELECT source_key FROM track_source_identities WHERE track_id = ?').all(tid) as Array<{
      source_key: string;
    }>;
    assert.equal(rows.length, 2);
  } finally {
    env.cleanup();
  }
});

// Bonus: preferLocalOnly matches valid studio-duration local files and rejects mismatched loops/covers
test('preferLocalOnly resolves matching studio local file and skips online stubs or wildly mismatched local durations', async () => {
  const env = createTempEnv();
  try {
    // 1. Insert online stub first
    importPlaylistItemsTransactional(env.db, {
      playlistName: 'Joy',
      libraryRoot: env.libDir,
      items: [
        { title: 'Feeka', artist: 'gini, NEVERSOBER', durationSec: 164, spotifyId: 'spFeeka12345678901234', provider: 'spotdl' },
        { title: 'Sunflower', artist: 'Post Malone, Swae Lee', durationSec: 158, spotifyId: 'spSunfl12345678901234', provider: 'spotdl' },
      ],
    });

    // 2. Index a valid studio-length local MP3 for Feeka (164s) and a corrupted 600s loop for Sunflower
    const feekaPath = writeFakeAudioFile(env.libDir, 'downloads/feeka.mp3', 'valid-feeka-bytes');
    const feekaIndexed = await indexAudioFile(feekaPath, {
      title: 'Feeka',
      artist: 'gini, NEVERSOBER',
      dbOverride: env.db,
      libraryRootOverride: env.libDir,
    });
    env.db.prepare('UPDATE tracks SET duration_sec = ? WHERE id = ?').run(163.6, feekaIndexed.trackId);

    const sunPath = writeFakeAudioFile(env.libDir, 'downloads/sunflower_loop.mp3', 'loop-sunflower-bytes');
    const sunIndexed = await indexAudioFile(sunPath, {
      title: 'Sunflower',
      artist: 'Post Malone, Swae Lee',
      dbOverride: env.db,
      libraryRootOverride: env.libDir,
    });
    env.db.prepare('UPDATE tracks SET duration_sec = ? WHERE id = ?').run(600.1, sunIndexed.trackId);

    const feekaLocal = findExistingTrackForImport(
      env.db,
      { title: 'Feeka', artist: 'gini, NEVERSOBER', durationSec: 164 },
      { libraryRoot: env.libDir, preferLocalOnly: true }
    );
    assert.ok(feekaLocal);
    assert.equal(feekaLocal.track.sourceType, 'local');
    assert.equal(feekaLocal.track.id, feekaIndexed.trackId);
    assert.equal(feekaLocal.fileMissingOnDisk, false);

    // 600s loop must NOT match a 158s studio track
    const sunflowerLocal = findExistingTrackForImport(
      env.db,
      { title: 'Sunflower', artist: 'Post Malone, Swae Lee', durationSec: 158 },
      { libraryRoot: env.libDir, preferLocalOnly: true }
    );
    assert.equal(sunflowerLocal, null);
  } finally {
    env.cleanup();
  }
});
