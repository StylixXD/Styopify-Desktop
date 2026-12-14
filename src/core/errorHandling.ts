import { parseRetryAfterMs } from './streamIntegrity';

export type StyopifyErrorCode =
  | 'SOURCE_UNAVAILABLE'
  | 'STREAM_URL_EXPIRED'
  | 'HTTP_FORBIDDEN'
  | 'RATE_LIMITED'
  | 'PREMATURE_EOF'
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
  options?: { httpStatus?: number; streamUrl?: string; retryAfterHeader?: string | null }
): {
  code: StyopifyErrorCode;
  userMessage: string;
  retryable: boolean;
  shouldInvalidateUrl: boolean;
  retryAfterMs?: number;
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

  if (status === 429 || /\b429\b/.test(lower) || lower.includes('rate limit') || lower.includes('too many requests')) {
    const retryAfterMs = parseRetryAfterMs(options?.retryAfterHeader);
    return {
      code: 'RATE_LIMITED',
      userMessage: 'Upstream audio catalog requested a brief cooldown before retrying.',
      retryable: true,
      shouldInvalidateUrl: false,
      retryAfterMs,
    };
  }

  if (lower.includes('premature_eof') || lower.includes('premature eof') || lower.includes('incomplete transfer')) {
    return {
      code: 'PREMATURE_EOF',
      userMessage: 'The upstream media connection closed early before sending all expected audio bytes.',
      retryable: true,
      shouldInvalidateUrl: false,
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

export const DEFAULT_MEDIA_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36';

/**
 * Builds upstream HTTP request headers appropriate for the client that signed the URL.
 * Web-client YouTube/Watch signatures expect Origin/Referer, whereas native mobile clients
 * (IOS / ANDROID_VR / IOS_MUSIC / ANDROID_MUSIC) must not send forged browser Origin headers.
 */
export function buildMediaRequestHeaders(params: {
  url: string;
  userAgent?: string;
  requiresOriginHeaders?: boolean;
  rangeHeader?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': params.userAgent?.trim() || DEFAULT_MEDIA_USER_AGENT,
  };
  const isGoogleVideo = /googlevideo\.com/i.test(params.url);
  if (isGoogleVideo && params.requiresOriginHeaders === true) {
    headers.Origin = 'https://www.youtube.com';
    headers.Referer = 'https://www.youtube.com/';
  }
  if (params.rangeHeader && params.rangeHeader.trim()) {
    headers.Range = params.rangeHeader.trim();
  }
  return headers;
}

/**
 * Resolves HTTP redirect target URL safely against the current request URL.
 */
export function resolveRedirectTargetUrl(currentUrl: string, locationHeader: string | null): string | null {
  if (!locationHeader || !locationHeader.trim()) return null;
  try {
    const resolved = new URL(locationHeader.trim(), currentUrl);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

/**
 * Bounded retry/re-resolution decision helper: prevents endless HTTP 403 retry loops
 * and avoids re-attempting URLs that have already failed.
 */
export function shouldAttemptBoundedRefresh(params: {
  refreshesUsed: number;
  maxRefreshes?: number;
  errorCode: StyopifyErrorCode;
  retryable: boolean;
  shouldInvalidateUrl: boolean;
}): boolean {
  const limit = Math.max(0, params.maxRefreshes ?? 1);
  if (params.refreshesUsed >= limit) return false;
  if (!params.retryable) return false;
  if (params.errorCode === 'HTTP_FORBIDDEN' || params.errorCode === 'STREAM_URL_EXPIRED') {
    return true;
  }
  return params.shouldInvalidateUrl;
}

export function formatRetryDelayMs(
  attempt: number,
  code: StyopifyErrorCode,
  retryAfterMs?: number
): number {
  if (code === 'RATE_LIMITED') {
    const base = retryAfterMs !== undefined && retryAfterMs > 0 ? retryAfterMs : 1500 * Math.max(1, attempt);
    return Math.min(12_000, Math.max(800, base));
  }
  if (code === 'HTTP_FORBIDDEN' || code === 'STREAM_URL_EXPIRED') {
    return 180;
  }
  if (code === 'PREMATURE_EOF') {
    return Math.min(2000, 220 * Math.max(1, attempt));
  }
  return Math.min(3500, 350 * Math.pow(2, Math.max(0, attempt - 1)));
}

/**
 * Strips internal error prefixes/tokens (e.g. HTTP_FORBIDDEN, SOURCE_UNAVAILABLE, InnerTube CLIENT)
 * before displaying failures in normal UI lists such as Downloads.
 */
export function formatUserFacingError(
  raw: string | null | undefined,
  fallback = 'Playback or download was interrupted.'
): string {
  const cleaned = redactSensitiveUrl(String(raw || '').trim())
    .replace(/^(HTTP_FORBIDDEN|SOURCE_UNAVAILABLE|STREAM_URL_EXPIRED|PREMATURE_EOF|RATE_LIMITED|NETWORK_TIMEOUT|FFMPEG_MISSING|ENCODER_UNAVAILABLE|FILE_PERMISSION_DENIED|UNSUPPORTED_FORMAT|RESOLVER_FAILED)\s*:\s*/i, '')
    .trim();
  if (!cleaned) return fallback;
  if (/(HTTP_FORBIDDEN|SOURCE_UNAVAILABLE|PREMATURE_EOF|InnerTube|Resolver retry|\b403\b|\b410\b|\b416\b|\b429\b)/i.test(cleaned)) {
    return classifyStreamOrDownloadError(cleaned).userMessage.replace(/\s*\(HTTP \d+\)/i, '');
  }
  return cleaned;
}
