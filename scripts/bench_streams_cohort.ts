import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../src/server/db';
import { invalidateResolvedPlayableCache, resolveSpotdlPlayableStream } from '../src/server/providers/spotdl';
import { invalidateYtMusicAudioCache } from '../src/server/providers/innertube';
import { streamUpstreamWithSafeRedirects } from '../src/server/httpPool';

interface CohortTrack {
  id: string;
  bucket: 'popular-en' | 'hindi' | 'international' | 'indie-instrumental' | 'incomplete-meta' | 'with-video-id';
  title: string;
  artist: string;
  durationSec?: number;
  videoId?: string;
}

const COHORT: CohortTrack[] = [
  // 1. Popular English
  { id: 'pop-1', bucket: 'popular-en', title: 'Blinding Lights', artist: 'The Weeknd', durationSec: 200 },
  { id: 'pop-2', bucket: 'popular-en', title: 'As It Was', artist: 'Harry Styles', durationSec: 167 },
  { id: 'pop-3', bucket: 'popular-en', title: 'Levitating', artist: 'Dua Lipa', durationSec: 203 },
  { id: 'pop-4', bucket: 'popular-en', title: 'Heat Waves', artist: 'Glass Animals', durationSec: 239 },
  { id: 'pop-5', bucket: 'popular-en', title: 'Starboy', artist: 'The Weeknd, Daft Punk', durationSec: 230 },
  { id: 'pop-6', bucket: 'popular-en', title: 'Counting Stars', artist: 'OneRepublic', durationSec: 257 },
  { id: 'pop-7', bucket: 'popular-en', title: 'Someone You Loved', artist: 'Lewis Capaldi', durationSec: 182 },
  // 2. Hindi Classics & Modern
  { id: 'hi-1', bucket: 'hindi', title: 'Dekha Tumko Jabse', artist: 'Kumar Sanu', durationSec: 311 },
  { id: 'hi-2', bucket: 'hindi', title: 'Naina Da Kya Kasoor', artist: 'Amit Trivedi', durationSec: 210 },
  { id: 'hi-3', bucket: 'hindi', title: 'Tum Hi Ho', artist: 'Arijit Singh', durationSec: 262 },
  { id: 'hi-4', bucket: 'hindi', title: 'Kesariya', artist: 'Arijit Singh, Pritam', durationSec: 268 },
  { id: 'hi-5', bucket: 'hindi', title: 'Kun Faya Kun', artist: 'A.R. Rahman, Javed Ali, Mohit Chauhan', durationSec: 472 },
  { id: 'hi-6', bucket: 'hindi', title: 'Tujhe Dekha To', artist: 'Lata Mangeshkar, Kumar Sanu', durationSec: 301 },
  { id: 'hi-7', bucket: 'hindi', title: 'Pehla Nasha', artist: 'Udit Narayan, Sadhana Sargam', durationSec: 291 },
  // 3. International / Multi-script
  { id: 'intl-1', bucket: 'international', title: 'Idol', artist: 'YOASOBI', durationSec: 213 },
  { id: 'intl-2', bucket: 'international', title: 'Stay With Me', artist: 'Miki Matsubara', durationSec: 312 },
  { id: 'intl-3', bucket: 'international', title: 'Dynamite', artist: 'BTS', durationSec: 199 },
  { id: 'intl-4', bucket: 'international', title: 'Tamally Maak', artist: 'Amr Diab', durationSec: 270 },
  { id: 'intl-5', bucket: 'international', title: 'Despacito', artist: 'Luis Fonsi, Daddy Yankee', durationSec: 229 },
  { id: 'intl-6', bucket: 'international', title: 'Gruppa Krovi', artist: 'Kino', durationSec: 285 },
  // 4. Indie / Older / Classical / Jazz / Instrumental
  { id: 'ind-1', bucket: 'indie-instrumental', title: 'Impostor Syndrome', artist: 'Sidney Gish', durationSec: 294 },
  { id: 'ind-2', bucket: 'indie-instrumental', title: 'Aasha', artist: 'Dorwin John', durationSec: 137 },
  { id: 'ind-3', bucket: 'indie-instrumental', title: 'Holocene', artist: 'Bon Iver', durationSec: 336 },
  { id: 'ind-4', bucket: 'indie-instrumental', title: 'Nude', artist: 'Radiohead', durationSec: 255 },
  { id: 'ind-5', bucket: 'indie-instrumental', title: 'Experience', artist: 'Ludovico Einaudi', durationSec: 315 },
  { id: 'ind-6', bucket: 'indie-instrumental', title: 'So What', artist: 'Miles Davis', durationSec: 562 },
  // 5. Incomplete / noisy metadata (no duration, Unknown Artist, suffix clutter)
  { id: 'inc-1', bucket: 'incomplete-meta', title: 'Shape of You (Official Music Video)', artist: '' },
  { id: 'inc-2', bucket: 'incomplete-meta', title: 'Channa Mereya - From "Ae Dil Hai Mushkil"', artist: 'Unknown Artist' },
  { id: 'inc-3', bucket: 'incomplete-meta', title: 'Bohemian Rhapsody - Remastered 2011', artist: 'Queen' },
  { id: 'inc-4', bucket: 'incomplete-meta', title: 'Hotel California (2013 Remaster)', artist: '' },
  { id: 'inc-5', bucket: 'incomplete-meta', title: 'Voh Dekhnay Mein', artist: 'Ali Zafar' },
  // 6. Direct Video ID pre-supplied tracks
  { id: 'vid-1', bucket: 'with-video-id', title: 'The Night We Met', artist: 'Lord Huron', videoId: 'KtlgYxa6BMU', durationSec: 208 },
  { id: 'vid-2', bucket: 'with-video-id', title: 'Dreams', artist: 'Fleetwood Mac', videoId: 'mrZRURcb1cM', durationSec: 254 },
  { id: 'vid-3', bucket: 'with-video-id', title: 'I Thought I Saw Your Face Today', artist: 'She & Him', videoId: '7yR2n_cZ3qM', durationSec: 170 },
  { id: 'vid-4', bucket: 'with-video-id', title: 'Agar Tum Saath Ho', artist: 'Alka Yagnik, Arijit Singh', videoId: 'xRb8hxwN5zc', durationSec: 341 },
  { id: 'vid-5', bucket: 'with-video-id', title: 'Time', artist: 'Hans Zimmer', videoId: 'RxabLA7UQ9k', durationSec: 275 },
];

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function measureFirstAudioByte(
  url: string,
  userAgent: string | undefined,
  requiresOriginHeaders: boolean | undefined
): Promise<{ ok: boolean; status: number; ttfbMs: number; bytes: number; error?: string }> {
  const t0 = Date.now();
  try {
    const resp = await streamUpstreamWithSafeRedirects({
      url,
      userAgent,
      requiresOriginHeaders,
      rangeHeader: 'bytes=0-16383',
      timeoutMs: 8000,
    });
    if (resp.status >= 400) {
      resp.stream.resume();
      return { ok: false, status: resp.status, ttfbMs: Date.now() - t0, bytes: 0, error: `HTTP ${resp.status}` };
    }
    const bytes = await new Promise<number>((resolve) => {
      let count = 0;
      resp.stream.on('data', (chunk: Buffer) => {
        count += chunk.length;
        if (count >= 1024) {
          resp.abort();
          resolve(count);
        }
      });
      resp.stream.on('end', () => resolve(count));
      resp.stream.on('close', () => resolve(count));
      resp.stream.on('error', () => resolve(count));
    });
    return {
      ok: bytes >= 512,
      status: resp.status,
      ttfbMs: Date.now() - t0,
      bytes,
      error: bytes < 512 ? 'Empty first read' : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      ttfbMs: Date.now() - t0,
      bytes: 0,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

async function main() {
  const tmpDbPath = path.join(os.tmpdir(), `styopify-bench-${Date.now()}.db`);
  const db = new DatabaseSync(tmpDbPath);
  runMigrations(db);

  try {
    invalidateResolvedPlayableCache();
    invalidateYtMusicAudioCache();

    console.log(`=== COLD PASS (${COHORT.length} distinct tracks) ===`);
    const coldRows: Array<{
      id: string;
      bucket: string;
      title: string;
      ok: boolean;
      resolveMs: number;
      ttfbMs: number;
      totalMs: number;
      engine: string;
      httpStatus: number;
      error?: string;
    }> = [];

    for (const track of COHORT) {
      const tReq = Date.now();
      const resolved = await resolveSpotdlPlayableStream(db, {
        title: track.title,
        artist: track.artist || undefined,
        durationSec: track.durationSec,
        videoId: track.videoId,
        targetBitrate: 320,
        purpose: 'playback',
        bypassCache: true,
      });
      const resolveMs = Date.now() - tReq;

      let ttfbMs = 0;
      let httpStatus = 0;
      let byteOk = false;
      let byteErr: string | undefined;

      if (resolved.ok && resolved.upstreamUrl) {
        const byteCheck = await measureFirstAudioByte(
          resolved.upstreamUrl,
          resolved.userAgent,
          resolved.requiresOriginHeaders
        );
        ttfbMs = byteCheck.ttfbMs;
        httpStatus = byteCheck.status;
        byteOk = byteCheck.ok;
        byteErr = byteCheck.error;
      }

      const row = {
        id: track.id,
        bucket: track.bucket,
        title: track.title,
        ok: Boolean(resolved.ok && byteOk),
        resolveMs,
        ttfbMs,
        totalMs: resolveMs + ttfbMs,
        engine: resolved.engineUsed || 'Unavailable',
        httpStatus,
        error: byteErr || resolved.error,
      };
      coldRows.push(row);
      console.log(
        `[COLD] ${track.id.padEnd(7)} | ${row.ok ? 'OK  ' : 'FAIL'} | resolve=${String(row.resolveMs).padStart(4)}ms | byte=${String(row.ttfbMs).padStart(4)}ms | total=${String(row.totalMs).padStart(4)}ms | ${row.engine.padEnd(18)} | ${track.title}${row.error && !row.ok ? ` (${row.error})` : ''}`
      );
      await new Promise((r) => setTimeout(r, 250));
    }

    console.log(`\n=== WARM PASS (resolver cache populated; measuring resolver cache vs live upstream TTFB) ===`);
    const warmRows: typeof coldRows = [];
    for (const track of COHORT) {
      const tReq = Date.now();
      const resolved = await resolveSpotdlPlayableStream(db, {
        title: track.title,
        artist: track.artist || undefined,
        durationSec: track.durationSec,
        videoId: track.videoId,
        targetBitrate: 320,
        purpose: 'playback',
        bypassCache: false,
      });
      const resolveMs = Date.now() - tReq;

      let ttfbMs = 0;
      let httpStatus = 0;
      let byteOk = false;
      let byteErr: string | undefined;

      if (resolved.ok && resolved.upstreamUrl) {
        const byteCheck = await measureFirstAudioByte(
          resolved.upstreamUrl,
          resolved.userAgent,
          resolved.requiresOriginHeaders
        );
        ttfbMs = byteCheck.ttfbMs;
        httpStatus = byteCheck.status;
        byteOk = byteCheck.ok;
        byteErr = byteCheck.error;
      }

      const row = {
        id: track.id,
        bucket: track.bucket,
        title: track.title,
        ok: Boolean(resolved.ok && byteOk),
        resolveMs,
        ttfbMs,
        totalMs: resolveMs + ttfbMs,
        engine: resolved.engineUsed || 'Unavailable',
        httpStatus,
        error: byteErr || resolved.error,
      };
      warmRows.push(row);
      await new Promise((r) => setTimeout(r, 120));
    }

    const summarize = (label: string, rows: typeof coldRows) => {
      const okRows = rows.filter((r) => r.ok);
      const failRows = rows.filter((r) => !r.ok);
      const err403 = rows.filter((r) => r.httpStatus === 403).length;
      const timeouts = rows.filter((r) => /timeout|abort/i.test(r.error || '')).length;
      const resolveTimes = okRows.map((r) => r.resolveMs);
      const totalTimes = okRows.map((r) => r.totalMs);
      const providers = new Map<string, number>();
      for (const r of okRows) providers.set(r.engine, (providers.get(r.engine) || 0) + 1);

      console.log(`\n--- ${label} SUMMARY ---`);
      console.log(`Tracks tested: ${rows.length} | Succeeded: ${okRows.length} | Failed: ${failRows.length} | 403 count: ${err403} | Timeouts: ${timeouts}`);
      console.log(`Resolver ms: p50=${percentile(resolveTimes, 50)}ms p90=${percentile(resolveTimes, 90)}ms p95=${percentile(resolveTimes, 95)}ms`);
      console.log(`Resolve+FirstByte ms: p50=${percentile(totalTimes, 50)}ms p90=${percentile(totalTimes, 90)}ms p95=${percentile(totalTimes, 95)}ms`);
      console.log(`Providers: ${JSON.stringify(Object.fromEntries(providers))}`);

      const buckets = Array.from(new Set(rows.map((r) => r.bucket)));
      for (const b of buckets) {
        const bRows = rows.filter((r) => r.bucket === b);
        const bOk = bRows.filter((r) => r.ok);
        console.log(
          `  Bucket=${b.padEnd(18)}: ${bOk.length}/${bRows.length} ok, total p50=${percentile(bOk.map((x) => x.totalMs), 50)}ms`
        );
      }
    };

    summarize('COLD', coldRows);
    summarize('WARM', warmRows);
    assert.ok(coldRows.length === COHORT.length);
  } finally {
    try {
      db.close();
      if (fs.existsSync(tmpDbPath)) fs.unlinkSync(tmpDbPath);
    } catch {
      // ignore temp cleanup
    }
  }
}

void main();
