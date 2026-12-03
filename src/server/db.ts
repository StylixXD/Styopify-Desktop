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
  type StyopifyModule,
  type PlaybackPersistedState,
  type Playlist,
  type ScrobbleQueueStats,
  type Track,
  type WatchedFolder,
} from '../core/types';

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

  const recentRows = db
    .prepare(
      `SELECT h.id, h.track_id, h.played_at, h.listened_sec, h.completed, t.title, t.artist, t.album, t.artwork_url
       FROM listening_history h
       JOIN tracks t ON t.id = h.track_id
       ORDER BY h.played_at DESC
       LIMIT 40`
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
    recentEvents: recentRows.map(
      (r): ListeningEvent => ({
        id: Number(r.id),
        trackId: String(r.track_id),
        title: String(r.title),
        artist: String(r.artist),
        album: String(r.album),
        artworkUrl: String(r.artwork_url || ''),
        playedAt: String(r.played_at),
        listenedSec: Number(r.listened_sec || 0),
        completed: Boolean(r.completed),
      })
    ),
  };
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
     VALUES (?, ?, ?, ?, 'Music', NULL, ?, ?, '320 kbps', 44100, 320000, 0, ?, '#e4e4e7', 0, 0, ?, NULL, '', 'Synced', 0, 'online', 0, '', ?, ?, ?)`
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
