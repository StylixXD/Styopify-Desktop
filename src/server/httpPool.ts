import http from 'node:http';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import { URL } from 'node:url';
import {
  buildMediaRequestHeaders,
  resolveRedirectTargetUrl,
} from '../core/errorHandling';
import {
  MEDIA_STREAM_HOSTS,
  UPSTREAM_PROVIDER_HOSTS,
  validateSafeExternalUrl,
} from '../core/securityLogic';

export const sharedHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 28,
  maxFreeSockets: 10,
  scheduling: 'lifo',
});

export const sharedHttpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 12,
  maxFreeSockets: 4,
});

export interface UpstreamStreamResponse {
  status: number;
  headers: Record<string, string>;
  finalUrl: string;
  stream: IncomingMessage;
  abort: () => void;
}

function normalizeHeaders(raw: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') out[k.toLowerCase()] = v;
    else if (Array.isArray(v) && v.length > 0) out[k.toLowerCase()] = v.join(', ');
  }
  return out;
}

function requestOnce(
  targetUrl: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<UpstreamStreamResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const isHttps = parsed.protocol === 'https:';
    const lib = isHttps ? https : http;
    const req = lib.request(
      parsed,
      {
        method: 'GET',
        agent: isHttps ? sharedHttpsAgent : sharedHttpAgent,
        headers,
      },
      (res) => {
        req.setTimeout(0);
        resolve({
          status: res.statusCode || 502,
          headers: normalizeHeaders(res.headers),
          finalUrl: targetUrl,
          stream: res,
          abort: () => {
            req.destroy();
            res.destroy();
          },
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Upstream connection timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Pooled HTTP/HTTPS GET stream with manual SSRF-allowlisted redirect validation (max 5 hops).
 * Preserves backpressure and avoids double Web-Stream buffering when piping through Express.
 */
export async function streamUpstreamWithSafeRedirects(params: {
  url: string;
  userAgent?: string;
  requiresOriginHeaders?: boolean;
  rangeHeader?: string;
  timeoutMs?: number;
  allowedHosts?: readonly string[];
}): Promise<UpstreamStreamResponse> {
  const allowlist = params.allowedHosts || MEDIA_STREAM_HOSTS;
  let currentUrl = params.url;
  const timeoutMs = params.timeoutMs ?? 15_000;

  for (let hop = 0; hop <= 5; hop++) {
    const check = validateSafeExternalUrl(currentUrl, allowlist);
    if (!check.ok) {
      throw new Error(`FORBIDDEN_HOST: ${check.reason}`);
    }

    const headers = buildMediaRequestHeaders({
      url: currentUrl,
      userAgent: params.userAgent,
      requiresOriginHeaders: params.requiresOriginHeaders,
      rangeHeader: params.rangeHeader,
    });

    const resp = await requestOnce(currentUrl, headers, timeoutMs);
    if (resp.status >= 300 && resp.status < 400 && resp.headers.location) {
      resp.stream.resume();
      const nextUrl = resolveRedirectTargetUrl(currentUrl, resp.headers.location);
      if (!nextUrl) {
        throw new Error('Blocked or invalid upstream redirect target.');
      }
      const nextCheck = validateSafeExternalUrl(nextUrl, allowlist);
      if (!nextCheck.ok) {
        throw new Error(nextCheck.reason);
      }
      currentUrl = nextUrl;
      continue;
    }

    return resp;
  }

  throw new Error('Upstream media source exceeded maximum redirect hops.');
}

let prewarmed = false;

/**
 * Warms DNS + TCP + TLS sessions to primary streaming catalogs cleanly in background
 * so the first track click avoids cold TLS handshake overhead.
 */
export function prewarmProviderConnections(): void {
  if (prewarmed) return;
  prewarmed = true;
  const origins = [
    'https://music.youtube.com/generate_204',
    'https://www.youtube.com/generate_204',
    'https://www.jiosaavn.com/api.php?__call=webapi.getLaunchData&_format=json&_marker=0',
    'https://tracks.monochrome.st/',
  ];
  for (const url of origins) {
    const check = validateSafeExternalUrl(url, UPSTREAM_PROVIDER_HOSTS);
    if (!check.ok) continue;
    try {
      const parsed = new URL(url);
      const req = https.request(
        parsed,
        {
          method: 'HEAD',
          agent: sharedHttpsAgent,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
          },
        },
        (res) => {
          res.resume();
        }
      );
      req.setTimeout(3000, () => req.destroy());
      req.on('error', () => {
        // Non-fatal best-effort prewarm
      });
      req.end();
    } catch {
      // ignore prewarm errors
    }
  }
}
