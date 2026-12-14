import type {
  AppSettings,
  ArtistBio,
  AudioPreset,
  BackupSummary,
  DiscoverSection,
  DownloadJob,
  IntegrationConfig,
  ListeningStats,
  StyopifyModule,
  MultiLyricsResult,
  OAuthProviderStatus,
  OnlineTrackItem,
  PlaybackPersistedState,
  Playlist,
  PodcastEpisode,
  PodcastSearchItem,
  PodcastShow,
  RichPresenceState,
  ScrobbleQueueStats,
  SpotdlRuntimeStatus,
  StreamBitrateOption,
  Track,
  WatchedFolder,
  YouTubeCookiesStatus,
} from '../core/types';
import type { SearchableSettingEntry } from '../core/settingsSearch';
import type { PlayLogPayload } from '../core/statsEngine';
import type { ListeningEventStatus } from '../core/listeningSessionTracker';

export interface BootstrapPayload {
  tracks: Track[];
  playlists: Playlist[];
  downloads: DownloadJob[];
  settings: AppSettings;
  playbackState: PlaybackPersistedState;
  presets: AudioPreset[];
  modules: StyopifyModule[];
  folders: WatchedFolder[];
  integrations: IntegrationConfig[];
  stats: ListeningStats;
  scanProgress: {
    scanning: boolean;
    totalFiles: number;
    processedFiles: number;
    addedCount: number;
    updatedCount: number;
    skippedDuplicates: number;
    missingCount: number;
    lastError: string | null;
  };
  platform: {
    runtime: string;
    os: string;
    arch: string;
    version?: string;
    sqliteEngine: string;
    audioEngine: string;
    dataDir: string;
  };
}

function getDesktopApiToken(): string {
  if (typeof window === 'undefined') return '';
  const bridge = (window as unknown as { styopifyDesktop?: { apiToken?: string } }).styopifyDesktop;
  return typeof bridge?.apiToken === 'string' ? bridge.apiToken : '';
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getDesktopApiToken();
  const mergedInit: RequestInit | undefined = token
    ? {
        ...init,
        headers: {
          ...(init?.headers instanceof Headers
            ? Object.fromEntries(init.headers.entries())
            : Array.isArray(init?.headers)
              ? Object.fromEntries(init.headers)
              : (init?.headers as Record<string, string> | undefined)),
          'X-Styopify-Token': token,
        },
      }
    : init;

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, mergedInit);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
      }
      return data as T;
    } catch (err) {
      lastErr = err;
      const isNetworkErr =
        err instanceof TypeError ||
        (err instanceof Error && /networkerror|failed to fetch|load failed/i.test(err.message));
      if (attempt === 0 && isNetworkErr && (!init?.method || init.method === 'GET')) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Network request failed');
}

type DiscoverFeedResult = {
  offlineMode: boolean;
  tab?: string;
  sections: DiscoverSection[];
  podcastContinue?: PodcastEpisode[];
  podcastLatest?: PodcastEpisode[];
  fetchedAt: string | null;
  message?: string;
  errors?: string[];
};

type BrowseCollectionResult = {
  title: string;
  subtitle: string;
  artworkUrl: string;
  items: OnlineTrackItem[];
  error?: string;
};

const DISCOVER_CACHE_TTL_MS = 3 * 60 * 1000;
const BROWSE_CACHE_TTL_MS = 5 * 60 * 1000;
const discoverFeedCache = new Map<string, { fetchedAtMs: number; data: DiscoverFeedResult }>();
const browseCollectionCache = new Map<string, { fetchedAtMs: number; data: BrowseCollectionResult }>();
const browsePrefetchInFlight = new Map<string, Promise<BrowseCollectionResult | null>>();

export const api = {
  bootstrap: () => requestJson<BootstrapPayload>('/api/bootstrap'),

  scanLibrary: () =>
    requestJson<{ progress: BootstrapPayload['scanProgress']; tracks: Track[]; folders: WatchedFolder[] }>(
      '/api/library/scan',
      { method: 'POST' }
    ),

  importFiles: async (files: FileList | File[]) => {
    const form = new FormData();
    Array.from(files).forEach((f) => form.append('files', f));
    return requestJson<{
      importedCount: number;
      addedCount?: number;
      duplicateCount?: number;
      failedCount?: number;
      importedIds: string[];
      errors: string[];
      tracks: Track[];
      folders: WatchedFolder[];
    }>('/api/library/import', { method: 'POST', body: form });
  },

  importLocalPaths: (paths: string[], mode: 'in-place' | 'copy' = 'in-place', watchFolder = true) =>
    requestJson<{
      mode: 'in-place' | 'copy';
      addedCount: number;
      updatedCount: number;
      duplicateCount: number;
      failedCount: number;
      importedIds: string[];
      errors: Array<{ file: string; code: string; message: string }>;
      tracks: Track[];
      folders: WatchedFolder[];
    }>('/api/library/import-paths', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths, mode, watchFolder }),
    }),

  removeWatchedFolder: (folderId: string) =>
    requestJson<{ folders: WatchedFolder[] }>(`/api/folders/${encodeURIComponent(folderId)}`, {
      method: 'DELETE',
    }),

  getAutoRadioNext: (payload: {
    seed: {
      id: string;
      title: string;
      artist: string;
      album?: string;
      genre?: string;
      durationSec?: number;
    };
    recentTrackIds: string[];
    recentTitles: string[];
  }) =>
    requestJson<{
      ok: boolean;
      source: 'local' | 'online' | 'none';
      reason?: string;
      track?: Track;
      item?: OnlineTrackItem;
      query?: string;
      error?: string;
    }>('/api/radio/next', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  toggleFolderWatch: (folderId: string, watchEnabled: boolean) =>
    requestJson<{ folders: WatchedFolder[] }>(`/api/folders/${encodeURIComponent(folderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ watchEnabled }),
    }),

  updateTrack: (
    id: string,
    patch: Partial<{
      title: string;
      artist: string;
      album: string;
      genre: string;
      year: number | null;
      liked: boolean;
      lyricsRaw: string;
      lyricsProvider: string;
      lyricsOffsetMs: number;
    }>
  ) =>
    requestJson<{ track: Track }>(`/api/tracks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  fetchOnlineLyrics: (params: {
    title: string;
    artist: string;
    album?: string;
    durationSec?: number;
    videoId?: string;
    isrc?: string;
    forceRefresh?: boolean;
    syncedOnly?: boolean;
  }) =>
    requestJson<MultiLyricsResult>('/api/lyrics/fetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  clearLyricsCache: () =>
    requestJson<{ ok: boolean; cleared: number; stats: { entries: number } }>('/api/lyrics/clear-cache', {
      method: 'POST',
    }),

  translateLyrics: (lines: string[], targetLang = 'en') =>
    requestJson<{ ok: boolean; translations: string[]; targetLang: string }>('/api/lyrics/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lines, targetLang }),
    }),

  getMoodCollections: () =>
    requestJson<{
      moods: Array<{
        id: string;
        label: string;
        subtitle: string;
        searchQuery: string;
        gradientFrom: string;
        gradientTo: string;
        accentHex: string;
        localTrackCount: number;
        previewArtworks: string[];
      }>;
    }>('/api/search/moods'),

  getMoodTracks: (moodId: string) =>
    requestJson<{
      mood: {
        id: string;
        label: string;
        subtitle: string;
        gradientFrom: string;
        gradientTo: string;
        accentHex: string;
      };
      localTracks: Track[];
      onlineItems: OnlineTrackItem[];
    }>(`/api/search/moods/${encodeURIComponent(moodId)}`),

  getDiscoverFeed: async (
    tab: 'home' | 'explore' | 'charts' = 'home',
    signal?: AbortSignal,
    forceRefresh = false
  ): Promise<DiscoverFeedResult> => {
    const cached = !forceRefresh ? discoverFeedCache.get(tab) : undefined;
    if (cached && cached.data.sections.length > 0 && Date.now() - cached.fetchedAtMs < DISCOVER_CACHE_TTL_MS) {
      return cached.data;
    }
    const fresh = await requestJson<DiscoverFeedResult>(
      `/api/discover/feed?tab=${encodeURIComponent(tab)}${forceRefresh ? '&refresh=1' : ''}`,
      { signal }
    );
    if (fresh.sections && fresh.sections.length > 0) {
      discoverFeedCache.set(tab, { fetchedAtMs: Date.now(), data: fresh });
    }
    return fresh;
  },

  invalidateDiscoverFeedCache: (tab?: 'home' | 'explore' | 'charts') => {
    if (tab) {
      discoverFeedCache.delete(tab);
    } else {
      discoverFeedCache.clear();
    }
  },

  unifiedSearch: (q: string, save = false, showAlternates?: boolean) =>
    requestJson<{
      query: string;
      inputKind: 'query' | 'spotify-url' | 'youtube-url';
      collectionTitle?: string;
      collectionSubtitle?: string;
      localTracks: Track[];
      onlineItems: OnlineTrackItem[];
      playlists: Playlist[];
      suggestions: string[];
      history: Array<{ query: string; searched_at: string }>;
    }>(
      `/api/search/unified?q=${encodeURIComponent(q)}&save=${save ? '1' : '0'}${
        showAlternates === undefined ? '' : `&alternates=${showAlternates ? '1' : '0'}`
      }`
    ),

  getSearchSuggestions: (q: string) =>
    requestJson<{ suggestions: string[] }>(`/api/providers/suggestions?q=${encodeURIComponent(q)}`),

  browseCollection: async (browseId: string, quick = false): Promise<BrowseCollectionResult> => {
    const key = `${quick ? 'quick' : 'full'}:${browseId}`;
    const cached = browseCollectionCache.get(key) || (!quick ? undefined : browseCollectionCache.get(`full:${browseId}`));
    if (cached && Date.now() - cached.fetchedAtMs < BROWSE_CACHE_TTL_MS && !cached.data.error) {
      return cached.data;
    }
    const qs = quick ? '?quick=1' : '';
    const res = await requestJson<BrowseCollectionResult>(
      `/api/providers/ytmusic/browse/${encodeURIComponent(browseId)}${qs}`
    );
    if (!res.error && res.items && res.items.length > 0) {
      browseCollectionCache.set(key, { fetchedAtMs: Date.now(), data: res });
    }
    return res;
  },

  prefetchBrowseCollection: (browseId: string): Promise<BrowseCollectionResult | null> => {
    if (!browseId) return Promise.resolve(null);
    const existing = browseCollectionCache.get(`quick:${browseId}`) || browseCollectionCache.get(`full:${browseId}`);
    if (existing && Date.now() - existing.fetchedAtMs < BROWSE_CACHE_TTL_MS) {
      return Promise.resolve(existing.data);
    }
    const inflight = browsePrefetchInFlight.get(browseId);
    if (inflight) return inflight;
    const req = requestJson<BrowseCollectionResult>(
      `/api/providers/ytmusic/browse/${encodeURIComponent(browseId)}?quick=1`
    )
      .then((res) => {
        if (!res.error && res.items && res.items.length > 0) {
          browseCollectionCache.set(`quick:${browseId}`, { fetchedAtMs: Date.now(), data: res });
        }
        return res;
      })
      .catch(() => null)
      .finally(() => {
        browsePrefetchInFlight.delete(browseId);
      });
    browsePrefetchInFlight.set(browseId, req);
    return req;
  },

  resolveOnlineStream: (payload: {
    provider: OnlineTrackItem['provider'];
    title?: string;
    artist?: string;
    durationSec?: number;
    videoId?: string;
    encryptedMediaUrl?: string;
    bitrate?: StreamBitrateOption;
    prefetch?: boolean;
    bypassCache?: boolean;
    skipYouTube?: boolean;
    skipSaavn?: boolean;
  }) =>
    requestJson<{
      ok: boolean;
      playbackMode?: 'audio' | 'youtube-embed';
      streamUrl: string;
      qualityLabel: string;
      matchedVideoId?: string;
      backupVideoIds?: string[];
      cached?: boolean;
      stageTimingsMs?: Record<string, number>;
    }>('/api/providers/resolve-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  prefetchOnlineStream: (payload: {
    provider: OnlineTrackItem['provider'];
    title?: string;
    artist?: string;
    durationSec?: number;
    videoId?: string;
    encryptedMediaUrl?: string;
    bitrate?: StreamBitrateOption;
  }) =>
    requestJson<{
      ok: boolean;
      cached?: boolean;
      streamUrl?: string;
      playbackMode?: 'audio' | 'youtube-embed';
      qualityLabel?: string;
      matchedVideoId?: string;
      backupVideoIds?: string[];
      stageTimingsMs?: Record<string, number>;
    }>('/api/providers/resolve-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, prefetch: true }),
    }),

  // Download Manager
  getDownloads: () => requestJson<{ downloads: DownloadJob[]; tracks: Track[] }>('/api/downloads'),

  enqueueDownload: (payload: {
    title: string;
    artist: string;
    album?: string;
    artworkUrl?: string;
    bitrateKbps?: 320 | 246;
    durationSec?: number;
    videoId?: string;
    spotifyId?: string;
    sourceUrl?: string;
    isrc?: string;
    encryptedMediaUrl?: string;
    provider?: string;
  }) =>
    requestJson<{
      job: DownloadJob;
      deduplicated?: boolean;
      reason?: string;
      existingTrackId?: string;
      downloads: DownloadJob[];
    }>('/api/downloads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  retryDownload: (id: string) =>
    requestJson<{ job: DownloadJob; downloads: DownloadJob[] }>(`/api/downloads/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    }),

  deleteDownload: (id: string) =>
    requestJson<{ downloads: DownloadJob[] }>(`/api/downloads/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Zero-Key Rich Presence / Local Broadcast
  getPresenceState: (probe = false) =>
    requestJson<RichPresenceState>(probe ? '/api/presence/now-playing?probe=1' : '/api/presence/now-playing'),

  updatePresenceState: (payload: {
    enabled: boolean;
    isPlaying: boolean;
    title: string;
    artist: string;
    album: string;
    genre?: string;
    year?: number | null;
    sourceType?: 'local' | 'online';
    providerId?: string;
    artworkUrl: string;
    durationSec: number;
    positionSec: number;
    discordConfig?: AppSettings['discordConfig'];
  }) =>
    requestJson<RichPresenceState>('/api/presence/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  disconnectPresence: () =>
    requestJson<RichPresenceState>('/api/presence/disconnect', {
      method: 'POST',
    }),

  // Keyless Playlist URL Importer
  importPlaylistUrl: (url: string, queueDownloads = true, bitrateKbps: 320 | 246 = 320) =>
    requestJson<{
      ok: boolean;
      playlistId: string;
      playlistName: string;
      trackCount: number;
      addedCount?: number;
      alreadyInLibraryCount?: number;
      failedCount?: number;
      matchedLocalCount: number;
      queuedDownloads: number;
      note?: string;
      playlists: Playlist[];
      tracks: Track[];
      downloads: DownloadJob[];
    }>('/api/playlists/import-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, queueDownloads, bitrateKbps }),
    }),

  downloadPlaylist: (playlistId: string) =>
    requestJson<{
      ok: boolean;
      playlistName: string;
      queuedCount: number;
      skippedLocalCount: number;
      downloads: DownloadJob[];
    }>(`/api/playlists/${encodeURIComponent(playlistId)}/download`, {
      method: 'POST',
    }),

  enrichTrackArtwork: () =>
    requestJson<{ ok: boolean; tracks: Track[] }>('/api/tracks/enrich-artwork', {
      method: 'POST',
    }),

  importPlaylistEntries: (payload: {
    name: string;
    description?: string;
    entries: Array<{ title: string; artist: string; album?: string }>;
  }) =>
    requestJson<{
      ok: boolean;
      playlistId: string;
      playlistName: string;
      trackCount: number;
      playlists: Playlist[];
      tracks: Track[];
    }>('/api/playlists/import-entries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  upsertOnlineTrack: (track: {
    id: string;
    title: string;
    artist: string;
    album?: string;
    durationSec?: number;
    artworkUrl?: string;
    format?: string;
    bitrate?: number;
    externalId?: string;
    providerId?: string;
    lyricsRaw?: string;
  }) =>
    requestJson<{ track: Track; tracks: Track[] }>('/api/tracks/online', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(track),
    }),

  getSpotdlStatus: () => requestJson<SpotdlRuntimeStatus>('/api/spotdl/status'),

  getYouTubeCookiesStatus: () => requestJson<YouTubeCookiesStatus>('/api/providers/youtube-cookies/status'),

  saveYouTubeCookies: (cookiesText: string) =>
    requestJson<{ ok: boolean; status: YouTubeCookiesStatus }>('/api/providers/youtube-cookies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cookiesText }),
    }),

  clearYouTubeCookies: () =>
    requestJson<{ ok: boolean; status: YouTubeCookiesStatus }>('/api/providers/youtube-cookies', {
      method: 'DELETE',
    }),

  testYouTubeCookies: () =>
    requestJson<{
      ok: boolean;
      bitrateKbps: number | null;
      reason: string;
      cookieStatus: YouTubeCookiesStatus;
    }>('/api/providers/youtube-cookies/test', {
      method: 'POST',
    }),

  fetchArtistBio: (artist: string) =>
    requestJson<{ bio: ArtistBio }>(`/api/artist/bio?artist=${encodeURIComponent(artist)}`),

  getOAuthStatuses: () =>
    requestJson<{ baseUrl: string; accounts: OAuthProviderStatus[] }>('/api/oauth/status'),

  getOAuthUrl: (provider: OAuthProviderStatus['provider']) =>
    requestJson<{ ok: boolean; url: string }>(`/api/oauth/${encodeURIComponent(provider)}/url`),

  disconnectOAuthAccount: (provider: OAuthProviderStatus['provider']) =>
    requestJson<{ disconnected: boolean; accounts: OAuthProviderStatus[] }>(
      `/api/oauth/${encodeURIComponent(provider)}/disconnect`,
      { method: 'POST' }
    ),

  dispatchScrobble: (payload: {
    action: 'updateNowPlaying' | 'scrobble' | 'love' | 'unlove';
    title: string;
    artist: string;
    album?: string;
    durationSec?: number;
  }) =>
    requestJson<{ lastfm: { ok: boolean }; librefm: { ok: boolean } }>('/api/scrobble/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getScrobbleQueue: () => requestJson<ScrobbleQueueStats>('/api/scrobble/queue'),

  flushScrobbleQueue: () =>
    requestJson<{ sent: number; remaining: number }>('/api/scrobble/flush', { method: 'POST' }),

  clearSearchHistory: () => requestJson<{ cleared: boolean }>('/api/search/history', { method: 'DELETE' }),

  createPlaylist: (name: string, description: string, trackIds: string[] = []) =>
    requestJson<{ playlists: Playlist[]; createdId: string }>('/api/playlists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description, trackIds }),
    }),

  updatePlaylist: (id: string, patch: { name?: string; description?: string; trackIds?: string[] }) =>
    requestJson<{ playlists: Playlist[] }>(`/api/playlists/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  deletePlaylist: (id: string) =>
    requestJson<{ playlists: Playlist[] }>(`/api/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  savePlaybackState: (state: Partial<PlaybackPersistedState>) =>
    requestJson<{ playbackState: PlaybackPersistedState }>('/api/playback-state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    }),

  getHistoryStats: () => requestJson<{ stats: ListeningStats }>('/api/history/stats'),

  getStatsPlayLog: () => requestJson<{ playLog: PlayLogPayload }>('/api/stats/play-log'),

  recordHistoryEvent: (
    trackId: string,
    listenedSec: number,
    completed: boolean,
    trackMeta?: {
      title?: string;
      artist?: string;
      album?: string;
      genre?: string;
      durationSec?: number;
      artworkUrl?: string;
      externalId?: string;
    },
    extra?: {
      status?: ListeningEventStatus;
      sessionId?: string;
      expectedDurationSec?: number;
      estimated?: boolean;
    }
  ) =>
    requestJson<{ recorded: boolean; eventId?: number; stats: ListeningStats; tracks: Track[] }>('/api/history/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        trackId,
        listenedSec,
        completed,
        trackMeta,
        status: extra?.status,
        sessionId: extra?.sessionId,
        expectedDurationSec: extra?.expectedDurationSec,
        estimated: extra?.estimated,
      }),
    }),

  completeHistoryEvent: (
    eventId: number,
    listenedSec: number,
    completed = true,
    status?: ListeningEventStatus
  ) =>
    requestJson<{ updated: boolean; stats: ListeningStats }>(`/api/history/event/${encodeURIComponent(String(eventId))}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ listenedSec, completed, status }),
    }),

  flushHistoryEventKeepalive: (payload: {
    eventId?: number | null;
    trackId: string;
    listenedSec: number;
    completed: boolean;
    status: ListeningEventStatus;
    sessionId: string;
    expectedDurationSec: number;
  }) => {
    const token = getDesktopApiToken();
    try {
      void fetch('/api/history/flush', {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'X-Styopify-Token': token } : {}),
        },
        body: JSON.stringify(payload),
      }).catch(() => {});
    } catch {
      // Ignore keepalive unload errors
    }
  },

  clearHistory: () =>
    requestJson<{ cleared: boolean; stats: ListeningStats; tracks: Track[] }>('/api/history', { method: 'DELETE' }),

  // Podcasts
  getPodcastDiscover: (categoryId = '') =>
    requestJson<{
      categories: Array<{ id: string; label: string; query: string; genreId: number }>;
      activeCategory: { id: string; label: string; query: string; genreId: number };
      featured: PodcastShow[];
      trending: PodcastShow[];
      categoryShows: PodcastShow[];
      following: PodcastShow[];
      continueListening: Array<{ episode: PodcastEpisode; show: PodcastShow }>;
    }>(`/api/podcasts/discover${categoryId ? `?category=${encodeURIComponent(categoryId)}` : ''}`),

  searchPodcasts: (q: string) =>
    requestJson<{ shows: PodcastShow[] }>(`/api/podcasts/search?q=${encodeURIComponent(q)}`),

  addPodcastFeed: (feedUrl: string, subscribe = false, fallbackArtworkUrl = '') =>
    requestJson<{ show: PodcastShow; episodes: PodcastEpisode[] }>('/api/podcasts/feed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ feedUrl, subscribe, fallbackArtworkUrl }),
    }),

  getPodcastShow: (showId: string, feedUrl = '', refresh = false) =>
    requestJson<{ show: PodcastShow; episodes: PodcastEpisode[] }>(
      `/api/podcasts/shows/${encodeURIComponent(showId)}?feedUrl=${encodeURIComponent(feedUrl)}&refresh=${refresh ? '1' : '0'}`
    ),

  setPodcastSubscription: (showId: string, subscribed: boolean) =>
    requestJson<{ showId: string; subscribed: boolean; following: PodcastShow[] }>(
      `/api/podcasts/shows/${encodeURIComponent(showId)}/subscribe`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscribed }),
      }
    ),

  getPodcastLibrary: () =>
    requestJson<{
      shows: PodcastShow[];
      allCachedShows: PodcastShow[];
      continueListening: PodcastEpisode[];
      latestEpisodes: { episodes: PodcastEpisode[]; total: number; hasMore: boolean };
      downloads: PodcastEpisode[];
      categories: Array<{ id: string; label: string }>;
    }>('/api/podcasts/library'),

  discoverPodcasts: (q = '', genre = '') =>
    requestJson<{
      offlineMode: boolean;
      results: PodcastSearchItem[];
      categories: Array<{ id: string; label: string }>;
      error?: string;
    }>(`/api/podcasts/discover?q=${encodeURIComponent(q)}&genre=${encodeURIComponent(genre)}`),

  subscribePodcastFeed: (payload: {
    feedUrl: string;
    follow?: boolean;
    artworkFallback?: string;
    titleFallback?: string;
    authorFallback?: string;
  }) =>
    requestJson<{
      show: PodcastShow | null;
      episodes: PodcastEpisode[];
      totalEpisodes: number;
      hasMore: boolean;
      newEpisodesCount?: number;
      notModified?: boolean;
      offlineMode?: boolean;
    }>('/api/podcasts/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  followPodcastShow: (showId: string, followed: boolean) =>
    requestJson<{ show: PodcastShow; shows: PodcastShow[] }>(
      `/api/podcasts/shows/${encodeURIComponent(showId)}/follow`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ followed }),
      }
    ),

  refreshPodcastShow: (showId: string) =>
    requestJson<{
      show: PodcastShow | null;
      episodes: PodcastEpisode[];
      totalEpisodes: number;
      hasMore: boolean;
      newEpisodesCount?: number;
      notModified?: boolean;
    }>(`/api/podcasts/shows/${encodeURIComponent(showId)}/refresh`, { method: 'POST' }),

  getPodcastShowDetail: (showId: string, limit = 40, offset = 0) =>
    requestJson<{
      show: PodcastShow | null;
      episodes: PodcastEpisode[];
      totalEpisodes: number;
      hasMore: boolean;
    }>(`/api/podcasts/shows/${encodeURIComponent(showId)}?limit=${limit}&offset=${offset}`),

  getFollowedPodcastLatest: (limit = 40, offset = 0) =>
    requestJson<{ episodes: PodcastEpisode[]; total: number; hasMore: boolean }>(
      `/api/podcasts/followed/latest?limit=${limit}&offset=${offset}`
    ),

  savePodcastProgress: (episodeId: string, positionSec: number, completed?: boolean, keepalive = false) => {
    const token = getDesktopApiToken();
    if (keepalive) {
      try {
        void fetch(`/api/podcasts/episodes/${encodeURIComponent(episodeId)}/progress`, {
          method: 'POST',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'X-Styopify-Token': token } : {}),
          },
          body: JSON.stringify({ positionSec, completed }),
        }).catch(() => {});
      } catch {
        // ignore keepalive failure
      }
      return Promise.resolve({ ok: true });
    }
    return requestJson<{ ok: boolean; episode: PodcastEpisode; continueListening: PodcastEpisode[] }>(
      `/api/podcasts/episodes/${encodeURIComponent(episodeId)}/progress`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positionSec, completed }),
      }
    );
  },

  downloadPodcastEpisode: (episodeId: string) =>
    requestJson<{ ok: boolean; episode: PodcastEpisode; alreadyDownloaded?: boolean }>(
      `/api/podcasts/episodes/${encodeURIComponent(episodeId)}/download`,
      { method: 'POST' }
    ),

  deletePodcastDownload: (episodeId: string) =>
    requestJson<{ ok: boolean; episode: PodcastEpisode }>(
      `/api/podcasts/episodes/${encodeURIComponent(episodeId)}/download`,
      { method: 'DELETE' }
    ),

  createPreset: (name: string, config: AppSettings['audioConfig']) =>
    requestJson<{ presets: AudioPreset[]; createdId: string }>('/api/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, config }),
    }),

  renamePreset: (id: string, name: string) =>
    requestJson<{ presets: AudioPreset[] }>(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),

  deletePreset: (id: string) =>
    requestJson<{ presets: AudioPreset[] }>(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  updateModule: (
    id: string,
    patch: { enabled?: boolean; grantedPermissions?: string[]; settings?: Record<string, unknown> }
  ) =>
    requestJson<{ modules: StyopifyModule[] }>(`/api/modules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  installModule: (manifest: {
    name: string;
    version: string;
    author: string;
    description: string;
    kind: string;
    permissions: string[];
  }) =>
    requestJson<{ modules: StyopifyModule[]; installedId: string }>('/api/modules/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(manifest),
    }),

  removeModule: (id: string) =>
    requestJson<{ modules: StyopifyModule[] }>(`/api/modules/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  saveSettings: (patch: Partial<AppSettings>) =>
    requestJson<{ settings: AppSettings }>('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  resetSettings: () => requestJson<{ settings: AppSettings }>('/api/settings/reset', { method: 'POST' }),

  exportBackup: () => requestJson<BackupSummary>('/api/backup/export'),

  restoreBackup: (backup: BackupSummary, mode: 'merge' | 'settings-only' = 'merge') =>
    requestJson<{
      restored: boolean;
      summary: { restoredPlaylists: number; restoredPresets: number; updatedTracks: number };
      settings: AppSettings;
      playlists: Playlist[];
      presets: AudioPreset[];
      tracks: Track[];
    }>('/api/backup/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backup, mode }),
    }),
};
