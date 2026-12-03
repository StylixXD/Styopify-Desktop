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
  RichPresenceState,
  ScrobbleQueueStats,
  SpotdlRuntimeStatus,
  StreamBitrateOption,
  Track,
  WatchedFolder,
  YouTubeCookiesStatus,
} from '../core/types';
import type { SearchableSettingEntry } from '../core/settingsSearch';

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

  getDiscoverFeed: (tab: 'home' | 'explore' | 'charts' = 'home') =>
    requestJson<{
      offlineMode: boolean;
      tab?: string;
      sections: DiscoverSection[];
      fetchedAt: string | null;
      message?: string;
      errors?: string[];
    }>(`/api/discover/feed?tab=${encodeURIComponent(tab)}`),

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

  browseCollection: (browseId: string) =>
    requestJson<{ title: string; subtitle: string; artworkUrl: string; items: OnlineTrackItem[]; error?: string }>(
      `/api/providers/ytmusic/browse/${encodeURIComponent(browseId)}`
    ),

  resolveOnlineStream: (payload: {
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
      playbackMode?: 'audio' | 'youtube-embed';
      streamUrl: string;
      qualityLabel: string;
      matchedVideoId?: string;
      backupVideoIds?: string[];
    }>('/api/providers/resolve-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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

  recordHistoryEvent: (
    trackId: string,
    listenedSec: number,
    completed: boolean,
    trackMeta?: {
      title?: string;
      artist?: string;
      album?: string;
      durationSec?: number;
      artworkUrl?: string;
      externalId?: string;
    }
  ) =>
    requestJson<{ recorded: boolean; stats: ListeningStats; tracks: Track[] }>('/api/history/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trackId, listenedSec, completed, trackMeta }),
    }),

  clearHistory: () =>
    requestJson<{ cleared: boolean; stats: ListeningStats; tracks: Track[] }>('/api/history', { method: 'DELETE' }),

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
