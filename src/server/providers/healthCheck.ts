import { UPSTREAM_PROVIDER_HOSTS, validateSafeExternalUrl } from '../../core/securityLogic';
import type { ProviderHealthResult } from '../../core/types';

interface HealthProbeSpec {
  providerId: string;
  name: string;
  category: ProviderHealthResult['category'];
  endpoint: string;
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
  authRequiredStatusCodes?: number[];
}

const HEALTH_PROBES: HealthProbeSpec[] = [
  {
    providerId: 'ytmusic-innertube',
    name: 'YouTube Music (InnerTube)',
    category: 'music',
    endpoint: 'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://music.youtube.com',
      'X-YouTube-Client-Name': '67',
    },
    body: JSON.stringify({
      context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20250317.01.00', hl: 'en', gl: 'US' } },
      browseId: 'FEmusic_home',
    }),
  },
  {
    providerId: 'jiosaavn',
    name: 'JioSaavn (AAC 320 kbps Module)',
    category: 'music',
    endpoint: 'https://www.jiosaavn.com/api.php?__call=autocomplete.get&_format=json&_marker=0&query=daft+punk',
  },
  {
    providerId: 'monochrome',
    name: 'Monochrome (Lossless FLAC Module)',
    category: 'music',
    endpoint: 'https://tracks.monochrome.st/search/tracks?q=daft+punk&limit=2',
  },
  {
    providerId: 'lrclib',
    name: 'LRCLIB Synced Lyrics',
    category: 'lyrics',
    endpoint: 'https://lrclib.net/api/search?q=bohemian+rhapsody',
  },
  {
    providerId: 'betterlyrics',
    name: 'Better Lyrics (Word-Synced TTML)',
    category: 'lyrics',
    endpoint: 'https://lyrics-api.boidu.dev/getLyrics?s=Bohemian+Rhapsody&a=Queen',
  },
  {
    providerId: 'youlyplus',
    name: 'YouLyPlus / LyricsPlus',
    category: 'lyrics',
    endpoint: 'https://lyricsplus.prjktla.my.id/v2/lyrics/get?title=Bohemian+Rhapsody&artist=Queen',
  },
  {
    providerId: 'simpmusic',
    name: 'SimpMusic Lyrics API',
    category: 'lyrics',
    endpoint: 'https://api-lyrics.simpmusic.org/v1/fJ9rUzIMcZQ',
  },
  {
    providerId: 'kugou',
    name: 'KuGou Synced Lyrics',
    category: 'lyrics',
    endpoint: 'https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=Queen+-+Bohemian+Rhapsody&duration=354000',
  },
  {
    providerId: 'lrcred',
    name: 'DirectLyrics / LrcRed',
    category: 'lyrics',
    endpoint: 'https://lrc.red/search.json?q=Queen+Bohemian+Rhapsody',
  },
  {
    providerId: 'wikipedia',
    name: 'Wikipedia Artist Biographies',
    category: 'metadata',
    endpoint: 'https://en.wikipedia.org/api/rest_v1/page/summary/Daft_Punk',
  },
  {
    providerId: 'spotify-api',
    name: 'Spotify Web API (Playlist Import)',
    category: 'account',
    endpoint: 'https://api.spotify.com/v1/me',
    authRequiredStatusCodes: [401, 403],
  },
  {
    providerId: 'applemusic-api',
    name: 'Apple Music API (MusicKit Import)',
    category: 'account',
    endpoint: 'https://amp-api.music.apple.com/v1/me/storefront',
    authRequiredStatusCodes: [401, 403],
  },
  {
    providerId: 'lastfm-api',
    name: 'Last.fm Audioscrobbler 2.0',
    category: 'scrobbler',
    endpoint: 'https://ws.audioscrobbler.com/2.0/?method=chart.gettoptracks&format=json&limit=1',
    authRequiredStatusCodes: [400, 401, 403],
  },
  {
    providerId: 'discord-api',
    name: 'Discord OAuth2 API',
    category: 'desktop',
    endpoint: 'https://discord.com/api/users/@me',
    authRequiredStatusCodes: [401, 403],
  },
];

let lastHealthResults: ProviderHealthResult[] = HEALTH_PROBES.map((spec) => ({
  providerId: spec.providerId,
  name: spec.name,
  category: spec.category,
  status: 'not-tested',
  httpStatus: null,
  latencyMs: null,
  checkedAt: null,
  endpoint: spec.endpoint,
  detail: 'Not tested yet. Run a live health check to verify real network reachability.',
}));

export function getCachedHealthResults(): ProviderHealthResult[] {
  return lastHealthResults;
}

async function runSingleProbe(spec: HealthProbeSpec): Promise<ProviderHealthResult> {
  const check = validateSafeExternalUrl(spec.endpoint, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) {
    return {
      providerId: spec.providerId,
      name: spec.name,
      category: spec.category,
      status: 'unavailable',
      httpStatus: 403,
      latencyMs: 0,
      checkedAt: new Date().toISOString(),
      endpoint: spec.endpoint,
      detail: check.reason || 'Blocked by SSRF allowlist',
    };
  }

  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(spec.endpoint, {
      method: spec.method || 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Styopify/1.2.0',
        Accept: 'application/json, text/plain, */*',
        ...(spec.headers || {}),
      },
      body: spec.body,
    });
    clearTimeout(timer);
    const latencyMs = Date.now() - start;
    const checkedAt = new Date().toISOString();

    if (res.ok) {
      return {
        providerId: spec.providerId,
        name: spec.name,
        category: spec.category,
        status: 'live-verified',
        httpStatus: res.status,
        latencyMs,
        checkedAt,
        endpoint: spec.endpoint,
        detail: `Live HTTP ${res.status} response verified in ${latencyMs} ms.`,
      };
    }

    if (spec.authRequiredStatusCodes?.includes(res.status)) {
      return {
        providerId: spec.providerId,
        name: spec.name,
        category: spec.category,
        status: 'reachable-auth-required',
        httpStatus: res.status,
        latencyMs,
        checkedAt,
        endpoint: spec.endpoint,
        detail: `Endpoint reachable (HTTP ${res.status}); requires OAuth / API credentials to authorize.`,
      };
    }

    return {
      providerId: spec.providerId,
      name: spec.name,
      category: spec.category,
      status: res.status >= 500 || res.status === 429 ? 'degraded' : 'unavailable',
      httpStatus: res.status,
      latencyMs,
      checkedAt,
      endpoint: spec.endpoint,
      detail: `Upstream responded with HTTP ${res.status} (${latencyMs} ms).`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      providerId: spec.providerId,
      name: spec.name,
      category: spec.category,
      status: 'unavailable',
      httpStatus: null,
      latencyMs: Date.now() - start,
      checkedAt: new Date().toISOString(),
      endpoint: spec.endpoint,
      detail: err instanceof Error ? err.message : 'Network timeout or unreachable',
    };
  }
}

export async function runLiveHealthProbes(): Promise<ProviderHealthResult[]> {
  const results = await Promise.all(HEALTH_PROBES.map(runSingleProbe));
  lastHealthResults = results;
  return results;
}
