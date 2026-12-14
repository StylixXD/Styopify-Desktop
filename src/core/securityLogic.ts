import type { BlockedCapability, ModulePermission } from './types';

export const ALLOWED_MODULE_PERMISSIONS: readonly ModulePermission[] = [
  'ui.visualizer',
  'audio.read_fft',
  'playback.read_metadata',
  'lyrics.style',
  'storage.module_local',
] as const;

export const PERMANENTLY_BLOCKED_CAPABILITIES: readonly BlockedCapability[] = [
  'filesystem.arbitrary',
  'accounts.tokens',
  'database.private',
  'network.lan',
  'network.unrestricted',
  'os.shell',
] as const;

const SECRET_KEY_PATTERN = /(token|secret|password|cookie|apikey|api_key|auth|credential|session_key|private_key)/i;

export const UPSTREAM_PROVIDER_HOSTS: readonly string[] = [
  'music.youtube.com',
  'www.youtube.com',
  'youtubei.googleapis.com',
  'www.jiosaavn.com',
  'jiosaavn.com',
  'tracks.monochrome.st',
  'lrclib.net',
  'lyrics-api.boidu.dev',
  'unison.betterlyrics.org',
  'lyricsplus.prjktla.my.id',
  'lyricsplus.binimum.org',
  'api-lyrics.simpmusic.org',
  'lyrics.paxsenix.org',
  'lrc.red',
  'mobileservice.kugou.com',
  'lyrics.kugou.com',
  'clashgram.org',
  'music.163.com',
  'u.y.qq.com',
  'api.deezer.com',
  'auth.deezer.com',
  'pipe.deezer.com',
  'translate.googleapis.com',
  'api.lyrics.ovh',
  'genius.com',
  'en.wikipedia.org',
  'www.wikidata.org',
  'api.spotify.com',
  'open.spotify.com',
  'accounts.spotify.com',
  'discord.com',
  'ws.audioscrobbler.com',
  'libre.fm',
  'api.tidal.com',
  'auth.tidal.com',
  'amp-api.music.apple.com',
  'oauth2.googleapis.com',
  'www.googleapis.com',
  'lh3.googleusercontent.com',
  'i.ytimg.com',
  'c.saavncdn.com',
  'i.scdn.co',
  'itunes.apple.com',
  'soundcloud.com',
  'a-v2.sndcdn.com',
  'api-v2.soundcloud.com',
] as const;

export const MEDIA_STREAM_HOSTS: readonly string[] = [
  'googlevideo.com',
  'saavncdn.com',
  'jiosaavn.com',
  'aac.saavncdn.com',
  'tracks.monochrome.st',
  'playback.media-streaming.soundcloud.cloud',
  'cf-media.sndcdn.com',
  'cf-hls-media.sndcdn.com',
  'cf-hls-opus-media.sndcdn.com',
  'sndcdn.com',
] as const;

export const ARTWORK_CDN_HOSTS: readonly string[] = [
  'googleusercontent.com',
  'ytimg.com',
  'ggpht.com',
  'saavncdn.com',
  'scdn.co',
  'spotifycdn.com',
  'mzstatic.com',
  'sndcdn.com',
  'resources.tidal.com',
  'tidal.com',
  'dzcdn.net',
  'genius.com',
  'coverartarchive.org',
  'archive.org',
  'wikimedia.org',
] as const;

export function isPathConfined(baseDir: string, resolvedTarget: string, sep: string = '/'): boolean {
  const normBase = baseDir.endsWith(sep) ? baseDir.slice(0, -1) : baseDir;
  const isWin = sep === '\\' || /^[a-zA-Z]:/.test(normBase) || normBase.startsWith('\\\\');
  const cmpBase = isWin ? normBase.toLowerCase() : normBase;
  const cmpTarget = isWin ? resolvedTarget.toLowerCase() : resolvedTarget;
  if (cmpTarget === cmpBase) return true;
  return cmpTarget.startsWith(cmpBase + sep);
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // IPv4 numeric check
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const parts = ipv4Match.slice(1).map(Number);
    if (parts.some((p) => p < 0 || p > 255)) return true;
    const [a, b] = parts;
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 0) return true;
  }

  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }

  return false;
}

export function validateSafeExternalUrl(rawUrl: string, allowedHosts: readonly string[]): { ok: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL format' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: 'Only HTTP/HTTPS URLs are permitted' };
  }

  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return { ok: false, reason: 'Loopback, link-local, and private network addresses are blocked' };
  }

  const normalizedHost = parsed.hostname.toLowerCase();
  const isAllowed = allowedHosts.some(
    (allowed) => normalizedHost === allowed.toLowerCase() || normalizedHost.endsWith('.' + allowed.toLowerCase())
  );

  if (!isAllowed) {
    return { ok: false, reason: `Host "${parsed.hostname}" is not in the provider allowlist` };
  }

  return { ok: true };
}

export function stripSecretsDeep<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripSecretsDeep(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        continue;
      }
      out[key] = stripSecretsDeep(val);
    }
    return out as T;
  }
  return value;
}

export function auditModulePermissions(requested: string[]): {
  safe: boolean;
  allowed: ModulePermission[];
  rejected: string[];
} {
  const allowed: ModulePermission[] = [];
  const rejected: string[] = [];

  for (const perm of requested) {
    if ((ALLOWED_MODULE_PERMISSIONS as readonly string[]).includes(perm)) {
      allowed.push(perm as ModulePermission);
    } else {
      rejected.push(perm);
    }
  }

  return {
    safe: rejected.length === 0,
    allowed,
    rejected,
  };
}

/**
 * Safely serializes JSON for embedding inside an inline `<script>` tag,
 * preventing `</script>` breakout XSS and Unicode line-separator injection.
 */
export function escapeHtmlScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Validates that a browser Origin header matches the expected Host/Forwarded-Host
 * (or matches the page's own Referer host when running behind a reverse proxy that
 * rewrites Host to localhost) to protect mutating local API endpoints against CSRF.
 */
export function isSameOriginRequest(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  refererHeader?: string | undefined
): boolean {
  if (!originHeader) return true; // Non-browser / same-origin CLI or desktop WebView request without Origin
  if (!hostHeader) return false;
  try {
    const parsedOrigin = new URL(originHeader);
    const originHost = parsedOrigin.host.toLowerCase();
    const expectedHost = hostHeader.split(',')[0].trim().toLowerCase();
    if (originHost === expectedHost) return true;
    // Allow localhost <-> 127.0.0.1 alias only when the port matches identically
    const expectedPort = expectedHost.includes(':') ? expectedHost.split(':')[1] : '';
    if (
      (parsedOrigin.hostname === '127.0.0.1' || parsedOrigin.hostname === 'localhost') &&
      (expectedHost.startsWith('localhost:') || expectedHost.startsWith('127.0.0.1:')) &&
      parsedOrigin.port === expectedPort
    ) {
      return true;
    }
    // Reverse-proxy deployments (e.g. Cloud Run / nginx forwarding Host: localhost:3000):
    // accept when Origin host strictly matches Referer host and internal host is loopback.
    if (
      refererHeader &&
      (expectedHost.startsWith('localhost:') ||
        expectedHost.startsWith('127.0.0.1:') ||
        expectedHost === 'localhost' ||
        expectedHost === '127.0.0.1')
    ) {
      try {
        const parsedRef = new URL(refererHeader);
        if (parsedRef.host.toLowerCase() === originHost && parsedRef.protocol === parsedOrigin.protocol) {
          return true;
        }
      } catch {
        // ignore invalid referer
      }
    }
    return false;
  } catch {
    return false;
  }
}
