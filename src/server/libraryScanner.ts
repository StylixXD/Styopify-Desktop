import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { parseFile } from 'music-metadata';
import { SUPPORTED_AUDIO_EXTENSIONS } from '../core/dropImportLogic';
import { isPathConfined } from '../core/securityLogic';
import { extractSourceIdentities, type SourceIdentity } from '../core/trackIdentityLogic';
import {
  ARTWORK_CACHE_DIR,
  findExistingTrackForImport,
  generateId,
  getDb,
  LIBRARY_ROOT,
  recordTrackSourceIdentities,
} from './db';

export const SUPPORTED_EXTENSIONS = new Set<string>(SUPPORTED_AUDIO_EXTENSIONS);

export const MIME_BY_EXT: Record<string, string> = {
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.alac': 'audio/mp4',
};

const PALETTE = ['#8b5cf6', '#06b6d4', '#f59e0b', '#ec4899', '#10b981', '#3b82f6', '#ef4444'];

function pickAccentForString(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
}

function hashFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export interface ScanProgressState {
  scanning: boolean;
  totalFiles: number;
  processedFiles: number;
  addedCount: number;
  updatedCount: number;
  skippedDuplicates: number;
  missingCount: number;
  lastError: string | null;
}

export const scanState: ScanProgressState = {
  scanning: false,
  totalFiles: 0,
  processedFiles: 0,
  addedCount: 0,
  updatedCount: 0,
  skippedDuplicates: 0,
  missingCount: 0,
  lastError: null,
};

let cancelRequested = false;
const activeWatchers = new Map<string, fs.FSWatcher>();
const activeWatcherTimers = new Set<NodeJS.Timeout>();

export function cancelActiveScan(): void {
  cancelRequested = true;
}

/**
 * Returns all authorized local directories: the managed LIBRARY_ROOT plus any
 * external directories explicitly added by the user in `watched_folders`.
 */
export function getAuthorizedRoots(targetDb: DatabaseSync = getDb()): string[] {
  const roots = [path.resolve(LIBRARY_ROOT)];
  try {
    const rows = targetDb.prepare('SELECT path FROM watched_folders').all() as Array<{ path: string }>;
    for (const row of rows) {
      if (!row.path) continue;
      const abs = path.isAbsolute(row.path) ? path.resolve(row.path) : path.resolve(LIBRARY_ROOT, row.path);
      if (!roots.includes(abs)) roots.push(abs);
    }
  } catch {
    // ignore if table not ready
  }
  return roots;
}

/**
 * Confirms that a resolved file path is inside LIBRARY_ROOT or an explicitly user-authorized
 * watched folder (preserving security confinement while supporting Index-in-Place libraries).
 */
export function isPathInAuthorizedLibrary(resolvedPath: string, targetDb: DatabaseSync = getDb()): boolean {
  const normalized = path.resolve(resolvedPath);
  const roots = getAuthorizedRoots(targetDb);
  return roots.some((root) => isPathConfined(root, normalized, path.sep));
}

/**
 * Resolves a stored DB `file_path` (either relative to LIBRARY_ROOT or an absolute path inside
 * an authorized watched folder) to a verified safe absolute path, or returns null if rejected.
 */
export function resolveAuthorizedTrackFilePath(
  storedFilePath: string,
  targetDb: DatabaseSync = getDb()
): string | null {
  if (!storedFilePath) return null;
  const candidate = path.isAbsolute(storedFilePath)
    ? path.resolve(storedFilePath)
    : path.resolve(LIBRARY_ROOT, storedFilePath);
  if (!isPathInAuthorizedLibrary(candidate, targetDb)) {
    return null;
  }
  return candidate;
}

function collectAudioFilesRecursive(dir: string, acc: string[] = []): string[] {
  if (!fs.existsSync(dir)) return acc;
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectAudioFilesRecursive(full, acc);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SUPPORTED_EXTENSIONS.has(ext) && !entry.name.startsWith('.part_')) {
        acc.push(full);
      }
    }
  }
  return acc;
}

function findSidecarLyrics(audioFilePath: string): { raw: string; provider: string } | null {
  const base = audioFilePath.slice(0, -path.extname(audioFilePath).length);
  const candidates = [`${base}.lrc`, `${base}.txt`];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      try {
        const content = fs.readFileSync(candidate, 'utf8').trim();
        if (content.length > 0) {
          return { raw: content, provider: 'Local LRC' };
        }
      } catch {
        // Ignore unreadable sidecar
      }
    }
  }
  return null;
}

function cacheEmbeddedArtwork(
  trackId: string,
  picture?: { data: Uint8Array; format: string }
): string {
  if (!picture || !picture.data || picture.data.length === 0) return '';
  const ext = picture.format.includes('png')
    ? '.png'
    : picture.format.includes('webp')
      ? '.webp'
      : '.jpg';
  const filename = `${trackId}${ext}`;
  const outPath = path.resolve(ARTWORK_CACHE_DIR, filename);
  if (!isPathConfined(ARTWORK_CACHE_DIR, outPath, path.sep)) return '';
  fs.writeFileSync(outPath, picture.data);
  return `/api/artwork/${filename}`;
}

export interface IndexAudioFileOverrides {
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  repairTrackId?: string;
  isrc?: string;
  identities?: SourceIdentity[];
  /** Optional isolated DatabaseSync instance (used by unit tests) */
  dbOverride?: DatabaseSync;
  /** Optional isolated library root directory (used by unit tests) */
  libraryRootOverride?: string;
  /** When true, skips authorized-root check because caller explicitly verified or added folder */
  allowExternalPath?: boolean;
}

export async function indexAudioFile(
  absFilePath: string,
  overrides?: IndexAudioFileOverrides,
  targetDbParam?: DatabaseSync
): Promise<{ status: 'added' | 'updated' | 'duplicate' | 'repaired'; trackId: string }> {
  const targetDb = overrides?.dbOverride || targetDbParam || getDb();
  const effectiveLibraryRoot = overrides?.libraryRootOverride
    ? path.resolve(overrides.libraryRootOverride)
    : path.resolve(LIBRARY_ROOT);
  const resolved = path.resolve(absFilePath);

  const inEffectiveRoot = isPathConfined(effectiveLibraryRoot, resolved, path.sep);
  if (!overrides?.allowExternalPath && !inEffectiveRoot && !isPathInAuthorizedLibrary(resolved, targetDb)) {
    throw new Error('FILE_PERMISSION_DENIED: File path is outside authorized library folders.');
  }

  const ext = path.extname(resolved).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error(`UNSUPPORTED_FORMAT: Unsupported audio extension "${ext || 'none'}".`);
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EACCES' || code === 'EPERM') {
      throw new Error('FILE_PERMISSION_DENIED: Permission denied reading audio file.');
    }
    throw new Error(`IMPORT_FAILED: Unable to access audio file (${code || 'missing'}).`);
  }

  if (stat.size === 0) {
    throw new Error('UNSUPPORTED_FORMAT: File is empty (0 bytes).');
  }

  const storedPath = inEffectiveRoot ? path.relative(effectiveLibraryRoot, resolved) : resolved;
  const contentHash = await hashFileSha256(resolved);

  const existingByPath = targetDb
    .prepare('SELECT id, file_size, missing, content_hash FROM tracks WHERE file_path = ?')
    .get(storedPath) as
    | { id: string; file_size: number; missing: number; content_hash: string }
    | undefined;

  if (
    existingByPath &&
    existingByPath.file_size === stat.size &&
    existingByPath.content_hash === contentHash &&
    existingByPath.missing === 0
  ) {
    if (overrides?.identities && overrides.identities.length > 0) {
      recordTrackSourceIdentities(targetDb, existingByPath.id, overrides.identities);
    }
    return { status: 'duplicate', trackId: existingByPath.id };
  }

  // Deduplicate identical audio content already present in the library
  const existingByHash = targetDb
    .prepare("SELECT id, file_path, missing FROM tracks WHERE content_hash = ? AND source_type = 'local' LIMIT 1")
    .get(contentHash) as { id: string; file_path: string; missing: number } | undefined;

  if (existingByHash && existingByHash.file_path !== storedPath && !overrides?.repairTrackId) {
    const existingAbs = path.isAbsolute(existingByHash.file_path)
      ? resolveAuthorizedTrackFilePath(existingByHash.file_path, targetDb)
      : path.resolve(effectiveLibraryRoot, existingByHash.file_path);
    if (existingAbs && fs.existsSync(existingAbs)) {
      if (overrides?.identities && overrides.identities.length > 0) {
        recordTrackSourceIdentities(targetDb, existingByHash.id, overrides.identities);
      }
      return { status: 'duplicate', trackId: existingByHash.id };
    }
    // Repair stale/missing record to point to the valid file on disk
    targetDb
      .prepare('UPDATE tracks SET file_path = ?, file_size = ?, missing = 0 WHERE id = ?')
      .run(storedPath, stat.size, existingByHash.id);
    if (overrides?.identities && overrides.identities.length > 0) {
      recordTrackSourceIdentities(targetDb, existingByHash.id, overrides.identities);
    }
    return { status: 'repaired', trackId: existingByHash.id };
  }

  let title = overrides?.title || path.basename(resolved, ext).replace(/[_-]+/g, ' ').trim();
  let artist = overrides?.artist || 'Unknown Artist';
  let album = overrides?.album || 'Local Library';
  let genre = 'Uncategorized';
  let year: number | null = null;
  let durationSec = 0;
  let bitrate = 0;
  let sampleRate = 44100;
  const format = ext.replace('.', '').toUpperCase();
  let embeddedLyrics = '';
  let embeddedPicture: { data: Uint8Array; format: string } | undefined;

  try {
    const meta = await parseFile(resolved, { duration: true });
    if (meta.common.title && !overrides?.title) title = meta.common.title;
    if (meta.common.artist && !overrides?.artist) artist = meta.common.artist;
    if (meta.common.album && !overrides?.album) album = meta.common.album;
    const rawGenres =
      (meta.common as { genre?: string[]; genres?: string[] }).genre ||
      (meta.common as { genres?: string[] }).genres;
    if (rawGenres && rawGenres.length > 0) genre = rawGenres[0];
    if (meta.common.year) year = meta.common.year;
    if (meta.format.duration) durationSec = meta.format.duration;
    if (meta.format.bitrate) bitrate = Math.round(meta.format.bitrate);
    if (meta.format.sampleRate) sampleRate = meta.format.sampleRate;
    if (meta.common.picture && meta.common.picture.length > 0) {
      embeddedPicture = {
        data: meta.common.picture[0].data,
        format: meta.common.picture[0].format,
      };
    }
    if (meta.common.lyrics && meta.common.lyrics.length > 0) {
      const firstLyr = meta.common.lyrics[0] as unknown;
      if (typeof firstLyr === 'string') {
        embeddedLyrics = firstLyr;
      } else if (firstLyr && typeof firstLyr === 'object' && 'text' in firstLyr) {
        embeddedLyrics = String((firstLyr as { text?: string }).text || '');
      }
    }
  } catch {
    // Graceful fallback to filename + file stat metadata
  }

  const sidecar = findSidecarLyrics(resolved);
  const lyricsRaw = sidecar?.raw || embeddedLyrics || '';
  const lyricsProvider = sidecar ? sidecar.provider : embeddedLyrics ? 'Embedded Tag' : '';

  const derivedIdentities =
    overrides?.identities && overrides.identities.length > 0
      ? overrides.identities
      : extractSourceIdentities({
          title,
          artist,
          isrc: overrides?.isrc,
        });

  let repairTargetId = overrides?.repairTrackId || existingByPath?.id;
  if (!repairTargetId) {
    const matched = findExistingTrackForImport(targetDb, {
      title,
      artist,
      durationSec: durationSec || undefined,
      isrc: overrides?.isrc,
    });
    if (matched && (matched.fileMissingOnDisk || matched.track.sourceType === 'online')) {
      repairTargetId = matched.track.id;
    }
  }

  const trackId = repairTargetId || generateId('trk');
  const artworkUrl = cacheEmbeddedArtwork(trackId, embeddedPicture) || overrides?.artworkUrl || '';
  const accentColor = pickAccentForString(`${artist}-${album}`);
  const now = new Date().toISOString();
  const isrcVal = overrides?.isrc || '';

  const syncFts = () => {
    try {
      targetDb.prepare('DELETE FROM tracks_fts WHERE track_id = ?').run(trackId);
      targetDb
        .prepare('INSERT INTO tracks_fts (track_id, title, artist, album, genre) VALUES (?, ?, ?, ?, ?)')
        .run(trackId, title, artist, album, genre);
    } catch {
      // ignore if FTS table is absent in custom test DB
    }
  };

  if (existingByPath || repairTargetId) {
    const isRepair = Boolean(repairTargetId && !existingByPath);
    targetDb
      .prepare(
        `UPDATE tracks
         SET title = ?, artist = ?, album = ?, genre = ?, year = ?, duration_sec = ?,
             file_path = ?, file_size = ?, content_hash = ?, format = ?,
             bitrate = ?, sample_rate = ?,
             artwork_url = CASE WHEN ? != '' THEN ? ELSE artwork_url END,
             accent_color = ?,
             lyrics_raw = CASE WHEN ? != '' THEN ? ELSE lyrics_raw END,
             lyrics_provider = CASE WHEN ? != '' THEN ? ELSE lyrics_provider END,
             isrc = CASE WHEN ? != '' THEN ? ELSE isrc END,
             source_type = 'local',
             missing = 0
         WHERE id = ?`
      )
      .run(
        title,
        artist,
        album,
        genre,
        year,
        durationSec,
        storedPath,
        stat.size,
        contentHash,
        format,
        bitrate,
        sampleRate,
        artworkUrl,
        artworkUrl,
        accentColor,
        lyricsRaw,
        lyricsRaw,
        lyricsProvider,
        lyricsProvider,
        isrcVal,
        isrcVal,
        trackId
      );
    syncFts();
    recordTrackSourceIdentities(targetDb, trackId, derivedIdentities);
    return { status: isRepair ? 'repaired' : 'updated', trackId };
  }

  targetDb
    .prepare(
      `INSERT INTO tracks (
        id, title, artist, album, genre, year, duration_sec, file_path, file_size,
        content_hash, format, bitrate, sample_rate,
        artwork_url, accent_color, liked, play_count, last_played_at, added_at,
        lyrics_raw, lyrics_provider, lyrics_offset_ms, source_type, external_id, provider_id, isrc, missing
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL, ?, ?, ?, 0, 'local', '', 'local', ?, 0)`
    )
    .run(
      trackId,
      title,
      artist,
      album,
      genre,
      year,
      durationSec,
      storedPath,
      stat.size,
      contentHash,
      format,
      bitrate,
      sampleRate,
      artworkUrl,
      accentColor,
      now,
      lyricsRaw,
      lyricsProvider,
      isrcVal
    );

  syncFts();
  recordTrackSourceIdentities(targetDb, trackId, derivedIdentities);
  return { status: 'added', trackId };
}

export interface LocalImportReport {
  mode: 'in-place' | 'copy';
  addedCount: number;
  updatedCount: number;
  duplicateCount: number;
  failedCount: number;
  importedIds: string[];
  errors: Array<{ file: string; code: string; message: string }>;
  folderAdded?: string;
}

/**
 * Imports local file paths or folders using either:
 * - 'in-place': registers parent directory as an authorized watched folder and indexes files without copying
 * - 'copy': copies audio files safely into LIBRARY_ROOT/imports/ and indexes the managed copy
 */
export async function importLocalPaths(
  inputPaths: string[],
  options: { mode: 'in-place' | 'copy'; watchFolder?: boolean },
  targetDb: DatabaseSync = getDb()
): Promise<LocalImportReport> {
  const report: LocalImportReport = {
    mode: options.mode,
    addedCount: 0,
    updatedCount: 0,
    duplicateCount: 0,
    failedCount: 0,
    importedIds: [],
    errors: [],
  };

  const discoveredFiles: string[] = [];
  const registeredFolders = new Set<string>();

  const registerFolderInDb = (dirPath: string) => {
    const absDir = path.resolve(dirPath);
    if (registeredFolders.has(absDir)) return;
    registeredFolders.add(absDir);
    const existing = targetDb
      .prepare('SELECT id FROM watched_folders WHERE path = ?')
      .get(absDir) as { id: string } | undefined;
    if (!existing) {
      const folderId = generateId('fld');
      const label = path.basename(absDir) || absDir;
      targetDb
        .prepare(
          'INSERT INTO watched_folders (id, path, label, watch_enabled, last_scanned_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(folderId, absDir, label, options.watchFolder === false ? 0 : 1, new Date().toISOString());
      report.folderAdded = absDir;
    }
  };

  for (const rawPath of inputPaths) {
    if (!rawPath || typeof rawPath !== 'string') continue;
    const abs = path.resolve(rawPath);
    try {
      const st = fs.statSync(abs);
      if (st.isDirectory()) {
        if (options.mode === 'in-place') {
          registerFolderInDb(abs);
        }
        collectAudioFilesRecursive(abs, discoveredFiles);
      } else if (st.isFile()) {
        if (options.mode === 'in-place') {
          registerFolderInDb(path.dirname(abs));
        }
        discoveredFiles.push(abs);
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      report.failedCount++;
      report.errors.push({
        file: path.basename(abs) || rawPath,
        code: code === 'EACCES' || code === 'EPERM' ? 'FILE_PERMISSION_DENIED' : 'IMPORT_FAILED',
        message:
          code === 'EACCES' || code === 'EPERM'
            ? 'Permission denied accessing path.'
            : 'Path does not exist or could not be read.',
      });
    }
  }

  const importsDir = path.resolve(LIBRARY_ROOT, 'imports');
  if (options.mode === 'copy') {
    fs.mkdirSync(importsDir, { recursive: true });
  }

  for (const filePath of discoveredFiles) {
    const baseName = path.basename(filePath);
    const ext = path.extname(filePath).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.has(ext)) {
      report.failedCount++;
      report.errors.push({
        file: baseName,
        code: 'UNSUPPORTED_FORMAT',
        message: `Unsupported audio file format (${ext || 'unknown'}).`,
      });
      continue;
    }

    try {
      let targetPath = filePath;
      if (options.mode === 'copy') {
        // Preserve Unicode characters cleanly while avoiding path separators or collisions
        const cleanBase = baseName.replace(/[/\\:*?"<>|]/g, '_');
        let dest = path.resolve(importsDir, cleanBase);
        if (fs.existsSync(dest)) {
          const stem = path.basename(cleanBase, ext);
          const suffix = crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 6);
          dest = path.resolve(importsDir, `${stem}_${suffix}${ext}`);
        }
        if (!isPathConfined(LIBRARY_ROOT, dest, path.sep)) {
          throw new Error('FILE_PERMISSION_DENIED: Destination failed confinement check.');
        }
        fs.copyFileSync(filePath, dest);
        targetPath = dest;
      }

      const res = await indexAudioFile(
        targetPath,
        { allowExternalPath: options.mode === 'in-place' },
        targetDb
      );
      report.importedIds.push(res.trackId);
      if (res.status === 'added') report.addedCount++;
      else if (res.status === 'duplicate') report.duplicateCount++;
      else report.updatedCount++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import audio file.';
      const code = msg.startsWith('FILE_PERMISSION_DENIED')
        ? 'FILE_PERMISSION_DENIED'
        : msg.startsWith('UNSUPPORTED_FORMAT')
          ? 'UNSUPPORTED_FORMAT'
          : 'IMPORT_FAILED';
      report.failedCount++;
      report.errors.push({
        file: baseName,
        code,
        message: msg.replace(/^[A-Z_]+:\s*/, ''),
      });
    }
  }

  syncFolderWatchers(targetDb);
  return report;
}

export async function scanLocalLibrary(targetDb: DatabaseSync = getDb()): Promise<ScanProgressState> {
  if (scanState.scanning) return { ...scanState };

  cancelRequested = false;
  const roots = getAuthorizedRoots(targetDb);
  const allFiles: string[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const file of collectAudioFilesRecursive(root)) {
      const abs = path.resolve(file);
      const dedupKey = process.platform === 'win32' ? abs.toLowerCase() : abs;
      if (!seen.has(dedupKey)) {
        seen.add(dedupKey);
        allFiles.push(abs);
      }
    }
  }

  scanState.scanning = true;
  scanState.totalFiles = allFiles.length;
  scanState.processedFiles = 0;
  scanState.addedCount = 0;
  scanState.updatedCount = 0;
  scanState.skippedDuplicates = 0;
  scanState.missingCount = 0;
  scanState.lastError = null;

  try {
    const discoveredPaths = new Set<string>();
    for (const file of allFiles) {
      if (cancelRequested) break;
      const storedPath = isPathConfined(LIBRARY_ROOT, file, path.sep)
        ? path.relative(LIBRARY_ROOT, file)
        : path.resolve(file);
      discoveredPaths.add(process.platform === 'win32' ? storedPath.toLowerCase() : storedPath);
      try {
        const res = await indexAudioFile(file, undefined, targetDb);
        if (res.status === 'added') scanState.addedCount++;
        else if (res.status === 'updated' || res.status === 'repaired') scanState.updatedCount++;
        else scanState.skippedDuplicates++;
      } catch (err) {
        scanState.lastError = err instanceof Error ? err.message : 'Unknown scan error';
      }
      scanState.processedFiles++;
    }

    if (!cancelRequested) {
      const dbTracks = targetDb
        .prepare("SELECT id, file_path FROM tracks WHERE source_type = 'local'")
        .all() as Array<{ id: string; file_path: string }>;
      for (const row of dbTracks) {
        const abs = resolveAuthorizedTrackFilePath(row.file_path, targetDb);
        const exists = Boolean(abs && fs.existsSync(abs));
        const lookupPath = process.platform === 'win32' ? row.file_path.toLowerCase() : row.file_path;
        if (!discoveredPaths.has(lookupPath) && !exists) {
          targetDb.prepare('UPDATE tracks SET missing = 1 WHERE id = ?').run(row.id);
          scanState.missingCount++;
        }
      }
      const now = new Date().toISOString();
      targetDb.prepare('UPDATE watched_folders SET last_scanned_at = ?').run(now);
    }
  } finally {
    scanState.scanning = false;
  }

  return { ...scanState };
}

export function stopAllFolderWatchers(): void {
  for (const timer of activeWatcherTimers) {
    clearTimeout(timer);
  }
  activeWatcherTimers.clear();
  for (const watcher of activeWatchers.values()) {
    try {
      watcher.close();
    } catch {
      // ignore close errors
    }
  }
  activeWatchers.clear();
}

export function syncFolderWatchers(targetDb: DatabaseSync = getDb()): void {
  stopAllFolderWatchers();

  const folders = targetDb
    .prepare('SELECT id, path, watch_enabled FROM watched_folders')
    .all() as Array<{ id: string; path: string; watch_enabled: number }>;

  for (const folder of folders) {
    if (!folder.watch_enabled) continue;
    const absDir = path.isAbsolute(folder.path)
      ? path.resolve(folder.path)
      : path.resolve(LIBRARY_ROOT, folder.path);
    if (!fs.existsSync(absDir)) continue;
    try {
      let debounceTimer: NodeJS.Timeout | null = null;
      const watcher = fs.watch(absDir, { recursive: false }, () => {
        if (debounceTimer) {
          clearTimeout(debounceTimer);
          activeWatcherTimers.delete(debounceTimer);
        }
        debounceTimer = setTimeout(() => {
          if (debounceTimer) activeWatcherTimers.delete(debounceTimer);
          void scanLocalLibrary(targetDb);
        }, 700);
        activeWatcherTimers.add(debounceTimer);
      });
      watcher.on('error', () => {
        // Ignore OS watch errors gracefully
      });
      activeWatchers.set(folder.id, watcher);
    } catch {
      // fs.watch may be unsupported on some virtual filesystems
    }
  }
}
