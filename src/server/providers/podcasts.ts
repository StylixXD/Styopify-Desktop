import dns from 'node:dns/promises';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { parsePodcastFeedXml, type ParsedPodcastFeed } from '../../core/podcastParser';
import { postInnerTube } from './innertube';

export interface PodcastSearchResult {
  id: string;
  collectionId?: number;
  title: string;
  author: string;
  description: string;
  artworkUrl: string;
  feedUrl: string;
  genres: string[];
  episodeCount: number | null;
  country?: string;
  provider: 'itunes' | 'rss' | 'ytmusic';
  browseId?: string;
}

export interface PodcastFetchResult {
  notModified: boolean;
  feed?: ParsedPodcastFeed;
  etag?: string;
  lastModified?: string;
  finalUrl: string;
}

export const PODCAST_GENRE_CATEGORIES = [
  { id: '1303', label: 'Comedy' },
  { id: '1310', label: 'Music' },
  { id: '1318', label: 'Technology' },
  { id: '1324', label: 'Society & Culture' },
  { id: '1488', label: 'True Crime' },
  { id: '1321', label: 'Business' },
  { id: '1533', label: 'Science' },
  { id: '1309', label: 'TV & Film' },
  { id: '1311', label: 'News' },
  { id: '1304', label: 'Education' },
] as const;

const FEED_MAX_BYTES = 5 * 1024 * 1024;
const FEED_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 4;
const USER_AGENT = 'StyopifyDesktop/1.3 (+https://github.com/StylixXD/Styopify-Desktop)';

function isPrivateIpAddress(ip: string): boolean {
  if (!ip) return true;
  const cleaned = ip.toLowerCase().split('%')[0];
  if (cleaned.startsWith('::ffff:')) {
    return isPrivateIpAddress(cleaned.slice('::ffff:'.length));
  }
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(cleaned)) {
    if (cleaned === '::' || cleaned === '::1') return true;
    if (cleaned.startsWith('fe80:') || cleaned.startsWith('fc') || cleaned.startsWith('fd')) {
      return true;
    }
    return false;
  }
  return true;
}

export async function assertSafePublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL syntax.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are rejected.');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local or internal hostnames are blocked for security.');
  }
  if (net.isIP(host)) {
    if (isPrivateIpAddress(host)) {
      throw new Error('Private or link-local IP addresses are blocked.');
    }
    return parsed;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`Unable to resolve host "${host}".`);
  }
  for (const rec of records) {
    if (isPrivateIpAddress(rec.address)) {
      throw new Error(`Host "${host}" resolved to restricted network space.`);
    }
  }
  return parsed;
}

async function fetchWithSafeRedirects(
  startUrl: string,
  headers: Record<string, string> = {},
  timeoutMs = FEED_TIMEOUT_MS
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await assertSafePublicHttpUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(safeUrl.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': USER_AGENT,
          ...headers,
        },
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      try {
        await response.body?.cancel();
      } catch {
        // ignore cancel failure
      }
      if (!location) {
        throw new Error(`Redirect (${response.status}) missing Location header.`);
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }
    return { response, finalUrl: safeUrl.toString() };
  }
  throw new Error('Too many HTTP redirects while fetching podcast feed.');
}

async function readBoundedText(response: Response, maxBytes = FEED_MAX_BYTES): Promise<string> {
  const declaredLen = Number.parseInt(response.headers.get('content-length') || '0', 10);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new Error(`Feed payload exceeds ${Math.round(maxBytes / 1024 / 1024)} MB safety limit.`);
  }
  const reader = response.body?.getReader();
  if (!reader) {
    return await response.text();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        throw new Error(`Feed payload exceeds ${Math.round(maxBytes / 1024 / 1024)} MB safety limit.`);
      }
      chunks.push(value);
    }
  }
  const merged = Buffer.concat(chunks);
  return merged.toString('utf8');
}

export async function fetchAndParsePodcastFeed(
  feedUrl: string,
  cacheHeaders?: { etag?: string | null; lastModified?: string | null }
): Promise<PodcastFetchResult> {
  const reqHeaders: Record<string, string> = {
    Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
  };
  if (cacheHeaders?.etag) reqHeaders['If-None-Match'] = cacheHeaders.etag;
  if (cacheHeaders?.lastModified) reqHeaders['If-Modified-Since'] = cacheHeaders.lastModified;

  const { response, finalUrl } = await fetchWithSafeRedirects(feedUrl, reqHeaders, FEED_TIMEOUT_MS);

  if (response.status === 304) {
    return {
      notModified: true,
      etag: response.headers.get('etag') || cacheHeaders?.etag || undefined,
      lastModified: response.headers.get('last-modified') || cacheHeaders?.lastModified || undefined,
      finalUrl,
    };
  }

  if (!response.ok) {
    throw new Error(`Podcast feed returned HTTP ${response.status}.`);
  }

  const xml = await readBoundedText(response, FEED_MAX_BYTES);
  const feed = parsePodcastFeedXml(xml, finalUrl);
  return {
    notModified: false,
    feed,
    etag: response.headers.get('etag') || undefined,
    lastModified: response.headers.get('last-modified') || undefined,
    finalUrl,
  };
}

export async function searchApplePodcastDirectory(
  query: string,
  limit = 24
): Promise<PodcastSearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const url = `https://itunes.apple.com/search?media=podcast&entity=podcast&limit=${Math.min(50, Math.max(1, limit))}&term=${encodeURIComponent(q)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
    const out: PodcastSearchResult[] = [];
    for (const r of data.results || []) {
      const feedUrl = String(r.feedUrl || '').trim();
      if (!feedUrl) continue;
      const collectionId = Number(r.collectionId || 0);
      out.push({
        id: collectionId ? `itunes_${collectionId}` : `rss_${Buffer.from(feedUrl).toString('base64url').slice(0, 20)}`,
        collectionId: collectionId || undefined,
        title: String(r.collectionName || r.trackName || 'Untitled Podcast'),
        author: String(r.artistName || 'Unknown Host'),
        description: '',
        artworkUrl: String(r.artworkUrl600 || r.artworkUrl100 || ''),
        feedUrl,
        genres: Array.isArray(r.genres) ? r.genres.map(String).filter((g) => g !== 'Podcasts') : [],
        episodeCount: Number.isFinite(Number(r.trackCount)) ? Number(r.trackCount) : null,
        country: String(r.country || ''),
        provider: 'itunes',
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchApplePodcastTopByGenre(
  genreId = '',
  limit = 24
): Promise<PodcastSearchResult[]> {
  // Apple Podcasts RSS chart feed -> enrich with iTunes Lookup for real feedUrl values
  const genreSeg = genreId ? `/genre=${encodeURIComponent(genreId)}` : '';
  const rssJsonUrl = `https://itunes.apple.com/us/rss/toppodcasts/limit=${Math.min(40, limit)}${genreSeg}/json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(rssJsonUrl, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as {
      feed?: { entry?: Array<Record<string, unknown>> };
    };
    const entries = payload.feed?.entry || [];
    const ids = entries
      .map((e) => {
        const idObj = e.id as { attributes?: { 'im:id'?: string } } | undefined;
        return idObj?.attributes?.['im:id'] || '';
      })
      .filter(Boolean)
      .slice(0, limit);
    if (ids.length === 0) return [];

    const lookupRes = await fetch(
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(ids.join(','))}&entity=podcast`,
      { headers: { 'User-Agent': USER_AGENT } }
    );
    if (!lookupRes.ok) return [];
    const lookupJson = (await lookupRes.json()) as { results?: Array<Record<string, unknown>> };
    const byId = new Map<string, Record<string, unknown>>();
    for (const r of lookupJson.results || []) {
      const cid = String(r.collectionId || '');
      if (cid) byId.set(cid, r);
    }

    const out: PodcastSearchResult[] = [];
    for (const id of ids) {
      const r = byId.get(id);
      if (!r || !r.feedUrl) continue;
      out.push({
        id: `itunes_${id}`,
        collectionId: Number(id),
        title: String(r.collectionName || r.trackName || ''),
        author: String(r.artistName || 'Unknown Host'),
        description: '',
        artworkUrl: String(r.artworkUrl600 || r.artworkUrl100 || ''),
        feedUrl: String(r.feedUrl),
        genres: Array.isArray(r.genres) ? r.genres.map(String).filter((g) => g !== 'Podcasts') : [],
        episodeCount: Number.isFinite(Number(r.trackCount)) ? Number(r.trackCount) : null,
        provider: 'itunes',
      });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchYtMusicPodcastsFallback(query: string): Promise<PodcastSearchResult[]> {
  try {
    const res = await postInnerTube(
      'search',
      {
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: '1.20250602.01.00',
            hl: 'en',
            gl: 'US',
          },
        },
        query: `${query.trim()} podcast`,
        params: 'EgWKAQIIAWoQEAMQBBAJEAoQBRAREBAQFQ%3D%3D',
      },
      { timeoutMs: 3500 }
    );
    if (!res?.ok || !res.data) return [];
    const out: PodcastSearchResult[] = [];
    const stack: unknown[] = [res.data];
    while (stack.length > 0 && out.length < 12) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      const rec = node as Record<string, unknown>;
      const mrl = rec.musicResponsiveListItemRenderer as Record<string, unknown> | undefined;
      if (mrl) {
        const nav = mrl.navigationEndpoint as { browseEndpoint?: { browseId?: string } } | undefined;
        const browseId = nav?.browseEndpoint?.browseId || '';
        if (browseId.startsWith('MPSPP')) {
          const flex = Array.isArray(mrl.flexColumns) ? (mrl.flexColumns as Array<Record<string, unknown>>) : [];
          const colText = (col?: Record<string, unknown>) => {
            const runs = (col?.musicResponsiveListItemFlexColumnRenderer as { text?: { runs?: Array<{ text?: string }> } })?.text?.runs;
            return (runs || []).map((r) => r.text || '').join('').trim();
          };
          const title = colText(flex[0]);
          const author = colText(flex[1]) || 'YouTube Podcast';
          const thumbs = (mrl.thumbnail as { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: Array<{ url?: string }> } } })?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
          const artworkUrl = thumbs[thumbs.length - 1]?.url || '';
          if (title) {
            out.push({
              id: `ytpod_${browseId}`,
              title,
              author,
              description: '',
              artworkUrl,
              feedUrl: '',
              genres: ['Podcast'],
              episodeCount: null,
              provider: 'ytmusic',
              browseId,
            });
          }
        }
      }
      if (Array.isArray(node)) {
        for (const item of node) stack.push(item);
      } else {
        for (const val of Object.values(rec)) stack.push(val);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function downloadPodcastEpisodeFile(
  audioUrl: string,
  destDir: string,
  episodeId: string,
  onProgress?: (pct: number) => void
): Promise<{ filePath: string; fileSizeBytes: number }> {
  await fs.promises.mkdir(destDir, { recursive: true });
  const { response } = await fetchWithSafeRedirects(audioUrl, {}, 25000);
  if (!response.ok || !response.body) {
    throw new Error(`Episode audio returned HTTP ${response.status}.`);
  }
  const contentType = response.headers.get('content-type') || '';
  const ext = /mp4|m4a|aac/i.test(contentType) || /\.m4a(?:\?|$)/i.test(audioUrl)
    ? '.m4a'
    : /ogg|opus/i.test(contentType) || /\.(?:ogg|opus)(?:\?|$)/i.test(audioUrl)
      ? '.ogg'
      : '.mp3';

  const safeId = episodeId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const finalPath = path.join(destDir, `${safeId}${ext}`);
  const tmpPath = `${finalPath}.part`;

  const totalBytes = Number.parseInt(response.headers.get('content-length') || '0', 10) || 0;
  const reader = response.body.getReader();
  const handle = await fs.promises.open(tmpPath, 'w');
  let received = 0;
  let lastPct = -1;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        await handle.write(value);
        received += value.byteLength;
        if (onProgress && totalBytes > 0) {
          const pct = Math.min(99, Math.round((received / totalBytes) * 100));
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress(pct);
          }
        }
      }
    }
    await handle.close();
    await fs.promises.rename(tmpPath, finalPath);
    onProgress?.(100);
    return { filePath: finalPath, fileSizeBytes: received };
  } catch (err) {
    try {
      await handle.close();
    } catch {
      // ignore
    }
    try {
      await fs.promises.unlink(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function openSafePodcastAudioStream(
  audioUrl: string,
  rangeHeader?: string
): Promise<{ response: Response; finalUrl: string }> {
  const headers: Record<string, string> = {};
  if (rangeHeader) headers.Range = rangeHeader;
  return await fetchWithSafeRedirects(audioUrl, headers, 15000);
}
