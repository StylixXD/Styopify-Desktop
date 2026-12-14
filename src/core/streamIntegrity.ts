export interface ParsedContentRange {
  unit: 'bytes';
  start: number | null;
  end: number | null;
  total: number | null;
  unsatisfiable: boolean;
}

export interface ParsedByteRangeRequest {
  start: number | null;
  end: number | null;
}

export type StreamHeaderFailureCode =
  | 'RANGE_NOT_SATISFIABLE'
  | 'HTTP_FORBIDDEN'
  | 'STREAM_URL_EXPIRED'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'NON_AUDIO_CONTENT'
  | 'RANGE_MISMATCH_200'
  | 'INVALID_CONTENT_RANGE'
  | 'RANGE_OFFSET_MISMATCH'
  | 'INVALID_CONTENT_LENGTH';

export type StreamHeaderEvaluation =
  | {
      ok: true;
      status: 200 | 206;
      expectedBytes: number | null;
      startOffset: number;
      endOffset: number | null;
      totalSize: number | null;
      supportsRanges: boolean;
      contentType: string;
    }
  | {
      ok: false;
      code: StreamHeaderFailureCode;
      status: number;
      totalSize: number | null;
      retryAfterMs?: number;
      supportsRanges: boolean;
      reason: string;
    };

export interface TransferCompletionEvaluation {
  complete: boolean;
  reason: 'complete' | 'premature-eof' | 'excess-bytes' | 'empty-response' | 'stream-error' | 'client-aborted';
  missingBytes: number;
  canResume: boolean;
}

export function parseContentRangeHeader(raw: string | undefined | null): ParsedContentRange | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const starMatch = /^bytes\s+\*\/(\d+)$/i.exec(trimmed);
  if (starMatch) {
    const total = Number.parseInt(starMatch[1], 10);
    if (!Number.isFinite(total) || total < 0) return null;
    return {
      unit: 'bytes',
      start: null,
      end: null,
      total,
      unsatisfiable: true,
    };
  }

  const rangeMatch = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(trimmed);
  if (!rangeMatch) return null;

  const start = Number.parseInt(rangeMatch[1], 10);
  const end = Number.parseInt(rangeMatch[2], 10);
  const total = rangeMatch[3] === '*' ? null : Number.parseInt(rangeMatch[3], 10);

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) {
    return null;
  }
  if (total !== null && (!Number.isFinite(total) || total <= 0 || end >= total)) {
    return null;
  }

  return {
    unit: 'bytes',
    start,
    end,
    total,
    unsatisfiable: false,
  };
}

export function parseByteRangeHeader(raw: string | undefined | null): ParsedByteRangeRequest | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
  if (!match) return null;
  if (!match[1] && !match[2]) return null;
  const start = match[1] ? Number.parseInt(match[1], 10) : null;
  const end = match[2] ? Number.parseInt(match[2], 10) : null;
  if (start !== null && (!Number.isFinite(start) || start < 0)) return null;
  if (end !== null && (!Number.isFinite(end) || end < 0)) return null;
  if (start !== null && end !== null && start > end) return null;
  return { start, end };
}

export function parseRetryAfterMs(raw: string | undefined | null): number | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number.parseFloat(trimmed);
    if (Number.isFinite(sec) && sec >= 0) {
      return Math.min(60_000, Math.round(sec * 1000));
    }
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.min(60_000, dateMs - Date.now()));
  }
  return undefined;
}

export function evaluateUpstreamStreamHeaders(params: {
  status: number;
  headers: Record<string, string | undefined>;
  requestedRange?: string | null;
  requestedOffset?: number;
  fallbackMime?: string;
}): StreamHeaderEvaluation {
  const status = params.status;
  const getHeader = (name: string): string | undefined => {
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(params.headers)) {
      if (k.toLowerCase() === target) return v;
    }
    return undefined;
  };

  const acceptRanges = (getHeader('accept-ranges') || '').toLowerCase();
  const rawContentRange = getHeader('content-range');
  const parsedCr = parseContentRangeHeader(rawContentRange);
  const rawCl = getHeader('content-length');
  const parsedCl =
    rawCl !== undefined && rawCl.trim() !== '' && /^\d+$/.test(rawCl.trim())
      ? Number.parseInt(rawCl.trim(), 10)
      : null;

  const rawCt = (getHeader('content-type') || '').split(';')[0].trim().toLowerCase();
  const retryAfterMs = parseRetryAfterMs(getHeader('retry-after'));

  if (status === 416) {
    return {
      ok: false,
      code: 'RANGE_NOT_SATISFIABLE',
      status: 416,
      totalSize: parsedCr?.total ?? null,
      supportsRanges: true,
      reason: 'Requested byte range lies beyond available resource length.',
    };
  }

  if (status === 403) {
    return {
      ok: false,
      code: 'HTTP_FORBIDDEN',
      status,
      totalSize: null,
      supportsRanges: false,
      reason: 'Upstream audio host rejected request (HTTP 403).',
    };
  }

  if (status === 410 || status === 404) {
    return {
      ok: false,
      code: 'STREAM_URL_EXPIRED',
      status,
      totalSize: null,
      supportsRanges: false,
      reason: `Upstream audio resource unavailable (HTTP ${status}).`,
    };
  }

  if (status === 429) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      status,
      totalSize: null,
      retryAfterMs,
      supportsRanges: false,
      reason: 'Upstream audio host is rate limiting requests (HTTP 429).',
    };
  }

  if (status < 200 || status >= 300) {
    return {
      ok: false,
      code: 'UPSTREAM_ERROR',
      status,
      totalSize: null,
      supportsRanges: false,
      reason: `Upstream audio host returned HTTP ${status}.`,
    };
  }

  if (
    rawCt.includes('text/html') ||
    rawCt.includes('application/json') ||
    rawCt.includes('text/plain') ||
    rawCt.includes('xml')
  ) {
    return {
      ok: false,
      code: 'NON_AUDIO_CONTENT',
      status,
      totalSize: null,
      supportsRanges: false,
      reason: `Upstream returned non-audio content (${rawCt}).`,
    };
  }

  const reqRangeParsed = parseByteRangeHeader(params.requestedRange);
  const expectedStartOffset =
    params.requestedOffset !== undefined
      ? params.requestedOffset
      : reqRangeParsed?.start !== null && reqRangeParsed?.start !== undefined
        ? reqRangeParsed.start
        : 0;

  // Reject upstream HTTP 200 responses when a non-zero offset was specifically requested,
  // because piping from byte 0 at a non-zero seek/continuation offset corrupts playback and duration.
  if (status === 200 && expectedStartOffset > 0) {
    return {
      ok: false,
      code: 'RANGE_MISMATCH_200',
      status,
      totalSize: parsedCl,
      supportsRanges: false,
      reason: `Requested byte offset ${expectedStartOffset}, but upstream responded with full HTTP 200.`,
    };
  }

  const isGenericBinary = !rawCt || rawCt === 'application/octet-stream' || rawCt === 'binary/octet-stream';
  const contentType = isGenericBinary ? (params.fallbackMime || 'audio/mp4') : rawCt;

  if (status === 206) {
    if (!parsedCr || parsedCr.unsatisfiable || parsedCr.start === null || parsedCr.end === null) {
      return {
        ok: false,
        code: 'INVALID_CONTENT_RANGE',
        status,
        totalSize: parsedCr?.total ?? null,
        supportsRanges: false,
        reason: 'Upstream HTTP 206 response lacked a valid Content-Range header.',
      };
    }

    if (expectedStartOffset > 0 && parsedCr.start !== expectedStartOffset) {
      return {
        ok: false,
        code: 'RANGE_OFFSET_MISMATCH',
        status,
        totalSize: parsedCr.total,
        supportsRanges: true,
        reason: `Expected range starting at ${expectedStartOffset}, got ${parsedCr.start}.`,
      };
    }

    const rangeSpan = parsedCr.end - parsedCr.start + 1;
    if (parsedCl !== null && parsedCl !== rangeSpan) {
      return {
        ok: false,
        code: 'INVALID_CONTENT_LENGTH',
        status,
        totalSize: parsedCr.total,
        supportsRanges: true,
        reason: `Content-Length (${parsedCl}) did not match Content-Range span (${rangeSpan}).`,
      };
    }

    return {
      ok: true,
      status: 206,
      expectedBytes: parsedCl ?? rangeSpan,
      startOffset: parsedCr.start,
      endOffset: parsedCr.end,
      totalSize: parsedCr.total,
      supportsRanges: true,
      contentType,
    };
  }

  // HTTP 200
  const supportsRanges = acceptRanges.includes('bytes');
  return {
    ok: true,
    status: 200,
    expectedBytes: parsedCl,
    startOffset: 0,
    endOffset: parsedCl !== null && parsedCl > 0 ? parsedCl - 1 : null,
    totalSize: parsedCl,
    supportsRanges,
    contentType,
  };
}

export function evaluateTransferCompletion(params: {
  expectedBytes: number | null;
  bytesReceived: number;
  upstreamErrored?: boolean;
  abortedByClient?: boolean;
}): TransferCompletionEvaluation {
  if (params.abortedByClient) {
    return {
      complete: false,
      reason: 'client-aborted',
      missingBytes: 0,
      canResume: false,
    };
  }

  if (params.upstreamErrored) {
    const missing =
      params.expectedBytes !== null && params.expectedBytes > params.bytesReceived
        ? params.expectedBytes - params.bytesReceived
        : 0;
    return {
      complete: false,
      reason: 'stream-error',
      missingBytes: missing,
      canResume: true,
    };
  }

  if (params.bytesReceived === 0) {
    return {
      complete: false,
      reason: 'empty-response',
      missingBytes: params.expectedBytes ?? 0,
      canResume: false,
    };
  }

  if (params.expectedBytes !== null && params.expectedBytes > 0) {
    if (params.bytesReceived < params.expectedBytes) {
      return {
        complete: false,
        reason: 'premature-eof',
        missingBytes: params.expectedBytes - params.bytesReceived,
        canResume: true,
      };
    }
    if (params.bytesReceived > params.expectedBytes) {
      return {
        complete: false,
        reason: 'excess-bytes',
        missingBytes: 0,
        canResume: false,
      };
    }
  }

  return {
    complete: true,
    reason: 'complete',
    missingBytes: 0,
    canResume: false,
  };
}

export function buildContinuationRangeHeader(currentOffset: number, requestedEndOffset: number | null): string {
  const safeStart = Math.max(0, Math.floor(currentOffset));
  if (requestedEndOffset !== null && Number.isFinite(requestedEndOffset) && requestedEndOffset >= safeStart) {
    return `bytes=${safeStart}-${Math.floor(requestedEndOffset)}`;
  }
  return `bytes=${safeStart}-`;
}
