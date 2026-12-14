import { isStreamUrlExpired } from '../core/errorHandling';
import {
  buildContinuationRangeHeader,
  evaluateTransferCompletion,
  evaluateUpstreamStreamHeaders,
  parseByteRangeHeader,
  type StreamHeaderFailureCode,
} from '../core/streamIntegrity';
import type { UpstreamStreamResponse } from './httpPool';

export interface StreamProxyTransferResult {
  ok: boolean;
  outcome:
    | 'complete'
    | 'header-rejected'
    | 'range-not-satisfiable'
    | 'premature-eof'
    | 'client-aborted';
  code?: StreamHeaderFailureCode | 'PREMATURE_EOF' | 'NON_AUDIO_MAGIC' | 'EMPTY_RESPONSE';
  status?: number;
  retryAfterMs?: number;
  reason?: string;
  bytesSent: number;
  resumesUsed: number;
}

export interface StreamProxyTransferParams {
  url: string;
  userAgent: string;
  requiresOriginHeaders?: boolean;
  fallbackMime: string;
  requestedRange?: string;
  timeoutMs?: number;
  maxResumes?: number;
  openUpstream: (params: {
    url: string;
    userAgent: string;
    requiresOriginHeaders?: boolean;
    rangeHeader?: string;
    timeoutMs: number;
  }) => Promise<UpstreamStreamResponse>;
  isClientClosed: () => boolean;
  onClientClose: (cb: () => void) => () => void;
  onHeaders: (status: number, headers: Record<string, string>) => void;
  writeChunk: (chunk: Buffer) => Promise<void>;
  endResponse: () => void;
  destroyResponse: (err: Error) => void;
  headersSent: () => boolean;
}

function isNonAudioMagicChunk(chunk: Buffer): boolean {
  if (chunk.length < 6) return false;
  const text = chunk.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
  return (
    text.startsWith('<!doctype') ||
    text.startsWith('<html') ||
    text.startsWith('<mpd') ||
    text.startsWith('<?xml')
  );
}

/**
 * Executes a single upstream HTTP audio transfer with strict status, Content-Range,
 * Content-Length, and EOF byte-count integrity checks, supporting seamless missing-range
 * continuation instead of treating premature upstream EOF as end-of-song.
 */
export async function executeIntegrityStreamTransfer(
  params: StreamProxyTransferParams
): Promise<StreamProxyTransferResult> {
  const timeoutMs = params.timeoutMs ?? 12_000;
  const maxResumes = Math.max(0, params.maxResumes ?? 3);
  const reqRangeParsed = parseByteRangeHeader(params.requestedRange);
  const initialExpectedOffset = reqRangeParsed?.start ?? 0;

  let firstUpstream: UpstreamStreamResponse;
  try {
    firstUpstream = await params.openUpstream({
      url: params.url,
      userAgent: params.userAgent,
      requiresOriginHeaders: params.requiresOriginHeaders,
      rangeHeader: params.requestedRange,
      timeoutMs,
    });
  } catch (err) {
    return {
      ok: false,
      outcome: 'header-rejected',
      code: 'UPSTREAM_ERROR',
      reason: err instanceof Error ? err.message : 'Failed to connect to upstream audio host.',
      bytesSent: 0,
      resumesUsed: 0,
    };
  }

  const initialEval = evaluateUpstreamStreamHeaders({
    status: firstUpstream.status,
    headers: firstUpstream.headers,
    requestedRange: params.requestedRange,
    requestedOffset: initialExpectedOffset,
    fallbackMime: params.fallbackMime,
  });

  if (!initialEval.ok) {
    firstUpstream.stream.resume();
    if (initialEval.code === 'RANGE_NOT_SATISFIABLE') {
      if (!params.headersSent()) {
        const respHeaders: Record<string, string> = {};
        if (initialEval.totalSize !== null) {
          respHeaders['Content-Range'] = `bytes */${initialEval.totalSize}`;
        }
        params.onHeaders(416, respHeaders);
      }
      params.endResponse();
      return {
        ok: false,
        outcome: 'range-not-satisfiable',
        code: 'RANGE_NOT_SATISFIABLE',
        status: 416,
        reason: initialEval.reason,
        bytesSent: 0,
        resumesUsed: 0,
      };
    }
    return {
      ok: false,
      outcome: 'header-rejected',
      code: initialEval.code,
      status: initialEval.status,
      retryAfterMs: initialEval.retryAfterMs,
      reason: initialEval.reason,
      bytesSent: 0,
      resumesUsed: 0,
    };
  }

  let currentUpstream = firstUpstream;
  const baseOffset = initialEval.startOffset;
  const targetEndOffset = initialEval.endOffset ?? reqRangeParsed?.end ?? null;
  const expectedTotalBytes = initialEval.expectedBytes;
  const supportsRanges = initialEval.supportsRanges;
  const tStart = Date.now();

  let bytesSent = 0;
  let resumesUsed = 0;
  let downstreamStarted = false;

  const emitDownstreamHeaders = () => {
    if (downstreamStarted || params.headersSent()) return;
    downstreamStarted = true;
    const outHeaders: Record<string, string> = {
      'Content-Type': initialEval.contentType,
      'Accept-Ranges': 'bytes',
      'X-Styopify-Proxy-Ttfb-Ms': String(Date.now() - tStart),
    };
    if (expectedTotalBytes !== null) {
      outHeaders['Content-Length'] = String(expectedTotalBytes);
    }
    if (initialEval.status === 206) {
      const crEnd = initialEval.endOffset;
      const crTotal = initialEval.totalSize !== null ? String(initialEval.totalSize) : '*';
      if (crEnd !== null) {
        outHeaders['Content-Range'] = `bytes ${initialEval.startOffset}-${crEnd}/${crTotal}`;
      }
    }
    params.onHeaders(initialEval.status, outHeaders);
  };

  while (true) {
    const legResult = await new Promise<{
      endedCleanly: boolean;
      errored: boolean;
      abortedByClient: boolean;
      nonAudioMagic: boolean;
    }>((resolve) => {
      let settled = false;
      let checkedMagic = downstreamStarted;
      let writingQueue = Promise.resolve();
      let streamEnded = false;
      let streamErrored = false;

      const finish = (outcome: {
        endedCleanly: boolean;
        errored: boolean;
        abortedByClient: boolean;
        nonAudioMagic: boolean;
      }) => {
        if (settled) return;
        settled = true;
        offClose();
        currentUpstream.stream.off('data', onData);
        currentUpstream.stream.off('end', onEnd);
        currentUpstream.stream.off('error', onError);
        currentUpstream.stream.off('close', onStreamClose);
        resolve(outcome);
      };

      const offClose = params.onClientClose(() => {
        currentUpstream.abort();
        finish({
          endedCleanly: false,
          errored: false,
          abortedByClient: true,
          nonAudioMagic: false,
        });
      });

      const onData = (chunk: Buffer) => {
        if (settled) return;
        if (!checkedMagic) {
          checkedMagic = true;
          if (isNonAudioMagicChunk(chunk)) {
            currentUpstream.abort();
            finish({
              endedCleanly: false,
              errored: false,
              abortedByClient: false,
              nonAudioMagic: true,
            });
            return;
          }
          emitDownstreamHeaders();
        }
        const remainingAllowed =
          expectedTotalBytes !== null ? Math.max(0, expectedTotalBytes - bytesSent) : chunk.length;
        const slice =
          expectedTotalBytes !== null && chunk.length > remainingAllowed
            ? chunk.subarray(0, remainingAllowed)
            : chunk;
        if (slice.length === 0) return;

        bytesSent += slice.length;
        currentUpstream.stream.pause();
        writingQueue = writingQueue
          .then(() => params.writeChunk(slice))
          .then(() => {
            if (!settled && !params.isClientClosed()) {
              currentUpstream.stream.resume();
            }
          })
          .catch(() => {
            currentUpstream.abort();
            finish({
              endedCleanly: false,
              errored: true,
              abortedByClient: params.isClientClosed(),
              nonAudioMagic: false,
            });
          });
      };

      const onEnd = () => {
        streamEnded = true;
        void writingQueue.then(() => {
          finish({
            endedCleanly: true,
            errored: false,
            abortedByClient: params.isClientClosed(),
            nonAudioMagic: false,
          });
        });
      };

      const onError = () => {
        streamErrored = true;
        void writingQueue.then(() => {
          finish({
            endedCleanly: false,
            errored: true,
            abortedByClient: params.isClientClosed(),
            nonAudioMagic: false,
          });
        });
      };

      const onStreamClose = () => {
        if (!streamEnded && !streamErrored) {
          onError();
        }
      };

      currentUpstream.stream.on('data', onData);
      currentUpstream.stream.on('end', onEnd);
      currentUpstream.stream.on('error', onError);
      currentUpstream.stream.on('close', onStreamClose);

      if (params.isClientClosed()) {
        currentUpstream.abort();
        finish({
          endedCleanly: false,
          errored: false,
          abortedByClient: true,
          nonAudioMagic: false,
        });
      }
    });

    if (legResult.nonAudioMagic) {
      return {
        ok: false,
        outcome: 'header-rejected',
        code: 'NON_AUDIO_MAGIC',
        reason: 'Upstream body began with HTML/XML instead of audio data.',
        bytesSent,
        resumesUsed,
      };
    }

    if (legResult.abortedByClient || params.isClientClosed()) {
      return {
        ok: false,
        outcome: 'client-aborted',
        bytesSent,
        resumesUsed,
      };
    }

    const completion = evaluateTransferCompletion({
      expectedBytes: expectedTotalBytes,
      bytesReceived: bytesSent,
      upstreamErrored: legResult.errored,
      abortedByClient: false,
    });

    if (completion.complete) {
      emitDownstreamHeaders();
      params.endResponse();
      return {
        ok: true,
        outcome: 'complete',
        bytesSent,
        resumesUsed,
      };
    }

    const canContinue =
      completion.canResume &&
      supportsRanges &&
      resumesUsed < maxResumes &&
      expectedTotalBytes !== null &&
      bytesSent < expectedTotalBytes &&
      !isStreamUrlExpired(params.url, 8);

    if (!canContinue) {
      if (!downstreamStarted && !params.headersSent()) {
        return {
          ok: false,
          outcome: 'premature-eof',
          code: bytesSent === 0 ? 'EMPTY_RESPONSE' : 'PREMATURE_EOF',
          reason: 'Upstream closed stream before sending any valid audio bytes.',
          bytesSent,
          resumesUsed,
        };
      }
      // Critically: NEVER endResponse() cleanly when Content-Length is incomplete, so Chrome/Audio
      // sees a network transfer abort instead of treating premature EOF as end-of-track!
      params.destroyResponse(
        new Error(
          `UPSTREAM_PREMATURE_EOF: Received ${bytesSent}${expectedTotalBytes !== null ? ` of ${expectedTotalBytes}` : ''} bytes`
        )
      );
      return {
        ok: false,
        outcome: 'premature-eof',
        code: 'PREMATURE_EOF',
        reason: `Upstream ended after ${bytesSent} bytes before reaching expected ${expectedTotalBytes ?? 'complete'} bytes.`,
        bytesSent,
        resumesUsed,
      };
    }

    resumesUsed += 1;
    const nextOffset = baseOffset + bytesSent;
    const contRange = buildContinuationRangeHeader(nextOffset, targetEndOffset);

    let nextUpstream: UpstreamStreamResponse;
    try {
      nextUpstream = await params.openUpstream({
        url: params.url,
        userAgent: params.userAgent,
        requiresOriginHeaders: params.requiresOriginHeaders,
        rangeHeader: contRange,
        timeoutMs,
      });
    } catch (err) {
      params.destroyResponse(err instanceof Error ? err : new Error('UPSTREAM_PREMATURE_EOF'));
      return {
        ok: false,
        outcome: 'premature-eof',
        code: 'PREMATURE_EOF',
        reason: err instanceof Error ? err.message : 'Continuation request failed.',
        bytesSent,
        resumesUsed,
      };
    }

    const contEval = evaluateUpstreamStreamHeaders({
      status: nextUpstream.status,
      headers: nextUpstream.headers,
      requestedRange: contRange,
      requestedOffset: nextOffset,
      fallbackMime: params.fallbackMime,
    });

    if (!contEval.ok || contEval.status !== 206) {
      nextUpstream.stream.resume();
      params.destroyResponse(
        new Error(`UPSTREAM_PREMATURE_EOF: Continuation validation failed (${contEval.ok ? contEval.status : contEval.code})`)
      );
      return {
        ok: false,
        outcome: 'premature-eof',
        code: 'PREMATURE_EOF',
        reason: contEval.ok ? 'Continuation did not return HTTP 206.' : contEval.reason,
        bytesSent,
        resumesUsed,
      };
    }

    currentUpstream = nextUpstream;
  }
}
