export type StyopifyErrorCode =
  | 'SOURCE_UNAVAILABLE'
  | 'STREAM_URL_EXPIRED'
  | 'HTTP_FORBIDDEN'
  | 'UNSUPPORTED_FORMAT'
  | 'FFMPEG_MISSING'
  | 'ENCODER_UNAVAILABLE'
  | 'NETWORK_TIMEOUT'
  | 'LYRICS_NOT_FOUND'
  | 'LYRICS_PROVIDER_ERROR'
  | 'TRACK_IDENTITY_MISMATCH'
  | 'FILE_PERMISSION_DENIED'
  | 'IMPORT_FAILED'
  | 'DISCORD_NOT_RUNNING'
  | 'DISCORD_RPC_FAILED';

export interface StructuredError {
  code: StyopifyErrorCode;
  message: string;
  detail?: string;
  httpStatus?: number;
  retryable?: boolean;
}

const SENSITIVE_QUERY_KEYS = new Set([
  'sig',
  'signature',
  's',
  'n',
  'sp',
  'lsig',
  'ip',
  'ipbits',
  'expire',
  'exp',
  'token',
  'access_token',
  'auth',
  'key',
  'apikey',
  'api_key',
  'cookie',
  'ei',
  'mh',
  'mm',
  'mn',
  'ms',
  'mv',
  'mvi',
  'pl',
  'sparams',
  'c',
  'pot',
  'txp',
]);

/**
 * Redacts signed CDN query parameters, signatures, IP addresses, and auth tokens
 * from URLs embedded inside logs or error messages before surfacing them anywhere.
 */
export function redactSensitiveUrl(input: string): string {
  if (!input) return '';
  return input.replace(/https?:\/\/[^\s"'<>]+/gi, (rawUrl) => {
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase();
      // For signed media CDNs (e.g., googlevideo.com), strip the entire query string
      if (
        host.endsWith('.googlevideo.com') ||
        host === 'googlevideo.com' ||
        host.includes('cf-hls-media') ||
        host.includes('sndcdn.com')
      ) {
        return `${parsed.protocol}//${parsed.hostname}${parsed.pathname}?[redacted]`;
      }
      let redactedAny = false;
      const kept: string[] = [];
      parsed.searchParams.forEach((value, key) => {
        if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase()) || value.length > 40) {
          redactedAny = true;
        } else {
          kept.push(`${key}=${value}`);
        }
      });
      if (!redactedAny) {
        return parsed.toString();
      }
      const queryPart = kept.length > 0 ? `?${kept.join('&')}&[redacted]` : '?[redacted]';
      return `${parsed.protocol}//${parsed.hostname}${parsed.pathname}${queryPart}`;
    } catch {
      return rawUrl.replace(/\?[^\s"'<>]+/, '?[redacted]');
    }
  });
}

/**
 * Extracts expiration timestamp (ms since epoch) from signed stream URLs (e.g. YouTube `expire=`).
 */
export function parseStreamUrlExpiryMs(url: string): number | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const raw =
      parsed.searchParams.get('expire') ||
      parsed.searchParams.get('exp') ||
      parsed.searchParams.get('expires');
    if (raw && /^\d{9,13}$/.test(raw)) {
      const num = Number(raw);
      return raw.length >= 12 ? num : num * 1000;
    }
    // Check path-embedded expire/1234567890 used in some YouTube videoplayback URLs
    const pathMatch = parsed.pathname.match(/\/expire\/(\d{9,11})(?:\/|$)/);
    if (pathMatch) {
      return Number(pathMatch[1]) * 1000;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Returns true if a signed media URL is expired or within `skewSec` of expiring.
 */
export function isStreamUrlExpired(url: string, skewSec = 45, nowMs = Date.now()): boolean {
  const expiryMs = parseStreamUrlExpiryMs(url);
  if (expiryMs === null) return false;
  return expiryMs - skewSec * 1000 <= nowMs;
}

/**
 * Classifies upstream HTTP / FFmpeg / network errors into structured Styopify error codes
 * with clean user-facing messages and retry/invalidation hints.
 */
export function classifyStreamOrDownloadError(
  rawMessage: string,
  options?: { httpStatus?: number; streamUrl?: string }
): {
  code: StyopifyErrorCode;
  userMessage: string;
  retryable: boolean;
  shouldInvalidateUrl: boolean;
} {
  const safeRaw = redactSensitiveUrl(rawMessage || '');
  const lower = safeRaw.toLowerCase();
  const status = options?.httpStatus;

  if (options?.streamUrl && isStreamUrlExpired(options.streamUrl, 15)) {
    return {
      code: 'STREAM_URL_EXPIRED',
      userMessage: 'The media link expired before playback or download completed. Refreshing source.',
      retryable: true,
      shouldInvalidateUrl: true,
    };
  }

  if (
    status === 403 ||
    /\b403\b/.test(lower) ||
    lower.includes('forbidden') ||
    lower.includes('server returned 403')
  ) {
    return {
      code: 'HTTP_FORBIDDEN',
      userMessage: 'The upstream audio source rejected the signed stream link (HTTP 403).',
      retryable: true,
      shouldInvalidateUrl: true,
    };
  }

  if (status === 410 || /\b410\b/.test(lower) || lower.includes('expired')) {
    return {
      code: 'STREAM_URL_EXPIRED',
      userMessage: 'The stream URL expired and must be re-resolved.',
      retryable: true,
      shouldInvalidateUrl: true,
    };
  }

  if (lower.includes('enoent') && lower.includes('ffmpeg')) {
    return {
      code: 'FFMPEG_MISSING',
      userMessage: 'FFmpeg was not found on this system. Install FFmpeg to enable transcoding.',
      retryable: false,
      shouldInvalidateUrl: false,
    };
  }

  if (
    lower.includes('unknown encoder') ||
    lower.includes('encoder') && lower.includes('not found') ||
    lower.includes('encoder is unavailable')
  ) {
    return {
      code: 'ENCODER_UNAVAILABLE',
      userMessage: 'The requested audio encoder is not available in this FFmpeg build.',
      retryable: false,
      shouldInvalidateUrl: false,
    };
  }

  if (
    lower.includes('eacces') ||
    lower.includes('eperm') ||
    lower.includes('permission denied')
  ) {
    return {
      code: 'FILE_PERMISSION_DENIED',
      userMessage: 'Permission denied while reading or writing the audio file.',
      retryable: false,
      shouldInvalidateUrl: false,
    };
  }

  if (
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborted') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound')
  ) {
    return {
      code: 'NETWORK_TIMEOUT',
      userMessage: 'Network request timed out while contacting the audio provider.',
      retryable: true,
      shouldInvalidateUrl: false,
    };
  }

  if (
    lower.includes('unsupported') ||
    lower.includes('invalid data found') ||
    lower.includes('media_err_src_not_supported') ||
    lower.includes('no audio stream')
  ) {
    return {
      code: 'UNSUPPORTED_FORMAT',
      userMessage: 'This audio stream or file format is not supported for playback.',
      retryable: false,
      shouldInvalidateUrl: false,
    };
  }

  return {
    code: 'SOURCE_UNAVAILABLE',
    userMessage: 'No verified playable audio source is currently available for this track.',
    retryable: true,
    shouldInvalidateUrl: true,
  };
}

export function createStructuredError(
  code: StyopifyErrorCode,
  message: string,
  detail?: string,
  httpStatus?: number
): StructuredError {
  return {
    code,
    message: redactSensitiveUrl(message),
    detail: detail ? redactSensitiveUrl(detail) : undefined,
    httpStatus,
  };
}
