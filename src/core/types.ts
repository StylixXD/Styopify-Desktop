export type ThemeMode = 'dark' | 'oled' | 'light';
export type HomeStyle = 'editorial' | 'listen-now' | 'hop-in';
export type PlaylistStyle = 'flow' | 'classic' | 'minimal';
export type LyricsAnimationStyle =
  | 'motion'
  | 'apple'
  | 'karaoke'
  | 'glow'
  | 'slide'
  | 'fade'
  | 'legacy'
  | 'boring'
  | 'plain';
export type TransitionMode =
  | 'off'
  | 'auto-crossfade'
  | 'manual-crossfade'
  | 'crossmix'
  | 'gapless'
  | 'crossfade'
  | 'automix';
export type PlayerBackgroundStyle = 'ambient' | 'gradient' | 'solid';
export type ShuffleMode = 'standard' | 'smart';
export type VisualizerStyle =
  | 'bars'
  | 'waveform'
  | 'circular'
  | 'rings'
  | 'ambient'
  | 'radial'
  | 'minimal';
export type VisualizerColorMode = 'artwork' | 'accent' | 'spectrum' | 'monochrome';
export type LyricsTextAlign = 'left' | 'center' | 'right';
export type RecordingVersionKind =
  | 'studio'
  | 'remaster'
  | 'official-video'
  | 'live'
  | 'remix'
  | 'acoustic'
  | 'cover'
  | 'karaoke'
  | 'instrumental'
  | 'slowed'
  | 'sped-up'
  | 'nightcore'
  | 'extended'
  | 'mashup'
  | 'alternate';

export type PlaybackTransitionReason =
  | 'select-new'
  | 'reselect-current'
  | 'restart'
  | 'resume'
  | 'restore'
  | 'stream-refresh'
  | 'retry'
  | 'crossfade'
  | 'auto-advance'
  | 'media-control'
  | 'metadata-update'
  | 'lyrics-update'
  | 'artwork-update'
  | 'style-change';

export type PlayerStyle =
  | 'flagship'
  | 'classic'
  | 'turntable'
  | 'ipod'
  | 'poster'
  | 'timeline'
  | 'lyrics'
  | 'bedside'
  | 'video'
  | 'wave';

export type RepeatMode = 'off' | 'all' | 'one';
export type SpatialMode = 'off' | '3d' | '8d';
export type FontFamilyOption = 'bricolage' | 'jakarta' | 'outfit' | 'system';

export type NavPage =
  | 'home'
  | 'podcasts'
  | 'search'
  | 'downloads'
  | 'songs'
  | 'albums'
  | 'artists'
  | 'playlists'
  | 'liked'
  | 'history'
  | 'folders'
  | 'lyrics'
  | 'audiolab'
  | 'modules'
  | 'integrations'
  | 'customization'
  | 'settings';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  year: number | null;
  durationSec: number;
  filePath: string;
  format: string;
  sampleRate: number;
  bitrate: number;
  fileSize: number;
  artworkUrl: string;
  accentColor: string;
  liked: boolean;
  playCount: number;
  addedAt: string;
  lastPlayedAt: string | null;
  lyricsRaw: string;
  lyricsProvider: string;
  lyricsOffsetMs: number;
  sourceType: 'local' | 'online';
  missing: boolean;
  streamUrl?: string;
  providerId?: string;
  externalId?: string;
  backupVideoIds?: string[];
  encryptedMediaUrl?: string;
  isrc?: string;
  versionKind?: RecordingVersionKind;
  isPodcast?: boolean;
  podcastShowId?: string;
  podcastEpisodeId?: string;
}

export type StreamBitrateOption = 320 | 246 | 'original';

export interface OnlineTrackItem {
  id: string;
  provider: 'ytmusic' | 'jiosaavn' | 'monochrome' | 'spotdl';
  kind: 'song' | 'video' | 'album' | 'artist' | 'playlist';
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  artworkUrl: string;
  videoId?: string;
  browseId?: string;
  spotifyUri?: string;
  isrc?: string;
  streamable: boolean;
  encryptedMediaUrl?: string;
  qualityLabel?: string;
  explicit?: boolean;
  versionKind?: RecordingVersionKind;
  matchConfidence?: 'high' | 'medium' | 'low';
  matchScore?: number;
}

export type DownloadJobStatus =
  | 'queued'
  | 'downloading'
  | 'encoding'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface DownloadJob {
  id: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  bitrateKbps: 320 | 246;
  status: DownloadJobStatus;
  progressPct: number;
  trackId: string | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  videoId?: string;
  encryptedMediaUrl?: string;
  provider?: string;
}

export type UpdaterPhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'downloading'
  | 'downloaded'
  | 'manual-available'
  | 'error';

export type PackageFormat =
  | 'nsis'
  | 'zip'
  | 'appimage'
  | 'deb'
  | 'rpm'
  | 'tar.gz'
  | 'dev'
  | 'unknown';

export interface AutoUpdateState {
  phase: UpdaterPhase;
  currentVersion: string;
  availableVersion: string | null;
  releaseDate: string | null;
  releaseName: string | null;
  releaseNotes: string;
  releaseUrl: string;
  downloadProgress: number;
  bytesPerSecond: number;
  transferredBytes: number;
  totalBytes: number;
  packageFormat: PackageFormat;
  supportsAutoUpdate: boolean;
  statusMessage: string;
  lastCheckedAt: string | null;
  errorMessage: string | null;
}

export type DiscordActivityType = 'listening' | 'playing' | 'watching' | 'competing';
export type DiscordLargeImageMode = 'artwork' | 'app-logo' | 'asset-key' | 'custom-url' | 'off';
export type DiscordSmallImageMode = 'playback-status' | 'app-logo' | 'asset-key' | 'custom-url' | 'off';

export interface DiscordPresencePreset {
  id: string;
  name: string;
  isBuiltin?: boolean;
  config: Partial<DiscordPresenceConfig>;
}

export interface DiscordPresenceConfig {
  activityType: DiscordActivityType;
  activityName: string;
  detailsTemplate: string;
  stateTemplate: string;
  showTrackTitle: boolean;
  showArtist: boolean;
  showAlbum: boolean;
  largeImageMode: DiscordLargeImageMode;
  smallImageMode: DiscordSmallImageMode;
  largeImageKeyOrUrl?: string;
  smallImageKeyOrUrl?: string;
  largeImageText: string;
  smallImageText: string;
  showTimestamps: boolean;
  showRemainingTime: boolean;
  showButtons: boolean;
  button1Label: string;
  button1Url: string;
  button2Label: string;
  button2Url: string;
  clearOnPause: boolean;
  clearOnStop: boolean;
  hideLocalPaths?: boolean;
  privacyMode?: boolean;
  updateIntervalSec: number;
  clientId: string;
  activePresetId?: string;
}

export const DEFAULT_DISCORD_CONFIG: DiscordPresenceConfig = {
  activityType: 'listening',
  activityName: 'Styopify',
  detailsTemplate: '{title}',
  stateTemplate: 'by {artist}',
  showTrackTitle: true,
  showArtist: true,
  showAlbum: true,
  largeImageMode: 'artwork',
  smallImageMode: 'playback-status',
  largeImageKeyOrUrl: '',
  smallImageKeyOrUrl: '',
  largeImageText: '{album}',
  smallImageText: 'Playing on Styopify',
  showTimestamps: true,
  showRemainingTime: true,
  showButtons: true,
  button1Label: 'Listen on Styopify',
  button1Url: 'https://github.com/StylixXD/Styopify-Desktop',
  button2Label: '',
  button2Url: '',
  clearOnPause: false,
  clearOnStop: true,
  hideLocalPaths: true,
  privacyMode: false,
  updateIntervalSec: 15,
  clientId: '',
  activePresetId: 'music-rich',
};

export interface RichPresenceState {
  enabled: boolean;
  isPlaying: boolean;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  durationSec: number;
  positionSec: number;
  updatedAt: string;
  localEndpoint: string;
  nativeIpcAvailable: boolean;
  ipcConnected?: boolean;
  ipcTransport?: string;
  ipcError?: string | null;
  ipcErrorCode?: string | null;
  clientIdConfigured?: boolean;
  activityType?: DiscordActivityType;
  activityName?: string;
  details?: string;
  stateText?: string;
  largeImageText?: string;
  smallImageText?: string;
  button1Label?: string;
  button1Url?: string;
  button2Label?: string;
  button2Url?: string;
}

export interface YouTubeCookiesStatus {
  configured: boolean;
  cookieCount: number;
  hasSapisid: boolean;
  expiredCount?: number;
  earliestExpiryIso?: string | null;
  updatedAt: string | null;
}

export interface SpotdlRuntimeStatus {
  tools: {
    ffmpeg: boolean;
    ffmpegPath?: string | null;
    ffmpegVersion?: string | null;
    encoders?: {
      libmp3lame: boolean;
      aac: boolean;
      libopus: boolean;
      flac: boolean;
      libvorbis: boolean;
    };
    ytDlp: boolean;
    spotdlCli: boolean;
  };
  youtubeCookies: YouTubeCookiesStatus;
  defaultBitrateKbps: StreamBitrateOption;
}

export interface DiscoverSection {
  id: string;
  title: string;
  subtitle?: string;
  provider: 'ytmusic' | 'jiosaavn';
  items: OnlineTrackItem[];
}

export interface ArtistBio {
  artist: string;
  title: string;
  extract: string;
  thumbnailUrl?: string;
  wikipediaUrl: string;
  source: 'Wikipedia';
}

export interface ProviderHealthResult {
  providerId: string;
  name: string;
  category: 'music' | 'lyrics' | 'metadata' | 'account' | 'scrobbler' | 'desktop';
  status: 'not-tested' | 'live-verified' | 'reachable-auth-required' | 'degraded' | 'unavailable';
  httpStatus: number | null;
  latencyMs: number | null;
  checkedAt: string | null;
  endpoint: string;
  detail: string;
}

export interface LyricsProviderAttempt {
  provider: string;
  status: 'matched' | 'not-found' | 'error' | 'skipped';
  latencyMs: number;
  detail: string;
}

export interface LyricsCandidateSummary {
  provider: string;
  matchedTitle: string;
  matchedArtist: string;
  matchedAlbum?: string;
  matchedDurationSec?: number;
  timing: 'syllable' | 'word' | 'line' | 'plain';
  format: 'ttml' | 'elrc' | 'lrc' | 'qrc' | 'plain';
  score: number;
  identityScore: number;
  attribution?: string;
  sourceUrl?: string;
  lyricsRaw: string;
}

export interface MultiLyricsResult {
  provider: string;
  synced: boolean;
  wordSynced: boolean;
  timing?: 'syllable' | 'word' | 'line' | 'plain';
  lyricsRaw: string;
  attribution?: string;
  sourceUrl?: string;
  matchedTitle?: string;
  matchedArtist?: string;
  identityConfidence?: 'exact' | 'high' | 'medium';
  cached?: boolean;
  candidates?: LyricsCandidateSummary[];
  attempts: LyricsProviderAttempt[];
}

export interface OAuthProviderStatus {
  provider: 'spotify' | 'discord' | 'lastfm' | 'librefm' | 'tidal' | 'applemusic' | 'youtube';
  name: string;
  configured: boolean;
  connected: boolean;
  username: string;
  profileUrl?: string;
  storefront?: string;
  capabilities: string[];
  limitations: string;
  missingEnvVars: string[];
  callbackPath: string;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface ScrobbleQueueStats {
  pendingCount: number;
  lastError: string | null;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  artworkUrl: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  trackIds: string[];
}

export interface ListeningEvent {
  id: number;
  trackId: string;
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  artworkUrl?: string;
  playedAt: string;
  listenedSec: number;
  durationSec?: number;
  completed: boolean;
  status?: 'started' | 'meaningful' | 'completed' | 'skipped';
  estimated?: boolean;
  sessionId?: string;
}

export interface PodcastShow {
  id: string;
  feedUrl: string;
  title: string;
  author: string;
  description: string;
  artworkUrl: string;
  websiteUrl: string;
  language: string;
  categories: string[];
  explicit: boolean;
  etag: string;
  lastModified: string;
  lastFetchedAt: string | null;
  followed: boolean;
  followedAt: string | null;
  episodeCount: number;
  downloadedCount: number;
  inProgressCount: number;
}

export interface PodcastEpisode {
  id: string;
  showId: string;
  showTitle: string;
  showAuthor: string;
  showArtworkUrl: string;
  guid: string;
  title: string;
  description: string;
  publishedAt: string;
  publishedMs: number;
  durationSec: number;
  audioUrl: string;
  localAudioUrl: string;
  mimeType: string;
  fileSizeBytes: number;
  artworkUrl: string;
  episodeNumber: number | null;
  seasonNumber: number | null;
  explicit: boolean;
  resumePosSec: number;
  completed: boolean;
  downloaded: boolean;
  downloadStatus: 'none' | 'queued' | 'downloading' | 'completed' | 'failed';
  downloadProgressPct: number;
  downloadError: string | null;
  localFilePath: string;
}

export interface PodcastSearchItem {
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

export interface AudioPreset {
  id: string;
  name: string;
  isBuiltin: boolean;
  eqGains: number[]; // 10 bands: 32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k
  reverbMix: number; // 0..1
  spatialMode: SpatialMode;
  spatialAzimuth: number; // -1..1 for 3D
  spatialSpeed: number; // 0.05..0.6 Hz for 8D
  crossfadeSec: number; // 0..12
  playbackSpeed: number; // 0.5..2.0
  bassBoost: number; // 0..12 dB
  preampDb: number; // -12..12 dB
  eqEnabled: boolean;
}

export interface StyopifyModule {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  kind: 'visualizer' | 'player-style' | 'audio-fx' | 'lyrics-theme' | 'metadata';
  enabled: boolean;
  permissions: ModulePermission[];
  grantedPermissions: ModulePermission[];
  settings: Record<string, string | number | boolean>;
  status: 'active' | 'disabled' | 'sandbox-blocked';
}

export type ModulePermission =
  | 'ui.visualizer'
  | 'audio.read_fft'
  | 'playback.read_metadata'
  | 'lyrics.style'
  | 'storage.module_local';

export type BlockedCapability =
  | 'filesystem.arbitrary'
  | 'accounts.tokens'
  | 'database.private'
  | 'network.lan'
  | 'network.unrestricted'
  | 'os.shell';

export interface WatchedFolder {
  id: string;
  path: string;
  label: string;
  watchEnabled: boolean;
  lastScannedAt: string | null;
  trackCount: number;
}

export interface IntegrationConfig {
  providerId: string;
  name: string;
  category: 'music-provider' | 'lyrics-provider' | 'scrobbler' | 'desktop-bridge' | 'playlist-import' | 'cloud-backup';
  enabled: boolean;
  status: 'available' | 'configured' | 'requires-native-oauth' | 'import-only' | 'unavailable';
  username: string;
  notes: string;
  config: Record<string, string | boolean | number>;
}

export interface AppSettings {
  theme: ThemeMode;
  accentColor: string;
  dynamicArtworkAccent: boolean;
  cornerRadius: number; // 4..24 px
  blurEnabled: boolean;
  blurIntensity: number; // 0..32 px
  surfaceOpacity?: number; // 0.65..1
  animationSpeed: number; // 0.5..2.0
  reducedMotion: boolean;
  performanceMode: boolean;
  playerStyle: PlayerStyle;
  homeStyle: HomeStyle;
  playlistStyle: PlaylistStyle;
  playerBackground: PlayerBackgroundStyle;
  playerSpacing: 'compact' | 'comfortable' | 'spacious';
  fontFamily: FontFamilyOption;
  sidebarCompact: boolean;
  showWaveformInBar: boolean;
  // Player bar layout & visibility (Settings → Player Bar)
  playerBarShowArtwork?: boolean;
  playerBarShowLike?: boolean;
  playerBarShowShuffle?: boolean;
  playerBarShowRepeat?: boolean;
  playerBarShowQueue?: boolean;
  playerBarShowStudio?: boolean;
  playerBarShowVisualizer?: boolean;
  playerBarShowVolume?: boolean;
  playerBarShowTime?: boolean;
  playerBarShowQuality?: boolean;
  playerBarProgressStyle?: 'line' | 'wave';
  playerBarDensity?: 'compact' | 'comfortable' | 'spacious';
  playerBarCentered?: boolean;
  playerBarAutoHide?: boolean;
  gaplessPlayback: boolean;
  transitionMode: TransitionMode;
  resumeOnStartup: boolean;
  pauseHistoryRecording: boolean;
  onlineProvidersEnabled: boolean;
  streamBitrateKbps: StreamBitrateOption;
  // Playback intelligence & behavior
  autoRadioEnabled?: boolean;
  shuffleMode?: ShuffleMode;
  smartShuffleStrength?: number; // 0.1..1.0
  smartShuffleArtistDiversity?: boolean;
  smartShuffleAlbumDiversity?: boolean;
  smartShuffleAvoidRecent?: boolean;
  smartShufflePreferUnplayed?: boolean;
  rememberShuffleAndRepeat?: boolean;
  persistentShuffleAcrossQueues?: boolean;
  pauseOnMute?: boolean;
  skipSilence?: boolean;
  dontSkipOnFailure?: boolean;
  streamFailureTimeoutSec?: number; // 5..30
  transportFadeEnabled?: boolean;
  keepPlayingWhenClosed?: boolean;
  monoAudio?: boolean;
  stageEnabled?: boolean;
  stageSources?: {
    vocals: { x: number; y: number; z: number };
    bass: { x: number; y: number; z: number };
    instruments: { x: number; y: number; z: number };
  };
  // Original recording matching & search
  preferOriginalStudio?: boolean;
  showAlternateVersions?: boolean;
  // Visualizer
  visualizerEnabled?: boolean;
  visualizerStyle?: VisualizerStyle;
  visualizerColorMode?: VisualizerColorMode;
  visualizerBarCount?: number; // 24..96
  visualizerSensitivity?: number; // 0.5..2.0
  visualizerSmoothness?: number; // 0.4..0.95
  visualizerQuality?: 'low' | 'medium' | 'high';
  // Lyrics engine & appearance
  lyricsProviderOrder: string[];
  lyricsEnabledProviders?: Record<string, boolean>;
  lyricsAutoSelect?: boolean;
  lyricsPreferWordSync?: boolean;
  lyricsPreferOriginalLang?: boolean;
  lyricsShowTranslation?: boolean;
  lyricsTranslationLang?: string;
  lyricsStyle: LyricsAnimationStyle;
  lyricsTextSize: 'sm' | 'md' | 'lg' | 'xl';
  lyricsLineSpacing: 'compact' | 'normal' | 'relaxed';
  lyricsTextAlign?: LyricsTextAlign;
  lyricsAccentColor: string;
  lyricsShowRomanization: boolean;
  preferredOutputDeviceId: string;
  audioConfig: Omit<AudioPreset, 'id' | 'name' | 'isBuiltin'>;
  activePresetId: string;
  desktopNotifications: boolean;
  minimizeToTray: boolean;
  startMinimized: boolean;
  rtlLyricsAuto: boolean;
  floatingLyricsEnabled: boolean;
  floatingLyricsAutoShow?: boolean;
  floatingLyricsDockSide?: 'left' | 'right';
  floatingLyricsShape?: 'circle' | 'rounded';
  floatingLyricsOpacity: number; // 0.45..1
  floatingLyricsScale: 'compact' | 'normal' | 'large' | 'wide';
  floatingLyricsRadius?: number; // 12..32 px
  floatingLyricsLocked?: boolean;
  floatingLyricsHideWhenPaused?: boolean;
  floatingLyricsClickThrough?: boolean;
  floatingLyricsX?: number;
  floatingLyricsY?: number;
  discordPresenceEnabled: boolean;
  discordConfig?: DiscordPresenceConfig;
  discordCustomPresets?: DiscordPresencePreset[];
  autoCheckUpdates?: boolean;
  deferredUpdateVersion?: string;
  lastActivePage?: NavPage;
}

export interface PlaybackPersistedState {
  currentTrackId: string | null;
  queueIds: string[];
  positionSec: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  shuffleMode?: ShuffleMode;
  shuffleBagIds?: string[];
  shufflePlayedIds?: string[];
}

export interface ListeningStats {
  totalPlays: number;
  totalListenedSec: number;
  uniqueTracksPlayed: number;
  topTracks: Array<{
    trackId: string;
    title: string;
    artist: string;
    artworkUrl: string;
    plays: number;
    listenedSec: number;
  }>;
  topArtists: Array<{
    artist: string;
    plays: number;
    listenedSec: number;
  }>;
  dailyActivity?: Array<{
    date: string;
    listenedSec: number;
    plays: number;
  }>;
  recentEvents: ListeningEvent[];
}

export interface BackupSummary {
  schemaVersion: number;
  exportedAt: string;
  app: string;
  secretsStripped: boolean;
  counts: {
    tracks: number;
    playlists: number;
    audioPresets: number;
    modules: number;
    settingsKeys: number;
  };
  payload: {
    settings: Partial<AppSettings>;
    playlists: Playlist[];
    audioPresets: AudioPreset[];
    trackMetadataOverrides: Array<{
      filePath: string;
      title: string;
      artist: string;
      album: string;
      genre: string;
      liked: boolean;
      lyricsRaw: string;
      lyricsOffsetMs: number;
    }>;
  };
}

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const DEFAULT_AUDIO_CONFIG: AppSettings['audioConfig'] = {
  eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  reverbMix: 0,
  spatialMode: 'off',
  spatialAzimuth: 0,
  spatialSpeed: 0.16,
  crossfadeSec: 3,
  playbackSpeed: 1,
  bassBoost: 0,
  preampDb: 0,
  eqEnabled: true,
};

export const DEFAULT_LYRICS_PROVIDER_ORDER: string[] = [
  'Local LRC',
  'YouLyPlus',
  'Better Lyrics',
  'Unison',
  'LrcRed',
  'LRCLIB',
  'SimpMusic',
  'NetEase',
  'QQ Music',
  'KuGou',
  'Deezer',
  'LastWave',
  'YouTube Lyrics',
  'YouTube Captions',
];

export const DEFAULT_LYRICS_ENABLED_PROVIDERS: Record<string, boolean> = Object.fromEntries(
  DEFAULT_LYRICS_PROVIDER_ORDER.map((p) => [p, true])
);

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  accentColor: '#e4e4e7',
  dynamicArtworkAccent: true,
  cornerRadius: 14,
  blurEnabled: true,
  blurIntensity: 18,
  surfaceOpacity: 0.92,
  animationSpeed: 1,
  reducedMotion: false,
  performanceMode: false,
  playerStyle: 'flagship',
  homeStyle: 'editorial',
  playlistStyle: 'flow',
  playerBackground: 'ambient',
  playerSpacing: 'comfortable',
  fontFamily: 'bricolage',
  sidebarCompact: false,
  showWaveformInBar: true,
  playerBarShowArtwork: true,
  playerBarShowLike: true,
  playerBarShowShuffle: true,
  playerBarShowRepeat: true,
  playerBarShowQueue: true,
  playerBarShowStudio: true,
  playerBarShowVisualizer: true,
  playerBarShowVolume: true,
  playerBarShowTime: true,
  playerBarShowQuality: true,
  playerBarProgressStyle: 'wave',
  playerBarDensity: 'comfortable',
  playerBarCentered: false,
  playerBarAutoHide: false,
  gaplessPlayback: true,
  transitionMode: 'crossfade',
  resumeOnStartup: true,
  pauseHistoryRecording: false,
  onlineProvidersEnabled: true,
  streamBitrateKbps: 320,
  autoRadioEnabled: true,
  shuffleMode: 'smart',
  smartShuffleStrength: 0.7,
  smartShuffleArtistDiversity: true,
  smartShuffleAlbumDiversity: true,
  smartShuffleAvoidRecent: true,
  smartShufflePreferUnplayed: false,
  rememberShuffleAndRepeat: true,
  persistentShuffleAcrossQueues: true,
  pauseOnMute: false,
  skipSilence: false,
  dontSkipOnFailure: true,
  streamFailureTimeoutSec: 12,
  transportFadeEnabled: true,
  keepPlayingWhenClosed: true,
  monoAudio: false,
  stageEnabled: false,
  stageSources: {
    vocals: { x: 0, y: 0.35, z: 0.25 },
    bass: { x: -0.42, y: -0.25, z: -0.2 },
    instruments: { x: 0.48, y: 0.1, z: -0.15 },
  },
  preferOriginalStudio: true,
  showAlternateVersions: false,
  visualizerEnabled: true,
  visualizerStyle: 'bars',
  visualizerColorMode: 'artwork',
  visualizerBarCount: 48,
  visualizerSensitivity: 1.0,
  visualizerSmoothness: 0.78,
  visualizerQuality: 'high',
  lyricsProviderOrder: DEFAULT_LYRICS_PROVIDER_ORDER,
  lyricsEnabledProviders: DEFAULT_LYRICS_ENABLED_PROVIDERS,
  lyricsAutoSelect: true,
  lyricsPreferWordSync: true,
  lyricsPreferOriginalLang: true,
  lyricsShowTranslation: false,
  lyricsTranslationLang: 'en',
  lyricsStyle: 'apple',
  lyricsTextSize: 'lg',
  lyricsLineSpacing: 'normal',
  lyricsTextAlign: 'center',
  lyricsAccentColor: '',
  lyricsShowRomanization: false,
  preferredOutputDeviceId: 'default',
  audioConfig: DEFAULT_AUDIO_CONFIG,
  activePresetId: 'flat',
  desktopNotifications: true,
  minimizeToTray: false,
  startMinimized: false,
  rtlLyricsAuto: true,
  floatingLyricsEnabled: false,
  floatingLyricsAutoShow: true,
  floatingLyricsDockSide: 'right',
  floatingLyricsShape: 'circle',
  floatingLyricsOpacity: 0.94,
  floatingLyricsScale: 'normal',
  floatingLyricsRadius: 24,
  floatingLyricsLocked: false,
  floatingLyricsHideWhenPaused: false,
  floatingLyricsClickThrough: false,
  discordPresenceEnabled: true,
  discordConfig: DEFAULT_DISCORD_CONFIG,
  discordCustomPresets: [],
  autoCheckUpdates: true,
  deferredUpdateVersion: '',
  lastActivePage: 'home',
};
