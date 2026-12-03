import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  classifyStreamOrDownloadError,
  isStreamUrlExpired,
  redactSensitiveUrl,
} from '../core/errorHandling';
import {
  isPathConfined,
  MEDIA_STREAM_HOSTS,
  UPSTREAM_PROVIDER_HOSTS,
  validateSafeExternalUrl,
} from '../core/securityLogic';
import {
  buildDeterministicTrackFilename,
  buildInFlightKey,
  extractSourceIdentities,
} from '../core/trackIdentityLogic';
import type { DownloadJob, DownloadJobStatus } from '../core/types';
import {
  ARTWORK_CACHE_DIR,
  findExistingTrackForImport,
  generateId,
  getAllDownloads,
  LIBRARY_ROOT,
  recordTrackSourceIdentities,
} from './db';
import { detectFfmpegRuntime, selectDownloadStrategy, type DownloadStrategy } from './ffmpegRuntime';
import { indexAudioFile } from './libraryScanner';
import { resolveSpotdlPlayableStream } from './providers/spotdl';

const activeProcesses = new Map<string, ChildProcess>();
const inFlightKeyToJobId = new Map<string, string>();
const MAX_CONCURRENT = 2;
let runningCount = 0;

export interface EnqueueDownloadInput {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  bitrateKbps?: 320 | 246;
  durationSec?: number;
  videoId?: string;
  spotifyId?: string;
  sourceUrl?: string;
  isrc?: string;
  encryptedMediaUrl?: string;
  provider?: string;
  /** Optional overrides for isolated unit/integration tests */
  libraryRootOverride?: string;
  skipAutoPump?: boolean;
}

export interface EnqueueDownloadResult {
  job: DownloadJob;
  deduplicated: boolean;
  reason: 'queued' | 'already-in-library' | 'in-flight' | 'repairing-missing-file';
  existingTrackId?: string;
}

function updateJob(
  db: DatabaseSync,
  id: string,
  patch: Partial<{
    status: DownloadJobStatus;
    progressPct: number;
    trackId: string | null;
    error: string | null;
    completedAt: string | null;
  }>
) {
  const fields: string[] = [];
  const values: unknown[] = [];
  if (patch.status !== undefined) {
    fields.push('status = ?');
    values.push(patch.status);
  }
  if (patch.progressPct !== undefined) {
    fields.push('progress_pct = ?');
    values.push(Math.max(0, Math.min(100, Math.round(patch.progressPct))));
  }
  if (patch.trackId !== undefined) {
    fields.push('track_id = ?');
    values.push(patch.trackId);
  }
  if (patch.error !== undefined) {
    fields.push('error = ?');
    values.push(patch.error);
  }
  if (patch.completedAt !== undefined) {
    fields.push('completed_at = ?');
    values.push(patch.completedAt);
  }
  if (fields.length === 0) return;
  values.push(id);
  db.prepare(`UPDATE downloads SET ${fields.join(', ')} WHERE id = ?`).run(...(values as string[]));
}

async function fetchCoverArtTemp(artworkUrl: string): Promise<{ tempPath: string; cachedUrl: string } | null> {
  if (!artworkUrl || !artworkUrl.startsWith('http')) return null;
  const check = validateSafeExternalUrl(artworkUrl, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(artworkUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100 || buf.length > 6 * 1024 * 1024) return null;
    const ext = (res.headers.get('content-type') || '').includes('png') ? 'png' : 'jpg';
    const artHash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
    const fileName = `dl_art_${artHash}.${ext}`;
    const cachePath = path.join(ARTWORK_CACHE_DIR, fileName);
    if (!fs.existsSync(cachePath)) {
      fs.writeFileSync(cachePath, buf);
    }
    const tempPath = path.join(os.tmpdir(), `styopify_${artHash}_${process.pid}.${ext}`);
    fs.writeFileSync(tempPath, buf);
    return { tempPath, cachedUrl: `/api/artwork/${fileName}` };
  } catch {
    return null;
  }
}

/**
 * Enqueues a download with strict identity & concurrency deduplication:
 * 1. If an identical local track already exists with a healthy file on disk, reuses it immediately.
 * 2. If an identical download is already queued/active (in-flight), collapses onto that job.
 * 3. If an existing local track's audio file is missing on disk, queues a repair download targeting the same track ID.
 */
export function enqueueDownloadJobDetailed(
  db: DatabaseSync,
  input: EnqueueDownloadInput
): EnqueueDownloadResult {
  const libRoot = input.libraryRootOverride || LIBRARY_ROOT;
  const identities = extractSourceIdentities(input);
  const inFlightKey = buildInFlightKey(input);
  const now = new Date().toISOString();
  const bitrateKbps: 320 | 246 = input.bitrateKbps === 246 ? 246 : 320;

  // 1. Check in-memory and DB in-flight jobs to prevent concurrent duplicate downloads
  const activeId = inFlightKeyToJobId.get(inFlightKey);
  if (activeId) {
    const activeJob = getAllDownloads(db).find(
      (j) =>
        j.id === activeId &&
        (j.status === 'queued' || j.status === 'downloading' || j.status === 'encoding')
    );
    if (activeJob) {
      return { job: activeJob, deduplicated: true, reason: 'in-flight' };
    }
    inFlightKeyToJobId.delete(inFlightKey);
  }

  const dbInFlight = db
    .prepare(
      `SELECT id FROM downloads
       WHERE source_key = ? AND status IN ('queued', 'downloading', 'encoding')
       LIMIT 1`
    )
    .get(inFlightKey) as { id: string } | undefined;
  if (dbInFlight) {
    const existingJob = getAllDownloads(db).find((j) => j.id === dbInFlight.id);
    if (existingJob) {
      inFlightKeyToJobId.set(inFlightKey, existingJob.id);
      return { job: existingJob, deduplicated: true, reason: 'in-flight' };
    }
  }

  // 2. Check existing library tracks by canonical identity / ISRC / conservative metadata
  const existingMatch = findExistingTrackForImport(db, input, { libraryRoot: libRoot });
  if (existingMatch && existingMatch.track.sourceType === 'local' && !existingMatch.fileMissingOnDisk) {
    // Track is already downloaded and healthy on disk — persist any newly discovered source identities
    recordTrackSourceIdentities(db, existingMatch.track.id, identities);
    const completedId = generateId('dl');
    db.prepare(
      `INSERT INTO downloads (
         id, title, artist, album, artwork_url, bitrate_kbps, status, progress_pct,
         track_id, error, video_id, encrypted_media_url, provider, source_url, source_key, created_at, completed_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'completed', 100, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      completedId,
      existingMatch.track.title,
      existingMatch.track.artist,
      existingMatch.track.album,
      existingMatch.track.artworkUrl || input.artworkUrl || '',
      bitrateKbps,
      existingMatch.track.id,
      input.videoId || null,
      input.encryptedMediaUrl || null,
      input.provider || 'spotdl',
      input.sourceUrl || null,
      inFlightKey,
      now,
      now
    );
    return {
      job: getAllDownloads(db).find((j) => j.id === completedId)!,
      deduplicated: true,
      reason: 'already-in-library',
      existingTrackId: existingMatch.track.id,
    };
  }

  // Track is either new, an online stub to upgrade, or a local track whose file went missing
  const repairTrackId = existingMatch ? existingMatch.track.id : null;
  const reason: EnqueueDownloadResult['reason'] =
    existingMatch && existingMatch.fileMissingOnDisk ? 'repairing-missing-file' : 'queued';

  const id = generateId('dl');
  db.prepare(
    `INSERT INTO downloads (
       id, title, artist, album, artwork_url, bitrate_kbps, status, progress_pct,
       track_id, error, video_id, encrypted_media_url, provider, source_url, source_key, created_at, completed_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?, NULL, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(
    id,
    input.title.trim(),
    (input.artist || 'Unknown Artist').trim(),
    (input.album || 'Downloads').trim(),
    input.artworkUrl || '',
    bitrateKbps,
    repairTrackId,
    input.videoId || null,
    input.encryptedMediaUrl || null,
    input.provider || 'spotdl',
    input.sourceUrl || null,
    inFlightKey,
    now
  );

  inFlightKeyToJobId.set(inFlightKey, id);

  if (!input.skipAutoPump) {
    void pumpQueue(db, input.durationSec || 210);
  }
  return {
    job: getAllDownloads(db).find((j) => j.id === id)!,
    deduplicated: false,
    reason,
    existingTrackId: repairTrackId || undefined,
  };
}

export function enqueueDownloadJob(db: DatabaseSync, input: EnqueueDownloadInput): DownloadJob {
  return enqueueDownloadJobDetailed(db, input).job;
}

export function retryDownloadJob(db: DatabaseSync, id: string): DownloadJob | null {
  const row = db.prepare('SELECT id, source_key FROM downloads WHERE id = ?').get(id) as
    | { id: string; source_key: string | null }
    | undefined;
  if (!row) return null;
  if (row.source_key) {
    inFlightKeyToJobId.set(row.source_key, id);
  }
  updateJob(db, id, { status: 'queued', progressPct: 0, error: null, completedAt: null });
  void pumpQueue(db, 210);
  return getAllDownloads(db).find((j) => j.id === id) || null;
}

export function cancelOrDeleteDownloadJob(db: DatabaseSync, id: string): void {
  const proc = activeProcesses.get(id);
  if (proc && !proc.killed) {
    proc.kill('SIGKILL');
    activeProcesses.delete(id);
  }
  const row = db.prepare('SELECT source_key FROM downloads WHERE id = ?').get(id) as
    | { source_key: string | null }
    | undefined;
  if (row?.source_key && inFlightKeyToJobId.get(row.source_key) === id) {
    inFlightKeyToJobId.delete(row.source_key);
  }
  db.prepare('DELETE FROM downloads WHERE id = ?').run(id);
}

/**
 * Releases the in-flight key after a job fails or finishes (exported for tests).
 */
export function releaseInFlightKey(sourceKey: string | null | undefined, jobId: string): void {
  if (sourceKey && inFlightKeyToJobId.get(sourceKey) === jobId) {
    inFlightKeyToJobId.delete(sourceKey);
  }
}

async function pumpQueue(db: DatabaseSync, durationHintSec: number): Promise<void> {
  if (runningCount >= MAX_CONCURRENT) return;
  const nextRow = db
    .prepare("SELECT * FROM downloads WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1")
    .get() as Record<string, unknown> | undefined;
  if (!nextRow) return;

  runningCount++;
  try {
    await executeDownloadJob(db, nextRow, durationHintSec);
  } finally {
    runningCount = Math.max(0, runningCount - 1);
    void pumpQueue(db, 210);
  }
}

async function executeDownloadJob(
  db: DatabaseSync,
  row: Record<string, unknown>,
  durationHintSec: number
): Promise<void> {
  const id = String(row.id);
  const title = String(row.title);
  const artist = String(row.artist);
  const album = String(row.album || 'Downloads');
  const artworkUrl = String(row.artwork_url || '');
  const encodeKbps: 320 | 246 = Number(row.bitrate_kbps) === 246 ? 246 : 320;
  const sourceKey = row.source_key ? String(row.source_key) : null;
  const sourceUrl = row.source_url ? String(row.source_url) : undefined;
  const repairTrackId = row.track_id ? String(row.track_id) : undefined;

  const identities = extractSourceIdentities({
    title,
    artist,
    videoId: row.video_id ? String(row.video_id) : undefined,
    encryptedMediaUrl: row.encrypted_media_url ? String(row.encrypted_media_url) : undefined,
    provider: row.provider ? String(row.provider) : undefined,
    sourceUrl,
  });

  updateJob(db, id, { status: 'downloading', progressPct: 10, error: null });

  const ffmpegRuntime = await detectFfmpegRuntime();

  let resolved = await resolveSpotdlPlayableStream(db, {
    title,
    artist,
    durationSec: durationHintSec > 0 ? durationHintSec : undefined,
    videoId: row.video_id ? String(row.video_id) : undefined,
    encryptedMediaUrl: row.encrypted_media_url ? String(row.encrypted_media_url) : undefined,
    provider: row.provider ? String(row.provider) : undefined,
    targetBitrate: encodeKbps,
  });

  if (!resolved.ok || !resolved.upstreamUrl) {
    releaseInFlightKey(sourceKey, id);
    updateJob(db, id, {
      status: 'failed',
      error: `SOURCE_UNAVAILABLE: ${redactSensitiveUrl(
        resolved.error || 'Unable to find a verified playable audio source for this track right now.'
      )}`,
    });
    return;
  }

  if (resolved.matchedVideoId) {
    const matchedIds = extractSourceIdentities({ title, artist, videoId: resolved.matchedVideoId });
    for (const mi of matchedIds) {
      if (!identities.some((i) => i.sourceKey === mi.sourceKey)) {
        identities.push(mi);
      }
    }
  }

  const downloadsDir = path.resolve(LIBRARY_ROOT, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const cover = await fetchCoverArtTemp(artworkUrl);

  const runCandidateDownload = async (
    candidate: { url: string; mimeType?: string; userAgent?: string; isHls?: boolean },
    strategy: Exclude<DownloadStrategy, { mode: 'unavailable' }>,
    partPath: string
  ): Promise<void> => {
    if (isStreamUrlExpired(candidate.url, 30)) {
      throw new Error('STREAM_URL_EXPIRED: Signed stream URL expired prior to download.');
    }
    const check = validateSafeExternalUrl(candidate.url, MEDIA_STREAM_HOSTS);
    if (!check.ok) {
      throw new Error(check.reason || 'Stream host blocked.');
    }

    const ua =
      candidate.userAgent ||
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36';
    const isGoogleVideo = /googlevideo\.com/i.test(candidate.url);

    if (strategy.mode === 'direct-save') {
      updateJob(db, id, { status: 'downloading', progressPct: 35 });
      const headers: Record<string, string> = { 'User-Agent': ua };
      if (isGoogleVideo) {
        headers.Origin = 'https://www.youtube.com';
        headers.Referer = 'https://www.youtube.com/';
      }
      const res = await fetch(candidate.url, { headers, signal: AbortSignal.timeout(110_000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} while downloading media stream`);
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/json')) {
        throw new Error('Upstream returned non-audio content instead of an audio stream.');
      }
      const contentLength = Number(res.headers.get('content-length') || 0);
      if (res.body) {
        const ws = fs.createWriteStream(partPath);
        const reader = res.body.getReader();
        let written = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              ws.write(Buffer.from(value));
              written += value.length;
              if (contentLength > 0) {
                const pct = Math.min(96, 35 + (written / contentLength) * 60);
                updateJob(db, id, { progressPct: pct });
              }
            }
          }
          await new Promise<void>((resEnd, rejEnd) => {
            ws.end(() => resEnd());
            ws.on('error', rejEnd);
          });
        } catch (err) {
          ws.destroy();
          throw err;
        }
        if (written < 2048) {
          throw new Error('Downloaded audio file was empty or incomplete.');
        }
      } else {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 2048) {
          throw new Error('Downloaded audio file was empty or incomplete.');
        }
        fs.writeFileSync(partPath, buf);
      }
      return;
    }

    updateJob(db, id, { status: 'encoding', progressPct: 28 });
    const args: string[] = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-progress',
      'pipe:1',
      '-user_agent',
      ua,
    ];
    if (isGoogleVideo) {
      args.push('-headers', 'Origin: https://www.youtube.com\r\nReferer: https://www.youtube.com/\r\n');
    }
    args.push('-i', candidate.url);

    if (strategy.mode === 'ffmpeg-mp3') {
      if (cover) {
        args.push('-i', cover.tempPath, '-map', '0:a', '-map', '1:v', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic');
      } else {
        args.push('-vn');
      }
      args.push(
        '-c:a',
        'libmp3lame',
        '-b:a',
        `${encodeKbps}k`,
        '-id3v2_version',
        '3',
        '-metadata',
        `title=${title.slice(0, 140)}`,
        '-metadata',
        `artist=${artist.slice(0, 140)}`,
        '-metadata',
        `album=${album.slice(0, 140)}`,
        partPath
      );
    } else if (strategy.mode === 'ffmpeg-aac') {
      args.push(
        '-vn',
        '-c:a',
        'aac',
        '-b:a',
        `${encodeKbps}k`,
        '-metadata',
        `title=${title.slice(0, 140)}`,
        '-metadata',
        `artist=${artist.slice(0, 140)}`,
        '-metadata',
        `album=${album.slice(0, 140)}`,
        partPath
      );
    } else {
      args.push(
        '-vn',
        '-c:a',
        'copy',
        '-metadata',
        `title=${title.slice(0, 140)}`,
        '-metadata',
        `artist=${artist.slice(0, 140)}`,
        '-metadata',
        `album=${album.slice(0, 140)}`,
        partPath
      );
    }

    await new Promise<void>((resolve, reject) => {
      const child = spawn(strategy.ffmpegPath, args, { shell: false });
      activeProcesses.set(id, child);
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Audio encoding timed out.'));
      }, 110000);

      child.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        const match = text.match(/out_time_us=(\d+)/);
        if (match) {
          const outSec = Number(match[1]) / 1_000_000;
          const pct = Math.min(96, 30 + (outSec / Math.max(30, durationHintSec)) * 66);
          updateJob(db, id, { progressPct: pct });
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        activeProcesses.delete(id);
        const validFile = fs.existsSync(partPath) && fs.statSync(partPath).size >= 2048;
        if (code === 0 && validFile) {
          resolve();
        } else {
          reject(new Error(stderr.trim() || `Encoder exited with status ${code}`));
        }
      });
    });
  };

  let activePartPath: string | null = null;
  let finalPath: string | null = null;
  let lastAttemptUrl = resolved.upstreamUrl;

  try {
    const attemptQueue: Array<{ url: string; mimeType?: string; userAgent?: string; isHls?: boolean }> = [
      {
        url: resolved.upstreamUrl,
        mimeType: resolved.mimeType,
        userAgent: resolved.userAgent,
        isHls: resolved.isHls,
      },
      ...(resolved.fallbackSources || []),
    ];

    let succeeded = false;
    let lastError: unknown = null;
    let didFreshRetry = false;

    for (let idx = 0; idx < attemptQueue.length; idx++) {
      const candidate = attemptQueue[idx];
      lastAttemptUrl = candidate.url;
      const strategy = selectDownloadStrategy({
        runtime: ffmpegRuntime,
        mimeType: candidate.mimeType,
        isHls: candidate.isHls,
        bitrateKbps: encodeKbps,
      });
      if (strategy.mode === 'unavailable') {
        lastError = new Error(`${strategy.code}: ${strategy.reason}`);
        continue;
      }

      const extNoDot = strategy.outputExt.replace(/^\./, '');
      const finalFilename = buildDeterministicTrackFilename({
        title,
        artist,
        bitrateKbps: encodeKbps,
        identities,
        ext: extNoDot,
      });
      finalPath = path.resolve(downloadsDir, finalFilename);
      activePartPath = path.resolve(downloadsDir, `.part_${id}${strategy.outputExt}`);

      if (
        !isPathConfined(LIBRARY_ROOT, finalPath, path.sep) ||
        !isPathConfined(LIBRARY_ROOT, activePartPath, path.sep)
      ) {
        throw new Error('Output path failed library confinement check.');
      }

      try {
        await runCandidateDownload(candidate, strategy, activePartPath);
        succeeded = true;
        break;
      } catch (err) {
        lastError = err;
        try {
          if (activePartPath && fs.existsSync(activePartPath)) fs.unlinkSync(activePartPath);
        } catch {
          // ignore cleanup failure
        }

        const rawMsg = err instanceof Error ? err.message : String(err);
        const classified = classifyStreamOrDownloadError(rawMsg, { streamUrl: candidate.url });

        // On 403/410/expired, do ONE controlled fresh re-resolution pivoting away from failing YouTube signed URLs
        if (
          !didFreshRetry &&
          classified.retryable &&
          classified.shouldInvalidateUrl &&
          idx === attemptQueue.length - 1
        ) {
          didFreshRetry = true;
          const isGoogleVideo = /googlevideo\.com/i.test(candidate.url);
          const refreshed = await resolveSpotdlPlayableStream(db, {
            title,
            artist,
            durationSec: durationHintSec > 0 ? durationHintSec : undefined,
            videoId: isGoogleVideo ? undefined : row.video_id ? String(row.video_id) : undefined,
            encryptedMediaUrl: row.encrypted_media_url ? String(row.encrypted_media_url) : undefined,
            provider: isGoogleVideo ? undefined : row.provider ? String(row.provider) : undefined,
            targetBitrate: encodeKbps,
            skipYouTube: isGoogleVideo,
          });
          if (refreshed.ok && refreshed.upstreamUrl && refreshed.upstreamUrl !== candidate.url) {
            attemptQueue.push({
              url: refreshed.upstreamUrl,
              mimeType: refreshed.mimeType,
              userAgent: refreshed.userAgent,
              isHls: refreshed.isHls,
            });
          }
        }
      }
    }

    if (!succeeded || !activePartPath || !finalPath || !fs.existsSync(activePartPath)) {
      throw lastError || new Error('Unable to download audio stream.');
    }

    // Atomically move verified temp file into deterministic path and index with dedup/repair
    fs.renameSync(activePartPath, finalPath);
    activePartPath = null;

    const indexed = await indexAudioFile(finalPath, {
      title,
      artist,
      album,
      artworkUrl: cover?.cachedUrl || artworkUrl,
      repairTrackId,
      identities,
    });

    // If SHA-256 content-hash matched a different already-existing healthy file, remove redundant file
    if (indexed.status === 'duplicate') {
      const existingRow = db
        .prepare('SELECT file_path FROM tracks WHERE id = ?')
        .get(indexed.trackId) as { file_path: string } | undefined;
      if (existingRow) {
        const existingFull = path.resolve(LIBRARY_ROOT, existingRow.file_path);
        if (existingFull !== finalPath && fs.existsSync(existingFull) && fs.existsSync(finalPath)) {
          try {
            fs.unlinkSync(finalPath);
          } catch {
            // ignore cleanup failure
          }
        }
      }
    }

    updateJob(db, id, {
      status: 'completed',
      progressPct: 100,
      trackId: indexed.trackId,
      error: null,
      completedAt: new Date().toISOString(),
    });
  } catch (err) {
    try {
      if (activePartPath && fs.existsSync(activePartPath)) fs.unlinkSync(activePartPath);
    } catch {
      // ignore cleanup error
    }
    const stillExists = db.prepare('SELECT id FROM downloads WHERE id = ?').get(id);
    if (stillExists) {
      const rawMsg = err instanceof Error ? err.message : 'Download failed.';
      const classified = classifyStreamOrDownloadError(rawMsg, { streamUrl: lastAttemptUrl });
      updateJob(db, id, {
        status: 'failed',
        error: `${classified.code}: ${classified.userMessage}`,
      });
    }
  } finally {
    releaseInFlightKey(sourceKey, id);
    if (cover) {
      try {
        if (fs.existsSync(cover.tempPath)) fs.unlinkSync(cover.tempPath);
      } catch {
        // ignore
      }
    }
  }
}
