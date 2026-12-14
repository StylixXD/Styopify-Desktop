import crypto from 'node:crypto';
import type { PodcastShow } from '../../core/types';

export interface PodcastCategoryItem {
  id: string;
  label: string;
  query: string;
  genreId: number;
}

export const PODCAST_CATEGORIES: PodcastCategoryItem[] = [
  { id: 'technology', label: 'Technology', query: 'technology software engineering', genreId: 1318 },
  { id: 'music', label: 'Music', query: 'music history production interviews', genreId: 1310 },
  { id: 'science', label: 'Science', query: 'science physics nature', genreId: 1533 },
  { id: 'comedy', label: 'Comedy', query: 'comedy conversations', genreId: 1303 },
  { id: 'news', label: 'News', query: 'daily news world', genreId: 1489 },
  { id: 'business', label: 'Business', query: 'business startups economics', genreId: 1321 },
  { id: 'society', label: 'Society & Culture', query: 'culture storytelling documentary', genreId: 1324 },
  { id: 'history', label: 'History', query: 'world history', genreId: 1487 },
  { id: 'health', label: 'Health & Fitness', query: 'health wellness neuroscience', genreId: 1512 },
  { id: 'true-crime', label: 'True Crime', query: 'investigative true crime', genreId: 1488 },
];

interface ItunesPodcastResult {
  collectionId?: number;
  collectionName?: string;
  artistName?: string;
  feedUrl?: string;
  artworkUrl600?: string;
  artworkUrl100?: string;
  primaryGenreName?: string;
  collectionViewUrl?: string;
  trackCount?: number;
}

const discoveryCache = new Map<string, { expiresAt: number; data: PodcastShow[] }>();
const DISCOVERY_TTL_MS = 10 * 60 * 1000;

function stablePodcastId(feedUrl: string): string {
  return `pod_${crypto.createHash('sha256').update(feedUrl.trim().toLowerCase()).digest('hex').slice(0, 16)}`;
}

function mapItunesResult(item: ItunesPodcastResult): PodcastShow | null {
  if (!item.feedUrl || !/^https?:\/\//i.test(item.feedUrl)) return null;
  const category = String(item.primaryGenreName || 'Podcast').trim() || 'Podcast';
  return {
    id: stablePodcastId(item.feedUrl),
    feedUrl: item.feedUrl.trim(),
    title: String(item.collectionName || 'Untitled Podcast').trim(),
    author: String(item.artistName || 'Unknown Creator').trim(),
    description: '',
    artworkUrl: String(item.artworkUrl600 || item.artworkUrl100 || ''),
    websiteUrl: String(item.collectionViewUrl || ''),
    language: 'en',
    categories: [category],
    explicit: false,
    etag: '',
    lastModified: '',
    lastFetchedAt: null,
    followed: false,
    followedAt: null,
    episodeCount: Number(item.trackCount || 0),
    downloadedCount: 0,
    inProgressCount: 0,
  };
}

export async function searchPodcastShows(
  query: string,
  options?: { limit?: number; genreId?: number }
): Promise<PodcastShow[]> {
  const clean = query.trim();
  const limit = Math.min(30, Math.max(4, options?.limit ?? 16));
  if (!clean) return [];

  const cacheKey = `q:${clean.toLowerCase()}:${options?.genreId || 0}:${limit}`;
  const cached = discoveryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const params = new URLSearchParams({
    media: 'podcast',
    entity: 'podcast',
    term: clean,
    limit: String(limit),
  });
  if (options?.genreId) {
    params.set('genreId', String(options.genreId));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`https://itunes.apple.com/search?${params.toString()}`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'StyopifyDesktop/1.3 (Podcast Discovery)',
        Accept: 'application/json',
      },
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const json = (await res.json()) as { results?: ItunesPodcastResult[] };
    const seen = new Set<string>();
    const shows: PodcastShow[] = [];
    for (const r of json.results || []) {
      const mapped = mapItunesResult(r);
      if (!mapped || seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      shows.push(mapped);
    }
    discoveryCache.set(cacheKey, { expiresAt: Date.now() + DISCOVERY_TTL_MS, data: shows });
    return shows;
  } catch {
    clearTimeout(timer);
    return [];
  }
}

export async function getPodcastDiscoveryHome(categoryId?: string): Promise<{
  categories: PodcastCategoryItem[];
  featured: PodcastShow[];
  trending: PodcastShow[];
  categoryShows: PodcastShow[];
  activeCategory: PodcastCategoryItem;
}> {
  const activeCategory =
    PODCAST_CATEGORIES.find((c) => c.id === categoryId) || PODCAST_CATEGORIES[0];

  const [featured, trending, categoryShows] = await Promise.all([
    searchPodcastShows('podcast featured documentary storytelling', { limit: 10 }),
    searchPodcastShows('top podcast interviews technology music science', { limit: 14 }),
    searchPodcastShows(activeCategory.query, { limit: 12, genreId: activeCategory.genreId }),
  ]);

  // Deduplicate trending against featured so shelves look varied and fresh
  const featuredIds = new Set(featured.slice(0, 6).map((s) => s.id));
  const uniqueTrending = trending.filter((s) => !featuredIds.has(s.id)).slice(0, 12);

  return {
    categories: PODCAST_CATEGORIES,
    featured: featured.slice(0, 8),
    trending: uniqueTrending.length > 0 ? uniqueTrending : trending.slice(0, 10),
    categoryShows,
    activeCategory,
  };
}
