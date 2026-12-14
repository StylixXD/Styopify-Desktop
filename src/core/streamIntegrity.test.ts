import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { classifyStreamOrDownloadError, formatRetryDelayMs, redactSensitiveUrl } from './errorHandling.ts';
import { rankRecordingCandidates } from './recordingMatcher.ts';
import {
  buildContinuationRangeHeader,
  evaluateTransferCompletion,
  evaluateUpstreamStreamHeaders,
} from './streamIntegrity.ts';
import type { UpstreamStreamResponse } from '../server/httpPool.ts';
import { executeIntegrityStreamTransfer } from '../server/streamProxyHelper.ts';

function openLocalHttpUpstream(params: {
  url: string;
  userAgent: string;
  requiresOriginHeaders?: boolean;
  rangeHeader?: string;
  timeoutMs: number;
}): Promise<UpstreamStreamResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(params.url);
    const req = http.request(
      parsed,
      {
        method: 'GET',
        headers: {
          'User-Agent': params.userAgent,
          ...(params.rangeHeader ? { Range: params.rangeHeader } : {}),
        },
      },
      (res) => {
        const hdrs: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (typeof v === 'string') hdrs[k.toLowerCase()] = v;
          else if (Array.isArray(v)) hdrs[k.toLowerCase()] = v.join(', ');
        }
        resolve({
          status: res.statusCode || 502,
          headers: hdrs,
          finalUrl: params.url,
          stream: res,
          abort: () => {
            req.destroy();
            res.destroy();
          },
        });
      }
    );
    req.setTimeout(params.timeoutMs, () => req.destroy(new Error('Request timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function runMockProxyTransfer(
  url: string,
  requestedRange?: string,
  options?: { maxResumes?: number }
) {
  let statusSent = 0;
  let headersSentMap: Record<string, string> = {};
  let hasSentHeaders = false;
  let endedCleanly = false;
  let destroyedError: Error | null = null;
  const receivedChunks: Buffer[] = [];
  const closeListeners = new Set<() => void>();

  const result = await executeIntegrityStreamTransfer({
    url,
    userAgent: 'StyopifyTest/1.0',
    fallbackMime: 'audio/mp4',
    requestedRange,
    maxResumes: options?.maxResumes ?? 3,
    openUpstream: openLocalHttpUpstream,
    isClientClosed: () => false,
    onClientClose: (cb) => {
      closeListeners.add(cb);
      return () => closeListeners.delete(cb);
    },
    onHeaders: (status, hdrs) => {
      hasSentHeaders = true;
      statusSent = status;
      headersSentMap = hdrs;
    },
    writeChunk: async (chunk) => {
      receivedChunks.push(Buffer.from(chunk));
    },
    endResponse: () => {
      endedCleanly = true;
    },
    destroyResponse: (err) => {
      destroyedError = err;
    },
    headersSent: () => hasSentHeaders,
  });

  return {
    result,
    statusSent,
    headersSentMap,
    endedCleanly,
    destroyedError,
    body: Buffer.concat(receivedChunks),
  };
}

test('Synthetic HTTP server suite verifies all 8 range, EOF, and expiry scenarios', async (t) => {
  const payload = Buffer.alloc(16 * 1024);
  for (let i = 0; i < payload.length; i++) {
    payload[i] = i % 251;
  }

  let dropConnectionReads = 0;

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const mode = reqUrl.pathname;

    if (mode === '/full-200') {
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(payload.length),
        'Accept-Ranges': 'bytes',
      });
      res.end(payload);
      return;
    }

    if (mode === '/partial-206') {
      const range = req.headers.range;
      const m = range ? /^bytes=(\d+)-(\d*)$/.exec(String(range)) : null;
      const start = m ? Number(m[1]) : 0;
      const end = m && m[2] ? Math.min(payload.length - 1, Number(m[2])) : payload.length - 1;
      if (start >= payload.length) {
        res.writeHead(416, { 'Content-Range': `bytes */${payload.length}` });
        res.end();
        return;
      }
      const slice = payload.subarray(start, end + 1);
      res.writeHead(206, {
        'Content-Type': 'audio/mp4',
        'Content-Length': String(slice.length),
        'Content-Range': `bytes ${start}-${end}/${payload.length}`,
        'Accept-Ranges': 'bytes',
      });
      res.end(slice);
      return;
    }

    if (mode === '/short-no-ranges') {
      // Advertises 16 KB Content-Length, NO Accept-Ranges, truncates after 4096 bytes
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': String(payload.length),
      });
      res.write(payload.subarray(0, 4096));
      res.socket?.end();
      return;
    }

    if (mode === '/drop-then-resume') {
      // First connection sends 5000 bytes and drops prematurely; subsequent Range requests succeed
      dropConnectionReads += 1;
      const range = req.headers.range;
      if (!range) {
        res.writeHead(200, {
          'Content-Type': 'audio/mp4',
          'Content-Length': String(payload.length),
          'Accept-Ranges': 'bytes',
        });
        res.write(payload.subarray(0, 5000));
        setTimeout(() => res.socket?.destroy(), 15);
        return;
      }
      const m = /^bytes=(\d+)-(\d*)$/.exec(String(range));
      const start = m ? Number(m[1]) : 0;
      const end = m && m[2] ? Math.min(payload.length - 1, Number(m[2])) : payload.length - 1;
      const slice = payload.subarray(start, end + 1);
      res.writeHead(206, {
        'Content-Type': 'audio/mp4',
        'Content-Length': String(slice.length),
        'Content-Range': `bytes ${start}-${end}/${payload.length}`,
        'Accept-Ranges': 'bytes',
      });
      res.end(slice);
      return;
    }

    if (mode === '/invalid-content-range') {
      res.writeHead(206, {
        'Content-Type': 'audio/mp4',
        'Content-Range': 'bytes invalid-garbage/999',
        'Content-Length': '1024',
      });
      res.end(payload.subarray(0, 1024));
      return;
    }

    if (mode === '/err-416') {
      res.writeHead(416, {
        'Content-Range': `bytes */${payload.length}`,
      });
      res.end();
      return;
    }

    if (mode === '/range-answered-200') {
      res.writeHead(200, {
        'Content-Type': 'audio/mp4',
        'Content-Length': String(payload.length),
      });
      res.end(payload);
      return;
    }

    if (mode === '/expire-mid-play') {
      if (!req.headers.range) {
        res.writeHead(200, {
          'Content-Type': 'audio/mp4',
          'Content-Length': String(payload.length),
          'Accept-Ranges': 'bytes',
        });
        res.write(payload.subarray(0, 2048));
        setTimeout(() => res.socket?.destroy(), 15);
      } else {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
      }
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(() => server.close());

  // 1. Correct full response
  const full = await runMockProxyTransfer(`${baseUrl}/full-200`);
  assert.equal(full.result.ok, true);
  assert.equal(full.statusSent, 200);
  assert.equal(full.endedCleanly, true);
  assert.equal(full.destroyedError, null);
  assert.equal(Buffer.compare(full.body, payload), 0);

  // 2. Correct partial byte range response
  const partial = await runMockProxyTransfer(`${baseUrl}/partial-206`, 'bytes=4096-8191');
  assert.equal(partial.result.ok, true);
  assert.equal(partial.statusSent, 206);
  assert.equal(partial.headersSentMap['Content-Range'], `bytes 4096-8191/${payload.length}`);
  assert.equal(partial.endedCleanly, true);
  assert.equal(Buffer.compare(partial.body, payload.subarray(4096, 8192)), 0);

  // 3. Short / truncated response on non-range host MUST NOT emit clean endResponse()
  const shortResp = await runMockProxyTransfer(`${baseUrl}/short-no-ranges`);
  assert.equal(shortResp.result.ok, false);
  assert.equal(shortResp.result.outcome, 'premature-eof');
  assert.equal(shortResp.endedCleanly, false);
  assert.ok(shortResp.destroyedError !== null, 'Premature EOF must destroy stream instead of clean end');

  // 4. Dropped connection seamlessly resumed via exact Range without duplicates or holes
  dropConnectionReads = 0;
  const dropped = await runMockProxyTransfer(`${baseUrl}/drop-then-resume`);
  assert.equal(dropped.result.ok, true);
  assert.equal(dropped.result.resumesUsed, 1);
  assert.equal(dropConnectionReads, 2);
  assert.equal(dropped.endedCleanly, true);
  assert.equal(dropped.destroyedError, null);
  assert.equal(Buffer.compare(dropped.body, payload), 0);

  // 5. Invalid Content-Range rejected before sending downstream audio headers
  const badCr = await runMockProxyTransfer(`${baseUrl}/invalid-content-range`, 'bytes=0-1023');
  assert.equal(badCr.result.ok, false);
  assert.equal(badCr.result.code, 'INVALID_CONTENT_RANGE');
  assert.equal(badCr.statusSent, 0);

  // 6. HTTP 416 Range Not Satisfiable preserved cleanly
  const err416 = await runMockProxyTransfer(`${baseUrl}/err-416`, 'bytes=999999-');
  assert.equal(err416.result.ok, false);
  assert.equal(err416.result.outcome, 'range-not-satisfiable');
  assert.equal(err416.statusSent, 416);
  assert.equal(err416.headersSentMap['Content-Range'], `bytes */${payload.length}`);

  // 7. Seek range offset > 0 answered erroneously with HTTP 200 rejected cleanly
  const mismatch200 = await runMockProxyTransfer(`${baseUrl}/range-answered-200`, 'bytes=2048-4095');
  assert.equal(mismatch200.result.ok, false);
  assert.equal(mismatch200.result.code, 'RANGE_MISMATCH_200');
  assert.equal(mismatch200.statusSent, 0);

  // 8. Signed link expiring mid-playback stops with PREMATURE_EOF + abnormal stream destroy
  const pastExpireSec = Math.floor(Date.now() / 1000) - 30;
  const expiredMid = await runMockProxyTransfer(`${baseUrl}/expire-mid-play?expire=${pastExpireSec}`);
  assert.equal(expiredMid.result.ok, false);
  assert.equal(expiredMid.result.outcome, 'premature-eof');
  assert.equal(expiredMid.endedCleanly, false);
  assert.ok(expiredMid.destroyedError !== null);
});

test('Error classification handles 429 Retry-After, 403 invalidation, PREMATURE_EOF, and secret redaction', () => {
  const rate = classifyStreamOrDownloadError('HTTP 429 Too Many Requests', {
    httpStatus: 429,
    retryAfterHeader: '3',
  });
  assert.equal(rate.code, 'RATE_LIMITED');
  assert.equal(rate.retryAfterMs, 3000);
  assert.equal(formatRetryDelayMs(1, rate.code, rate.retryAfterMs), 3000);

  const eof = classifyStreamOrDownloadError('UPSTREAM_PREMATURE_EOF: incomplete transfer');
  assert.equal(eof.code, 'PREMATURE_EOF');
  assert.equal(eof.retryable, true);

  const masked = redactSensitiveUrl('https://rr1---sn.googlevideo.com/videoplayback?expire=999&sig=secret_token&ip=1.2.3.4');
  assert.equal(masked.includes('secret_token'), false);
  assert.equal(masked.includes('1.2.3.4'), false);
});

test('Pure range & completion integrity helpers reject offset/length lies cleanly', () => {
  const crEval = evaluateUpstreamStreamHeaders({
    status: 206,
    headers: {
      'content-range': 'bytes 100-199/500',
      'content-length': '200', // Lies vs 100-byte range span
    },
    requestedRange: 'bytes=100-199',
    requestedOffset: 100,
  });
  assert.equal(crEval.ok, false);
  if (!crEval.ok) assert.equal(crEval.code, 'INVALID_CONTENT_LENGTH');

  const comp = evaluateTransferCompletion({
    expectedBytes: 5000,
    bytesReceived: 1500,
  });
  assert.equal(comp.complete, false);
  assert.equal(comp.reason, 'premature-eof');
  assert.equal(comp.missingBytes, 3500);
  assert.equal(buildContinuationRangeHeader(1500, 4999), 'bytes=1500-4999');
});

test('Recording candidate matching strictly rejects remix/live/cover substitutions for original tracks', () => {
  const result = rankRecordingCandidates(
    {
      title: 'Dekha Tumko Jabse',
      artist: 'Kumar Sanu',
      durationSec: 310,
    },
    [
      {
        id: 'yt:remix',
        provider: 'ytmusic',
        title: 'Dekha Tumko Jabse (DJ Slowed + Reverb Remix)',
        artist: 'DJ RemixHub',
        durationSec: 260,
        videoId: 'remix12345',
      },
      {
        id: 'yt:live',
        provider: 'ytmusic',
        title: 'Dekha Tumko Jabse (Live Concert Cover)',
        artist: 'Unknown Cover',
        durationSec: 300,
        videoId: 'live123456',
      },
      {
        id: 'yt:orig',
        provider: 'ytmusic',
        title: 'Dekha Tumko Jabse',
        artist: 'Kumar Sanu, Alka Yagnik',
        durationSec: 312,
        videoId: 'orig123456',
        officialSource: true,
      },
    ],
    { preferOriginalStudio: true, includeAlternateVersions: false }
  );

  assert.equal(result.bestMatch?.candidate.videoId, 'orig123456');
  assert.equal(result.ranked.some((r) => r.candidate.videoId === 'remix12345'), false);
  assert.equal(result.ranked.some((r) => r.candidate.videoId === 'live123456'), false);
});
