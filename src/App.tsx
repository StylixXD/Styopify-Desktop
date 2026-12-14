import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type BootstrapPayload } from './api/client';
import { audioEngine, type PlaybackSnapshot } from './audio/audioEngine';
import { shouldTriggerAutoRadio, type PlaybackOriginContext } from './core/autoRadio';
import {
  extractVibrantAccentFromPixels,
  getContrastInk,
  hexToRgba,
} from './core/colorLogic';
import { romanizeLyricLine } from './core/desktopParityLogic';
import { shouldRenderInAppFloatingBubble } from './core/floatingLyricsState';
import { parseAnyLyricsToCanonical } from './core/lyricsEngine';
import {
  addToQueue,
  getNextTrackId,
  getPreviousTrackId,
  peekNextQueueTrackId,
  playNextInQueue,
  removeFromQueue,
  reorderQueue,
} from './core/queueLogic';
import {
  buildSmartShuffleOrder,
  drawNextFromShuffleBag,
  type PersistentShuffleBag,
  type SmartShuffleOptions,
} from './core/smartShuffle';
import { TrackLikeController } from './core/trackLikes';
import { SettingsPersistenceController } from './core/settingsStore';
import { renderGovernor } from './core/renderGovernor';
import { applyMotionCssVariables } from './core/motionTokens';
import { ListeningSessionTracker, type ListeningFlushPayload } from './core/listeningSessionTracker';
import type { PlayLogPayload } from './core/statsEngine';
import { shouldShowUpdateNotification } from './core/updaterLogic';
import {
  DEFAULT_DISCORD_CONFIG,
  DEFAULT_SETTINGS,
  type AppSettings,
  type AudioPreset,
  type AutoUpdateState,
  type DownloadJob,
  type ListeningStats,
  type LyricsCandidateSummary,
  type LyricsProviderAttempt,
  type StyopifyModule,
  type NavPage,
  type OnlineTrackItem,
  type PlaybackTransitionReason,
  type PlayerStyle,
  type Playlist,
  type PodcastEpisode,
  type RepeatMode,
  type ShuffleMode,
  type StreamBitrateOption,
  type Track,
  type WatchedFolder,
} from './core/types';
import { Sidebar } from './components/Sidebar';
import { PlayerBar } from './components/PlayerBar';
import { QueueDrawer } from './components/QueueDrawer';
import { MiniPlayer } from './components/MiniPlayer';
import { NowPlayingView } from './components/NowPlayingView';
import { LyricsView } from './components/LyricsView';
import { FloatingLyricsOverlay } from './components/FloatingLyricsOverlay';
import { DesktopTrayMenu } from './components/DesktopTrayMenu';
import { GlobalDropOverlay } from './components/GlobalDropOverlay';
import { MetadataModal } from './components/MetadataModal';
import { HomePage } from './pages/HomePage';
import { PodcastsPage } from './pages/PodcastsPage';
import { SearchPage } from './pages/SearchPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { LibraryPage } from './pages/LibraryPage';
import { PlaylistsPage } from './pages/PlaylistsPage';
import { AudioLabPage } from './pages/AudioLabPage';
import { HistoryStatsPage } from './pages/HistoryStatsPage';
import { ModulesPage } from './pages/ModulesPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { CustomizationPage } from './pages/CustomizationPage';
import { SettingsPage } from './pages/SettingsPage';

export default function App() {
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [downloads, setDownloads] = useState<DownloadJob[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const settingsControllerRef = useRef<SettingsPersistenceController | null>(null);
  const [presets, setPresets] = useState<AudioPreset[]>([]);
  const [modules, setModules] = useState<StyopifyModule[]>([]);
  const [folders, setFolders] = useState<WatchedFolder[]>([]);
  const [stats, setStats] = useState<ListeningStats>({
    totalPlays: 0,
    totalListenedSec: 0,
    uniqueTracksPlayed: 0,
    topTracks: [],
    topArtists: [],
    recentEvents: [],
  });
  const [platformInfo, setPlatformInfo] = useState<BootstrapPayload['platform'] | null>(null);

  // Navigation & UI overlays (restored from localStorage immediately to prevent flash)
  const [activePage, setActivePage] = useState<NavPage>(() => {
    try {
      const saved = window.localStorage.getItem('styopify:lastActivePage') as NavPage | null;
      if (saved) return saved === 'albums' || saved === 'artists' ? 'songs' : saved;
    } catch {
      // ignore storage errors
    }
    return 'home';
  });
  const [settingsTab, setSettingsTab] = useState<string>('playback');
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [miniPlayerOpen, setMiniPlayerOpen] = useState(false);
  const [floatingLyricsOpen, setFloatingLyricsOpen] = useState(false);
  const [trayMenuOpen, setTrayMenuOpen] = useState(false);
  const [sleepTimerRemainingSec, setSleepTimerRemainingSec] = useState<number | null>(null);
  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [updaterState, setUpdaterState] = useState<AutoUpdateState | null>(null);
  const [releaseNotesModalOpen, setReleaseNotesModalOpen] = useState(false);

  // Playback state
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [activeOnlineTrack, setActiveOnlineTrack] = useState<Track | null>(null);
  const [activePodcastTrack, setActivePodcastTrack] = useState<Track | null>(null);
  const [playLog, setPlayLog] = useState<PlayLogPayload | null>(null);
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('off');
  const [shuffleBag, setShuffleBag] = useState<PersistentShuffleBag>({
    mode: 'smart',
    remainingIds: [],
    playedIds: [],
  });
  const manualNextIdsRef = useRef<string[]>([]);
  const skippedTrackIdsRef = useRef<string[]>([]);
  const sessionRecentIdsRef = useRef<string[]>([]);
  const playbackOriginRef = useRef<PlaybackOriginContext>('standalone');
  const [autoRadioReason, setAutoRadioReason] = useState<string | null>(null);
  const autoRadioLoadingRef = useRef(false);
  const [snap, setSnap] = useState<PlaybackSnapshot>({
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    buffered: 0,
    loading: false,
    error: null,
    spatialPan: 0,
    activeDeck: 0,
    crossfading: false,
  });
  const currentTimeRef = useRef(0);
  currentTimeRef.current = snap.currentTime;

  const isElectronDesktop = useMemo(
    () =>
      typeof window !== 'undefined' &&
      Boolean((window as unknown as { styopifyDesktop?: unknown }).styopifyDesktop),
    []
  );

// Prepared online stream URLs stay warm for this long before re-resolution.
const PRELOAD_TTL_MS = 40 * 60 * 1000;
const PRELOAD_CACHE_LIMIT = 64;

function parseMeasuredBitrateBps(qualityLabel: string | undefined): number {
  const m = (qualityLabel || '').match(/(\d+)\s*kbps/i);
  if (m) {
    const kbps = Number(m[1]);
    if (Number.isFinite(kbps) && kbps > 0) return kbps * 1000;
  }
  return 0;
}

const artworkAccentCache = new Map<string, string>();
const MAX_ARTWORK_ACCENT_CACHE = 200;

async function extractDominantAccentFromArtworkUrl(url: string): Promise<string | null> {
  const cleanUrl = url.trim();
  if (!cleanUrl) return null;
  const cached = artworkAccentCache.get(cleanUrl);
  if (cached) return cached;

  const isLocal = cleanUrl.startsWith('/') || cleanUrl.startsWith('data:') || cleanUrl.startsWith('blob:');
  const fetchSrc = isLocal ? cleanUrl : `/api/artwork-proxy?url=${encodeURIComponent(cleanUrl)}`;

  const loadImagePixels = (imgSrc: string): Promise<string | null> =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        try {
          const size = 28;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0, size, size);
          const data = ctx.getImageData(0, 0, size, size).data;
          resolve(extractVibrantAccentFromPixels(data));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = imgSrc;
    });

  const extracted = await loadImagePixels(fetchSrc);
  if (extracted) {
    if (artworkAccentCache.size >= MAX_ARTWORK_ACCENT_CACHE) {
      const oldest = artworkAccentCache.keys().next().value;
      if (oldest) artworkAccentCache.delete(oldest);
    }
    artworkAccentCache.set(cleanUrl, extracted);
  }
  return extracted;
}
  const playRequestSeqRef = useRef(0);
  const prevCompletedDownloadsRef = useRef(0);
  const lastIpcTimePushRef = useRef(0);


  const playedTrackerRef = useRef<{
    trackId: string | null;
    recorded: boolean;
    completedRecorded: boolean;
    eventId: number | null;
    accumulatedSec: number;
    lastTickPosSec: number | null;
  }>({
    trackId: null,
    recorded: false,
    completedRecorded: false,
    eventId: null,
    accumulatedSec: 0,
    lastTickPosSec: null,
  });
  const likeControllerRef = useRef<TrackLikeController | null>(null);
  if (!likeControllerRef.current) {
    likeControllerRef.current = new TrackLikeController(
      async (track) => {
        if (track.sourceType === 'online') {
          await api.upsertOnlineTrack({
            id: track.id, title: track.title, artist: track.artist, album: track.album,
            durationSec: track.durationSec, artworkUrl: track.artworkUrl,
            externalId: track.externalId, format: track.format, bitrate: track.bitrate,
          });
        }
        const result = await api.updateTrack(track.id, { liked: track.liked });
        return { ...track, liked: result.track.liked };
      },
      (track) => {
        setTracks(previous => previous.some(t => t.id === track.id)
          ? previous.map(t => t.id === track.id ? { ...t, liked: track.liked } : t)
          : [track, ...previous]);
        setActiveOnlineTrack(previous => previous?.id === track.id ? { ...previous, liked: track.liked } : previous);
      },
    );
  }

  const tracksById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const currentTrack = useMemo(() => {
    if (activePodcastTrack && activePodcastTrack.id === currentTrackId) {
      return activePodcastTrack;
    }
    if (activeOnlineTrack && activeOnlineTrack.id === currentTrackId) {
      return { ...activeOnlineTrack, liked: tracksById.get(activeOnlineTrack.id)?.liked ?? activeOnlineTrack.liked };
    }
    return currentTrackId ? tracksById.get(currentTrackId) || null : null;
  }, [currentTrackId, tracksById, activeOnlineTrack, activePodcastTrack]);

  // Stable mirrors for async lifecycles (lyrics retrieval, recovery, prefetch) so
  // they never depend on the identity of a freshly rebuilt Map or Track object.
  const currentTrackRef = useRef<Track | null>(currentTrack);
  const tracksByIdRef = useRef(tracksById);
  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);
  useEffect(() => {
    tracksByIdRef.current = tracksById;
  }, [tracksById]);

  const [extractedArtAccent, setExtractedArtAccent] = useState<{ artworkUrl: string; hex: string } | null>(null);

  useEffect(() => {
    const artUrl = currentTrack?.artworkUrl || '';
    if (!settings.dynamicArtworkAccent || !artUrl) {
      setExtractedArtAccent(null);
      return;
    }
    let cancelled = false;
    void extractDominantAccentFromArtworkUrl(artUrl).then((hex) => {
      if (!cancelled && hex) {
        setExtractedArtAccent({ artworkUrl: artUrl, hex });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [settings.dynamicArtworkAccent, currentTrack?.artworkUrl]);

  const effectiveAccent = useMemo(() => {
    if (settings.dynamicArtworkAccent) {
      if (currentTrack?.artworkUrl && extractedArtAccent?.artworkUrl === currentTrack.artworkUrl) {
        return extractedArtAccent.hex;
      }
      if (currentTrack?.accentColor && currentTrack.accentColor !== '#e4e4e7') {
        return currentTrack.accentColor;
      }
    }
    return settings.accentColor;
  }, [
    settings.dynamicArtworkAccent,
    settings.accentColor,
    currentTrack?.artworkUrl,
    currentTrack?.accentColor,
    extractedArtAccent,
  ]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  // Single authoritative sequential persistence controller (eliminates stale overwrites & race conditions)
  if (!settingsControllerRef.current) {
    settingsControllerRef.current = new SettingsPersistenceController(DEFAULT_SETTINGS, {
      savePatch: async (patch: Partial<AppSettings>) => {
        const res = await api.saveSettings(patch);
        return res.settings;
      },
    });
  }

  useEffect(() => {
    const ctrl = settingsControllerRef.current!;
    const unsubState = ctrl.subscribe((next) => {
      setSettings(next);
    });
    const unsubErr = ctrl.onError((err) => {
      setToast(`Failed to save setting: ${err.message}`);
    });
    return () => {
      unsubState();
      unsubErr();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => renderGovernor.start(), []);

  // Apply theme, accent, WCAG-safe ink, radius, blur, motion, and typography CSS variables
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', settings.theme === 'dark' || settings.theme === 'oled');
    root.classList.toggle('oled', settings.theme === 'oled');
    root.classList.toggle('reduced-motion', settings.reducedMotion);
    root.classList.toggle('performance-mode', settings.performanceMode);
    root.classList.toggle('no-blur', !settings.blurEnabled || settings.performanceMode);
    const reduced = Boolean(settings.reducedMotion || settings.performanceMode);
    renderGovernor.setReducedMotion(reduced);
    applyMotionCssVariables(root, reduced);

    const accentInk = getContrastInk(effectiveAccent);
    root.style.setProperty('--styopify-accent', effectiveAccent);
    root.style.setProperty('--styopify-accent-ink', accentInk);
    root.style.setProperty('--styopify-accent-soft', hexToRgba(effectiveAccent, 0.14));
    root.style.setProperty('--styopify-radius', `${settings.cornerRadius}px`);
    root.style.setProperty('--styopify-radius-sm', `${Math.max(4, settings.cornerRadius - 4)}px`);
    root.style.setProperty(
      '--styopify-blur',
      settings.blurEnabled && !settings.performanceMode ? `${settings.blurIntensity}px` : '0px'
    );
    root.style.setProperty(
      '--styopify-anim-scale',
      String(settings.reducedMotion ? 0 : 1 / Math.max(0.25, settings.animationSpeed))
    );

    if (settings.fontFamily === 'bricolage') {
      root.style.setProperty(
        '--styopify-font-display',
        "'Bricolage Grotesque', 'Outfit', 'Plus Jakarta Sans', 'Noto Sans Arabic', system-ui, sans-serif"
      );
      root.style.setProperty(
        '--styopify-font-body',
        "'Plus Jakarta Sans', 'Noto Sans Arabic', system-ui, sans-serif"
      );
    } else if (settings.fontFamily === 'outfit') {
      root.style.setProperty(
        '--styopify-font-display',
        "'Outfit', 'Plus Jakarta Sans', 'Noto Sans Arabic', sans-serif"
      );
      root.style.setProperty(
        '--styopify-font-body',
        "'Outfit', 'Plus Jakarta Sans', 'Noto Sans Arabic', sans-serif"
      );
    } else if (settings.fontFamily === 'system') {
      root.style.setProperty(
        '--styopify-font-display',
        "system-ui, -apple-system, 'Segoe UI', sans-serif"
      );
      root.style.setProperty(
        '--styopify-font-body',
        "system-ui, -apple-system, 'Segoe UI', sans-serif"
      );
    } else {
      root.style.setProperty(
        '--styopify-font-display',
        "'Plus Jakarta Sans', 'Noto Sans Arabic', system-ui, sans-serif"
      );
      root.style.setProperty(
        '--styopify-font-body',
        "'Plus Jakarta Sans', 'Noto Sans Arabic', system-ui, sans-serif"
      );
    }
  }, [settings, effectiveAccent]);

  const refreshDownloads = useCallback(async () => {
    try {
      const res = await api.getDownloads();
      setDownloads(res.downloads || []);
      const completedCount = (res.downloads || []).filter((d) => d.status === 'completed').length;
      if (completedCount > prevCompletedDownloadsRef.current) {
        prevCompletedDownloadsRef.current = completedCount;
        const boot = await api.bootstrap();
        setTracks(boot.tracks);
        setFolders(boot.folders);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, []);

  // Hydrate full SQLite state on boot
  const hydrate = useCallback(async (isInitial = false) => {
    try {
      const data = await api.bootstrap();
      setTracks(data.tracks);
      setPlaylists(data.playlists);
      setDownloads(data.downloads || []);
      prevCompletedDownloadsRef.current = (data.downloads || []).filter(
        (d) => d.status === 'completed'
      ).length;
      settingsControllerRef.current?.hydrateFromServer(data.settings);
      setPresets(data.presets);
      setModules(data.modules);
      setFolders(data.folders);
      setStats(data.stats);
      setPlatformInfo(data.platform);

      audioEngine.applyAudioConfig(data.settings.audioConfig);
      audioEngine.setGaplessEnabled(data.settings.gaplessPlayback);
      audioEngine.setTransitionMode(data.settings.transitionMode || DEFAULT_SETTINGS.transitionMode);
      audioEngine.setPlaybackBehaviors({
        pauseOnMute: Boolean(data.settings.pauseOnMute),
        skipSilence: Boolean(data.settings.skipSilence),
        transportFadeEnabled: data.settings.transportFadeEnabled ?? true,
        monoAudio: Boolean(data.settings.monoAudio),
      });
      audioEngine.setStageConfig(
        Boolean(data.settings.stageEnabled),
        data.settings.stageSources || DEFAULT_SETTINGS.stageSources
      );

      if (isInitial) {
        if (data.settings.lastActivePage) {
          setActivePage(data.settings.lastActivePage);
        }
        const pb = data.playbackState;
        const validQueue = pb.queueIds.filter((id) => data.tracks.some((t) => t.id === id));
        const fallbackQueue = validQueue.length > 0 ? validQueue : data.tracks.map((t) => t.id);
        const startTrackId =
          data.settings.resumeOnStartup &&
          pb.currentTrackId &&
          data.tracks.some((t) => t.id === pb.currentTrackId)
            ? pb.currentTrackId
            : fallbackQueue[0] || null;

        setQueueIds(fallbackQueue);
        setCurrentTrackId(startTrackId);
        setVolume(pb.volume);
        setMuted(pb.muted);
        setShuffle(data.settings.rememberShuffleAndRepeat !== false ? pb.shuffle : false);
        setRepeatMode(data.settings.rememberShuffleAndRepeat !== false ? pb.repeatMode : 'off');
        setShuffleBag({
          mode: pb.shuffleMode || data.settings.shuffleMode || 'smart',
          remainingIds: Array.isArray(pb.shuffleBagIds) ? pb.shuffleBagIds : [],
          playedIds: Array.isArray(pb.shufflePlayedIds) ? pb.shufflePlayedIds : [],
        });
        setFloatingLyricsOpen(Boolean(data.settings.floatingLyricsEnabled));
        audioEngine.setVolume(pb.volume, pb.muted);

        if (startTrackId) {
          const track = data.tracks.find((t) => t.id === startTrackId);
          if (track && (track.sourceType === 'local' || track.streamUrl)) {
            void audioEngine.loadTrack(
              track,
              false,
              data.settings.resumeOnStartup ? pb.positionSec : 0,
              data.settings.resumeOnStartup ? 'restore' : 'select-new'
            );
          }
        }
      }
      setBootError(null);
    } catch (err) {
      setBootError(
        err instanceof Error ? err.message : 'Failed to connect to Styopify backend.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void hydrate(true);
  }, [hydrate]);

  // Poll active downloads every 1.5s
  const activeDownloadsCount = useMemo(
    () =>
      downloads.filter(
        (d) => d.status === 'queued' || d.status === 'downloading' || d.status === 'encoding'
      ).length,
    [downloads]
  );

  useEffect(() => {
    if (activeDownloadsCount === 0) return;
    const timer = setInterval(() => {
      void refreshDownloads();
    }, 1500);
    return () => clearInterval(timer);
  }, [activeDownloadsCount, refreshDownloads]);

  // Sleep Timer countdown
  useEffect(() => {
    if (sleepTimerRemainingSec === null) return;
    if (sleepTimerRemainingSec <= 0) {
      audioEngine.pause();
      setSleepTimerRemainingSec(null);
      showToast('Sleep timer finished — playback paused.');
      return;
    }
    const timer = setTimeout(() => {
      setSleepTimerRemainingSec((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [sleepTimerRemainingSec, showToast]);

  // Subscribe to dual-deck audio engine snapshots
  useEffect(() => {
    return audioEngine.subscribe((nextSnap) => {
      setSnap(nextSnap);
    });
  }, []);

  // Prepare the next queue item ahead of time (user-facing "next song ready") and
  // preload it onto the standby deck. Stream resolution is independent of the
  // gapless/crossfade setting; the deck is only armed when a transition is on.
  const preloadSeqRef = useRef(0);
  const preloadedStreamMapRef = useRef<
    Map<
      string,
      {
        streamUrl: string;
        matchedVideoId?: string;
        backupVideoIds?: string[];
        format?: string;
        bitrate: StreamBitrateOption;
        resolvedAtMs: number;
      }
    >
  >(new Map());
  useEffect(() => {
    const effectiveMode = settings.transitionMode || DEFAULT_SETTINGS.transitionMode;
    audioEngine.setGaplessEnabled(settings.gaplessPlayback);
    audioEngine.setTransitionMode(effectiveMode);
    if (!currentTrackId) {
      audioEngine.preloadNextTrack(null);
      return;
    }
    const nextId = peekNextQueueTrackId({
      queue: queueIds,
      currentTrackId,
      repeatMode,
      shuffle,
      shuffleRemainingIds: shuffleBag.remainingIds,
    });
    if (!nextId || (nextId === currentTrackId && repeatMode !== 'one')) {
      audioEngine.preloadNextTrack(null);
      return;
    }
    const nextTrack = tracksById.get(nextId) || null;
    if (!nextTrack) {
      audioEngine.preloadNextTrack(null);
      return;
    }
    if (nextTrack.sourceType === 'local' || nextTrack.streamUrl) {
      audioEngine.preloadNextTrack(nextTrack);
      return;
    }
    const chosenBitrate = settings.streamBitrateKbps ?? 320;
    const preResolved = preloadedStreamMapRef.current.get(nextTrack.id);
    if (
      preResolved &&
      preResolved.bitrate === chosenBitrate &&
      Date.now() - preResolved.resolvedAtMs < PRELOAD_TTL_MS
    ) {
      audioEngine.preloadNextTrack({
        ...nextTrack,
        streamUrl: preResolved.streamUrl,
        externalId: preResolved.matchedVideoId || nextTrack.externalId,
        backupVideoIds: preResolved.backupVideoIds,
        format: preResolved.format || nextTrack.format,
      });
      return;
    }
    if (nextTrack.sourceType === 'online' && settings.onlineProvidersEnabled) {
      const seq = ++preloadSeqRef.current;
      const timer = setTimeout(() => {
        void api
          .resolveOnlineStream({
            provider: (nextTrack.providerId as OnlineTrackItem['provider']) || 'spotdl',
            title: nextTrack.title,
            artist: nextTrack.artist,
            durationSec: nextTrack.durationSec || undefined,
            videoId: nextTrack.externalId,
            encryptedMediaUrl: nextTrack.encryptedMediaUrl,
            bitrate: chosenBitrate,
            prefetch: true,
          })
          .then((resolved) => {
            if (preloadSeqRef.current !== seq) return;
            if (resolved.playbackMode === 'audio' && resolved.streamUrl) {
              if (preloadedStreamMapRef.current.size >= PRELOAD_CACHE_LIMIT) {
                const oldestKey = preloadedStreamMapRef.current.keys().next().value;
                if (oldestKey) preloadedStreamMapRef.current.delete(oldestKey);
              }
              preloadedStreamMapRef.current.set(nextTrack.id, {
                streamUrl: resolved.streamUrl,
                matchedVideoId: resolved.matchedVideoId || nextTrack.externalId,
                backupVideoIds: resolved.backupVideoIds,
                format: resolved.qualityLabel || nextTrack.format,
                bitrate: chosenBitrate,
                resolvedAtMs: Date.now(),
              });
              audioEngine.preloadNextTrack({
                ...nextTrack,
                streamUrl: resolved.streamUrl,
                externalId: resolved.matchedVideoId || nextTrack.externalId,
                backupVideoIds: resolved.backupVideoIds,
                format: resolved.qualityLabel || nextTrack.format,
              });
            }
          })
          .catch(() => {
            // Next real selection resolves again with the full fallback chain.
          });
      }, 450);
      return () => clearTimeout(timer);
    }
    audioEngine.preloadNextTrack(null);
  }, [
    settings.gaplessPlayback,
    settings.transitionMode,
    settings.onlineProvidersEnabled,
    settings.streamBitrateKbps,
    currentTrackId,
    queueIds,
    repeatMode,
    shuffle,
    shuffleBag.remainingIds,
    tracksById,
  ]);

  // Persist active section across restarts through the single authoritative settings controller
  const handleNavigate = useCallback((page: NavPage) => {
    setActivePage(page);
    try {
      window.localStorage.setItem('styopify:lastActivePage', page);
    } catch {
      // ignore storage errors
    }
    void settingsControllerRef.current?.applyPatch({ lastActivePage: page });
  }, []);

  // Sync lifecycle flags ONLY when lifecycle state changes (never on every audio tick)
  useEffect(() => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: {
          syncLifecycle?: (state: {
            floatingLyricsEnabled: boolean;
            floatingLyricsAutoShow: boolean;
            keepPlayingWhenClosed: boolean;
            hasActiveTrack: boolean;
            isPlaying: boolean;
            autoCheckUpdates?: boolean;
          }) => void;
          setAutoCheckUpdates?: (enabled: boolean) => void;
        };
      }
    ).styopifyDesktop;
    if (!bridge?.syncLifecycle) return;
    bridge.syncLifecycle({
      floatingLyricsEnabled: Boolean(settings.floatingLyricsEnabled),
      floatingLyricsAutoShow: settings.floatingLyricsAutoShow ?? true,
      keepPlayingWhenClosed: settings.keepPlayingWhenClosed ?? true,
      hasActiveTrack: Boolean(currentTrack),
      isPlaying: snap.isPlaying,
      autoCheckUpdates: settings.autoCheckUpdates !== false,
    });
    bridge.setAutoCheckUpdates?.(settings.autoCheckUpdates !== false);
  }, [
    settings.floatingLyricsEnabled,
    settings.floatingLyricsAutoShow,
    settings.keepPlayingWhenClosed,
    settings.autoCheckUpdates,
    currentTrack?.id,
    snap.isPlaying,
  ]);

  // Subscribe to Electron auto-updater events without triggering unwanted background downloads
  useEffect(() => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: {
          getUpdaterState?: () => Promise<AutoUpdateState | null>;
          onUpdaterStateChanged?: (cb: (state: AutoUpdateState) => void) => () => void;
        };
      }
    ).styopifyDesktop;
    if (!bridge) return;
    let alive = true;
    void bridge.getUpdaterState?.().then((initial) => {
      if (alive && initial) setUpdaterState(initial);
    });
    const unsub = bridge.onUpdaterStateChanged?.((next) => {
      if (alive && next) setUpdaterState(next);
    });
    return () => {
      alive = false;
      unsub?.();
    };
  }, []);

  const floatingCanonicalPayload = useMemo(() => {
    if (!currentTrack?.lyricsRaw) {
      return { lines: null, romanizedLines: null, timing: 'plain' as const };
    }
    const parsed = parseAnyLyricsToCanonical(currentTrack.lyricsRaw);
    const timed = parsed.lines.filter((l) => l.timeSec !== null);
    if (timed.length === 0) {
      return { lines: null, romanizedLines: null, timing: parsed.timing };
    }
    return {
      lines: timed.map((l) => ({
        sec: l.timeSec as number,
        endSec: l.endSec,
        text: l.text,
        words: l.words?.map((w) => ({
          startSec: w.startSec,
          endSec: w.endSec,
          text: w.text,
        })) || null,
      })),
      romanizedLines: settings.lyricsShowRomanization ? timed.map((l) => romanizeLyricLine(l.text) || '') : null,
      timing: parsed.timing,
    };
  }, [currentTrack?.id, currentTrack?.lyricsRaw, settings.lyricsShowRomanization]);

  // Sync full track/lyrics/canonical/style payload ONLY when metadata or preferences change
  useEffect(() => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: {
          syncFloatingLyrics?: (payload: Record<string, unknown>) => void;
        };
      }
    ).styopifyDesktop;
    if (!bridge?.syncFloatingLyrics) return;
    bridge.syncFloatingLyrics({
      trackId: currentTrack?.id || '',
      title: currentTrack?.title || '',
      artist: currentTrack?.artist || '',
      artworkUrl: currentTrack?.artworkUrl || '',
      isPlaying: snap.isPlaying,
      currentTime: audioEngine.getLivePlaybackClock().currentTime,
      playbackRate: audioEngine.getLivePlaybackClock().playbackRate,
      sentAtMs: Date.now(),
      duration: snap.duration || currentTrack?.durationSec || 0,
      lyricsRaw: currentTrack?.lyricsRaw || '',
      canonicalLines: floatingCanonicalPayload.lines,
      canonicalTiming: floatingCanonicalPayload.timing,
      romanizedLines: floatingCanonicalPayload.romanizedLines,
      offsetMs: currentTrack?.lyricsOffsetMs || 0,
      accentColor: settings.lyricsAccentColor || effectiveAccent,
      opacity: settings.floatingLyricsOpacity ?? 0.92,
      radius: settings.floatingLyricsRadius ?? 22,
      scale: settings.floatingLyricsScale || 'compact',
      shape: settings.floatingLyricsShape || 'circle',
      rtlAuto: Boolean(settings.rtlLyricsAuto),
      showRomanization: Boolean(settings.lyricsShowRomanization),
      hideWhenPaused: Boolean(settings.floatingLyricsHideWhenPaused),
      locked: Boolean(settings.floatingLyricsLocked),
      clickThrough: Boolean(settings.floatingLyricsClickThrough),
    });
  }, [
    currentTrack?.id,
    currentTrack?.title,
    currentTrack?.artist,
    currentTrack?.artworkUrl,
    currentTrack?.durationSec,
    currentTrack?.lyricsRaw,
    currentTrack?.lyricsOffsetMs,
    floatingCanonicalPayload,
    snap.isPlaying,
    snap.duration,
    settings.lyricsAccentColor,
    settings.floatingLyricsOpacity,
    settings.floatingLyricsRadius,
    settings.floatingLyricsScale,
    settings.floatingLyricsShape,
    settings.rtlLyricsAuto,
    settings.lyricsShowRomanization,
    settings.floatingLyricsHideWhenPaused,
    settings.floatingLyricsLocked,
    settings.floatingLyricsClickThrough,
    effectiveAccent,
  ]);

  // Lightweight throttled time tick to native Electron Floating Lyrics window (instant on seek/pause/play)
  const lastPushedFloatStateRef = useRef<{ t: number; playing: boolean }>({ t: 0, playing: false });
  useEffect(() => {
    if (!isElectronDesktop) return;
    const now = performance.now();
    const liveClock = audioEngine.getLivePlaybackClock();
    const timeJumped = Math.abs(liveClock.currentTime - lastPushedFloatStateRef.current.t) > 0.65;
    const playingChanged = snap.isPlaying !== lastPushedFloatStateRef.current.playing;
    if (!playingChanged && !timeJumped && now - lastIpcTimePushRef.current < 220) return;
    lastIpcTimePushRef.current = now;
    lastPushedFloatStateRef.current = { t: liveClock.currentTime, playing: snap.isPlaying };
    const bridge = (
      window as unknown as {
        styopifyDesktop?: {
          syncFloatingLyrics?: (payload: Record<string, unknown>) => void;
        };
      }
    ).styopifyDesktop;
    bridge?.syncFloatingLyrics?.({
      currentTime: liveClock.currentTime,
      playbackRate: liveClock.playbackRate,
      sentAtMs: Date.now(),
      duration: snap.duration || currentTrack?.durationSec || 0,
      isPlaying: snap.isPlaying,
    });
  }, [isElectronDesktop, snap.currentTime, snap.duration, snap.isPlaying, currentTrack?.durationSec]);

  // Keep React floatingLyricsOpen & dockSide synchronized when Electron native bubble changes
  useEffect(() => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: {
          onFloatingLyricsVisibilityChanged?: (cb: (visible: boolean) => void) => () => void;
          onDockSideUpdate?: (cb: (side: 'left' | 'right') => void) => () => void;
        };
      }
    ).styopifyDesktop;
    const unsubVis = bridge?.onFloatingLyricsVisibilityChanged?.((visible) => {
      setFloatingLyricsOpen(visible);
    });
    const unsubDock = bridge?.onDockSideUpdate?.((side) => {
      const currentDock = settingsControllerRef.current?.getSnapshot().floatingLyricsDockSide;
      if ((side === 'left' || side === 'right') && currentDock !== side) {
        void settingsControllerRef.current?.applyPatch({ floatingLyricsDockSide: side });
      }
    });
    return () => {
      unsubVis?.();
      unsubDock?.();
    };
  }, []);

  const lastPresenceSyncRef = useRef<{ trackId: string | null; pos: number; ts: number }>({
    trackId: null,
    pos: 0,
    ts: 0,
  });

  // Sync Zero-Key Discord Rich Presence broadcast state + custom template config
  useEffect(() => {
    if (loading) return;
    lastPresenceSyncRef.current = {
      trackId: currentTrack?.id || null,
      pos: snap.currentTime,
      ts: Date.now(),
    };
    void api
      .updatePresenceState({
        enabled: settings.discordPresenceEnabled,
        isPlaying: snap.isPlaying,
        title: currentTrack?.title || '',
        artist: currentTrack?.artist || '',
        album: currentTrack?.album || '',
        genre: currentTrack?.genre || '',
        year: currentTrack?.year ?? null,
        sourceType: currentTrack?.sourceType || 'local',
        providerId: currentTrack?.providerId || '',
        artworkUrl: currentTrack?.artworkUrl || '',
        durationSec: snap.duration || currentTrack?.durationSec || 0,
        positionSec: Math.round(snap.currentTime),
        discordConfig: settings.discordConfig || DEFAULT_DISCORD_CONFIG,
      })
      .catch(() => {});
  }, [
    loading,
    settings.discordPresenceEnabled,
    settings.discordConfig,
    snap.isPlaying,
    currentTrack?.id,
    currentTrack?.title,
    currentTrack?.artist,
    currentTrack?.album,
    currentTrack?.genre,
    currentTrack?.year,
    currentTrack?.sourceType,
    currentTrack?.providerId,
    currentTrack?.artworkUrl,
    currentTrack?.durationSec,
    snap.duration,
  ]);

  // Keep Discord elapsed/remaining timestamps accurate after manual seeks
  useEffect(() => {
    if (loading || !settings.discordPresenceEnabled || !currentTrack || !snap.isPlaying) return;
    const prev = lastPresenceSyncRef.current;
    if (prev.trackId !== currentTrack.id) return;
    const expectedPos = prev.pos + Math.max(0, (Date.now() - prev.ts) / 1000);
    if (Math.abs(snap.currentTime - expectedPos) <= 2.5) return;
    lastPresenceSyncRef.current = {
      trackId: currentTrack.id,
      pos: snap.currentTime,
      ts: Date.now(),
    };
    void api
      .updatePresenceState({
        enabled: settings.discordPresenceEnabled,
        isPlaying: snap.isPlaying,
        title: currentTrack.title || '',
        artist: currentTrack.artist || '',
        album: currentTrack.album || '',
        genre: currentTrack.genre || '',
        year: currentTrack.year ?? null,
        sourceType: currentTrack.sourceType || 'local',
        providerId: currentTrack.providerId || '',
        artworkUrl: currentTrack.artworkUrl || '',
        durationSec: snap.duration || currentTrack.durationSec || 0,
        positionSec: Math.round(snap.currentTime),
        discordConfig: settings.discordConfig || DEFAULT_DISCORD_CONFIG,
      })
      .catch(() => {});
  }, [
    loading,
    snap.currentTime,
    snap.isPlaying,
    snap.duration,
    currentTrack,
    settings.discordPresenceEnabled,
    settings.discordConfig,
  ]);

  const sessionTrackerRef = useRef<ListeningSessionTracker>(new ListeningSessionTracker());
  const podcastProgressSaveRef = useRef<{ episodeId: string | null; lastSavedAtMs: number; lastPosSec: number }>({
    episodeId: null,
    lastSavedAtMs: 0,
    lastPosSec: 0,
  });

  const dispatchListeningFlush = useCallback(
    (payload: ListeningFlushPayload | null, syncStats = false) => {
      if (!payload || settings.pauseHistoryRecording) return;
      if (payload.isNewRecord || payload.eventId === null) {
        const meta = (payload.metadata || {}) as {
          title?: string;
          artist?: string;
          album?: string;
          genre?: string;
          durationSec?: number;
          artworkUrl?: string;
          externalId?: string;
        };
        void api
          .recordHistoryEvent(
            payload.trackId,
            payload.listenedSec,
            payload.completed,
            meta,
            {
              status: payload.status,
              sessionId: payload.sessionId,
              expectedDurationSec: payload.expectedDurationSec,
              estimated: payload.estimated,
            }
          )
          .then((res) => {
            if (typeof res.eventId === 'number') {
              sessionTrackerRef.current.setEventId(payload.trackId, res.eventId);
              if (playedTrackerRef.current.trackId === payload.trackId) {
                playedTrackerRef.current.eventId = res.eventId;
              }
            }
            setStats(res.stats);
            setTracks(res.tracks);
            if (syncStats || activePage === 'history') {
              void api.getStatsPlayLog().then((p) => setPlayLog(p.playLog)).catch(() => {});
            }
          })
          .catch(() => {});
      } else if (payload.eventId !== null) {
        void api
          .completeHistoryEvent(payload.eventId, payload.listenedSec, payload.completed, payload.status)
          .then((res) => {
            setStats(res.stats);
            if (syncStats || activePage === 'history') {
              void api.getStatsPlayLog().then((p) => setPlayLog(p.playLog)).catch(() => {});
            }
          })
          .catch(() => {});
      }
    },
    [settings.pauseHistoryRecording, activePage]
  );

  // Refresh History & PlayLog from SQLite whenever user opens History & Analytics page
  useEffect(() => {
    if (activePage !== 'history') return;
    void api
      .getHistoryStats()
      .then((res) => setStats(res.stats))
      .catch(() => {});
    void api
      .getStatsPlayLog()
      .then((res) => setPlayLog(res.playLog))
      .catch(() => {});
  }, [activePage]);

  // Flush both active music listening session & podcast resume position reliably on app close
  useEffect(() => {
    const flushBeforeUnload = () => {
      const musicFlush = sessionTrackerRef.current.flush('unload');
      if (musicFlush && !settings.pauseHistoryRecording) {
        api.flushHistoryEventKeepalive({
          eventId: musicFlush.eventId,
          trackId: musicFlush.trackId,
          listenedSec: musicFlush.listenedSec,
          completed: musicFlush.completed,
          status: musicFlush.status,
          sessionId: musicFlush.sessionId,
          expectedDurationSec: musicFlush.expectedDurationSec,
        });
      }
      if (currentTrack?.isPodcast && currentTrack.podcastEpisodeId) {
        void api.savePodcastProgress(currentTrack.podcastEpisodeId, Math.max(0, snap.currentTime), undefined, true);
      }
    };
    window.addEventListener('beforeunload', flushBeforeUnload);
    window.addEventListener('pagehide', flushBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', flushBeforeUnload);
      window.removeEventListener('pagehide', flushBeforeUnload);
    };
  }, [settings.pauseHistoryRecording, currentTrack, snap.currentTime]);

  // Record accurate monotonic listening seconds (ignores seek jumps) + podcast progress throttled every 5s
  useEffect(() => {
    if (!currentTrack) return;

    // Isolated podcast resume-position tracking (never contaminates music stats)
    if (currentTrack.isPodcast && currentTrack.podcastEpisodeId) {
      const epId = currentTrack.podcastEpisodeId;
      const nowMs = Date.now();
      if (!snap.isPlaying) {
        if (
          podcastProgressSaveRef.current.episodeId === epId &&
          Math.abs(snap.currentTime - podcastProgressSaveRef.current.lastPosSec) >= 2
        ) {
          podcastProgressSaveRef.current = { episodeId: epId, lastSavedAtMs: nowMs, lastPosSec: snap.currentTime };
          void api.savePodcastProgress(epId, snap.currentTime).catch(() => {});
        }
        return;
      }
      if (
        podcastProgressSaveRef.current.episodeId !== epId ||
        (nowMs - podcastProgressSaveRef.current.lastSavedAtMs >= 5000 &&
          Math.abs(snap.currentTime - podcastProgressSaveRef.current.lastPosSec) >= 2)
      ) {
        podcastProgressSaveRef.current = { episodeId: epId, lastSavedAtMs: nowMs, lastPosSec: snap.currentTime };
        void api.savePodcastProgress(epId, snap.currentTime).catch(() => {});
      }
      return;
    }

    const dur = snap.duration > 0 ? snap.duration : currentTrack.durationSec || 0;
    const meta = {
      title: currentTrack.title,
      artist: currentTrack.artist,
      album: currentTrack.album,
      genre: currentTrack.genre,
      durationSec: dur,
      artworkUrl: currentTrack.artworkUrl,
      externalId: currentTrack.externalId,
    };

    if (!snap.isPlaying) {
      if (playedTrackerRef.current.trackId === currentTrack.id) {
        playedTrackerRef.current.lastTickPosSec = snap.currentTime;
      }
      const pausedFlush = sessionTrackerRef.current.onPause(currentTrack.id, snap.currentTime);
      if (pausedFlush) {
        dispatchListeningFlush(pausedFlush, false);
      }
      return;
    }

    if (playedTrackerRef.current.trackId !== currentTrack.id) {
      const prevFlush = sessionTrackerRef.current.flush('switch');
      if (prevFlush) dispatchListeningFlush(prevFlush, false);

      playedTrackerRef.current = {
        trackId: currentTrack.id,
        recorded: false,
        completedRecorded: false,
        eventId: null,
        accumulatedSec: 0,
        lastTickPosSec: snap.currentTime,
      };
      sessionTrackerRef.current.beginTrack(currentTrack.id, dur, snap.currentTime, Date.now(), meta);
      return;
    }

    const prevPos = playedTrackerRef.current.lastTickPosSec;
    playedTrackerRef.current.lastTickPosSec = snap.currentTime;
    if (prevPos !== null) {
      const delta = snap.currentTime - prevPos;
      if (delta > 0 && delta <= 2.6) {
        playedTrackerRef.current.accumulatedSec += delta;
      }
    }

    const trackerFlush = sessionTrackerRef.current.tick(
      currentTrack.id,
      snap.currentTime,
      dur,
      snap.isPlaying,
      Date.now(),
      meta
    );
    if (trackerFlush) {
      if (trackerFlush.isNewRecord) {
        playedTrackerRef.current.recorded = true;
        void api
          .dispatchScrobble({
            action: 'scrobble',
            title: currentTrack.title,
            artist: currentTrack.artist,
            album: currentTrack.album,
            durationSec: dur,
          })
          .catch(() => {});
      }
      if (trackerFlush.completed) {
        playedTrackerRef.current.completedRecorded = true;
      }
      dispatchListeningFlush(trackerFlush, trackerFlush.completed);
    }
  }, [currentTrack, snap.isPlaying, snap.currentTime, snap.duration, dispatchListeningFlush]);

  const persistPlayback = useCallback(
    (
      patch: Partial<{
        currentTrackId: string | null;
        queueIds: string[];
        positionSec: number;
        volume: number;
        muted: boolean;
        shuffle: boolean;
        repeatMode: RepeatMode;
        shuffleMode: ShuffleMode;
        shuffleBagIds: string[];
        shufflePlayedIds: string[];
      }>
    ) => {
      void api.savePlaybackState(patch).catch(() => {});
    },
    []
  );

  const buildSmartShuffleOpts = useCallback((): SmartShuffleOptions => {
    return {
      mode: settings.shuffleMode || 'smart',
      strength: settings.smartShuffleStrength ?? 0.7,
      artistDiversity: settings.smartShuffleArtistDiversity ?? true,
      albumDiversity: settings.smartShuffleAlbumDiversity ?? true,
      avoidRecent: settings.smartShuffleAvoidRecent ?? true,
      preferUnplayed: Boolean(settings.smartShufflePreferUnplayed),
      moodConsistency: true,
      listeningHistory: stats.recentEvents,
      sessionRecentTrackIds: sessionRecentIdsRef.current,
      skippedTrackIds: skippedTrackIdsRef.current,
      manualNextIds: manualNextIdsRef.current,
    };
  }, [
    settings.shuffleMode,
    settings.smartShuffleStrength,
    settings.smartShuffleArtistDiversity,
    settings.smartShuffleAlbumDiversity,
    settings.smartShuffleAvoidRecent,
    settings.smartShufflePreferUnplayed,
    stats.recentEvents,
  ]);

  // Persist playback position every 5s without tearing down interval on every timeupdate tick
  useEffect(() => {
    if (!snap.isPlaying || !currentTrackId) return;
    const timer = setInterval(() => {
      persistPlayback({ positionSec: currentTimeRef.current });
    }, 5000);
    return () => clearInterval(timer);
  }, [snap.isPlaying, currentTrackId, persistPlayback]);

  /**
   * Single authoritative resolution chain for online recordings. Tries the
   * prepared (prefetched) source, then progressively different provider
   * strategies, and finally the verified same-recording YouTube embed. It never
   * swaps the recording identity and never advances the queue.
   */
  const resolveOnlineStreamFor = useCallback(
    async (
      target: Track,
      opts: { reqSeq: number; reason: PlaybackTransitionReason; allowCached: boolean; bitrate?: StreamBitrateOption }
    ): Promise<Track | null> => {
      const chosenBitrate = opts.bitrate ?? settings.streamBitrateKbps ?? 320;
      const cached = opts.allowCached ? preloadedStreamMapRef.current.get(target.id) : undefined;
      if (
        cached &&
        cached.bitrate === chosenBitrate &&
        Date.now() - cached.resolvedAtMs < PRELOAD_TTL_MS
      ) {
        return {
          ...target,
          streamUrl: cached.streamUrl,
          externalId: cached.matchedVideoId || target.externalId,
          backupVideoIds: cached.backupVideoIds,
          format: cached.format || target.format,
        };
      }

      const recoveryAttempt =
        streamRecoveryRef.current.trackId === target.id ? streamRecoveryRef.current.attempts : 0;
      const tiers: Array<{ bypassCache?: boolean; skipSaavn?: boolean; skipYouTube?: boolean }> = [
        {
          bypassCache: opts.reason === 'stream-refresh',
          skipSaavn: recoveryAttempt === 1,
          skipYouTube: recoveryAttempt === 2,
        },
        { bypassCache: true, skipSaavn: true },
        { bypassCache: true, skipYouTube: true },
      ];

      for (const tier of tiers) {
        try {
          const resolved = await api.resolveOnlineStream({
            provider: (target.providerId as OnlineTrackItem['provider']) || 'spotdl',
            title: target.title,
            artist: target.artist,
            durationSec: target.durationSec || undefined,
            videoId: target.externalId,
            encryptedMediaUrl: target.encryptedMediaUrl,
            bitrate: chosenBitrate,
            ...tier,
          });
          if (playRequestSeqRef.current !== opts.reqSeq) return null;
          if (!resolved.streamUrl) continue;
          const playable: Track = {
            ...target,
            streamUrl: resolved.streamUrl,
            externalId: resolved.matchedVideoId || target.externalId,
            backupVideoIds: resolved.backupVideoIds,
            format: resolved.qualityLabel || target.format,
          };
          if (preloadedStreamMapRef.current.size >= PRELOAD_CACHE_LIMIT) {
            const oldestKey = preloadedStreamMapRef.current.keys().next().value;
            if (oldestKey) preloadedStreamMapRef.current.delete(oldestKey);
          }
          preloadedStreamMapRef.current.set(target.id, {
            streamUrl: resolved.streamUrl,
            matchedVideoId: playable.externalId,
            backupVideoIds: playable.backupVideoIds,
            format: playable.format,
            bitrate: chosenBitrate,
            resolvedAtMs: Date.now(),
          });
          return playable;
        } catch {
          if (playRequestSeqRef.current !== opts.reqSeq) return null;
        }
      }

      // Final tier: the verified embedded player for the exact same recording.
      if (target.externalId && /^[a-zA-Z0-9_-]{6,20}$/.test(target.externalId)) {
        return {
          ...target,
          streamUrl: `yt-embed://${target.externalId}`,
          format: 'YouTube Audio',
        };
      }
      return null;
    },
    [settings.streamBitrateKbps]
  );

  const playTrackById = useCallback(
    async (
      trackId: string,
      nextQueue?: string[],
      opts?: { reason?: PlaybackTransitionReason; resumeSec?: number; origin?: PlaybackOriginContext }
    ) => {
      const target = tracksById.get(trackId);
      if (!target) return;

      const reqSeq = ++playRequestSeqRef.current;
      const isReselectSame = trackId === currentTrackId && !opts?.reason;
      const reason: PlaybackTransitionReason =
        opts?.reason || (isReselectSame ? 'reselect-current' : 'select-new');
      const startSec = opts?.resumeSec ?? 0;

      if (opts?.origin) {
        playbackOriginRef.current = opts.origin;
        if (opts.origin !== 'radio') {
          setAutoRadioReason(null);
        }
      } else if (nextQueue && nextQueue.length > 1) {
        playbackOriginRef.current = activePage === 'playlists' ? 'playlist' : 'standalone';
        setAutoRadioReason(null);
      } else if (reason === 'select-new') {
        playbackOriginRef.current = 'standalone';
        setAutoRadioReason(null);
      }

      if (reason === 'select-new') {
        streamRecoveryRef.current = { trackId, attempts: 0 };
        if (trackId !== currentTrackId) {
          const skipFlush = sessionTrackerRef.current.flush('skip');
          if (skipFlush) dispatchListeningFlush(skipFlush, false);
          audioEngine.prepareManualTrackSwitch(target);
        }
      }
      setActivePodcastTrack(null);

      // Consume manual Play Next entry if this track was explicitly queued next
      manualNextIdsRef.current = manualNextIdsRef.current.filter((id) => id !== trackId);
      if (!sessionRecentIdsRef.current.includes(trackId)) {
        sessionRecentIdsRef.current = [...sessionRecentIdsRef.current.slice(-24), trackId];
      }

      let updatedQueue = queueIds;
      let nextBag = shuffleBag;
      if (nextQueue && nextQueue.length > 0) {
        if (shuffle) {
          updatedQueue = buildSmartShuffleOrder(
            nextQueue,
            tracksById,
            trackId,
            buildSmartShuffleOpts()
          );
          nextBag = {
            mode: settings.shuffleMode || 'smart',
            remainingIds: updatedQueue.filter((id) => id !== trackId),
            playedIds: [trackId],
          };
          setShuffleBag(nextBag);
        } else {
          updatedQueue = nextQueue;
        }
        setQueueIds(updatedQueue);
      } else if (!queueIds.includes(trackId)) {
        updatedQueue = addToQueue(queueIds, trackId);
        setQueueIds(updatedQueue);
      }

      setCurrentTrackId(trackId);
      playedTrackerRef.current = {
        trackId,
        recorded: false,
        completedRecorded: false,
        eventId: null,
        accumulatedSec: 0,
        lastTickPosSec: startSec,
      };
      persistPlayback({
        currentTrackId: trackId,
        queueIds: updatedQueue,
        positionSec: startSec,
        shuffleMode: nextBag.mode,
        shuffleBagIds: nextBag.remainingIds,
        shufflePlayedIds: nextBag.playedIds,
      });

      if (target.sourceType === 'online' && (!target.streamUrl || reason === 'stream-refresh')) {
        if (reason === 'stream-refresh') {
          preloadedStreamMapRef.current.delete(target.id);
        }
        setActiveOnlineTrack(target);
        const playable = await resolveOnlineStreamFor(target, {
          reqSeq,
          reason,
          allowCached: reason !== 'stream-refresh',
        });
        if (!playable || playRequestSeqRef.current !== reqSeq) {
          if (playRequestSeqRef.current === reqSeq) {
            audioEngine.reportError(
              'This recording is temporarily unavailable. It stays in your queue — press Retry to try again.'
            );
          }
          return;
        }
        setActiveOnlineTrack(playable);
        await audioEngine.loadTrack(playable, true, startSec, reason);
      } else {
        setActiveOnlineTrack(null);
        await audioEngine.loadTrack(target, true, startSec, reason);
      }

      if (playRequestSeqRef.current !== reqSeq) return;
      void api
        .dispatchScrobble({
          action: 'updateNowPlaying',
          title: target.title,
          artist: target.artist,
          album: target.album,
          durationSec: target.durationSec,
        })
        .catch(() => {});
    },
    [
      tracksById,
      currentTrackId,
      queueIds,
      shuffle,
      shuffleBag,
      buildSmartShuffleOpts,
      settings.shuffleMode,
      persistPlayback,
      resolveOnlineStreamFor,
      showToast,
    ]
  );

  const handlePlayOnlineItem = useCallback(
    async (
      item: OnlineTrackItem,
      bitrateOverride?: StreamBitrateOption,
      opts?: { reason?: PlaybackTransitionReason; resumeSec?: number; origin?: PlaybackOriginContext }
    ) => {
      const reqSeq = ++playRequestSeqRef.current;
      const reason: PlaybackTransitionReason = opts?.reason || 'select-new';
      const startSec = opts?.resumeSec ?? 0;
      const origin: PlaybackOriginContext =
        opts?.origin || (activePage === 'search' ? 'search' : activePage === 'home' ? 'home' : 'standalone');

      playbackOriginRef.current = origin;
      if (origin !== 'radio') {
        setAutoRadioReason(null);
      }

      // Immediately stop the previous track and display the newly selected track while resolving stream
      const pendingTrack: Track = {
        id: item.id,
        title: item.title,
        artist: item.artist,
        album: item.album || 'Single',
        genre: 'Music',
        year: null,
        durationSec: item.durationSec,
        filePath: item.id,
        format: item.qualityLabel || 'Stream',
        sampleRate: 0,
        bitrate: 0,
        fileSize: 0,
        artworkUrl: item.artworkUrl,
        accentColor: settings.accentColor,
        liked: false,
        playCount: 0,
        addedAt: new Date().toISOString(),
        lastPlayedAt: new Date().toISOString(),
        lyricsRaw: '',
        lyricsProvider: 'Synced',
        lyricsOffsetMs: 0,
        sourceType: 'online',
        missing: false,
        providerId: item.provider,
        externalId: item.videoId,
        encryptedMediaUrl: item.encryptedMediaUrl,
        isrc: item.isrc,
      };

      if (reason === 'select-new') {
        const skipFlush = sessionTrackerRef.current.flush('skip');
        if (skipFlush) dispatchListeningFlush(skipFlush, false);
        streamRecoveryRef.current = { trackId: pendingTrack.id, attempts: 0 };
        audioEngine.prepareManualTrackSwitch(pendingTrack);
        setActivePodcastTrack(null);
        setActiveOnlineTrack(pendingTrack);
        setCurrentTrackId(pendingTrack.id);
      }

      const playable = await resolveOnlineStreamFor(pendingTrack, {
        reqSeq,
        reason,
        allowCached: reason !== 'stream-refresh',
        bitrate: bitrateOverride,
      });
      if (!playable) {
        if (playRequestSeqRef.current === reqSeq) {
          audioEngine.reportError(
            'This recording is temporarily unavailable. It stays in your queue — press Retry to try again.'
          );
        }
        return;
      }
      const onlineTrack: Track = {
        ...playable,
        bitrate: parseMeasuredBitrateBps(playable.format),
      };
      if (!sessionRecentIdsRef.current.includes(onlineTrack.id)) {
        sessionRecentIdsRef.current = [...sessionRecentIdsRef.current.slice(-24), onlineTrack.id];
      }
      setActiveOnlineTrack(onlineTrack);
      setCurrentTrackId(onlineTrack.id);
      playedTrackerRef.current = {
        trackId: onlineTrack.id,
        recorded: false,
        completedRecorded: false,
        eventId: null,
        accumulatedSec: 0,
        lastTickPosSec: startSec,
      };
      await audioEngine.loadTrack(onlineTrack, true, startSec, reason);
      if (reason === 'select-new' && origin !== 'radio') {
        showToast(`Now playing "${item.title}"`);
      }

      // Persist online track in SQLite so closing & reopening restores the song cleanly
      void api
        .upsertOnlineTrack({
          id: onlineTrack.id,
          title: onlineTrack.title,
          artist: onlineTrack.artist,
          album: onlineTrack.album,
          durationSec: onlineTrack.durationSec,
          artworkUrl: onlineTrack.artworkUrl,
          externalId: onlineTrack.externalId,
          providerId: item.provider,
        })
        .then((persisted) => {
          setTracks((prev) => {
            const exists = prev.some((t) => t.id === persisted.track.id);
            return exists
              ? prev.map((t) => (t.id === persisted.track.id ? { ...persisted.track, liked: t.liked } : t))
              : [persisted.track, ...prev];
          });
          persistPlayback({ currentTrackId: persisted.track.id, positionSec: 0 });
        })
        .catch(() => {});
    },
    [activePage, settings.accentColor, resolveOnlineStreamFor, showToast]
  );

  const handlePlayPodcastEpisode = useCallback(
    async (episode: PodcastEpisode, opts?: { restartFromZero?: boolean }) => {
      const skipFlush = sessionTrackerRef.current.flush('skip');
      if (skipFlush) dispatchListeningFlush(skipFlush, false);

      const startSec =
        opts?.restartFromZero || episode.completed || episode.resumePosSec <= 8 ? 0 : episode.resumePosSec;

      const podTrack: Track = {
        id: episode.id,
        title: episode.title,
        artist: episode.showAuthor || episode.showTitle || 'Podcast',
        album: episode.showTitle || 'Podcast Episode',
        genre: 'Podcast',
        year: null,
        durationSec: episode.durationSec,
        filePath: episode.localFilePath || episode.audioUrl,
        format: episode.downloaded ? 'Offline Episode' : 'Podcast Stream',
        sampleRate: 44100,
        bitrate: 0,
        fileSize: episode.fileSizeBytes,
        artworkUrl: episode.artworkUrl || episode.showArtworkUrl || '',
        accentColor: effectiveAccent,
        liked: false,
        playCount: 0,
        addedAt: episode.publishedAt,
        lastPlayedAt: new Date().toISOString(),
        lyricsRaw: '',
        lyricsProvider: '',
        lyricsOffsetMs: 0,
        sourceType: episode.downloaded ? 'local' : 'online',
        missing: false,
        streamUrl: episode.localAudioUrl,
        isPodcast: true,
        podcastShowId: episode.showId,
        podcastEpisodeId: episode.id,
      };

      audioEngine.prepareManualTrackSwitch(podTrack);
      setActiveOnlineTrack(null);
      setActivePodcastTrack(podTrack);
      setCurrentTrackId(podTrack.id);
      podcastProgressSaveRef.current = {
        episodeId: episode.id,
        lastSavedAtMs: Date.now(),
        lastPosSec: startSec,
      };
      await audioEngine.loadTrack(podTrack, true, startSec, 'select-new');
      if (startSec > 8) {
        showToast(`Resumed "${episode.title}" at ${Math.floor(startSec / 60)}:${String(Math.floor(startSec % 60)).padStart(2, '0')}`);
      }
    },
    [effectiveAccent, dispatchListeningFlush, showToast]
  );

  const handleEnqueueDownload = useCallback(
    async (item: OnlineTrackItem, bitrate: 320 | 246) => {
      try {
        const res = await api.enqueueDownload({
          title: item.title,
          artist: item.artist,
          album: item.album,
          artworkUrl: item.artworkUrl,
          durationSec: item.durationSec,
          videoId: item.videoId,
          encryptedMediaUrl: item.encryptedMediaUrl,
          provider: item.provider,
          bitrateKbps: bitrate,
        });
        setDownloads(res.downloads);
        if (res.deduplicated && res.reason === 'already-in-library') {
          showToast(`"${item.title}" is already in your local library.`);
        } else if (res.deduplicated && res.reason === 'in-flight') {
          showToast(`"${item.title}" is already downloading.`);
        } else if (res.reason === 'repaired') {
          showToast(`Re-downloading missing audio file for "${item.title}".`);
        } else {
          showToast(`Queued "${item.title}" (${bitrate} kbps MP3) in Downloads.`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : `Unable to queue "${item.title}".`);
      }
    },
    [showToast]
  );

  const handleDownloadPlaylist = useCallback(
    async (playlistId: string) => {
      try {
        const res = await api.downloadPlaylist(playlistId);
        setDownloads(res.downloads);
        if (res.queuedCount > 0) {
          showToast(
            `Queued ${res.queuedCount} ${res.queuedCount === 1 ? 'track' : 'tracks'} from "${res.playlistName}" to Downloads.`
          );
        } else if (res.skippedLocalCount > 0) {
          showToast(`All ${res.skippedLocalCount} tracks in "${res.playlistName}" are already downloaded locally.`);
        } else {
          showToast(`No downloadable tracks found in "${res.playlistName}".`);
        }
        return { queuedCount: res.queuedCount, alreadyLocalCount: res.skippedLocalCount };
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to queue playlist for download.');
        return null;
      }
    },
    [showToast]
  );

  const handleFetchOnlineLyrics = useCallback(
    async (
      track: Track,
      forceRefresh = false,
      options?: { syncedOnly?: boolean }
    ): Promise<{
      ok: boolean;
      synced?: boolean;
      message: string;
      attempts?: LyricsProviderAttempt[];
      candidates?: LyricsCandidateSummary[];
      attribution?: string;
    }> => {
      try {
        const res = await api.fetchOnlineLyrics({
          title: track.title,
          artist: track.artist,
          album: track.album,
          durationSec: track.durationSec,
          videoId: track.externalId,
          isrc: track.isrc,
          forceRefresh,
          syncedOnly: Boolean(options?.syncedOnly),
        });
        const trimmedRaw = (res.lyricsRaw || '').trim();
        if (!trimmedRaw) {
          return {
            ok: false,
            message: 'No verified lyrics found for this track.',
            attempts: res.attempts,
          };
        }
        const incomingSynced = res.timing ? res.timing !== 'plain' : res.synced !== false;
        // Never downgrade an already-timed track to plain text during a refresh.
        const existingRaw = (tracksByIdRef.current.get(track.id)?.lyricsRaw || track.lyricsRaw || '').trim();
        const existingSynced = existingRaw
          ? parseAnyLyricsToCanonical(existingRaw).timing !== 'plain'
          : false;
        if (!incomingSynced && existingSynced) {
          return {
            ok: true,
            synced: true,
            message: 'Kept the existing time-synced lyrics.',
            attempts: res.attempts,
          };
        }
        if (tracksByIdRef.current.has(track.id) || track.sourceType === 'local') {
          const updated = await api
            .updateTrack(track.id, {
              lyricsRaw: trimmedRaw,
              lyricsProvider: res.provider || 'Synced',
            })
            .catch(() => null);
          if (updated) {
            setTracks((prev) => prev.map((t) => (t.id === track.id ? updated.track : t)));
          }
        }
        // Guard by recording identity, not by a global request counter: a newer
        // lookup for a different track must not discard valid lyrics for this one.
        setActiveOnlineTrack((prev) =>
          prev && prev.id === track.id
            ? { ...prev, lyricsRaw: trimmedRaw, lyricsProvider: res.provider || 'Synced' }
            : prev
        );
        return {
          ok: true,
          synced: incomingSynced,
          message: res.wordSynced
            ? `Loaded word-synced lyrics from ${res.provider}.`
            : incomingSynced
              ? `Loaded synced lyrics from ${res.provider}.`
              : `Loaded plain lyrics from ${res.provider}.`,
          attempts: res.attempts,
          candidates: res.candidates,
          attribution: res.attribution,
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'No synced lyrics found for this track.',
        };
      }
    },
    []
  );

  // Automatic unified lyrics lookup for BOTH local and online tracks. This is an
  // application-level lifecycle: it starts from the active recording, not from a
  // mounted screen. Screen components only render the result.
  //
  // Plain-text lyrics are automatically upgraded to a timed version, and every
  // lookup retries with backoff. Users never need to press "Fetch Lyrics" unless
  // they explicitly want to force a fresh manual refresh.
  const [lyricsAutoRetryNonce, setLyricsAutoRetryNonce] = useState(0);
  const lyricsAutoRetryGuardRef = useRef(0);
  useEffect(() => {
    const bumpRetry = () => {
      const now = Date.now();
      // Coalesce bursts of online/visibility events into one retry cycle.
      if (now - lyricsAutoRetryGuardRef.current < 15000) return;
      lyricsAutoRetryGuardRef.current = now;
      setLyricsAutoRetryNonce((n) => n + 1);
    };
    const onOnline = () => bumpRetry();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') bumpRetry();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!currentTrack || currentTrack.isPodcast) return;
    const trackId = currentTrack.id;
    const initialRaw = (currentTrack.lyricsRaw || '').trim();
    if (initialRaw && parseAnyLyricsToCanonical(initialRaw).timing !== 'plain') return;

    const delays = [150, 2500, 7000, 18000, 45000, 90000];
    let attempt = 0;
    let timer: number | null = null;
    let cancelled = false;

    const scheduleNext = () => {
      if (cancelled || attempt >= delays.length) return;
      timer = window.setTimeout(run, delays[attempt]);
    };

    const run = async () => {
      if (cancelled) return;
      const active = currentTrackRef.current;
      if (!active || active.id !== trackId || active.isPodcast) return;
      const live = tracksByIdRef.current.get(trackId) ?? active;
      const liveRaw = (live.lyricsRaw || '').trim();
      const liveTiming = liveRaw ? parseAnyLyricsToCanonical(liveRaw).timing : 'plain';
      if (liveTiming !== 'plain') return; // Already time-synced; nothing to upgrade.
      // Offline: the "online" listener re-arms this effect when connectivity returns.
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      attempt += 1;
      // With existing plain lyrics, demand a timed result so the UI upgrades instead
      // of silently re-saving the same plain text.
      const res = await handleFetchOnlineLyrics(live, false, { syncedOnly: liveRaw.length > 0 });
      if (cancelled) return;
      const after = currentTrackRef.current;
      if (!after || after.id !== trackId) return;
      const afterRaw = (tracksByIdRef.current.get(trackId)?.lyricsRaw || after.lyricsRaw || '').trim();
      const afterSynced = afterRaw ? parseAnyLyricsToCanonical(afterRaw).timing !== 'plain' : false;
      if (afterSynced || res.synced) return;
      if (!res.ok && /online providers are disabled|privacy settings/i.test(res.message)) return;
      scheduleNext();
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [currentTrack?.id, currentTrack?.isPodcast, lyricsAutoRetryNonce, handleFetchOnlineLyrics]);

  // Downloads complete as brand-new local tracks that carry no lyrics. Pre-fetch
  // and persist synced lyrics for freshly completed downloads so the very first
  // local playback already has synced lyrics (not just after the online lookup).
  const downloadLyricsBaselineRef = useRef<Set<string> | null>(null);
  const prefetchedDownloadLyricsIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (loading) return;
    const completed = downloads.filter((job) => job.status === 'completed' && Boolean(job.trackId));
    if (downloadLyricsBaselineRef.current === null) {
      // Ignore downloads that already existed when the app booted; the player's
      // own auto-fetch covers those when they are actually opened.
      downloadLyricsBaselineRef.current = new Set(completed.map((job) => job.id));
      return;
    }
    for (const job of completed) {
      if (downloadLyricsBaselineRef.current.has(job.id)) continue;
      const trackId = job.trackId;
      if (!trackId) continue;
      if (prefetchedDownloadLyricsIdsRef.current.has(trackId)) {
        downloadLyricsBaselineRef.current.add(job.id);
        continue;
      }
      const track = tracksById.get(trackId);
      if (!track) continue; // wait for the post-download track refresh
      downloadLyricsBaselineRef.current.add(job.id);
      prefetchedDownloadLyricsIdsRef.current.add(trackId);
      if (track.isPodcast || (track.lyricsRaw || '').trim().length > 0) continue;
      void handleFetchOnlineLyrics(track, false);
    }
  }, [loading, downloads, tracksById, handleFetchOnlineLyrics]);

  const triggerAutoRadioNext = useCallback(async (transitionReason: PlaybackTransitionReason = 'auto-advance') => {
    if (!currentTrack || autoRadioLoadingRef.current) return;
    autoRadioLoadingRef.current = true;
    try {
      const res = await api.getAutoRadioNext({
        seed: {
          id: currentTrack.id,
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album,
          genre: currentTrack.genre,
          durationSec: currentTrack.durationSec,
        },
        recentTrackIds: sessionRecentIdsRef.current,
        recentTitles: [currentTrack.title],
      });

      const label = res.reason ? `Auto Radio · ${res.reason}` : 'Auto Radio · Similar';
      setAutoRadioReason(label);

      if (res.source === 'local' && res.track) {
        showToast(`${label}: ${res.track.title}`);
        await playTrackById(res.track.id, undefined, { reason: transitionReason, origin: 'radio' });
      } else if (res.source === 'online' && res.item) {
        showToast(`${label}: ${res.item.title}`);
        await handlePlayOnlineItem(res.item, undefined, { reason: transitionReason, origin: 'radio' });
      } else {
        setAutoRadioReason(null);
      }
    } catch {
      setAutoRadioReason(null);
    } finally {
      autoRadioLoadingRef.current = false;
    }
  }, [currentTrack, showToast, playTrackById, handlePlayOnlineItem]);

  const handleNext = useCallback(
    (manual = true, autoReason?: PlaybackTransitionReason) => {
      const transitionReason: PlaybackTransitionReason = manual ? 'select-new' : (autoReason || 'auto-advance');
      // Track early manual skips so Smart Shuffle adapts away from skipped tracks
      if (manual && currentTrackId && snap.currentTime > 1 && snap.currentTime < 22) {
        if (!skippedTrackIdsRef.current.includes(currentTrackId)) {
          skippedTrackIdsRef.current = [...skippedTrackIdsRef.current.slice(-20), currentTrackId];
        }
      }

      if (repeatMode === 'one' && !manual && currentTrackId) {
        audioEngine.resetAutoAdvanceForRepeatOne();
        audioEngine.seek(0);
        void audioEngine.play();
        return;
      }

      // Respect explicit manual Play Next items first (queue integrity)
      const nextManual = manualNextIdsRef.current.find((id) => queueIds.includes(id) && id !== currentTrackId);
      if (nextManual) {
        void playTrackById(nextManual, undefined, { reason: transitionReason });
        return;
      }

      // Compute remaining explicit queue items after current track
      const currentIdxInQueue = currentTrackId ? queueIds.indexOf(currentTrackId) : -1;
      const hasUpcomingInQueue =
        currentIdxInQueue >= 0 && currentIdxInQueue < queueIds.length - 1;

      // For standalone online/discovery/radio playback (not part of an explicit multi-track queue),
      // continue smoothly with Genre-Based Auto Radio when enabled
      const isOnlineStandalone = Boolean(activeOnlineTrack && activeOnlineTrack.id === currentTrackId && !hasUpcomingInQueue);
      if (
        isOnlineStandalone &&
        shouldTriggerAutoRadio({
          autoRadioEnabled: settings.autoRadioEnabled !== false,
          repeatMode,
          queueLength: queueIds.length,
          currentIndex: currentIdxInQueue,
          hasManualNextQueued: manualNextIdsRef.current.length > 0,
          originContext: playbackOriginRef.current,
        })
      ) {
        void triggerAutoRadioNext(transitionReason);
        return;
      }

      // Persistent Smart/Standard Shuffle Bag when shuffle is active
      if (shuffle && queueIds.length > 1 && settings.persistentShuffleAcrossQueues !== false) {
        const draw = drawNextFromShuffleBag(
          queueIds,
          shuffleBag,
          tracksById,
          currentTrackId,
          buildSmartShuffleOpts()
        );
        if (draw.bagRefilled && repeatMode === 'off' && !manual) {
          if (
            shouldTriggerAutoRadio({
              autoRadioEnabled: settings.autoRadioEnabled !== false,
              repeatMode,
              queueLength: 1,
              currentIndex: 0,
              hasManualNextQueued: manualNextIdsRef.current.length > 0,
              originContext: playbackOriginRef.current,
            })
          ) {
            void triggerAutoRadioNext(transitionReason);
          } else {
            audioEngine.pause();
          }
          return;
        }
        if (draw.nextTrackId) {
          setShuffleBag(draw.updatedBag);
          persistPlayback({
            shuffleMode: draw.updatedBag.mode,
            shuffleBagIds: draw.updatedBag.remainingIds,
            shufflePlayedIds: draw.updatedBag.playedIds,
          });
          void playTrackById(draw.nextTrackId, undefined, { reason: transitionReason });
          return;
        }
      }

      const nextId = getNextTrackId(queueIds, currentTrackId, repeatMode, manual);
      if (!nextId) {
        if (
          !manual &&
          shouldTriggerAutoRadio({
            autoRadioEnabled: settings.autoRadioEnabled !== false,
            repeatMode,
            queueLength: queueIds.length,
            currentIndex: currentIdxInQueue,
            hasManualNextQueued: manualNextIdsRef.current.length > 0,
            originContext: playbackOriginRef.current,
          })
        ) {
          void triggerAutoRadioNext(transitionReason);
        }
        return;
      }
      void playTrackById(nextId, undefined, { reason: transitionReason });
    },
    [
      queueIds,
      currentTrackId,
      activeOnlineTrack,
      snap.currentTime,
      repeatMode,
      shuffle,
      shuffleBag,
      tracksById,
      settings.persistentShuffleAcrossQueues,
      settings.autoRadioEnabled,
      buildSmartShuffleOpts,
      persistPlayback,
      playTrackById,
      triggerAutoRadioNext,
    ]
  );

  const handlePrev = useCallback(() => {
    const res = getPreviousTrackId(queueIds, currentTrackId, snap.currentTime, repeatMode);
    if (!res.trackId) return;
    if (res.restartCurrent) {
      audioEngine.seek(0);
      return;
    }
    void playTrackById(res.trackId);
  }, [queueIds, currentTrackId, snap.currentTime, repeatMode, playTrackById]);

  const streamRecoveryRef = useRef<{ trackId: string | null; attempts: number }>({
    trackId: null,
    attempts: 0,
  });
  const automaticRetryRef = useRef<{ trackId: string | null; count: number }>({
    trackId: null,
    count: 0,
  });

  const handleRetryPlayback = useCallback(() => {
    if (!currentTrack) return;
    const preserveSec = Math.max(snap.currentTime || 0, currentTimeRef.current || 0);
    audioEngine.clearError();
    streamRecoveryRef.current = { trackId: currentTrack.id, attempts: 0 };
    if (tracksById.has(currentTrack.id)) {
      void playTrackById(currentTrack.id, undefined, {
        reason: preserveSec > 0 ? 'retry' : 'restart',
        resumeSec: preserveSec,
      });
    } else {
      void handlePlayOnlineItem(
        {
          id: currentTrack.id,
          provider: (currentTrack.providerId as OnlineTrackItem['provider']) || 'spotdl',
          kind: 'song',
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album,
          durationSec: currentTrack.durationSec,
          artworkUrl: currentTrack.artworkUrl,
          videoId: currentTrack.externalId,
          encryptedMediaUrl: currentTrack.encryptedMediaUrl,
          isrc: currentTrack.isrc,
          streamable: true,
        },
        undefined,
        { reason: preserveSec > 0 ? 'retry' : 'restart', resumeSec: preserveSec }
      );
    }
  }, [currentTrack, snap.currentTime, tracksById, playTrackById, handlePlayOnlineItem]);

  const handleTogglePlay = useCallback(() => {
    if (snap.isPlaying) {
      audioEngine.pause();
      return;
    }
    if (!currentTrack) {
      void audioEngine.togglePlay();
      return;
    }
    const needsResolve =
      !audioEngine.hasLoadedSource() ||
      Boolean(snap.error) ||
      (currentTrack.sourceType === 'online' && !currentTrack.streamUrl);
    if (needsResolve) {
      const preserveSec = snap.currentTime > 1 ? snap.currentTime : 0;
      audioEngine.clearError();
      streamRecoveryRef.current = { trackId: currentTrack.id, attempts: 0 };
      if (tracksById.has(currentTrack.id)) {
        void playTrackById(currentTrack.id, undefined, {
          reason: preserveSec > 0 ? 'retry' : 'resume',
          resumeSec: preserveSec,
        });
      } else {
        void handlePlayOnlineItem(
          {
            id: currentTrack.id,
            provider: 'spotdl',
            kind: 'song',
            title: currentTrack.title,
            artist: currentTrack.artist,
            album: currentTrack.album,
            durationSec: currentTrack.durationSec,
            artworkUrl: currentTrack.artworkUrl,
            videoId: currentTrack.externalId,
            streamable: true,
          },
          undefined,
          { reason: preserveSec > 0 ? 'retry' : 'resume', resumeSec: preserveSec }
        );
      }
      return;
    }
    void audioEngine.play();
  }, [snap.isPlaying, snap.error, snap.currentTime, currentTrack, tracksById, playTrackById, handlePlayOnlineItem]);

  useEffect(() => {
    audioEngine.onPlaybackError((failedTrackId, resumeSec) => {
      const prev = streamRecoveryRef.current;
      const attemptCount = prev.trackId === failedTrackId ? prev.attempts : 0;
      const track =
        (activeOnlineTrack && activeOnlineTrack.id === failedTrackId ? activeOnlineTrack : null) ||
        tracksById.get(failedTrackId) ||
        null;

      // Bounded same-track recovery preserving current queue item and last valid playback position
      if (track && track.sourceType === 'online' && !track.missing && attemptCount < 3) {
        const nextAttempt = attemptCount + 1;
        streamRecoveryRef.current = { trackId: failedTrackId, attempts: nextAttempt };
        preloadedStreamMapRef.current.delete(failedTrackId);
        audioEngine.clearError();

        // Final recovery tier: embedded YouTube player ONLY when a verified same-recording videoId exists
        if (
          nextAttempt === 3 &&
          track.externalId &&
          /^[a-zA-Z0-9_-]{6,20}$/.test(track.externalId) &&
          !track.streamUrl?.startsWith('yt-embed://')
        ) {
          const ytFallbackTrack: Track = {
            ...track,
            streamUrl: `yt-embed://${track.externalId}`,
            format: 'YouTube Audio',
          };
          setActiveOnlineTrack(ytFallbackTrack);
          void audioEngine.loadTrack(ytFallbackTrack, true, resumeSec, 'stream-refresh');
          return;
        }

        if (tracksById.has(failedTrackId)) {
          void playTrackById(failedTrackId, undefined, { reason: 'stream-refresh', resumeSec });
        } else {
          void handlePlayOnlineItem(
            {
              id: track.id,
              provider: (track.providerId as OnlineTrackItem['provider']) || 'spotdl',
              kind: 'song',
              title: track.title,
              artist: track.artist,
              album: track.album,
              durationSec: track.durationSec,
              artworkUrl: track.artworkUrl,
              videoId: track.externalId,
              encryptedMediaUrl: track.encryptedMediaUrl,
              isrc: track.isrc,
              streamable: true,
            },
            undefined,
            { reason: 'stream-refresh', resumeSec }
          );
        }
        return;
      }

      // Hard policy: NEVER automatically skip/advance the queue on playback failure.
      // Hold the selected track at its current queue position and keep recovering it.
      if (track?.missing) {
        audioEngine.reportError(
          `Your local file "${track.filePath}" could not be found on disk. Rescan your library or restore the file.`
        );
        return;
      }
      if (!track) {
        audioEngine.reportError(
          'This recording could not be resumed. It stays in your queue — press Retry to try again.'
        );
        return;
      }

      if (automaticRetryRef.current.trackId !== failedTrackId) {
        automaticRetryRef.current = { trackId: failedTrackId, count: 0 };
      }
      const retryState = automaticRetryRef.current;
      if (retryState.count < 3) {
        retryState.count += 1;
        showToast('Reconnecting to this recording…');
        window.setTimeout(() => {
          if (currentTrackRef.current?.id !== failedTrackId) return;
          streamRecoveryRef.current = { trackId: failedTrackId, attempts: 0 };
          audioEngine.clearError();
          if (tracksByIdRef.current.has(failedTrackId)) {
            void playTrackById(failedTrackId, undefined, { reason: 'stream-refresh', resumeSec });
          } else {
            void handlePlayOnlineItem(
              {
                id: track.id,
                provider: (track.providerId as OnlineTrackItem['provider']) || 'spotdl',
                kind: 'song',
                title: track.title,
                artist: track.artist,
                album: track.album,
                durationSec: track.durationSec,
                artworkUrl: track.artworkUrl,
                videoId: track.externalId,
                encryptedMediaUrl: track.encryptedMediaUrl,
                isrc: track.isrc,
                streamable: true,
              },
              undefined,
              { reason: 'stream-refresh', resumeSec }
            );
          }
        }, 1800 * retryState.count);
        return;
      }

      audioEngine.reportError(
        'This recording is temporarily unavailable. It stays in your queue — press Retry to try again.'
      );
    });
    return () => {
      audioEngine.onPlaybackError(null);
    };
  }, [
    activeOnlineTrack,
    tracksById,
    playTrackById,
    handlePlayOnlineItem,
    showToast,
  ]);

  // A successfully playing deck clears the automatic-recovery counter.
  useEffect(() => {
    if (snap.isPlaying) {
      automaticRetryRef.current = { trackId: null, count: 0 };
    }
  }, [snap.isPlaying]);

  useEffect(() => {
    const markCurrentCompleted = () => {
      if (!currentTrack) return;
      if (currentTrack.isPodcast && currentTrack.podcastEpisodeId) {
        void api.savePodcastProgress(currentTrack.podcastEpisodeId, 0, true).catch(() => {});
        return;
      }
      const completeFlush = sessionTrackerRef.current.flush('complete');
      if (completeFlush) {
        playedTrackerRef.current.completedRecorded = true;
        dispatchListeningFlush(completeFlush, true);
      } else {
        const tracker = playedTrackerRef.current;
        const totalListened = Math.max(4, Math.round(tracker.accumulatedSec || currentTrack.durationSec || snap.currentTime || 4));
        if (!tracker.recorded) {
          tracker.recorded = true;
          tracker.completedRecorded = true;
          void api
            .recordHistoryEvent(currentTrack.id, totalListened, true, {
              title: currentTrack.title,
              artist: currentTrack.artist,
              album: currentTrack.album,
              genre: currentTrack.genre,
              durationSec: currentTrack.durationSec,
              artworkUrl: currentTrack.artworkUrl,
              externalId: currentTrack.externalId,
            }, {
              status: 'completed',
              sessionId: sessionTrackerRef.current.getActiveSessionId(),
              expectedDurationSec: currentTrack.durationSec,
            })
            .then((res) => {
              setStats(res.stats);
              setTracks(res.tracks);
            })
            .catch(() => {});
        } else if (!tracker.completedRecorded && tracker.eventId !== null) {
          tracker.completedRecorded = true;
          void api
            .completeHistoryEvent(tracker.eventId, totalListened, true, 'completed')
            .then((res) => setStats(res.stats))
            .catch(() => {});
        }
      }
    };

    audioEngine.onEnded(() => {
      markCurrentCompleted();
      if (!currentTrack?.isPodcast) {
        handleNext(false, 'auto-advance');
      }
    });
    audioEngine.onTransitionRequest(() => {
      if (!currentTrack || currentTrack.isPodcast) return false;
      const nextId = peekNextQueueTrackId({
        queue: queueIds,
        currentTrackId,
        repeatMode,
        shuffle,
        shuffleRemainingIds: shuffleBag.remainingIds,
      });
      if (!nextId || (nextId === currentTrackId && repeatMode !== 'one')) return false;
      const nextTrack = tracksById.get(nextId);
      const cached = preloadedStreamMapRef.current.get(nextId);
      const chosenBitrate = settings.streamBitrateKbps ?? 320;
      const cacheFresh =
        Boolean(cached) &&
        cached!.bitrate === chosenBitrate &&
        Date.now() - cached!.resolvedAtMs < PRELOAD_TTL_MS;
      const prepared =
        audioEngine.isTrackPreloaded(nextId) ||
        Boolean(nextTrack && (nextTrack.sourceType === 'local' || nextTrack.streamUrl)) ||
        cacheFresh;
      // A crossfade may only start when the incoming recording can actually begin.
      // Otherwise the current track finishes naturally and advances through 'ended'.
      if (!prepared) return false;
      markCurrentCompleted();
      handleNext(false, 'crossfade');
      return true;
    });
    audioEngine.onCrossfadeRevert((previousTrackId) => {
      setCurrentTrackId(previousTrackId);
      setActiveOnlineTrack((prev) =>
        prev && prev.id !== previousTrackId ? (tracksById.get(previousTrackId) ?? prev) : prev
      );
    });
    audioEngine.setMediaActionCallbacks({
      onNext: () => handleNext(true),
      onPrev: () => handlePrev(),
    });
  }, [
    currentTrack,
    tracksById,
    queueIds,
    repeatMode,
    shuffle,
    shuffleBag,
    settings.streamBitrateKbps,
    handleNext,
    handlePrev,
    dispatchListeningFlush,
    snap.currentTime,
  ]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setNowPlayingOpen(false);
        setTrayMenuOpen(false);
        setActivePage('search');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setTrayMenuOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (trayMenuOpen) setTrayMenuOpen(false);
        else if (editingTrack) setEditingTrack(null);
        else if (nowPlayingOpen) setNowPlayingOpen(false);
        return;
      }
      if (inInput) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowRight') {
        audioEngine.seek(snap.currentTime + 5);
      } else if (e.key === 'ArrowLeft') {
        audioEngine.seek(snap.currentTime - 5);
      } else if (e.key.toLowerCase() === 'n') {
        handleNext(true);
      } else if (e.key.toLowerCase() === 'p') {
        handlePrev();
      } else if (e.key.toLowerCase() === 'q') {
        setQueueOpen((v) => !v);
      } else if (e.key.toLowerCase() === 'l') {
        setNowPlayingOpen(false);
        setActivePage('lyrics');
      } else if (e.key.toLowerCase() === 'f') {
        setFloatingLyricsOpen((v) => !v);
      } else if (e.key.toLowerCase() === 'm') {
        setMiniPlayerOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingTrack, nowPlayingOpen, trayMenuOpen, snap.currentTime, handleNext, handlePrev, handleTogglePlay]);

  const handleToggleLike = async (track: Track) => {
    try {
      await likeControllerRef.current!.toggle(track);
    } catch {
      showToast('Could not save your liked music. Your previous choice has been restored.');
    }
  };

  const handleSaveMetadata = async (
    trackId: string,
    patch: { title: string; artist: string; album: string; genre: string; year: number | null }
  ) => {
    const res = await api.updateTrack(trackId, patch);
    setTracks((prev) => prev.map((t) => (t.id === trackId ? res.track : t)));
    showToast(`Saved metadata for "${res.track.title}"`);
  };

  // Listen for playback control actions dispatched from the native Electron Floating Lyrics bubble
  useEffect(() => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: {
          onFloatingLyricsAction?: (
            cb: (action: { type: string; timeSec?: number }) => void
          ) => () => void;
        };
      }
    ).styopifyDesktop;
    if (!bridge?.onFloatingLyricsAction) return;
    return bridge.onFloatingLyricsAction((action) => {
      if (action.type === 'play-pause') handleTogglePlay();
      else if (action.type === 'next') handleNext(true);
      else if (action.type === 'prev') handlePrev();
      else if (action.type === 'seek' && typeof action.timeSec === 'number') {
        audioEngine.seek(action.timeSec);
      } else if (action.type === 'toggle-lock') {
        const nextLocked = !Boolean(settingsControllerRef.current?.getSnapshot().floatingLyricsLocked);
        void settingsControllerRef.current?.applyPatch({ floatingLyricsLocked: nextLocked });
      }
    });
  }, [handleTogglePlay, handleNext, handlePrev]);

  const handleSaveSettings = async (patch: Partial<AppSettings>) => {
    if (typeof patch.floatingLyricsEnabled === 'boolean') {
      setFloatingLyricsOpen(patch.floatingLyricsEnabled);
    }
    if (patch.floatingLyricsDockSide === 'left' || patch.floatingLyricsDockSide === 'right') {
      const bridge = (
        window as unknown as {
          styopifyDesktop?: { setFloatingLyricsDockSide?: (side: 'left' | 'right') => void };
        }
      ).styopifyDesktop;
      bridge?.setFloatingLyricsDockSide?.(patch.floatingLyricsDockSide);
    }
    if (patch.audioConfig) {
      audioEngine.applyAudioConfig(patch.audioConfig);
    }
    if (typeof patch.gaplessPlayback === 'boolean') {
      audioEngine.setGaplessEnabled(patch.gaplessPlayback);
    }
    if (patch.transitionMode) {
      audioEngine.setTransitionMode(patch.transitionMode);
    }
    if (
      typeof patch.pauseOnMute === 'boolean' ||
      typeof patch.skipSilence === 'boolean' ||
      typeof patch.transportFadeEnabled === 'boolean' ||
      typeof patch.monoAudio === 'boolean'
    ) {
      audioEngine.setPlaybackBehaviors({
        pauseOnMute: patch.pauseOnMute,
        skipSilence: patch.skipSilence,
        transportFadeEnabled: patch.transportFadeEnabled,
        monoAudio: patch.monoAudio,
      });
    }
    if (typeof patch.stageEnabled === 'boolean' || patch.stageSources) {
      const current = settingsControllerRef.current?.getSnapshot() || settings;
      audioEngine.setStageConfig(
        patch.stageEnabled ?? Boolean(current.stageEnabled),
        patch.stageSources ?? current.stageSources ?? DEFAULT_SETTINGS.stageSources
      );
    }
    await settingsControllerRef.current?.applyPatch(patch);
  };

  const handleUpdateAudioConfig = (next: AppSettings['audioConfig'], activePresetId?: string) => {
    const patch: Partial<AppSettings> = { audioConfig: next };
    if (activePresetId) patch.activePresetId = activePresetId;
    audioEngine.applyAudioConfig(next);
    void settingsControllerRef.current?.applyPatch(patch);
  };

  const handleRescanLibrary = async () => {
    setScanning(true);
    setScanMessage(null);
    try {
      const res = await api.scanLibrary();
      setTracks(res.tracks);
      setFolders(res.folders);
      setScanMessage(
        `Scan finished: ${res.progress.processedFiles} checked · ${res.progress.addedCount} added · ${res.progress.updatedCount} updated · ${res.progress.missingCount} missing.`
      );
    } finally {
      setScanning(false);
    }
  };

  const handleImportFiles = useCallback(
    async (files: FileList | File[]) => {
      setScanning(true);
      try {
        const res = await api.importFiles(files);
        setTracks(res.tracks);
        setFolders(res.folders);
        const errPart = res.errors.length
          ? ` (${res.errors.length} skipped: ${res.errors[0]})`
          : '';
        const msg = `Imported ${res.importedCount} local audio file(s)${errPart}.`;
        setScanMessage(msg);
        showToast(msg);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to import audio files';
        setScanMessage(msg);
        showToast(msg);
      } finally {
        setScanning(false);
      }
    },
    [showToast]
  );

  const handleImportLocalPaths = useCallback(
    async (paths: string[], mode: 'in-place' | 'copy') => {
      if (!paths.length) return;
      setScanning(true);
      try {
        const res = await api.importLocalPaths(paths, mode, mode === 'in-place');
        setTracks(res.tracks);
        setFolders(res.folders);
        const importedCount = res.addedCount + res.updatedCount;
        const dupPart = res.duplicateCount ? `, ${res.duplicateCount} already indexed` : '';
        const errPart = res.errors.length
          ? `, ${res.errors.length} failed (${res.errors[0].message})`
          : '';
        const msg = `Imported ${importedCount} track(s) (${mode === 'in-place' ? 'indexed in place' : 'copied to library'}${dupPart}${errPart}).`;
        setScanMessage(msg);
        showToast(msg);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to import selected local paths';
        setScanMessage(msg);
        showToast(msg);
      } finally {
        setScanning(false);
      }
    },
    [showToast]
  );

  const handleToggleShuffle = () => {
    const next = !shuffle;
    setShuffle(next);
    const mode = settings.shuffleMode || 'smart';
    const updatedQueue = next
      ? buildSmartShuffleOrder(queueIds, tracksById, currentTrackId, buildSmartShuffleOpts())
      : queueIds;
    const nextBag: PersistentShuffleBag = next
      ? {
          mode,
          remainingIds: updatedQueue.filter((id) => id !== currentTrackId),
          playedIds: currentTrackId ? [currentTrackId] : [],
        }
      : { mode, remainingIds: [], playedIds: [] };
    setQueueIds(updatedQueue);
    setShuffleBag(nextBag);
    persistPlayback({
      shuffle: next,
      queueIds: updatedQueue,
      shuffleMode: mode,
      shuffleBagIds: nextBag.remainingIds,
      shufflePlayedIds: nextBag.playedIds,
    });
    showToast(
      next
        ? mode === 'smart'
          ? 'Smart Shuffle enabled (analyzing history, likes & mood).'
          : 'Standard Shuffle enabled.'
        : 'Shuffle disabled.'
    );
  };

  const handleCycleRepeat = () => {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    const next = order[(order.indexOf(repeatMode) + 1) % order.length];
    setRepeatMode(next);
    persistPlayback({ repeatMode: next });
  };

  const handleSaveQueueAsPlaylist = async () => {
    if (queueIds.length === 0) return;
    const name = `Queue Session ${new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
    const res = await api.createPlaylist(name, 'Saved from active playback queue', queueIds);
    setPlaylists(res.playlists);
    showToast(`Saved queue as "${name}"`);
  };

  const handleToggleFloatingLyrics = () => {
    const next = !floatingLyricsOpen;
    setFloatingLyricsOpen(next);
    const bridge = (
      window as unknown as {
        styopifyDesktop?: {
          setFloatingLyricsVisible?: (visible: boolean) => Promise<boolean>;
          openFloatingLyricsWindow?: () => Promise<boolean>;
        };
      }
    ).styopifyDesktop;
    if (bridge?.setFloatingLyricsVisible) {
      void bridge.setFloatingLyricsVisible(next);
    } else if (bridge?.openFloatingLyricsWindow) {
      void bridge.openFloatingLyricsWindow();
    }
    void handleSaveSettings({ floatingLyricsEnabled: next });
  };

  const handleCheckForUpdates = useCallback(async () => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: { checkForUpdates?: () => Promise<AutoUpdateState | null> };
      }
    ).styopifyDesktop;
    if (bridge?.checkForUpdates) {
      const next = await bridge.checkForUpdates();
      if (next) setUpdaterState(next);
      return;
    }
    window.open('https://github.com/StylixXD/Styopify-Desktop/releases', '_blank', 'noreferrer');
  }, []);

  const handleDownloadUpdate = useCallback(async () => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: { downloadUpdate?: () => Promise<AutoUpdateState | null> };
      }
    ).styopifyDesktop;
    if (bridge?.downloadUpdate) {
      const next = await bridge.downloadUpdate();
      if (next) setUpdaterState(next);
    }
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: { installUpdate?: () => Promise<{ ok: boolean; error?: string }> };
      }
    ).styopifyDesktop;
    if (bridge?.installUpdate) {
      const res = await bridge.installUpdate();
      if (res && !res.ok && res.error) showToast(res.error);
    }
  }, []);

  const handleOpenReleasesPage = useCallback(async (url?: string) => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: { openReleasesPage?: (u?: string) => Promise<boolean> };
      }
    ).styopifyDesktop;
    if (bridge?.openReleasesPage) {
      await bridge.openReleasesPage(url);
      return;
    }
    window.open(url || 'https://github.com/StylixXD/Styopify-Desktop/releases', '_blank', 'noreferrer');
  }, []);

  const handleDeferUpdate = useCallback(() => {
    const ver = updaterState?.availableVersion;
    if (ver) {
      void handleSaveSettings({ deferredUpdateVersion: ver });
    }
  }, [updaterState?.availableVersion, handleSaveSettings]);

  const showUpdateBanner = useMemo(
    () => shouldShowUpdateNotification(updaterState, settings.deferredUpdateVersion),
    [updaterState, settings.deferredUpdateVersion]
  );

  const likedCount = useMemo(() => tracks.filter((t) => t.liked).length, [tracks]);

  if (loading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--styopify-bg)] text-[var(--styopify-text)]">
        <div className="text-center space-y-2">
          <div className="font-display text-lg font-bold">Styopify</div>
          <div className="text-xs text-[var(--styopify-text-muted)]">Loading library and audio engine...</div>
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[var(--styopify-bg)] text-[var(--styopify-text)] p-6">
        <div className="styopify-card-float p-6 max-w-md space-y-3 text-center">
          <h1 className="font-display text-lg font-bold">Backend Connection Error</h1>
          <p className="text-xs text-[var(--styopify-text-muted)]">{bootError}</p>
          <button
            type="button"
            onClick={() => void hydrate(true)}
            className="px-4 py-2 text-xs font-semibold"
            style={{
              borderRadius: 'var(--styopify-radius-sm)',
              backgroundColor: effectiveAccent,
              color: 'var(--styopify-accent-ink)',
            }}
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--styopify-bg)] text-[var(--styopify-text)]">
      <a className="skip-link" href="#workspace-content">Skip to content</a>
      {/* Main Horizontal Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <Sidebar
          activePage={activePage}
          onNavigate={handleNavigate}
          compact={settings.sidebarCompact}
          onToggleCompact={() => void handleSaveSettings({ sidebarCompact: !settings.sidebarCompact })}
          trackCount={tracks.length}
          likedCount={likedCount}
          playlistCount={playlists.length}
          activeDownloadsCount={activeDownloadsCount}
          floatingLyricsOpen={floatingLyricsOpen}
          onOpenQuickSearch={() => handleNavigate('search')}
          onToggleFloatingLyrics={handleToggleFloatingLyrics}
          onOpenTrayMenu={() => setTrayMenuOpen(true)}
        />

        <main
          id="workspace-content"
          tabIndex={-1}
          aria-label="Workspace Content"
          className="styopify-workspace flex-1 min-w-0 h-full overflow-y-auto px-5 lg:px-8 pt-7"
        >
          {showUpdateBanner && updaterState && (
            <div
              role="region"
              aria-label="Application Update Notification"
              className="mb-4 px-4 py-3 styopify-card-float flex flex-wrap items-center justify-between gap-3 text-xs border"
              style={{ borderColor: effectiveAccent }}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="font-semibold text-[var(--styopify-text)]">
                  {updaterState.phase === 'downloaded'
                    ? `Styopify v${updaterState.availableVersion || ''} is ready to install`
                    : updaterState.phase === 'downloading'
                      ? `Downloading Styopify v${updaterState.availableVersion || ''} (${Math.round(updaterState.downloadProgress)}%)`
                      : `Styopify v${updaterState.availableVersion || ''} is available`}
                </div>
                <div className="text-[11px] text-[var(--styopify-text-muted)] truncate">
                  {updaterState.statusMessage}
                </div>
                {updaterState.phase === 'downloading' && (
                  <div className="h-1.5 w-full max-w-xs rounded-full bg-white/10 overflow-hidden mt-1">
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{
                        width: `${Math.max(0, Math.min(100, updaterState.downloadProgress))}%`,
                        backgroundColor: effectiveAccent,
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {updaterState.releaseNotes && (
                  <button
                    type="button"
                    onClick={() => setReleaseNotesModalOpen(true)}
                    className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:border-white/25 transition-colors"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  >
                    View Changes
                  </button>
                )}
                {updaterState.phase === 'available' && (
                  <button
                    type="button"
                    onClick={() => void handleDownloadUpdate()}
                    className="px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      backgroundColor: effectiveAccent,
                      color: 'var(--styopify-accent-ink)',
                    }}
                  >
                    Update Now
                  </button>
                )}
                {updaterState.phase === 'manual-available' && (
                  <button
                    type="button"
                    onClick={() => void handleOpenReleasesPage(updaterState.releaseUrl)}
                    className="px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      backgroundColor: effectiveAccent,
                      color: 'var(--styopify-accent-ink)',
                    }}
                  >
                    Open GitHub Releases
                  </button>
                )}
                {updaterState.phase === 'downloaded' && (
                  <button
                    type="button"
                    onClick={() => void handleInstallUpdate()}
                    className="px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      backgroundColor: effectiveAccent,
                      color: 'var(--styopify-accent-ink)',
                    }}
                  >
                    Restart &amp; Install
                  </button>
                )}
                {updaterState.phase !== 'downloading' && (
                  <button
                    type="button"
                    onClick={handleDeferUpdate}
                    className="px-2.5 py-1.5 text-xs text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
                  >
                    Later
                  </button>
                )}
              </div>
            </div>
          )}

          {snap.error && (
            <div
              role="alert"
              className="mb-4 px-4 py-3 styopify-card-float border-amber-500/40 text-xs text-[var(--styopify-text)] flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="font-medium text-amber-200">{snap.error}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleRetryPlayback}
                  className="px-3 py-1.5 text-xs font-semibold rounded text-black cursor-pointer"
                  style={{ backgroundColor: effectiveAccent }}
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => audioEngine.clearError()}
                  className="px-2.5 py-1.5 text-xs text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <div key={activePage} className="styopify-page-enter">
            {activePage === 'home' && (
              <HomePage
                tracks={tracks}
                playlists={playlists}
                stats={stats}
                currentTrack={currentTrack}
                isPlaying={snap.isPlaying}
                accentColor={effectiveAccent}
                homeStyle={settings.homeStyle || 'editorial'}
                onlineProvidersEnabled={settings.onlineProvidersEnabled}
                onChangeHomeStyle={async (next) => {
                  await handleSaveSettings({ homeStyle: next });
                }}
                onEnableOnlineProviders={async () => {
                  await handleSaveSettings({ onlineProvidersEnabled: true });
                  showToast('Online music catalog enabled.');
                }}
                onPlayTrack={playTrackById}
                onPlayOnlineItem={handlePlayOnlineItem}
                onPlayPodcastEpisode={handlePlayPodcastEpisode}
                onEnqueueDownload={handleEnqueueDownload}
                onAddToQueue={(id) => {
                  const next = addToQueue(queueIds, id);
                  setQueueIds(next);
                  persistPlayback({ queueIds: next });
                  showToast('Added track to queue.');
                }}
                onToggleLike={(t) => void handleToggleLike(t)}
                onNavigate={handleNavigate}
                onOpenNowPlaying={() => setNowPlayingOpen(true)}
              />
            )}

            {activePage === 'podcasts' && (
              <PodcastsPage
                accentColor={effectiveAccent}
                currentTrack={currentTrack}
                isPlaying={snap.isPlaying}
                playbackSpeed={settings.audioConfig.playbackSpeed || 1}
                onChangePlaybackSpeed={(speed) => {
                  audioEngine.setPlaybackRate(speed);
                  void handleSaveSettings({
                    audioConfig: { ...settings.audioConfig, playbackSpeed: speed },
                  });
                }}
                onPlayPodcastEpisode={(episode) => void handlePlayPodcastEpisode(episode)}
                onTogglePlay={handleTogglePlay}
                onShowToast={showToast}
              />
            )}

            {activePage === 'search' && (
              <SearchPage
                accentColor={effectiveAccent}
                onlineProvidersEnabled={settings.onlineProvidersEnabled}
                downloads={downloads}
                showAlternateVersions={Boolean(settings.showAlternateVersions)}
                onToggleAlternateVersions={(val) =>
                  void handleSaveSettings({ showAlternateVersions: val })
                }
                onEnableOnlineProviders={async () => {
                  await handleSaveSettings({ onlineProvidersEnabled: true });
                  showToast('Online music catalog enabled.');
                }}
                onPlayTrack={playTrackById}
                onPlayOnlineItem={handlePlayOnlineItem}
                onEnqueueDownload={handleEnqueueDownload}
                onOpenPlaylists={() => handleNavigate('playlists')}
              />
            )}

            {activePage === 'downloads' && (
              <DownloadsPage
                downloads={downloads}
                accentColor={effectiveAccent}
                streamBitrateKbps={settings.streamBitrateKbps ?? 320}
                onChangeStreamBitrate={async (bitrate) => {
                  await handleSaveSettings({ streamBitrateKbps: bitrate });
                }}
                onRefresh={refreshDownloads}
                onRetry={async (id) => {
                  const res = await api.retryDownload(id);
                  setDownloads(res.downloads);
                  showToast('Retrying download.');
                }}
                onDelete={async (id) => {
                  const res = await api.deleteDownload(id);
                  setDownloads(res.downloads);
                }}
                onPlayTrack={(trackId) => playTrackById(trackId)}
                onNavigate={(p) => setActivePage(p)}
              />
            )}

            {(activePage === 'songs' ||
              activePage === 'liked' ||
              activePage === 'folders') && (
              <LibraryPage
                mode={activePage}
                tracks={tracks}
                folders={folders}
                currentTrackId={currentTrackId}
                isPlaying={snap.isPlaying}
                accentColor={effectiveAccent}
                scanning={scanning}
                scanMessage={scanMessage}
                onPlayTrack={playTrackById}
                onPlayNext={(id) => {
                  const next = playNextInQueue(queueIds, currentTrackId, id);
                  manualNextIdsRef.current = [
                    id,
                    ...manualNextIdsRef.current.filter((x) => x !== id),
                  ];
                  setQueueIds(next);
                  persistPlayback({ queueIds: next });
                  showToast('Queued track to play next.');
                }}
                onAddToQueue={(id) => {
                  const next = addToQueue(queueIds, id);
                  setQueueIds(next);
                  persistPlayback({ queueIds: next });
                  showToast('Added track to queue.');
                }}
                onToggleLike={(t) => void handleToggleLike(t)}
                onEditMetadata={(t) => setEditingTrack(t)}
                onRescanLibrary={handleRescanLibrary}
                onImportFiles={handleImportFiles}
                onImportLocalPaths={handleImportLocalPaths}
                onToggleFolderWatch={async (folderId, enabled) => {
                  const res = await api.toggleFolderWatch(folderId, enabled);
                  setFolders(res.folders);
                }}
                onRemoveFolder={async (folderId) => {
                  const res = await api.removeWatchedFolder(folderId);
                  setFolders(res.folders);
                  showToast('Removed watched music folder.');
                }}
              />
            )}

            {activePage === 'playlists' && (
              <PlaylistsPage
                playlists={playlists}
                tracks={tracks}
                tracksById={tracksById}
                accentColor={effectiveAccent}
                playlistStyle={settings.playlistStyle || 'flow'}
                onChangePlaylistStyle={async (next) => {
                  await handleSaveSettings({ playlistStyle: next });
                }}
                onPlayTrack={playTrackById}
                onCreatePlaylist={async (name, desc, trackIds) => {
                  const res = await api.createPlaylist(name, desc, trackIds);
                  setPlaylists(res.playlists);
                  return res.createdId;
                }}
                onUpdatePlaylist={async (id, patch) => {
                  const res = await api.updatePlaylist(id, patch);
                  setPlaylists(res.playlists);
                }}
                onDeletePlaylist={async (id) => {
                  const res = await api.deletePlaylist(id);
                  setPlaylists(res.playlists);
                  showToast('Playlist deleted.');
                }}
                onDownloadPlaylist={handleDownloadPlaylist}
                onOpenDownloads={() => handleNavigate('downloads')}
                onPlaylistsAndTracksUpdated={(nextPlaylists, nextTracks) => {
                  setPlaylists(nextPlaylists);
                  if (nextTracks && nextTracks.length > 0) setTracks(nextTracks);
                  setTimeout(() => {
                    void api.bootstrap().then((r) => setTracks(r.tracks)).catch(() => {});
                  }, 6000);
                  setTimeout(() => {
                    void api.bootstrap().then((r) => setTracks(r.tracks)).catch(() => {});
                  }, 15000);
                }}
              />
            )}

            {activePage === 'lyrics' && (
              <div className="h-[calc(100vh-130px)]">
                <LyricsView
                  track={currentTrack}
                  currentTime={snap.currentTime}
                  accentColor={effectiveAccent}
                  rtlAuto={settings.rtlLyricsAuto}
                  lyricsStyle={settings.lyricsStyle}
                  lyricsTextSize={settings.lyricsTextSize}
                  lyricsLineSpacing={settings.lyricsLineSpacing}
                  lyricsTextAlign={settings.lyricsTextAlign}
                  lyricsAccentColor={settings.lyricsAccentColor}
                  showRomanization={settings.lyricsShowRomanization}
                  showTranslation={Boolean(settings.lyricsShowTranslation)}
                  translationLang={settings.lyricsTranslationLang || 'en'}
                  floatingLyricsOpen={floatingLyricsOpen}
                  onToggleFloatingLyrics={handleToggleFloatingLyrics}
                  onSeek={(sec) => {
          audioEngine.seek(sec);
          if (currentTrack?.isPodcast && currentTrack.podcastEpisodeId) {
            void api.savePodcastProgress(currentTrack.podcastEpisodeId, sec).catch(() => {});
          } else if (currentTrack) {
            sessionTrackerRef.current.onSeek(currentTrack.id, sec);
          }
        }}
                  onUpdateTrackLyrics={async (trackId, lyricsRaw, provider, offsetMs) => {
                    if (currentTrack?.sourceType === 'online' && currentTrack.id === trackId) {
                      setActiveOnlineTrack((prev) =>
                        prev ? { ...prev, lyricsRaw, lyricsProvider: provider, lyricsOffsetMs: offsetMs } : prev
                      );
                    }
                    const res = await api.updateTrack(trackId, {
                      lyricsRaw,
                      lyricsProvider: provider,
                      lyricsOffsetMs: offsetMs,
                    });
                    setTracks((prev) => prev.map((t) => (t.id === trackId ? res.track : t)));
                  }}
                  onFetchOnlineLyrics={handleFetchOnlineLyrics}
                />
              </div>
            )}

            {activePage === 'audiolab' && (
              <AudioLabPage
                currentTrack={currentTrack}
                crossfading={snap.crossfading}
                audioConfig={settings.audioConfig}
                transitionMode={settings.transitionMode || 'crossmix'}
                transportFadeEnabled={settings.transportFadeEnabled ?? true}
                monoAudio={Boolean(settings.monoAudio)}
                stageEnabled={Boolean(settings.stageEnabled)}
                stageSources={settings.stageSources || DEFAULT_SETTINGS.stageSources!}
                activePresetId={settings.activePresetId}
                presets={presets}
                isPlaying={snap.isPlaying}
                accentColor={effectiveAccent}
                performanceMode={settings.performanceMode}
                preferredOutputDeviceId={settings.preferredOutputDeviceId}
                onUpdateAudioConfig={handleUpdateAudioConfig}
                onChangeTransitionMode={(mode) => void handleSaveSettings({ transitionMode: mode })}
                onToggleTransportFade={(enabled) =>
                  void handleSaveSettings({ transportFadeEnabled: enabled })
                }
                onToggleMonoAudio={(enabled) => void handleSaveSettings({ monoAudio: enabled })}
                onToggleStageEnabled={(enabled) => void handleSaveSettings({ stageEnabled: enabled })}
                onChangeStageSources={(stageSources) => void handleSaveSettings({ stageSources })}
                onCreatePreset={async (name, cfg) => {
                  const res = await api.createPreset(name, cfg);
                  setPresets(res.presets);
                  void handleSaveSettings({ activePresetId: res.createdId });
                }}
                onDeletePreset={async (id) => {
                  const res = await api.deletePreset(id);
                  setPresets(res.presets);
                }}
                onSelectOutputDevice={async (deviceId) => {
                  const res = await audioEngine.setOutputDevice(deviceId);
                  await handleSaveSettings({ preferredOutputDeviceId: deviceId });
                  return res.message;
                }}
              />
            )}

            {activePage === 'history' && (
              <HistoryStatsPage
                stats={stats}
                playLog={playLog}
                pauseHistoryRecording={settings.pauseHistoryRecording}
                accentColor={effectiveAccent}
                onTogglePauseHistory={(paused) => void handleSaveSettings({ pauseHistoryRecording: paused })}
                onClearHistory={async () => {
                  const res = await api.clearHistory();
                  setStats(res.stats);
                  setTracks(res.tracks);
                  setPlayLog(null);
                  showToast('Local listening history cleared.');
                }}
                onPlayTrack={(id) => playTrackById(id)}
              />
            )}

            {activePage === 'modules' && (
              <ModulesPage
                modules={modules}
                accentColor={effectiveAccent}
                onToggleModule={async (id, enabled) => {
                  const res = await api.updateModule(id, { enabled });
                  setModules(res.modules);
                }}
                onInstallModule={async (manifest) => {
                  try {
                    const res = await api.installModule(manifest);
                    setModules(res.modules);
                    return { ok: true, message: `Module "${manifest.name}" audited and installed in sandbox.` };
                  } catch (err) {
                    return {
                      ok: false,
                      message: err instanceof Error ? err.message : 'Module installation rejected by sandbox.',
                    };
                  }
                }}
                onRemoveModule={async (id) => {
                  const res = await api.removeModule(id);
                  setModules(res.modules);
                }}
              />
            )}

            {activePage === 'integrations' && (
              <IntegrationsPage
                streamBitrateKbps={settings.streamBitrateKbps ?? 320}
                discordPresenceEnabled={settings.discordPresenceEnabled}
                discordConfig={settings.discordConfig || DEFAULT_DISCORD_CONFIG}
                discordCustomPresets={settings.discordCustomPresets || []}
                currentTrack={currentTrack}
                isPlaying={snap.isPlaying}
                currentTime={snap.currentTime}
                duration={snap.duration}
                accentColor={effectiveAccent}
                onChangeStreamBitrate={async (bitrate) => {
                  await handleSaveSettings({ streamBitrateKbps: bitrate });
                }}
                onToggleDiscordPresence={async (enabled) => {
                  await handleSaveSettings({ discordPresenceEnabled: enabled });
                  showToast(enabled ? 'Discord Rich Presence enabled.' : 'Discord Rich Presence paused.');
                }}
                onUpdateDiscordConfig={async (discordConfig) => {
                  await handleSaveSettings({ discordConfig });
                }}
                onSaveDiscordCustomPresets={async (discordCustomPresets) => {
                  await handleSaveSettings({ discordCustomPresets });
                }}
                onOpenPlaylists={() => handleNavigate('playlists')}
                onOpenBackup={() => {
                  setSettingsTab('backup');
                  handleNavigate('settings');
                }}
              />
            )}

            {activePage === 'customization' && (
              <CustomizationPage
                settings={settings}
                onApplySettings={handleSaveSettings}
                onResetDefaults={async () => {
                  const res = await api.resetSettings();
                  settingsControllerRef.current?.hydrateFromServer(res.settings, true);
                  audioEngine.applyAudioConfig(res.settings.audioConfig);
                }}
              />
            )}

            {activePage === 'settings' && (
              <SettingsPage
                initialTab={settingsTab}
                settings={settings}
                currentTrack={currentTrack}
                isPlaying={snap.isPlaying}
                currentTime={snap.currentTime}
                duration={snap.duration}
                platformInfo={platformInfo}
                updaterState={updaterState}
                onCheckForUpdates={handleCheckForUpdates}
                onDownloadUpdate={handleDownloadUpdate}
                onInstallUpdate={handleInstallUpdate}
                onOpenReleasesPage={handleOpenReleasesPage}
                onOpenReleaseNotes={() => setReleaseNotesModalOpen(true)}
                accentColor={effectiveAccent}
                onSaveSettings={handleSaveSettings}
                onAfterRestore={() => hydrate(false)}
                onNavigate={handleNavigate}
              />
            )}
          </div>
        </main>

        <QueueDrawer
          open={queueOpen}
          queueIds={queueIds}
          tracksById={tracksById}
          currentTrackId={currentTrackId}
          accentColor={effectiveAccent}
          autoRadioEnabled={settings.autoRadioEnabled !== false}
          autoRadioReason={autoRadioReason}
          onToggleAutoRadio={(enabled) => void handleSaveSettings({ autoRadioEnabled: enabled })}
          onClose={() => setQueueOpen(false)}
          onPlayTrack={(id) => playTrackById(id)}
          onMoveItem={(from, to) => {
            const next = reorderQueue(queueIds, from, to);
            setQueueIds(next);
            persistPlayback({ queueIds: next });
          }}
          onRemoveItem={(idx) => {
            const next = removeFromQueue(queueIds, idx);
            setQueueIds(next);
            persistPlayback({ queueIds: next });
          }}
          onClearQueue={() => {
            setQueueIds([]);
            persistPlayback({ queueIds: [] });
          }}
          onSaveAsPlaylist={() => void handleSaveQueueAsPlaylist()}
        />
      </div>

      {/* Persistent Compact Bottom Playback Bar */}
      <PlayerBar
        track={currentTrack}
        settings={settings}
        isPlaying={snap.isPlaying}
        currentTime={snap.currentTime}
        duration={snap.duration}
        volume={volume}
        muted={muted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        accentColor={effectiveAccent}
        showWaveform={settings.showWaveformInBar}
        visualizerStyle={settings.visualizerStyle}
        performanceMode={settings.performanceMode}
        queueOpen={queueOpen}
        floatingLyricsOpen={floatingLyricsOpen}
        autoRadioLabel={autoRadioReason}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={() => handleNext(true)}
        onSeek={(sec) => {
          audioEngine.seek(sec);
          if (currentTrack?.isPodcast && currentTrack.podcastEpisodeId) {
            void api.savePodcastProgress(currentTrack.podcastEpisodeId, sec).catch(() => {});
          } else if (currentTrack) {
            sessionTrackerRef.current.onSeek(currentTrack.id, sec);
            persistPlayback({ positionSec: sec });
          }
        }}
        onVolumeChange={(v) => {
          setVolume(v);
          setMuted(false);
          audioEngine.setVolume(v, false);
          persistPlayback({ volume: v, muted: false });
        }}
        onToggleMute={() => {
          const next = !muted;
          setMuted(next);
          audioEngine.setVolume(volume, next);
          persistPlayback({ muted: next });
        }}
        onToggleShuffle={handleToggleShuffle}
        onCycleRepeat={handleCycleRepeat}
        onToggleLike={(t) => void handleToggleLike(t)}
        onExpandPlayer={() => setNowPlayingOpen(true)}
        onToggleMiniPlayer={() => setMiniPlayerOpen((v) => !v)}
        onToggleFloatingLyrics={handleToggleFloatingLyrics}
        onOpenTrayMenu={() => setTrayMenuOpen(true)}
        onToggleQueue={() => setQueueOpen((v) => !v)}
        onOpenLyrics={() => setActivePage('lyrics')}
        onOpenAudioLab={() => setActivePage('audiolab')}
      />

      {/* Expanded Now Playing Experience */}
      <NowPlayingView
        open={nowPlayingOpen}
        track={currentTrack}
        isPlaying={snap.isPlaying}
        currentTime={snap.currentTime}
        duration={snap.duration}
        shuffle={shuffle}
        repeatMode={repeatMode}
        settings={{ ...settings, accentColor: effectiveAccent }}
        floatingLyricsOpen={floatingLyricsOpen}
        onClose={() => setNowPlayingOpen(false)}
        onChangeStyle={(style: PlayerStyle) => void handleSaveSettings({ playerStyle: style })}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={() => handleNext(true)}
        onSeek={(sec) => {
          audioEngine.seek(sec);
          if (currentTrack?.isPodcast && currentTrack.podcastEpisodeId) {
            void api.savePodcastProgress(currentTrack.podcastEpisodeId, sec).catch(() => {});
          } else if (currentTrack) {
            sessionTrackerRef.current.onSeek(currentTrack.id, sec);
          }
        }}
        onToggleShuffle={handleToggleShuffle}
        onCycleRepeat={handleCycleRepeat}
        onToggleLike={(t) => void handleToggleLike(t)}
        onToggleFloatingLyrics={handleToggleFloatingLyrics}
        onOpenQueue={() => setQueueOpen(true)}
        onOpenAudioLab={() => setActivePage('audiolab')}
        onUpdateTrackLyrics={async (trackId, lyricsRaw, provider, offsetMs) => {
          if (currentTrack?.sourceType === 'online' && currentTrack.id === trackId) {
            setActiveOnlineTrack((prev) =>
              prev ? { ...prev, lyricsRaw, lyricsProvider: provider, lyricsOffsetMs: offsetMs } : prev
            );
            return;
          }
          const res = await api.updateTrack(trackId, {
            lyricsRaw,
            lyricsProvider: provider,
            lyricsOffsetMs: offsetMs,
          });
          setTracks((prev) => prev.map((t) => (t.id === trackId ? res.track : t)));
        }}
        onFetchOnlineLyrics={handleFetchOnlineLyrics}
      />

      {/* Singleton Floating Lyrics Overlay: rendered in-page ONLY in browser mode (Electron uses single native window) */}
      <FloatingLyricsOverlay
        open={shouldRenderInAppFloatingBubble({
          open: floatingLyricsOpen,
          isElectronDesktop,
        })}
        track={currentTrack}
        isPlaying={snap.isPlaying}
        currentTime={snap.currentTime}
        duration={snap.duration || currentTrack?.durationSec || 0}
        accentColor={effectiveAccent}
        rtlAuto={settings.rtlLyricsAuto}
        opacity={settings.floatingLyricsOpacity ?? 0.92}
        scale={settings.floatingLyricsScale || 'compact'}
        radius={settings.floatingLyricsRadius ?? 22}
        shape={settings.floatingLyricsShape || 'circle'}
        dockSide={settings.floatingLyricsDockSide || 'right'}
        locked={Boolean(settings.floatingLyricsLocked)}
        hideWhenPaused={Boolean(settings.floatingLyricsHideWhenPaused)}
        clickThrough={Boolean(settings.floatingLyricsClickThrough)}
        showRomanization={Boolean(settings.lyricsShowRomanization)}
        lyricsAccentColor={settings.lyricsAccentColor || ''}
        onClose={handleToggleFloatingLyrics}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={() => handleNext(true)}
        onSeek={(sec) => {
          audioEngine.seek(sec);
          if (currentTrack?.isPodcast && currentTrack.podcastEpisodeId) {
            void api.savePodcastProgress(currentTrack.podcastEpisodeId, sec).catch(() => {});
          } else if (currentTrack) {
            sessionTrackerRef.current.onSeek(currentTrack.id, sec);
            persistPlayback({ positionSec: sec });
          }
        }}
        onOpenApp={() => handleNavigate('lyrics')}
        onUpdatePrefs={(patch) => void handleSaveSettings(patch)}
      />

      {/* Desktop System Tray & Command Palette */}
      <DesktopTrayMenu
        open={trayMenuOpen}
        track={currentTrack}
        isPlaying={snap.isPlaying}
        playerStyle={settings.playerStyle}
        floatingLyricsOpen={floatingLyricsOpen}
        miniPlayerOpen={miniPlayerOpen}
        sleepTimerRemainingSec={sleepTimerRemainingSec}
        activeDownloadsCount={activeDownloadsCount}
        onClose={() => setTrayMenuOpen(false)}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={() => handleNext(true)}
        onToggleFloatingLyrics={handleToggleFloatingLyrics}
        onToggleMiniPlayer={() => setMiniPlayerOpen((v) => !v)}
        onSetSleepTimer={(mins) => {
          setSleepTimerRemainingSec(mins ? mins * 60 : null);
          showToast(mins ? `Sleep timer set for ${mins} minutes.` : 'Sleep timer cleared.');
        }}
        onChangePlayerStyle={(style) => {
          void handleSaveSettings({ playerStyle: style });
          showToast(`Player style switched to ${style}.`);
        }}
        onNavigate={(p) => setActivePage(p)}
      />

      {/* Floating Mini-Player */}
      {miniPlayerOpen && !nowPlayingOpen && (
        <MiniPlayer
          track={currentTrack}
          isPlaying={snap.isPlaying}
          currentTime={snap.currentTime}
          duration={snap.duration}
          accentColor={effectiveAccent}
          onTogglePlay={handleTogglePlay}
          onPrev={handlePrev}
          onNext={() => handleNext(true)}
          onExpand={() => {
            setMiniPlayerOpen(false);
            setNowPlayingOpen(true);
          }}
          onClose={() => setMiniPlayerOpen(false)}
        />
      )}

      {/* Global Drag-and-Drop Overlay for Audio Files & Folders */}
      <GlobalDropOverlay
        accentColor={effectiveAccent}
        onImportFiles={handleImportFiles}
        onNotice={showToast}
      />

      {/* Track Metadata Editor Modal */}
      <MetadataModal
        track={editingTrack}
        accentColor={effectiveAccent}
        onClose={() => setEditingTrack(null)}
        onSave={handleSaveMetadata}
      />

      {/* Release Notes Modal */}
      {releaseNotesModalOpen && updaterState && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Release Notes"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4"
        >
          <div className="styopify-card-float w-full max-w-lg max-h-[80vh] flex flex-col overflow-hidden border border-white/15">
            <div className="px-5 py-4 border-b border-[var(--styopify-border)] flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-bold text-[var(--styopify-text)]">
                  Release Notes {updaterState.availableVersion ? `· v${updaterState.availableVersion}` : ''}
                </h2>
                <p className="text-[11px] text-[var(--styopify-text-muted)]">
                  Published from GitHub Releases (StylixXD/Styopify-Desktop)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReleaseNotesModalOpen(false)}
                className="px-2.5 py-1 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded"
              >
                Close
              </button>
            </div>
            <div className="p-5 overflow-y-auto text-xs text-[var(--styopify-text-muted)] whitespace-pre-wrap leading-relaxed">
              {updaterState.releaseNotes || 'Release notes are not listed for this tag. Open GitHub Releases to inspect full details.'}
            </div>
            <div className="px-5 py-3 border-t border-[var(--styopify-border)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleOpenReleasesPage(updaterState.releaseUrl)}
                className="px-3 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded"
              >
                Open GitHub Releases
              </button>
              {updaterState.phase === 'available' && (
                <button
                  type="button"
                  onClick={() => {
                    setReleaseNotesModalOpen(false);
                    void handleDownloadUpdate();
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded"
                  style={{ backgroundColor: effectiveAccent, color: 'var(--styopify-accent-ink)' }}
                >
                  Update Now
                </button>
              )}
              {updaterState.phase === 'downloaded' && (
                <button
                  type="button"
                  onClick={() => void handleInstallUpdate()}
                  className="px-3 py-1.5 text-xs font-semibold rounded"
                  style={{ backgroundColor: effectiveAccent, color: 'var(--styopify-accent-ink)' }}
                >
                  Restart &amp; Install
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Subtle Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="styopify-toast-enter fixed top-4 right-5 z-[65] styopify-card-float styopify-glass px-4 py-2.5 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
