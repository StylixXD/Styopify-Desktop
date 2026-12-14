import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  DEFAULT_AUDIO_CONFIG,
  DEFAULT_SETTINGS,
  type AppSettings,
  type AudioPreset,
  type DownloadJob,
  type IntegrationConfig,
  type ListeningEvent,
  type ListeningStats,
  type PodcastEpisode,
  type PodcastShow,
  type StyopifyModule,
  type PlaybackPersistedState,
  type Playlist,
  type ScrobbleQueueStats,
  type Track,
  type WatchedFolder,
} from '../core/types';
import type { PlayLogPayload, PlayLogTrackMeta } from '../core/statsEngine';
import type { ListeningEventStatus } from '../core/listeningSessionTracker';
import type { ParsedPodcastFeed } from '../core/podcastParser';

import {
  areTracksConservativeMatch,
  extractSourceIdentities,
  type SourceIdentity,
  type TrackMatchCandidate,
} from '../core/trackIdentityLogic';
import { isPathConfined } from '../core/securityLogic';

function getLegacyUserDataCandidates(): string[] {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return [path.join(appData, 'Mochy-Desktop'), path.join(appData, 'mochy-desktop')];
  }
  if (process.platform === 'darwin') {
    return [
      path.join(home, 'Library', 'Application Support', 'Mochy-Desktop'),
      path.join(home, 'Library', 'Application Support', 'mochy-desktop'),
    ];
  }
  const xdgData = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return [
    path.join(xdgData, 'mochy-desktop'),
    path.join(xdgConfig, 'Mochy-Desktop'),
    path.join(xdgConfig, 'mochy-desktop'),
  ];
}

function resolveUserDataDir(): string {
  const explicit = process.env.STYOPIFY_DATA_DIR?.trim() || process.env.MOCHY_DATA_DIR?.trim();
  if (explicit) return path.resolve(explicit);

  // Use local ./data when cwd is writable (dev workspace), else OS user-data dir (packaged install)
  const localCandidate = path.resolve(process.cwd(), 'data');
  try {
    fs.mkdirSync(localCandidate, { recursive: true });
    fs.accessSync(localCandidate, fs.constants.W_OK);
    return localCandidate;
  } catch {
    const home = os.homedir();
    if (process.platform === 'win32') {
      return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Styopify');
    }
    if (process.platform === 'darwin') {
      return path.join(home, 'Library', 'Application Support', 'Styopify');
    }
    return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'styopify');
  }
}

function resolveLibraryRoot(dataDir: string): string {
  const explicit = process.env.STYOPIFY_LIBRARY_DIR?.trim() || process.env.MOCHY_LIBRARY_DIR?.trim();
  if (explicit) return path.resolve(explicit);

  const localCandidate = path.resolve(process.cwd(), 'library-media');
  try {
    fs.mkdirSync(localCandidate, { recursive: true });
    fs.accessSync(localCandidate, fs.constants.W_OK);
    return localCandidate;
  } catch {
    return path.join(dataDir, 'library');
  }
}

/**
 * Safely migrates a legacy `mochy-desktop.sqlite` database (and vault key) into
 * `styopify.sqlite` on first launch without deleting or corrupting legacy files.
 */
export function migrateLegacyDatabaseIfNeeded(targetDataDir: string): { migrated: boolean; sourcePath: string | null } {
  const targetDb = path.join(targetDataDir, 'styopify.sqlite');
  if (fs.existsSync(targetDb)) {
    return { migrated: false, sourcePath: null };
  }

  fs.mkdirSync(targetDataDir, { recursive: true });

  const candidates = [
    path.join(targetDataDir, 'mochy-desktop.sqlite'),
    ...getLegacyUserDataCandidates().map((dir) => path.join(dir, 'mochy-desktop.sqlite')),
  ];

  for (const legacyDb of candidates) {
    if (!fs.existsSync(legacyDb)) continue;
    try {
      fs.copyFileSync(legacyDb, targetDb);
      for (const suffix of ['-wal', '-shm']) {
        if (fs.existsSync(legacyDb + suffix)) {
          fs.copyFileSync(legacyDb + suffix, targetDb + suffix);
        }
      }
      const legacyDir = path.dirname(legacyDb);
      const legacyKey = path.join(legacyDir, '.mochy-vault.key');
      const targetKey = path.join(targetDataDir, '.styopify-vault.key');
      if (fs.existsSync(legacyKey) && !fs.existsSync(targetKey)) {
        fs.copyFileSync(legacyKey, targetKey);
        try {
          fs.chmodSync(targetKey, 0o600);
        } catch {
          // ignore on Windows
        }
      }
      return { migrated: true, sourcePath: legacyDb };
    } catch {
      // Continue checking next candidate if copy failed
    }
  }

  return { migrated: false, sourcePath: null };
}

export const DATA_DIR = resolveUserDataDir();
export const DB_PATH = path.join(DATA_DIR, 'styopify.sqlite');
export const ARTWORK_CACHE_DIR = path.join(DATA_DIR, 'artwork-cache');
export const PODCAST_DOWNLOADS_DIR = path.join(DATA_DIR, 'podcasts');
export const LIBRARY_ROOT = resolveLibraryRoot(DATA_DIR);

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(ARTWORK_CACHE_DIR, { recursive: true });
  fs.mkdirSync(LIBRARY_ROOT, { recursive: true });

  migrateLegacyDatabaseIfNeeded(DATA_DIR);

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db);
  seedDefaults(db);
  dbInstance = db;
  return db;
}

export function runMigrations(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map((r) => r.version)
  );

  if (!applied.has(1)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tracks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT NOT NULL,
        genre TEXT NOT NULL DEFAULT 'Unknown',
        year INTEGER,
        duration_sec REAL NOT NULL DEFAULT 0,
        file_path TEXT NOT NULL UNIQUE,
        format TEXT NOT NULL DEFAULT 'AUDIO',
        sample_rate INTEGER NOT NULL DEFAULT 44100,
        bitrate INTEGER NOT NULL DEFAULT 0,
        file_size INTEGER NOT NULL DEFAULT 0,
        artwork_url TEXT NOT NULL DEFAULT '',
        accent_color TEXT NOT NULL DEFAULT '#e4e4e7',
        liked INTEGER NOT NULL DEFAULT 0,
        play_count INTEGER NOT NULL DEFAULT 0,
        added_at TEXT NOT NULL,
        last_played_at TEXT,
        lyrics_raw TEXT NOT NULL DEFAULT '',
        lyrics_provider TEXT NOT NULL DEFAULT 'Local LRC',
        lyrics_offset_ms INTEGER NOT NULL DEFAULT 0,
        source_type TEXT NOT NULL DEFAULT 'local',
        missing INTEGER NOT NULL DEFAULT 0
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS tracks_fts USING fts5(
        track_id UNINDEXED,
        title,
        artist,
        album,
        genre
      );

      CREATE TABLE IF NOT EXISTS playlists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        artwork_url TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playlist_tracks (
        playlist_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        added_at TEXT NOT NULL,
        PRIMARY KEY (playlist_id, track_id),
        FOREIGN KEY (playlist_id) REFERENCES playlists(id) ON DELETE CASCADE,
        FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS listening_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id TEXT NOT NULL,
        played_at TEXT NOT NULL,
        listened_sec REAL NOT NULL DEFAULT 0,
        completed INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS audio_presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_builtin INTEGER NOT NULL DEFAULT 0,
        config_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS modules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        author TEXT NOT NULL,
        description TEXT NOT NULL,
        kind TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        permissions_json TEXT NOT NULL,
        granted_permissions_json TEXT NOT NULL,
        settings_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'disabled'
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS playback_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        current_track_id TEXT,
        queue_json TEXT NOT NULL DEFAULT '[]',
        position_sec REAL NOT NULL DEFAULT 0,
        volume REAL NOT NULL DEFAULT 0.85,
        muted INTEGER NOT NULL DEFAULT 0,
        shuffle INTEGER NOT NULL DEFAULT 0,
        repeat_mode TEXT NOT NULL DEFAULT 'off',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS watched_folders (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL,
        watch_enabled INTEGER NOT NULL DEFAULT 1,
        last_scanned_at TEXT,
        track_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS search_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        query TEXT NOT NULL UNIQUE,
        searched_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS integrations (
        provider_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        username TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        config_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );
    `);

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      1,
      new Date().toISOString()
    );
  }

  if (!applied.has(2)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS oauth_tokens (
        provider TEXT PRIMARY KEY,
        access_token_enc TEXT NOT NULL,
        refresh_token_enc TEXT NOT NULL DEFAULT '',
        expires_at TEXT,
        username TEXT NOT NULL DEFAULT '',
        profile_url TEXT NOT NULL DEFAULT '',
        storefront TEXT NOT NULL DEFAULT '',
        last_synced_at TEXT,
        last_error TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scrobble_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider TEXT NOT NULL,
        artist TEXT NOT NULL,
        title TEXT NOT NULL,
        album TEXT NOT NULL DEFAULT '',
        played_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );
    `);

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      2,
      new Date().toISOString()
    );
  }

  if (!applied.has(3)) {
    // Add content_hash column to tracks if missing
    const cols = db.prepare('PRAGMA table_info(tracks)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'content_hash')) {
      db.exec("ALTER TABLE tracks ADD COLUMN content_hash TEXT NOT NULL DEFAULT '';");
    }

    // Create persistent Download Manager queue table
    db.exec(`
      CREATE TABLE IF NOT EXISTS downloads (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT NOT NULL DEFAULT '',
        artwork_url TEXT NOT NULL DEFAULT '',
        bitrate_kbps INTEGER NOT NULL DEFAULT 320,
        status TEXT NOT NULL DEFAULT 'queued',
        progress_pct REAL NOT NULL DEFAULT 0,
        track_id TEXT,
        error TEXT,
        video_id TEXT,
        encrypted_media_url TEXT,
        provider TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      );
    `);

    // Purge legacy bundled test/demo sample tracks & demo playlist so real live feed & user library stay clean
    const demoFiles = [
      '01_midnight_solstice.flac',
      '02_velvet_rain.ogg',
      '03_crystalline_drift.wav',
      '04_sarab_al_layl.flac',
      '05_copper_horizon.mp3',
      '06_nocturne_reprise.ogg',
    ];
    const delTrack = db.prepare('DELETE FROM tracks WHERE file_path = ?');
    for (const f of demoFiles) {
      delTrack.run(f);
    }
    db.prepare("DELETE FROM playlists WHERE id = 'pl-late-night-focus'").run();
    rebuildTrackFts(db);

    // Upgrade legacy default settings to the monochrome palette + live online feed
    const legacyAccent = db.prepare("SELECT value_json FROM settings WHERE key = 'accentColor'").get() as
      | { value_json: string }
      | undefined;
    if (legacyAccent && legacyAccent.value_json === '"#e06d3b"') {
      db.prepare("UPDATE settings SET value_json = '\"#e4e4e7\"', updated_at = ? WHERE key = 'accentColor'").run(
        new Date().toISOString()
      );
    }
    const legacyOnline = db.prepare("SELECT value_json FROM settings WHERE key = 'onlineProvidersEnabled'").get() as
      | { value_json: string }
      | undefined;
    if (legacyOnline && legacyOnline.value_json === 'false') {
      db.prepare("UPDATE settings SET value_json = 'true', updated_at = ? WHERE key = 'onlineProvidersEnabled'").run(
        new Date().toISOString()
      );
    }
    const legacyStyle = db.prepare("SELECT value_json FROM settings WHERE key = 'playerStyle'").get() as
      | { value_json: string }
      | undefined;
    if (legacyStyle && legacyStyle.value_json === '"minimal"') {
      db.prepare("UPDATE settings SET value_json = '\"classic\"', updated_at = ? WHERE key = 'playerStyle'").run(
        new Date().toISOString()
      );
    }

    // Clear stale playback_state reference to deleted demo track
    const pb = db.prepare('SELECT current_track_id FROM playback_state WHERE id = 1').get() as
      | { current_track_id: string | null }
      | undefined;
    if (pb?.current_track_id) {
      const stillExists = db.prepare('SELECT id FROM tracks WHERE id = ?').get(pb.current_track_id);
      if (!stillExists) {
        db.prepare("UPDATE playback_state SET current_track_id = NULL, queue_json = '[]', position_sec = 0 WHERE id = 1").run();
      }
    }

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      3,
      new Date().toISOString()
    );
  }

  if (!applied.has(4)) {
    const cols = db.prepare('PRAGMA table_info(tracks)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'stream_url')) {
      db.exec("ALTER TABLE tracks ADD COLUMN stream_url TEXT NOT NULL DEFAULT '';");
    }
    if (!cols.some((c) => c.name === 'external_id')) {
      db.exec("ALTER TABLE tracks ADD COLUMN external_id TEXT NOT NULL DEFAULT '';");
    }
    if (!cols.some((c) => c.name === 'provider_id')) {
      db.exec("ALTER TABLE tracks ADD COLUMN provider_id TEXT NOT NULL DEFAULT '';");
    }
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      4,
      new Date().toISOString()
    );
  }

  if (!applied.has(5)) {
    const trackCols = db.prepare('PRAGMA table_info(tracks)').all() as Array<{ name: string }>;
    if (!trackCols.some((c) => c.name === 'isrc')) {
      db.exec("ALTER TABLE tracks ADD COLUMN isrc TEXT NOT NULL DEFAULT '';");
    }

    const dlCols = db.prepare('PRAGMA table_info(downloads)').all() as Array<{ name: string }>;
    if (!dlCols.some((c) => c.name === 'source_url')) {
      db.exec("ALTER TABLE downloads ADD COLUMN source_url TEXT;");
    }
    if (!dlCols.some((c) => c.name === 'source_key')) {
      db.exec("ALTER TABLE downloads ADD COLUMN source_key TEXT;");
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS track_source_identities (
        source_key TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        source_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_track_source_identities_track_id ON track_source_identities(track_id);
      CREATE INDEX IF NOT EXISTS idx_tracks_content_hash ON tracks(content_hash);
      CREATE INDEX IF NOT EXISTS idx_tracks_isrc ON tracks(isrc);
    `);

    // Backfill source identities for existing tracks with external_id
    const now = new Date().toISOString();
    const existingRows = db
      .prepare("SELECT id, external_id, provider_id FROM tracks WHERE external_id != ''")
      .all() as Array<{ id: string; external_id: string; provider_id: string }>;
    const insertIdentity = db.prepare(
      `INSERT OR IGNORE INTO track_source_identities (source_key, provider, source_id, track_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const row of existingRows) {
      const ids = extractSourceIdentities({
        title: '',
        artist: '',
        externalId: row.external_id,
        provider: row.provider_id,
      });
      for (const ident of ids) {
        insertIdentity.run(ident.sourceKey, ident.provider, ident.sourceId, row.id, now);
      }
    }

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      5,
      new Date().toISOString()
    );
  }

  if (!applied.has(6)) {
    const pbCols = db.prepare('PRAGMA table_info(playback_state)').all() as Array<{ name: string }>;
    if (!pbCols.some((c) => c.name === 'shuffle_mode')) {
      db.exec("ALTER TABLE playback_state ADD COLUMN shuffle_mode TEXT NOT NULL DEFAULT 'smart';");
    }
    if (!pbCols.some((c) => c.name === 'shuffle_bag_json')) {
      db.exec("ALTER TABLE playback_state ADD COLUMN shuffle_bag_json TEXT NOT NULL DEFAULT '[]';");
    }
    if (!pbCols.some((c) => c.name === 'shuffle_played_json')) {
      db.exec("ALTER TABLE playback_state ADD COLUMN shuffle_played_json TEXT NOT NULL DEFAULT '[]';");
    }
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      6,
      new Date().toISOString()
    );
  }

  if (!applied.has(7)) {
    const lhCols = db.prepare('PRAGMA table_info(listening_history)').all() as Array<{ name: string }>;
    if (!lhCols.some((c) => c.name === 'session_id')) {
      db.exec("ALTER TABLE listening_history ADD COLUMN session_id TEXT NOT NULL DEFAULT '';");
    }
    if (!lhCols.some((c) => c.name === 'expected_duration_sec')) {
      db.exec("ALTER TABLE listening_history ADD COLUMN expected_duration_sec REAL NOT NULL DEFAULT 0;");
    }
    if (!lhCols.some((c) => c.name === 'status')) {
      db.exec("ALTER TABLE listening_history ADD COLUMN status TEXT NOT NULL DEFAULT 'started';");
    }
    if (!lhCols.some((c) => c.name === 'estimated')) {
      db.exec("ALTER TABLE listening_history ADD COLUMN estimated INTEGER NOT NULL DEFAULT 0;");
    }
    if (!lhCols.some((c) => c.name === 'updated_at')) {
      db.exec("ALTER TABLE listening_history ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';");
    }
    if (!lhCols.some((c) => c.name === 'title_snapshot')) {
      db.exec("ALTER TABLE listening_history ADD COLUMN title_snapshot TEXT NOT NULL DEFAULT '';");
    }
    if (!lhCols.some((c) => c.name === 'artist_snapshot')) {
      db.exec("ALTER TABLE listening_history ADD COLUMN artist_snapshot TEXT NOT NULL DEFAULT '';");
    }
    if (!lhCols.some((c) => c.name === 'album_snapshot')) {
      db.exec("ALTER TABLE listening_history ADD COLUMN album_snapshot TEXT NOT NULL DEFAULT '';");
    }
    if (!lhCols.some((c) => c.name === 'genre_snapshot')) {
      db.exec("ALTER TABLE listening_history ADD COLUMN genre_snapshot TEXT NOT NULL DEFAULT '';");
    }

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_listening_history_played_at ON listening_history(played_at);
      CREATE INDEX IF NOT EXISTS idx_listening_history_track_id ON listening_history(track_id);
      UPDATE listening_history
      SET
        status = CASE
          WHEN completed = 1 THEN 'completed'
          WHEN listened_sec >= 15 THEN 'meaningful'
          ELSE 'started'
        END,
        estimated = CASE WHEN listened_sec <= 0 THEN 1 ELSE 0 END,
        expected_duration_sec = COALESCE((SELECT t.duration_sec FROM tracks t WHERE t.id = listening_history.track_id), 0),
        title_snapshot = COALESCE((SELECT t.title FROM tracks t WHERE t.id = listening_history.track_id), ''),
        artist_snapshot = COALESCE((SELECT t.artist FROM tracks t WHERE t.id = listening_history.track_id), ''),
        album_snapshot = COALESCE((SELECT t.album FROM tracks t WHERE t.id = listening_history.track_id), ''),
        genre_snapshot = COALESCE((SELECT t.genre FROM tracks t WHERE t.id = listening_history.track_id), ''),
        updated_at = COALESCE(NULLIF(updated_at, ''), played_at)
      WHERE updated_at = '' OR title_snapshot = '';
    `);

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      7,
      new Date().toISOString()
    );
  }

  if (!applied.has(8)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS podcast_shows (
        id TEXT PRIMARY KEY,
        feed_url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        artwork_url TEXT NOT NULL DEFAULT '',
        website_url TEXT NOT NULL DEFAULT '',
        language TEXT NOT NULL DEFAULT 'en',
        categories_json TEXT NOT NULL DEFAULT '[]',
        explicit INTEGER NOT NULL DEFAULT 0,
        etag TEXT NOT NULL DEFAULT '',
        last_modified TEXT NOT NULL DEFAULT '',
        last_fetched_at TEXT,
        followed INTEGER NOT NULL DEFAULT 0,
        followed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS podcast_episodes (
        id TEXT PRIMARY KEY,
        show_id TEXT NOT NULL,
        guid TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        published_at TEXT NOT NULL,
        published_ms INTEGER NOT NULL DEFAULT 0,
        duration_sec INTEGER NOT NULL DEFAULT 0,
        audio_url TEXT NOT NULL,
        mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
        file_size_bytes INTEGER NOT NULL DEFAULT 0,
        artwork_url TEXT NOT NULL DEFAULT '',
        episode_number INTEGER,
        season_number INTEGER,
        explicit INTEGER NOT NULL DEFAULT 0,
        resume_pos_sec REAL NOT NULL DEFAULT 0,
        completed INTEGER NOT NULL DEFAULT 0,
        last_played_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (show_id, guid),
        FOREIGN KEY (show_id) REFERENCES podcast_shows(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_podcast_episodes_show_pub ON podcast_episodes(show_id, published_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_podcast_episodes_resume ON podcast_episodes(completed, resume_pos_sec DESC);

      CREATE TABLE IF NOT EXISTS podcast_downloads (
        episode_id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'queued',
        progress_pct REAL NOT NULL DEFAULT 0,
        file_path TEXT NOT NULL DEFAULT '',
        file_size_bytes INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (episode_id) REFERENCES podcast_episodes(id) ON DELETE CASCADE
      );
    `);

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      8,
      new Date().toISOString()
    );
  }

  if (!applied.has(9)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS lyrics_cache (
        cache_key TEXT PRIMARY KEY,
        title_norm TEXT NOT NULL DEFAULT '',
        artist_norm TEXT NOT NULL DEFAULT '',
        isrc TEXT NOT NULL DEFAULT '',
        video_id TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT '',
        timing TEXT NOT NULL DEFAULT 'plain',
        payload_json TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        expires_at_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_lyrics_cache_exp ON lyrics_cache(expires_at_ms);
    `);

    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      9,
      new Date().toISOString()
    );
  }
}

function seedDefaults(db: DatabaseSync) {
  const now = new Date().toISOString();

  db.prepare(
    `INSERT OR IGNORE INTO watched_folders (id, path, label, watch_enabled, last_scanned_at, track_count)
     VALUES (?, ?, ?, 1, NULL, 0)`
  ).run('default-local-library', LIBRARY_ROOT, 'Local Music Library');

  db.prepare(
    `INSERT OR IGNORE INTO playback_state (id, current_track_id, queue_json, position_sec, volume, muted, shuffle, repeat_mode, updated_at)
     VALUES (1, NULL, '[]', 0, 0.85, 0, 0, 'off', ?)`
  ).run(now);

  const builtinPresets: AudioPreset[] = [
    {
      id: 'flat',
      name: 'Reference Flat',
      isBuiltin: true,
      ...DEFAULT_AUDIO_CONFIG,
    },
    {
      id: 'styopify-warm',
      name: 'Styopify Warm Analog',
      isBuiltin: true,
      ...DEFAULT_AUDIO_CONFIG,
      eqGains: [2.5, 3.0, 1.5, 0.5, -0.5, 0, 1.0, 2.0, 1.5, 0.5],
      reverbMix: 0.14,
      bassBoost: 2,
    },
    {
      id: 'studio-clarity',
      name: 'Studio Clarity',
      isBuiltin: true,
      ...DEFAULT_AUDIO_CONFIG,
      eqGains: [0, 0.5, 0, -1.0, 0.5, 1.5, 2.5, 3.0, 2.5, 1.5],
      reverbMix: 0.04,
      preampDb: 0.5,
    },
    {
      id: 'deep-bass',
      name: 'Deep Sub Bass',
      isBuiltin: true,
      ...DEFAULT_AUDIO_CONFIG,
      eqGains: [6.0, 5.0, 3.5, 1.0, -1.0, 0, 0.5, 1.5, 1.0, 0],
      bassBoost: 5,
      preampDb: -1.5,
    },
    {
      id: '8d-orbit',
      name: '8D Spatial Hall',
      isBuiltin: true,
      ...DEFAULT_AUDIO_CONFIG,
      eqGains: [1.5, 2.0, 1.0, 0, 0, 1.0, 1.5, 2.0, 2.5, 2.0],
      reverbMix: 0.34,
      spatialMode: '8d',
      spatialSpeed: 0.18,
    },
    {
      id: 'late-night',
      name: 'Late Night Bedside',
      isBuiltin: true,
      ...DEFAULT_AUDIO_CONFIG,
      eqGains: [2.0, 1.5, 0.5, 0, -1.0, -1.5, -2.0, -2.5, -3.0, -3.5],
      reverbMix: 0.12,
      preampDb: -2,
    },
  ];

  const insertPreset = db.prepare(
    `INSERT OR IGNORE INTO audio_presets (id, name, is_builtin, config_json, created_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const p of builtinPresets) {
    const { id, name, isBuiltin, ...cfg } = p;
    insertPreset.run(id, name, isBuiltin ? 1 : 0, JSON.stringify(cfg), now);
  }

  const defaultModules: StyopifyModule[] = [
    {
      id: 'mod-ambient-spectrum',
      name: 'Ambient Spectrum Visualizer',
      version: '1.3.0',
      author: 'Styopify Core',
      description: 'Low-latency 64-band FFT harmonic bars synced to live playback across Now Playing and Audio Lab.',
      kind: 'visualizer',
      enabled: true,
      permissions: ['ui.visualizer', 'audio.read_fft', 'playback.read_metadata'],
      grantedPermissions: ['ui.visualizer', 'audio.read_fft', 'playback.read_metadata'],
      settings: { smoothing: 0.82, barStyle: 'rounded' },
      status: 'active',
    },
    {
      id: 'mod-glow-lyrics',
      name: 'Word-Sync Karaoke Engine',
      version: '1.2.0',
      author: 'Styopify Core',
      description: 'Progressive per-word luminous sweep, ambient line focus blur, and Floating Lyrics pill overlay.',
      kind: 'lyrics-theme',
      enabled: true,
      permissions: ['lyrics.style', 'playback.read_metadata'],
      grantedPermissions: ['lyrics.style', 'playback.read_metadata'],
      settings: { highlightIntensity: 0.92, autoCenter: true },
      status: 'active',
    },
    {
      id: 'mod-turntable-skin',
      name: 'Vinyl Turntable & Click-Wheel Skins',
      version: '1.1.0',
      author: 'Styopify Core',
      description: 'Enables Turntable LP, iPod Click-Wheel, Poster, Timeline, and Canvas layouts in Now Playing.',
      kind: 'player-style',
      enabled: true,
      permissions: ['playback.read_metadata', 'storage.module_local'],
      grantedPermissions: ['playback.read_metadata', 'storage.module_local'],
      settings: { finish: 'monochrome-obsidian' },
      status: 'active',
    },
    {
      id: 'mod-bedside-dimmer',
      name: 'Bedside OLED Night Mode',
      version: '1.1.0',
      author: 'Styopify Core',
      description: 'Low-glare pure-black digital clock view tuned for OLED panels and late-night listening.',
      kind: 'player-style',
      enabled: true,
      permissions: ['playback.read_metadata'],
      grantedPermissions: ['playback.read_metadata'],
      settings: { clock24h: true },
      status: 'active',
    },
  ];
  db.prepare(
    `UPDATE audio_presets SET id = 'styopify-warm' WHERE id = 'mochy-warm' AND NOT EXISTS (SELECT 1 FROM audio_presets WHERE id = 'styopify-warm')`
  ).run();
  db.prepare(`UPDATE audio_presets SET name = 'Styopify Warm Analog' WHERE id = 'styopify-warm' AND name = 'Mochy Warm Analog'`).run();
  db.prepare(`UPDATE modules SET author = 'Styopify Core' WHERE author = 'Mochy-Desktop Core'`).run();

  const insertModule = db.prepare(
    `INSERT OR IGNORE INTO modules (id, name, version, author, description, kind, enabled, permissions_json, granted_permissions_json, settings_json, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const m of defaultModules) {
    insertModule.run(
      m.id,
      m.name,
      m.version,
      m.author,
      m.description,
      m.kind,
      m.enabled ? 1 : 0,
      JSON.stringify(m.permissions),
      JSON.stringify(m.grantedPermissions),
      JSON.stringify(m.settings),
      m.status
    );
  }
}

export function rebuildTrackFts(db: DatabaseSync, trackId?: string) {
  if (trackId) {
    db.prepare('DELETE FROM tracks_fts WHERE track_id = ?').run(trackId);
    const row = db
      .prepare('SELECT id, title, artist, album, genre FROM tracks WHERE id = ?')
      .get(trackId) as { id: string; title: string; artist: string; album: string; genre: string } | undefined;
    if (row) {
      db.prepare('INSERT INTO tracks_fts (track_id, title, artist, album, genre) VALUES (?, ?, ?, ?, ?)').run(
        row.id,
        row.title,
        row.artist,
        row.album,
        row.genre
      );
    }
  } else {
    db.exec('DELETE FROM tracks_fts;');
    const rows = db.prepare('SELECT id, title, artist, album, genre FROM tracks').all() as Array<{
      id: string;
      title: string;
      artist: string;
      album: string;
      genre: string;
    }>;
    const stmt = db.prepare('INSERT INTO tracks_fts (track_id, title, artist, album, genre) VALUES (?, ?, ?, ?, ?)');
    for (const r of rows) {
      stmt.run(r.id, r.title, r.artist, r.album, r.genre);
    }
  }
}

export function mapTrackRow(row: Record<string, unknown>): Track {
  return {
    id: String(row.id),
    title: String(row.title),
    artist: String(row.artist),
    album: String(row.album),
    genre: String(row.genre || 'Unknown'),
    year: row.year === null || row.year === undefined ? null : Number(row.year),
    durationSec: Number(row.duration_sec || 0),
    filePath: String(row.file_path),
    format: String(row.format || 'AUDIO'),
    sampleRate: Number(row.sample_rate || 44100),
    bitrate: Number(row.bitrate || 0),
    fileSize: Number(row.file_size || 0),
    artworkUrl: String(row.artwork_url || ''),
    accentColor: String(row.accent_color || '#e4e4e7'),
    liked: Boolean(row.liked),
    playCount: Number(row.play_count || 0),
    addedAt: String(row.added_at),
    lastPlayedAt: row.last_played_at ? String(row.last_played_at) : null,
    lyricsRaw: String(row.lyrics_raw || ''),
    lyricsProvider: String(row.lyrics_provider || 'Synced'),
    lyricsOffsetMs: Number(row.lyrics_offset_ms || 0),
    sourceType: (row.source_type as 'local' | 'online') || 'local',
    missing: Boolean(row.missing),
    streamUrl: row.stream_url ? String(row.stream_url) : undefined,
    externalId: row.external_id ? String(row.external_id) : undefined,
    providerId: row.provider_id ? String(row.provider_id) : undefined,
    isrc: row.isrc ? String(row.isrc) : undefined,
  };
}

export function getAllTracks(db: DatabaseSync): Track[] {
  const rows = db.prepare('SELECT * FROM tracks ORDER BY added_at DESC, title ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map(mapTrackRow);
}

export function getAllPlaylists(db: DatabaseSync): Playlist[] {
  const rows = db.prepare('SELECT * FROM playlists ORDER BY sort_order ASC, created_at DESC').all() as Array<
    Record<string, unknown>
  >;
  const trackStmt = db.prepare(
    'SELECT track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC'
  );
  return rows.map((r) => {
    const id = String(r.id);
    const tRows = trackStmt.all(id) as Array<{ track_id: string }>;
    return {
      id,
      name: String(r.name),
      description: String(r.description || ''),
      artworkUrl: String(r.artwork_url || ''),
      sortOrder: Number(r.sort_order || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      trackIds: tRows.map((t) => t.track_id),
    };
  });
}

export function getSettings(db: DatabaseSync): AppSettings {
  const rows = db.prepare('SELECT key, value_json FROM settings').all() as Array<{
    key: string;
    value_json: string;
  }>;
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    try {
      merged[r.key] = JSON.parse(r.value_json);
    } catch {
      // Ignore malformed legacy entry
    }
  }
  if (merged.playerStyle === 'minimal') {
    merged.playerStyle = 'classic';
  }
  if (merged.homeStyle === 'mochyy') {
    merged.homeStyle = 'editorial';
  }
  // Providers added after a settings row was first written (e.g. LastWave) are
  // appended instead of becoming unreachable in Settings.
  const defaultOrder = DEFAULT_SETTINGS.lyricsProviderOrder || [];
  const storedOrder = Array.isArray(merged.lyricsProviderOrder)
    ? (merged.lyricsProviderOrder as string[])
    : [];
  merged.lyricsProviderOrder = [
    ...storedOrder,
    ...defaultOrder.filter((p) => !storedOrder.includes(p)),
  ];
  merged.lyricsEnabledProviders = {
    ...(DEFAULT_SETTINGS.lyricsEnabledProviders || {}),
    ...((merged.lyricsEnabledProviders as Record<string, boolean>) || {}),
  };
  // Safe migration: never auto-skip tracks on playback failure
  merged.dontSkipOnFailure = true;
  return merged as unknown as AppSettings;
}

export function saveSettingsPatch(db: DatabaseSync, patch: Partial<AppSettings>): AppSettings {
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  );
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) {
      stmt.run(k, JSON.stringify(v), now);
    }
  }
  return getSettings(db);
}

export function getPlaybackState(db: DatabaseSync): PlaybackPersistedState {
  const row = db.prepare('SELECT * FROM playback_state WHERE id = 1').get() as Record<string, unknown> | undefined;
  if (!row) {
    return {
      currentTrackId: null,
      queueIds: [],
      positionSec: 0,
      volume: 0.85,
      muted: false,
      shuffle: false,
      repeatMode: 'off',
    };
  }
  let queueIds: string[] = [];
  let shuffleBagIds: string[] = [];
  let shufflePlayedIds: string[] = [];
  try {
    queueIds = JSON.parse(String(row.queue_json || '[]'));
  } catch {
    queueIds = [];
  }
  try {
    shuffleBagIds = JSON.parse(String(row.shuffle_bag_json || '[]'));
  } catch {
    shuffleBagIds = [];
  }
  try {
    shufflePlayedIds = JSON.parse(String(row.shuffle_played_json || '[]'));
  } catch {
    shufflePlayedIds = [];
  }
  return {
    currentTrackId: row.current_track_id ? String(row.current_track_id) : null,
    queueIds: Array.isArray(queueIds) ? queueIds : [],
    positionSec: Number(row.position_sec || 0),
    volume: Number(row.volume ?? 0.85),
    muted: Boolean(row.muted),
    shuffle: Boolean(row.shuffle),
    repeatMode: (row.repeat_mode as PlaybackPersistedState['repeatMode']) || 'off',
    shuffleMode: row.shuffle_mode === 'standard' ? 'standard' : 'smart',
    shuffleBagIds: Array.isArray(shuffleBagIds) ? shuffleBagIds : [],
    shufflePlayedIds: Array.isArray(shufflePlayedIds) ? shufflePlayedIds : [],
  };
}

export function savePlaybackState(db: DatabaseSync, state: Partial<PlaybackPersistedState>): PlaybackPersistedState {
  const current = getPlaybackState(db);
  const next: PlaybackPersistedState = {
    currentTrackId: state.currentTrackId !== undefined ? state.currentTrackId : current.currentTrackId,
    queueIds: state.queueIds !== undefined ? state.queueIds : current.queueIds,
    positionSec: state.positionSec !== undefined ? state.positionSec : current.positionSec,
    volume: state.volume !== undefined ? state.volume : current.volume,
    muted: state.muted !== undefined ? state.muted : current.muted,
    shuffle: state.shuffle !== undefined ? state.shuffle : current.shuffle,
    repeatMode: state.repeatMode !== undefined ? state.repeatMode : current.repeatMode,
    shuffleMode: state.shuffleMode !== undefined ? state.shuffleMode : current.shuffleMode || 'smart',
    shuffleBagIds: state.shuffleBagIds !== undefined ? state.shuffleBagIds : current.shuffleBagIds || [],
    shufflePlayedIds: state.shufflePlayedIds !== undefined ? state.shufflePlayedIds : current.shufflePlayedIds || [],
  };
  db.prepare(
    `UPDATE playback_state
     SET current_track_id = ?, queue_json = ?, position_sec = ?, volume = ?, muted = ?, shuffle = ?, repeat_mode = ?,
         shuffle_mode = ?, shuffle_bag_json = ?, shuffle_played_json = ?, updated_at = ?
     WHERE id = 1`
  ).run(
    next.currentTrackId,
    JSON.stringify(next.queueIds),
    next.positionSec,
    next.volume,
    next.muted ? 1 : 0,
    next.shuffle ? 1 : 0,
    next.repeatMode,
    next.shuffleMode || 'smart',
    JSON.stringify(next.shuffleBagIds || []),
    JSON.stringify(next.shufflePlayedIds || []),
    new Date().toISOString()
  );
  return next;
}

export function getAudioPresets(db: DatabaseSync): AudioPreset[] {
  const rows = db.prepare('SELECT * FROM audio_presets ORDER BY is_builtin DESC, created_at ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => {
    let cfg = DEFAULT_AUDIO_CONFIG;
    try {
      cfg = { ...DEFAULT_AUDIO_CONFIG, ...JSON.parse(String(r.config_json)) };
    } catch {
      cfg = DEFAULT_AUDIO_CONFIG;
    }
    return {
      id: String(r.id),
      name: String(r.name),
      isBuiltin: Boolean(r.is_builtin),
      ...cfg,
    };
  });
}

export function getModules(db: DatabaseSync): StyopifyModule[] {
  const rows = db.prepare('SELECT * FROM modules ORDER BY name ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    version: String(r.version),
    author: String(r.author),
    description: String(r.description),
    kind: r.kind as StyopifyModule['kind'],
    enabled: Boolean(r.enabled),
    permissions: JSON.parse(String(r.permissions_json || '[]')),
    grantedPermissions: JSON.parse(String(r.granted_permissions_json || '[]')),
    settings: JSON.parse(String(r.settings_json || '{}')),
    status: r.status as StyopifyModule['status'],
  }));
}

export function getWatchedFolders(db: DatabaseSync): WatchedFolder[] {
  const rows = db.prepare('SELECT * FROM watched_folders ORDER BY label ASC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    path: String(r.path),
    label: String(r.label),
    watchEnabled: Boolean(r.watch_enabled),
    lastScannedAt: r.last_scanned_at ? String(r.last_scanned_at) : null,
    trackCount: Number(r.track_count || 0),
  }));
}

export function getIntegrations(db: DatabaseSync): IntegrationConfig[] {
  const rows = db.prepare('SELECT * FROM integrations ORDER BY category ASC, name ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    providerId: String(r.provider_id),
    name: String(r.name),
    category: r.category as IntegrationConfig['category'],
    enabled: Boolean(r.enabled),
    status: r.status as IntegrationConfig['status'],
    username: String(r.username || ''),
    notes: String(r.notes || ''),
    config: JSON.parse(String(r.config_json || '{}')),
  }));
}

export function getAllDownloads(db: DatabaseSync): DownloadJob[] {
  const rows = db.prepare('SELECT * FROM downloads ORDER BY created_at DESC LIMIT 80').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    artist: String(r.artist),
    album: String(r.album || ''),
    artworkUrl: String(r.artwork_url || ''),
    bitrateKbps: Number(r.bitrate_kbps) === 246 ? 246 : 320,
    status: r.status as DownloadJob['status'],
    progressPct: Number(r.progress_pct || 0),
    trackId: r.track_id ? String(r.track_id) : null,
    error: r.error ? String(r.error) : null,
    videoId: r.video_id ? String(r.video_id) : undefined,
    encryptedMediaUrl: r.encrypted_media_url ? String(r.encrypted_media_url) : undefined,
    provider: r.provider ? String(r.provider) : undefined,
    createdAt: String(r.created_at),
    completedAt: r.completed_at ? String(r.completed_at) : null,
  }));
}

export function enqueueScrobble(
  db: DatabaseSync,
  entry: { provider: string; artist: string; title: string; album?: string; playedAt?: number; lastError?: string }
): void {
  db.prepare(
    `INSERT INTO scrobble_queue (provider, artist, title, album, played_at, attempts, last_error)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run(
    entry.provider,
    entry.artist,
    entry.title,
    entry.album || '',
    entry.playedAt || Math.floor(Date.now() / 1000),
    entry.lastError || null
  );
}

export function getScrobbleQueueStats(db: DatabaseSync): ScrobbleQueueStats {
  const countRow = db.prepare('SELECT COUNT(*) AS c FROM scrobble_queue').get() as { c: number };
  const latest = db
    .prepare('SELECT last_error FROM scrobble_queue WHERE last_error IS NOT NULL ORDER BY id DESC LIMIT 1')
    .get() as { last_error: string } | undefined;
  return {
    pendingCount: Number(countRow?.c || 0),
    lastError: latest?.last_error || null,
  };
}

export function getListeningStats(db: DatabaseSync): ListeningStats {
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS total_plays, COALESCE(SUM(listened_sec), 0) AS total_sec, COUNT(DISTINCT track_id) AS unique_tracks
       FROM listening_history`
    )
    .get() as { total_plays: number; total_sec: number; unique_tracks: number };

  const topTracksRows = db
    .prepare(
      `SELECT h.track_id, t.title, t.artist, t.artwork_url, COUNT(*) AS plays, COALESCE(SUM(h.listened_sec), 0) AS listened_sec
       FROM listening_history h
       JOIN tracks t ON t.id = h.track_id
       GROUP BY h.track_id
       ORDER BY plays DESC, listened_sec DESC
       LIMIT 8`
    )
    .all() as Array<Record<string, unknown>>;

  const topArtistsRows = db
    .prepare(
      `SELECT t.artist, COUNT(*) AS plays, COALESCE(SUM(h.listened_sec), 0) AS listened_sec
       FROM listening_history h
       JOIN tracks t ON t.id = h.track_id
       GROUP BY t.artist
       ORDER BY plays DESC, listened_sec DESC
       LIMIT 8`
    )
    .all() as Array<Record<string, unknown>>;

  // Full 7-day local-date aggregation across all recorded listening events (never capped at LIMIT 40)
  const dailyMap = new Map<string, { listenedSec: number; plays: number }>();
  const nowDate = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(nowDate);
    d.setDate(nowDate.getDate() - i);
    const localKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    dailyMap.set(localKey, { listenedSec: 0, plays: 0 });
  }
  const sevenDaysAgoIso = new Date(nowDate.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString();
  const weekRows = db
    .prepare('SELECT played_at, listened_sec FROM listening_history WHERE played_at >= ?')
    .all(sevenDaysAgoIso) as Array<{ played_at: string; listened_sec: number }>;
  for (const r of weekRows) {
    const dt = new Date(r.played_at);
    if (Number.isNaN(dt.getTime())) continue;
    const localKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const bucket = dailyMap.get(localKey);
    if (bucket) {
      bucket.listenedSec += Number(r.listened_sec || 0);
      bucket.plays += 1;
    }
  }
  const dailyActivity = Array.from(dailyMap.entries()).map(([date, val]) => ({
    date,
    listenedSec: val.listenedSec,
    plays: val.plays,
  }));

  const recentRows = db
    .prepare(
      `SELECT h.id, h.track_id, h.played_at, h.listened_sec, h.expected_duration_sec, h.completed,
              h.status, h.estimated, h.session_id,
              COALESCE(NULLIF(h.title_snapshot, ''), t.title, 'Unknown Track') AS title,
              COALESCE(NULLIF(h.artist_snapshot, ''), t.artist, 'Unknown Artist') AS artist,
              COALESCE(NULLIF(h.album_snapshot, ''), t.album, 'Single') AS album,
              COALESCE(NULLIF(h.genre_snapshot, ''), t.genre, 'Uncategorized') AS genre,
              COALESCE(t.artwork_url, '') AS artwork_url
       FROM listening_history h
       LEFT JOIN tracks t ON t.id = h.track_id
       ORDER BY h.played_at DESC, h.id DESC
       LIMIT 60`
    )
    .all() as Array<Record<string, unknown>>;

  return {
    totalPlays: Number(totals?.total_plays || 0),
    totalListenedSec: Number(totals?.total_sec || 0),
    uniqueTracksPlayed: Number(totals?.unique_tracks || 0),
    topTracks: topTracksRows.map((r) => ({
      trackId: String(r.track_id),
      title: String(r.title),
      artist: String(r.artist),
      artworkUrl: String(r.artwork_url || ''),
      plays: Number(r.plays || 0),
      listenedSec: Number(r.listened_sec || 0),
    })),
    topArtists: topArtistsRows.map((r) => ({
      artist: String(r.artist),
      plays: Number(r.plays || 0),
      listenedSec: Number(r.listened_sec || 0),
    })),
    dailyActivity,
    recentEvents: recentRows.map(
      (r): ListeningEvent => ({
        id: Number(r.id),
        trackId: String(r.track_id),
        title: String(r.title),
        artist: String(r.artist),
        album: String(r.album),
        genre: String(r.genre || ''),
        artworkUrl: String(r.artwork_url || ''),
        playedAt: String(r.played_at),
        listenedSec: Number(r.listened_sec || 0),
        durationSec: Number(r.expected_duration_sec || 0),
        completed: Boolean(r.completed),
        status: (r.status as ListeningEvent['status']) || (r.completed ? 'completed' : 'started'),
        estimated: Boolean(r.estimated),
        sessionId: String(r.session_id || ''),
      })
    ),
  };
}

export function getStatsPlayLog(db: DatabaseSync): PlayLogPayload {
  const rows = db
    .prepare(
      `SELECT h.track_id, h.played_at, h.listened_sec, h.expected_duration_sec,
              h.completed, h.status, h.estimated, h.session_id,
              COALESCE(NULLIF(h.title_snapshot, ''), t.title, 'Unknown Track') AS title,
              COALESCE(NULLIF(h.artist_snapshot, ''), t.artist, 'Unknown Artist') AS artist,
              COALESCE(NULLIF(h.album_snapshot, ''), t.album, 'Single') AS album,
              COALESCE(NULLIF(h.genre_snapshot, ''), t.genre, 'Uncategorized') AS genre,
              COALESCE(t.artwork_url, '') AS artwork_url,
              COALESCE(t.duration_sec, 0) AS track_dur
       FROM listening_history h
       LEFT JOIN tracks t ON t.id = h.track_id
       ORDER BY h.played_at ASC, h.id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const tracks: PlayLogTrackMeta[] = [];
  const trackIdxMap = new Map<string, number>();
  const trackIdx: number[] = [];
  const atSec: number[] = [];
  const listenedSec: number[] = [];
  const durationSec: number[] = [];
  const status: ListeningEventStatus[] = [];
  const estimated: boolean[] = [];
  const sessionId: string[] = [];

  for (const r of rows) {
    const ms = Date.parse(String(r.played_at || ''));
    if (!Number.isFinite(ms)) continue;
    const tid = String(r.track_id || '');
    if (!tid) continue;

    let ti = trackIdxMap.get(tid);
    const dur = Number(r.expected_duration_sec || r.track_dur || 0);
    if (ti === undefined) {
      ti = tracks.length;
      trackIdxMap.set(tid, ti);
      tracks.push({
        id: tid,
        title: String(r.title || 'Unknown Track'),
        artist: String(r.artist || 'Unknown Artist'),
        album: String(r.album || 'Single'),
        genre: String(r.genre || 'Uncategorized'),
        artworkUrl: String(r.artwork_url || ''),
        durationSec: dur,
      });
    } else if (!tracks[ti].artworkUrl && r.artwork_url) {
      tracks[ti].artworkUrl = String(r.artwork_url);
    }

    const rawStatus = String(r.status || (r.completed ? 'completed' : 'started'));
    const normStatus: ListeningEventStatus =
      rawStatus === 'completed' || rawStatus === 'meaningful' || rawStatus === 'skipped' || rawStatus === 'started'
        ? rawStatus
        : 'started';

    trackIdx.push(ti);
    atSec.push(Math.floor(ms / 1000));
    listenedSec.push(Math.max(0, Number(r.listened_sec || 0)));
    durationSec.push(dur);
    status.push(normStatus);
    estimated.push(Boolean(r.estimated));
    sessionId.push(String(r.session_id || ''));
  }

  return {
    tracks,
    trackIdx,
    atSec,
    listenedSec,
    durationSec,
    status,
    estimated,
    sessionId,
  };
}

// --- Podcasts Repository ---

export function stablePodcastShowId(feedUrl: string): string {
  const hash = crypto.createHash('sha1').update(feedUrl.trim().toLowerCase()).digest('hex').slice(0, 16);
  return `podshow_${hash}`;
}

export function stablePodcastEpisodeId(showId: string, guid: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${showId}::${guid.trim()}`)
    .digest('hex')
    .slice(0, 18);
  return `podep_${hash}`;
}

function mapPodcastShowRow(r: Record<string, unknown>): PodcastShow {
  return {
    id: String(r.id),
    feedUrl: String(r.feed_url),
    title: String(r.title),
    author: String(r.author || ''),
    description: String(r.description || ''),
    artworkUrl: String(r.artwork_url || ''),
    websiteUrl: String(r.website_url || ''),
    language: String(r.language || 'en'),
    categories: JSON.parse(String(r.categories_json || '[]')),
    explicit: Boolean(r.explicit),
    etag: String(r.etag || ''),
    lastModified: String(r.last_modified || ''),
    lastFetchedAt: r.last_fetched_at ? String(r.last_fetched_at) : null,
    followed: Boolean(r.followed),
    followedAt: r.followed_at ? String(r.followed_at) : null,
    episodeCount: Number(r.episode_count || 0),
    downloadedCount: Number(r.downloaded_count || 0),
    inProgressCount: Number(r.in_progress_count || 0),
  };
}

function mapPodcastEpisodeRow(r: Record<string, unknown>): PodcastEpisode {
  const id = String(r.id);
  const dlStatus = String(r.download_status || 'none') as PodcastEpisode['downloadStatus'];
  const filePath = String(r.download_file_path || '');
  const downloaded = dlStatus === 'completed' && Boolean(filePath) && fs.existsSync(filePath);
  return {
    id,
    showId: String(r.show_id),
    showTitle: String(r.show_title || ''),
    showAuthor: String(r.show_author || ''),
    showArtworkUrl: String(r.show_artwork_url || ''),
    guid: String(r.guid),
    title: String(r.title),
    description: String(r.description || ''),
    publishedAt: String(r.published_at),
    publishedMs: Number(r.published_ms || 0),
    durationSec: Number(r.duration_sec || 0),
    audioUrl: String(r.audio_url),
    localAudioUrl: downloaded
      ? `/api/podcasts/episodes/${encodeURIComponent(id)}/local-audio`
      : `/api/podcasts/episodes/${encodeURIComponent(id)}/stream`,
    mimeType: String(r.mime_type || 'audio/mpeg'),
    fileSizeBytes: Number(r.file_size_bytes || 0),
    artworkUrl: String(r.artwork_url || r.show_artwork_url || ''),
    episodeNumber: r.episode_number !== null && r.episode_number !== undefined ? Number(r.episode_number) : null,
    seasonNumber: r.season_number !== null && r.season_number !== undefined ? Number(r.season_number) : null,
    explicit: Boolean(r.explicit),
    resumePosSec: Number(r.resume_pos_sec || 0),
    completed: Boolean(r.completed),
    downloaded,
    downloadStatus: downloaded ? 'completed' : dlStatus === 'completed' ? 'none' : dlStatus,
    downloadProgressPct: Number(r.download_progress_pct || 0),
    downloadError: r.download_error ? String(r.download_error) : null,
    localFilePath: filePath,
  };
}

export function upsertPodcastShowAndEpisodes(
  db: DatabaseSync,
  feed: ParsedPodcastFeed,
  opts?: { followed?: boolean; etag?: string; lastModified?: string }
): { showId: string; newEpisodesCount: number } {
  const showId = stablePodcastShowId(feed.feedUrl);
  const now = new Date().toISOString();
  const existingShow = db.prepare('SELECT id, followed, followed_at FROM podcast_shows WHERE id = ? OR feed_url = ?').get(
    showId,
    feed.feedUrl
  ) as { id: string; followed: number; followed_at: string | null } | undefined;

  const targetShowId = existingShow?.id || showId;
  const followed = opts?.followed !== undefined ? (opts.followed ? 1 : 0) : (existingShow?.followed ?? 0);
  const followedAt = followed ? (existingShow?.followed_at || now) : null;

  let newEpisodesCount = 0;
  db.exec('BEGIN;');
  try {
    db.prepare(
      `INSERT INTO podcast_shows
        (id, feed_url, title, author, description, artwork_url, website_url, language, categories_json,
         explicit, etag, last_modified, last_fetched_at, followed, followed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         author = excluded.author,
         description = excluded.description,
         artwork_url = CASE WHEN excluded.artwork_url != '' THEN excluded.artwork_url ELSE podcast_shows.artwork_url END,
         website_url = excluded.website_url,
         language = excluded.language,
         categories_json = excluded.categories_json,
         explicit = excluded.explicit,
         etag = COALESCE(NULLIF(excluded.etag, ''), podcast_shows.etag),
         last_modified = COALESCE(NULLIF(excluded.last_modified, ''), podcast_shows.last_modified),
         last_fetched_at = excluded.last_fetched_at,
         followed = CASE WHEN ? IS NOT NULL THEN excluded.followed ELSE podcast_shows.followed END,
         followed_at = COALESCE(podcast_shows.followed_at, excluded.followed_at)`
    ).run(
      targetShowId,
      feed.feedUrl,
      feed.title,
      feed.author,
      feed.descriptionText,
      feed.artworkUrl,
      feed.websiteUrl,
      feed.language,
      JSON.stringify(feed.categories || []),
      feed.explicit ? 1 : 0,
      opts?.etag || '',
      opts?.lastModified || '',
      now,
      followed,
      followedAt,
      now,
      opts?.followed !== undefined ? 1 : null
    );

    const checkExistStmt = db.prepare('SELECT id FROM podcast_episodes WHERE show_id = ? AND guid = ?');
    const upsertEpStmt = db.prepare(
      `INSERT INTO podcast_episodes
        (id, show_id, guid, title, description, published_at, published_ms, duration_sec, audio_url,
         mime_type, file_size_bytes, artwork_url, episode_number, season_number, explicit,
         resume_pos_sec, completed, last_played_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, ?)
       ON CONFLICT(show_id, guid) DO UPDATE SET
         title = excluded.title,
         description = excluded.description,
         published_at = excluded.published_at,
         published_ms = excluded.published_ms,
         duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE podcast_episodes.duration_sec END,
         audio_url = excluded.audio_url,
         mime_type = excluded.mime_type,
         file_size_bytes = excluded.file_size_bytes,
         artwork_url = CASE WHEN excluded.artwork_url != '' THEN excluded.artwork_url ELSE podcast_episodes.artwork_url END,
         episode_number = COALESCE(excluded.episode_number, podcast_episodes.episode_number),
         season_number = COALESCE(excluded.season_number, podcast_episodes.season_number),
         explicit = excluded.explicit,
         updated_at = excluded.updated_at`
    );

    for (const ep of feed.episodes) {
      const pre = checkExistStmt.get(targetShowId, ep.guid);
      if (!pre) newEpisodesCount += 1;
      const epId = stablePodcastEpisodeId(targetShowId, ep.guid);
      upsertEpStmt.run(
        epId,
        targetShowId,
        ep.guid,
        ep.title,
        ep.descriptionText,
        ep.publishedAtIso,
        ep.publishedAtMs,
        ep.durationSec,
        ep.audioUrl,
        ep.mimeType,
        ep.fileSizeBytes,
        ep.artworkUrl,
        ep.episodeNumber,
        ep.seasonNumber,
        ep.explicit ? 1 : 0,
        now
      );
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { showId: targetShowId, newEpisodesCount };
}

export function setPodcastShowFollow(db: DatabaseSync, showId: string, followed: boolean): PodcastShow | null {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE podcast_shows
     SET followed = ?, followed_at = CASE WHEN ? = 1 THEN COALESCE(followed_at, ?) ELSE NULL END
     WHERE id = ?`
  ).run(followed ? 1 : 0, followed ? 1 : 0, now, showId);
  return getPodcastShowById(db, showId);
}

const PODCAST_SHOW_SELECT = `
  SELECT s.*,
    (SELECT COUNT(*) FROM podcast_episodes e WHERE e.show_id = s.id) AS episode_count,
    (SELECT COUNT(*) FROM podcast_episodes e JOIN podcast_downloads d ON d.episode_id = e.id WHERE e.show_id = s.id AND d.status = 'completed') AS downloaded_count,
    (SELECT COUNT(*) FROM podcast_episodes e WHERE e.show_id = s.id AND e.resume_pos_sec > 8 AND e.completed = 0) AS in_progress_count
  FROM podcast_shows s
`;

export function getPodcastShowById(db: DatabaseSync, showId: string): PodcastShow | null {
  const row = db.prepare(`${PODCAST_SHOW_SELECT} WHERE s.id = ?`).get(showId) as
    | Record<string, unknown>
    | undefined;
  return row ? mapPodcastShowRow(row) : null;
}

export function getPodcastShowByFeedUrl(db: DatabaseSync, feedUrl: string): PodcastShow | null {
  const row = db.prepare(`${PODCAST_SHOW_SELECT} WHERE s.feed_url = ?`).get(feedUrl) as
    | Record<string, unknown>
    | undefined;
  return row ? mapPodcastShowRow(row) : null;
}

export function getPodcastShows(db: DatabaseSync, followedOnly = false): PodcastShow[] {
  const where = followedOnly ? 'WHERE s.followed = 1' : '';
  const rows = db
    .prepare(`${PODCAST_SHOW_SELECT} ${where} ORDER BY s.followed DESC, COALESCE(s.followed_at, s.created_at) DESC`)
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapPodcastShowRow);
}

const PODCAST_EPISODE_SELECT = `
  SELECT e.*,
         s.title AS show_title, s.author AS show_author, s.artwork_url AS show_artwork_url,
         COALESCE(d.status, 'none') AS download_status,
         COALESCE(d.progress_pct, 0) AS download_progress_pct,
         COALESCE(d.file_path, '') AS download_file_path,
         d.error AS download_error
  FROM podcast_episodes e
  JOIN podcast_shows s ON s.id = e.show_id
  LEFT JOIN podcast_downloads d ON d.episode_id = e.id
`;

export function getPodcastEpisodeById(db: DatabaseSync, episodeId: string): PodcastEpisode | null {
  const row = db.prepare(`${PODCAST_EPISODE_SELECT} WHERE e.id = ?`).get(episodeId) as
    | Record<string, unknown>
    | undefined;
  return row ? mapPodcastEpisodeRow(row) : null;
}

export function getPodcastShowDetail(
  db: DatabaseSync,
  showId: string,
  limit = 40,
  offset = 0
): { show: PodcastShow | null; episodes: PodcastEpisode[]; totalEpisodes: number; hasMore: boolean } {
  const show = getPodcastShowById(db, showId);
  if (!show) return { show: null, episodes: [], totalEpisodes: 0, hasMore: false };
  const rows = db
    .prepare(`${PODCAST_EPISODE_SELECT} WHERE e.show_id = ? ORDER BY e.published_ms DESC, e.id DESC LIMIT ? OFFSET ?`)
    .all(showId, limit, offset) as Array<Record<string, unknown>>;
  const episodes = rows.map(mapPodcastEpisodeRow);
  return {
    show,
    episodes,
    totalEpisodes: show.episodeCount,
    hasMore: offset + episodes.length < show.episodeCount,
  };
}

export function getFollowedLatestEpisodes(
  db: DatabaseSync,
  limit = 40,
  offset = 0
): { episodes: PodcastEpisode[]; total: number; hasMore: boolean } {
  const countRow = db
    .prepare(
      `SELECT COUNT(*) AS c FROM podcast_episodes e JOIN podcast_shows s ON s.id = e.show_id WHERE s.followed = 1`
    )
    .get() as { c: number };
  const total = Number(countRow?.c || 0);
  const rows = db
    .prepare(
      `${PODCAST_EPISODE_SELECT} WHERE s.followed = 1 ORDER BY e.published_ms DESC LIMIT ? OFFSET ?`
    )
    .all(limit, offset) as Array<Record<string, unknown>>;
  const episodes = rows.map(mapPodcastEpisodeRow);
  return { episodes, total, hasMore: offset + episodes.length < total };
}

export function getContinueListeningEpisodes(db: DatabaseSync, limit = 12): PodcastEpisode[] {
  const rows = db
    .prepare(
      `${PODCAST_EPISODE_SELECT}
       WHERE e.resume_pos_sec > 8 AND e.completed = 0
       ORDER BY COALESCE(e.last_played_at, e.updated_at) DESC
       LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map(mapPodcastEpisodeRow);
}

export function getDownloadedPodcastEpisodes(db: DatabaseSync): PodcastEpisode[] {
  const rows = db
    .prepare(
      `${PODCAST_EPISODE_SELECT}
       WHERE d.status IN ('queued', 'downloading', 'completed', 'failed')
       ORDER BY d.updated_at DESC`
    )
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapPodcastEpisodeRow);
}

export function savePodcastEpisodeProgress(
  db: DatabaseSync,
  episodeId: string,
  resumePosSec: number,
  completed?: boolean
): PodcastEpisode | null {
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT duration_sec, completed FROM podcast_episodes WHERE id = ?')
    .get(episodeId) as { duration_sec: number; completed: number } | undefined;
  if (!existing) return null;

  const cleanPos = Math.max(0, Number.isFinite(resumePosSec) ? resumePosSec : 0);
  const autoComplete =
    existing.duration_sec > 30 && cleanPos >= existing.duration_sec - Math.min(20, existing.duration_sec * 0.04);
  const nextCompleted = completed === true ? 1 : completed === false ? 0 : autoComplete ? 1 : existing.completed;

  db.prepare(
    `UPDATE podcast_episodes
     SET resume_pos_sec = ?, completed = ?, last_played_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(nextCompleted && completed ? 0 : cleanPos, nextCompleted, now, now, episodeId);
  return getPodcastEpisodeById(db, episodeId);
}

export function setPodcastDownloadState(
  db: DatabaseSync,
  episodeId: string,
  state: {
    status: 'none' | 'queued' | 'downloading' | 'completed' | 'failed';
    progressPct?: number;
    filePath?: string;
    fileSizeBytes?: number;
    error?: string | null;
  }
): void {
  const now = new Date().toISOString();
  if (state.status === 'none') {
    db.prepare('DELETE FROM podcast_downloads WHERE episode_id = ?').run(episodeId);
    return;
  }
  db.prepare(
    `INSERT INTO podcast_downloads (episode_id, status, progress_pct, file_path, file_size_bytes, error, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(episode_id) DO UPDATE SET
       status = excluded.status,
       progress_pct = excluded.progress_pct,
       file_path = CASE WHEN excluded.file_path != '' THEN excluded.file_path ELSE podcast_downloads.file_path END,
       file_size_bytes = CASE WHEN excluded.file_size_bytes > 0 THEN excluded.file_size_bytes ELSE podcast_downloads.file_size_bytes END,
       error = excluded.error,
       updated_at = excluded.updated_at`
  ).run(
    episodeId,
    state.status,
    Math.max(0, Math.min(100, Number(state.progressPct || 0))),
    state.filePath || '',
    Number(state.fileSizeBytes || 0),
    state.error || null,
    now
  );
}

export function generateId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(6).toString('hex')}`;
}

export function recordTrackSourceIdentities(
  db: DatabaseSync,
  trackId: string,
  identities: SourceIdentity[]
): void {
  if (!trackId || identities.length === 0) return;
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO track_source_identities (source_key, provider, source_id, track_id, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(source_key) DO UPDATE SET track_id = excluded.track_id`
  );
  for (const ident of identities) {
    stmt.run(ident.sourceKey, ident.provider, ident.sourceId, trackId, now);
  }
}

export interface ExistingTrackMatchResult {
  track: Track;
  matchedBy: 'source-identity' | 'isrc' | 'content-hash' | 'conservative-metadata';
  fileMissingOnDisk: boolean;
}

function isLocalTrackFilePresent(track: Track, libraryRoot: string): boolean {
  if (track.sourceType !== 'local') return true;
  if (!track.filePath) return false;
  const fullPath = path.resolve(libraryRoot, track.filePath);
  return isPathConfined(libraryRoot, fullPath, path.sep) && fs.existsSync(fullPath);
}

/**
 * Checks whether an incoming track/URL already exists in SQLite using strict priority:
 * 1. Persistent `track_source_identities` (Spotify ID, YouTube ID, ISRC, canonical URL)
 * 2. Direct ISRC match on `tracks.isrc`
 * 3. Exact SHA-256 `content_hash` match
 * 4. Conservative version-aware metadata match (never collapsing live/remaster/remix/different artists)
 *
 * Also checks disk presence for local tracks so missing files can be repaired instead of duplicated.
 */
export function findExistingTrackForImport(
  db: DatabaseSync,
  candidate: TrackMatchCandidate,
  options?: { libraryRoot?: string; preferLocalOnly?: boolean }
): ExistingTrackMatchResult | null {
  const libRoot = options?.libraryRoot || LIBRARY_ROOT;
  const preferLocalOnly = Boolean(options?.preferLocalOnly);
  const identities = extractSourceIdentities(candidate);

  const checkRow = (
    row: Record<string, unknown> | undefined,
    matchedBy: ExistingTrackMatchResult['matchedBy']
  ): ExistingTrackMatchResult | null => {
    if (!row) return null;
    const track = mapTrackRow(row);
    if (preferLocalOnly && track.sourceType !== 'local') return null;
    const fileMissingOnDisk = track.sourceType === 'local' ? !isLocalTrackFilePresent(track, libRoot) : false;
    return { track, matchedBy, fileMissingOnDisk };
  };

  // 1. Canonical source_key lookup
  if (identities.length > 0) {
    const byKey = db.prepare(
      `SELECT t.* FROM track_source_identities i
       JOIN tracks t ON t.id = i.track_id
       WHERE i.source_key = ?
       LIMIT 1`
    );
    for (const ident of identities) {
      const hit = checkRow(byKey.get(ident.sourceKey) as Record<string, unknown> | undefined, 'source-identity');
      if (hit) return hit;
    }
  }

  // 2. Direct ISRC match
  if (candidate.isrc) {
    const normIsrc = candidate.isrc.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (normIsrc.length === 12) {
      const row = db
        .prepare(
          `SELECT * FROM tracks WHERE isrc = ?
           ORDER BY CASE WHEN source_type = 'local' AND missing = 0 THEN 0 ELSE 1 END
           LIMIT 1`
        )
        .get(normIsrc) as Record<string, unknown> | undefined;
      const hit = checkRow(row, 'isrc');
      if (hit) return hit;
    }
  }

  // 3. Exact content_hash match
  if (candidate.contentHash) {
    const row = db
      .prepare("SELECT * FROM tracks WHERE content_hash = ? AND source_type = 'local' LIMIT 1")
      .get(candidate.contentHash) as Record<string, unknown> | undefined;
    const hit = checkRow(row, 'content-hash');
    if (hit) return hit;
  }

  // 4. Conservative version-aware metadata match (prefer valid local track over online stub)
  if (candidate.title && candidate.artist) {
    const allRows = db
      .prepare(
        `SELECT * FROM tracks
         ORDER BY CASE WHEN source_type = 'local' AND missing = 0 THEN 0 WHEN source_type = 'local' THEN 1 ELSE 2 END`
      )
      .all() as Array<Record<string, unknown>>;

    for (const row of allRows) {
      const track = mapTrackRow(row);
      if (preferLocalOnly && track.sourceType !== 'local') continue;
      if (
        areTracksConservativeMatch(
          { title: candidate.title, artist: candidate.artist, durationSec: candidate.durationSec },
          { title: track.title, artist: track.artist, durationSec: track.durationSec }
        )
      ) {
        const fileMissingOnDisk = track.sourceType === 'local' ? !isLocalTrackFilePresent(track, libRoot) : false;
        return { track, matchedBy: 'conservative-metadata', fileMissingOnDisk };
      }
    }
  }

  return null;
}

export interface PlaylistImportItemInput {
  id?: string;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  artworkUrl?: string;
  videoId?: string;
  spotifyId?: string;
  sourceUrl?: string;
  isrc?: string;
  provider?: string;
  encryptedMediaUrl?: string;
}

export interface PlaylistImportTransactionResult {
  playlistId: string;
  playlistName: string;
  trackIds: string[];
  addedCount: number;
  alreadyInLibraryCount: number;
  matchedLocalCount: number;
  failedCount: number;
  needsArtworkIds: string[];
}

/**
 * Atomically imports a list of tracks into a playlist:
 * - Reuses existing tracks via stable source identity / ISRC / conservative metadata match
 * - Never duplicates rows in `tracks` or duplicate memberships in `playlist_tracks`
 * - Preserves playlist ordering and reports added vs already-in-library vs failed counts
 */
export function importPlaylistItemsTransactional(
  db: DatabaseSync,
  params: {
    playlistName: string;
    playlistArtworkUrl?: string;
    items: PlaylistImportItemInput[];
    existingPlaylistId?: string;
    libraryRoot?: string;
  }
): PlaylistImportTransactionResult {
  const now = new Date().toISOString();
  const libRoot = params.libraryRoot || LIBRARY_ROOT;
  const plId = params.existingPlaylistId || generateId('pl');
  const plName = params.playlistName.trim() || 'Imported Playlist';

  const trackIds: string[] = [];
  const seenInPlaylist = new Set<string>();
  const needsArtworkIds: string[] = [];
  let addedCount = 0;
  let alreadyInLibraryCount = 0;
  let matchedLocalCount = 0;
  let failedCount = 0;

  const insertOnlineTrack = db.prepare(
    `INSERT OR IGNORE INTO tracks
      (id, title, artist, album, genre, year, duration_sec, file_path, format, sample_rate, bitrate, file_size,
       artwork_url, accent_color, liked, play_count, added_at, last_played_at, lyrics_raw, lyrics_provider,
       lyrics_offset_ms, source_type, missing, stream_url, external_id, provider_id, isrc)
     VALUES (?, ?, ?, ?, 'Music', NULL, ?, ?, 'Online Stream', 0, 0, 0, ?, '#e4e4e7', 0, 0, ?, NULL, '', 'Synced', 0, 'online', 0, '', ?, ?, ?)`
  );

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const item of params.items) {
      const cleanTitle = String(item.title || '').trim();
      if (!cleanTitle) {
        failedCount++;
        continue;
      }
      const cleanArtist = String(item.artist || 'Unknown Artist').trim();
      const identities = extractSourceIdentities({
        title: cleanTitle,
        artist: cleanArtist,
        durationSec: item.durationSec,
        videoId: item.videoId,
        spotifyId: item.spotifyId,
        sourceUrl: item.sourceUrl,
        isrc: item.isrc,
        provider: item.provider,
        encryptedMediaUrl: item.encryptedMediaUrl,
      });

      const existing = findExistingTrackForImport(
        db,
        {
          title: cleanTitle,
          artist: cleanArtist,
          durationSec: item.durationSec,
          videoId: item.videoId,
          spotifyId: item.spotifyId,
          sourceUrl: item.sourceUrl,
          isrc: item.isrc,
          provider: item.provider,
          encryptedMediaUrl: item.encryptedMediaUrl,
        },
        { libraryRoot: libRoot }
      );

      if (existing) {
        alreadyInLibraryCount++;
        if (existing.track.sourceType === 'local' && !existing.fileMissingOnDisk) {
          matchedLocalCount++;
        }
        recordTrackSourceIdentities(db, existing.track.id, identities);
        if (!seenInPlaylist.has(existing.track.id)) {
          seenInPlaylist.add(existing.track.id);
          trackIds.push(existing.track.id);
        }
        if (!existing.track.artworkUrl || existing.track.artworkUrl.includes('mosaic.scdn.co')) {
          needsArtworkIds.push(existing.track.id);
        }
        continue;
      }

      const idAlreadyUsed = item.id
        ? Boolean(db.prepare('SELECT 1 FROM tracks WHERE id = ?').get(item.id))
        : true;
      const trackId = item.id && !idAlreadyUsed ? item.id : generateId('imp');
      const virtualPath = `online://${trackId}`;
      const individualArtwork =
        item.artworkUrl && !item.artworkUrl.includes('mosaic.scdn.co') ? item.artworkUrl : '';
      const normIsrc = item.isrc ? item.isrc.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : '';

      insertOnlineTrack.run(
        trackId,
        cleanTitle,
        cleanArtist,
        String(item.album || plName).trim(),
        Number(item.durationSec || 0),
        virtualPath,
        individualArtwork,
        now,
        item.videoId || '',
        item.provider || 'catalog',
        normIsrc
      );
      rebuildTrackFts(db, trackId);
      recordTrackSourceIdentities(db, trackId, identities);
      addedCount++;

      if (!seenInPlaylist.has(trackId)) {
        seenInPlaylist.add(trackId);
        trackIds.push(trackId);
      }
      if (!individualArtwork) {
        needsArtworkIds.push(trackId);
      }
    }

    const existingPl = db.prepare('SELECT id FROM playlists WHERE id = ?').get(plId);
    const description = `Imported playlist · ${trackIds.length} tracks (${addedCount} new, ${alreadyInLibraryCount} already in library)`;
    if (!existingPl) {
      db.prepare(
        `INSERT INTO playlists (id, name, description, artwork_url, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)`
      ).run(plId, plName, description, params.playlistArtworkUrl || '', now, now);
    } else {
      db.prepare('UPDATE playlists SET description = ?, updated_at = ? WHERE id = ?').run(description, now, plId);
    }

    // Preserve exact order without duplicating playlist membership
    const maxPosRow = db
      .prepare('SELECT COALESCE(MAX(position), -1) AS max_pos FROM playlist_tracks WHERE playlist_id = ?')
      .get(plId) as { max_pos: number };
    let nextPos = Number(maxPosRow?.max_pos ?? -1) + 1;
    const addPlTrack = db.prepare(
      'INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)'
    );
    for (const tid of trackIds) {
      const res = addPlTrack.run(plId, tid, nextPos, now);
      if (Number(res.changes || 0) > 0) {
        nextPos++;
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return {
    playlistId: plId,
    playlistName: plName,
    trackIds,
    addedCount,
    alreadyInLibraryCount,
    matchedLocalCount,
    failedCount,
    needsArtworkIds,
  };
}

export interface PersistentLyricsCacheRow {
  cacheKey: string;
  status: 'hit' | 'not-found';
  provider: string;
  timing: string;
  payloadJson: string;
  updatedAt: string;
  expiresAtMs: number;
}

export function getPersistentLyricsCache(
  db: DatabaseSync,
  cacheKey: string,
  nowMs = Date.now()
): PersistentLyricsCacheRow | null {
  try {
    const row = db
      .prepare(
        `SELECT cache_key, status, provider, timing, payload_json, updated_at, expires_at_ms
         FROM lyrics_cache
         WHERE cache_key = ? AND expires_at_ms > ?
         LIMIT 1`
      )
      .get(cacheKey, nowMs) as
      | {
          cache_key: string;
          status: string;
          provider: string;
          timing: string;
          payload_json: string;
          updated_at: string;
          expires_at_ms: number;
        }
      | undefined;
    if (!row) return null;
    return {
      cacheKey: row.cache_key,
      status: row.status === 'not-found' ? 'not-found' : 'hit',
      provider: row.provider,
      timing: row.timing,
      payloadJson: row.payload_json,
      updatedAt: row.updated_at,
      expiresAtMs: Number(row.expires_at_ms),
    };
  } catch {
    return null;
  }
}

export function upsertPersistentLyricsCache(
  db: DatabaseSync,
  params: {
    cacheKey: string;
    titleNorm: string;
    artistNorm: string;
    isrc?: string;
    videoId?: string;
    status: 'hit' | 'not-found';
    provider?: string;
    timing?: string;
    payloadJson: string;
    ttlMs: number;
    nowMs?: number;
  }
): void {
  const nowMs = params.nowMs ?? Date.now();
  const updatedAt = new Date(nowMs).toISOString();
  const expiresAtMs = nowMs + Math.max(60_000, params.ttlMs);
  db.prepare(
    `INSERT INTO lyrics_cache (
       cache_key, title_norm, artist_norm, isrc, video_id, status, provider, timing, payload_json, updated_at, expires_at_ms
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(cache_key) DO UPDATE SET
       status = excluded.status,
       provider = excluded.provider,
       timing = excluded.timing,
       payload_json = excluded.payload_json,
       updated_at = excluded.updated_at,
       expires_at_ms = excluded.expires_at_ms`
  ).run(
    params.cacheKey,
    params.titleNorm,
    params.artistNorm,
    params.isrc || '',
    params.videoId || '',
    params.status,
    params.provider || '',
    params.timing || 'plain',
    params.payloadJson,
    updatedAt,
    expiresAtMs
  );

  // Bounded table pruning: remove expired rows and trim older entries above 2,500
  db.prepare('DELETE FROM lyrics_cache WHERE expires_at_ms <= ?').run(nowMs);
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM lyrics_cache').get() as { cnt: number };
  if (Number(countRow?.cnt || 0) > 2500) {
    db.prepare(
      `DELETE FROM lyrics_cache WHERE cache_key IN (
         SELECT cache_key FROM lyrics_cache ORDER BY updated_at ASC LIMIT 300
       )`
    ).run();
  }
}

export function deletePersistentLyricsCacheKey(db: DatabaseSync, cacheKey: string): void {
  db.prepare('DELETE FROM lyrics_cache WHERE cache_key = ?').run(cacheKey);
}

export function clearPersistentLyricsCache(db: DatabaseSync): number {
  const res = db.prepare('DELETE FROM lyrics_cache').run();
  return Number(res.changes || 0);
}
