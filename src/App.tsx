import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type BootstrapPayload } from './api/client';
import { audioEngine, type PlaybackSnapshot } from './audio/audioEngine';
import { shouldTriggerAutoRadio, type PlaybackOriginContext } from './core/autoRadio';
import { getContrastInk, hexToRgba } from './core/colorLogic';
import { shouldRenderInAppFloatingBubble } from './core/floatingLyricsState';
import {
  addToQueue,
  getNextTrackId,
  getPreviousTrackId,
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
import { SettingsPersistenceController } from './core/settingsStore';
import {
  DEFAULT_DISCORD_CONFIG,
  DEFAULT_SETTINGS,
  type AppSettings,
  type AudioPreset,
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
      if (saved) return saved;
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

  // Playback state
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [activeOnlineTrack, setActiveOnlineTrack] = useState<Track | null>(null);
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
  const lyricsFetchSeqRef = useRef(0);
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

  const playedTrackerRef = useRef<{ trackId: string | null; recorded: boolean; startedAtSec: number }>({
    trackId: null,
    recorded: false,
    startedAtSec: 0,
  });
  const playRequestSeqRef = useRef(0);
  const prevCompletedDownloadsRef = useRef(0);
  const lastIpcTimePushRef = useRef(0);

  const tracksById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const currentTrack = useMemo(() => {
    if (activeOnlineTrack && activeOnlineTrack.id === currentTrackId) return activeOnlineTrack;
    return currentTrackId ? tracksById.get(currentTrackId) || null : null;
  }, [currentTrackId, tracksById, activeOnlineTrack]);

  const effectiveAccent = useMemo(() => {
    if (settings.dynamicArtworkAccent && currentTrack?.accentColor) {
      return currentTrack.accentColor;
    }
    return settings.accentColor;
  }, [settings.dynamicArtworkAccent, settings.accentColor, currentTrack?.accentColor]);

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

  // Apply theme, accent, WCAG-safe ink, radius, blur, motion, and typography CSS variables
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', settings.theme === 'dark' || settings.theme === 'oled');
    root.classList.toggle('oled', settings.theme === 'oled');
    root.classList.toggle('reduced-motion', settings.reducedMotion);
    root.classList.toggle('performance-mode', settings.performanceMode);
    root.classList.toggle('no-blur', !settings.blurEnabled || settings.performanceMode);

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
      audioEngine.setTransitionMode(data.settings.transitionMode || 'crossmix');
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

  // Preload next track onto standby deck for gapless & crossfade transitions
  useEffect(() => {
    audioEngine.setGaplessEnabled(settings.gaplessPlayback);
    audioEngine.setTransitionMode(settings.transitionMode || 'crossfade');
    if (!settings.gaplessPlayback || !currentTrackId) {
      audioEngine.preloadNextTrack(null);
      return;
    }
    const nextId = getNextTrackId(queueIds, currentTrackId, repeatMode, false);
    if (nextId && nextId !== currentTrackId) {
      const nextTrack = tracksById.get(nextId) || null;
      audioEngine.preloadNextTrack(nextTrack);
    } else {
      audioEngine.preloadNextTrack(null);
    }
  }, [
    settings.gaplessPlayback,
    settings.transitionMode,
    currentTrackId,
    queueIds,
    repeatMode,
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
          }) => void;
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
    });
  }, [
    settings.floatingLyricsEnabled,
    settings.floatingLyricsAutoShow,
    settings.keepPlayingWhenClosed,
    currentTrack?.id,
    snap.isPlaying,
  ]);

  // Sync full track/lyrics/style payload ONLY when metadata or preferences change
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
      currentTime: currentTimeRef.current,
      duration: snap.duration || currentTrack?.durationSec || 0,
      lyricsRaw: currentTrack?.lyricsRaw || '',
      offsetMs: currentTrack?.lyricsOffsetMs || 0,
      accentColor: settings.lyricsAccentColor || currentTrack?.accentColor || effectiveAccent,
      opacity: settings.floatingLyricsOpacity ?? 0.92,
      radius: settings.floatingLyricsRadius ?? 22,
      shape: settings.floatingLyricsShape || 'circle',
      dockSide: settings.floatingLyricsDockSide || 'right',
    });
  }, [
    currentTrack?.id,
    currentTrack?.title,
    currentTrack?.artist,
    currentTrack?.artworkUrl,
    currentTrack?.accentColor,
    currentTrack?.durationSec,
    currentTrack?.lyricsRaw,
    currentTrack?.lyricsOffsetMs,
    snap.isPlaying,
    snap.duration,
    settings.lyricsAccentColor,
    settings.floatingLyricsOpacity,
    settings.floatingLyricsRadius,
    settings.floatingLyricsShape,
    settings.floatingLyricsDockSide,
    effectiveAccent,
  ]);

  // Lightweight throttled time tick (max 4 Hz) to native Electron Floating Lyrics window
  useEffect(() => {
    if (!isElectronDesktop) return;
    const now = performance.now();
    if (now - lastIpcTimePushRef.current < 250) return;
    lastIpcTimePushRef.current = now;
    const bridge = (
      window as unknown as {
        styopifyDesktop?: {
          syncFloatingLyrics?: (payload: Record<string, unknown>) => void;
        };
      }
    ).styopifyDesktop;
    bridge?.syncFloatingLyrics?.({
      currentTime: snap.currentTime,
      duration: snap.duration || currentTrack?.durationSec || 0,
      isPlaying: snap.isPlaying,
    });
  }, [isElectronDesktop, snap.currentTime, snap.duration, snap.isPlaying, currentTrack?.durationSec]);

  // Keep React floatingLyricsOpen synchronized when Electron native bubble is toggled/hidden externally
  useEffect(() => {
    const bridge = (
      window as unknown as {
        styopifyDesktop?: {
          onFloatingLyricsVisibilityChanged?: (cb: (visible: boolean) => void) => () => void;
        };
      }
    ).styopifyDesktop;
    if (!bridge?.onFloatingLyricsVisibilityChanged) return;
    return bridge.onFloatingLyricsVisibilityChanged((visible) => {
      setFloatingLyricsOpen(visible);
    });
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

  // Refresh History & Stats from SQLite whenever user opens the History page
  useEffect(() => {
    if (activePage !== 'history') return;
    void api
      .getHistoryStats()
      .then((res) => setStats(res.stats))
      .catch(() => {});
  }, [activePage]);

  // Record real listening event in SQLite for BOTH local and online tracks once played >= 4 seconds
  useEffect(() => {
    if (!currentTrack || !snap.isPlaying) return;
    if (playedTrackerRef.current.trackId !== currentTrack.id) {
      playedTrackerRef.current = {
        trackId: currentTrack.id,
        recorded: false,
        startedAtSec: snap.currentTime,
      };
      return;
    }
    const elapsed = Math.abs(snap.currentTime - playedTrackerRef.current.startedAtSec);
    if (!playedTrackerRef.current.recorded && elapsed >= 4) {
      playedTrackerRef.current.recorded = true;
      void api
        .recordHistoryEvent(
          currentTrack.id,
          Math.max(4, Math.round(snap.currentTime)),
          false,
          {
            title: currentTrack.title,
            artist: currentTrack.artist,
            album: currentTrack.album,
            durationSec: currentTrack.durationSec,
            artworkUrl: currentTrack.artworkUrl,
            externalId: currentTrack.externalId,
          }
        )
        .then((res) => {
          setStats(res.stats);
          setTracks(res.tracks);
        })
        .catch(() => {});
      void api
        .dispatchScrobble({
          action: 'scrobble',
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album,
          durationSec: currentTrack.durationSec,
        })
        .catch(() => {});
    }
  }, [currentTrack, snap.isPlaying, snap.currentTime]);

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
        playbackOriginRef.current = activePage === 'playlists' ? 'playlist' : activePage === 'albums' ? 'album' : 'standalone';
        setAutoRadioReason(null);
      } else if (reason === 'select-new') {
        playbackOriginRef.current = 'standalone';
        setAutoRadioReason(null);
      }

      // Immediately halt outgoing playback when user explicitly picks a new track
      if (reason === 'select-new' && trackId !== currentTrackId) {
        audioEngine.prepareManualTrackSwitch(target);
      }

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
      playedTrackerRef.current = { trackId, recorded: false, startedAtSec: startSec };
      persistPlayback({
        currentTrackId: trackId,
        queueIds: updatedQueue,
        positionSec: startSec,
        shuffleMode: nextBag.mode,
        shuffleBagIds: nextBag.remainingIds,
        shufflePlayedIds: nextBag.playedIds,
      });

      if (target.sourceType === 'online' && !target.streamUrl) {
        setActiveOnlineTrack(target);
        try {
          const chosenBitrate = settings.streamBitrateKbps ?? 320;
          const resolved = await api.resolveOnlineStream({
            provider: 'spotdl',
            title: target.title,
            artist: target.artist,
            durationSec: target.durationSec || undefined,
            videoId: target.externalId,
            bitrate: chosenBitrate,
          });
          if (playRequestSeqRef.current !== reqSeq) return;
          const playable: Track = {
            ...target,
            streamUrl: resolved.streamUrl,
            externalId: resolved.matchedVideoId || target.externalId,
            backupVideoIds: resolved.backupVideoIds,
            format: resolved.qualityLabel || target.format,
          };
          setActiveOnlineTrack(playable);
          await audioEngine.loadTrack(playable, true, startSec, reason);
        } catch (err) {
          if (playRequestSeqRef.current !== reqSeq) return;
          const msg =
            err instanceof Error
              ? err.message
              : `Unable to play "${target.title}" right now.`;
          audioEngine.reportError(msg);
          showToast(msg);
          return;
        }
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
      settings.streamBitrateKbps,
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
        format: `${bitrateOverride ?? settings.streamBitrateKbps ?? 320} kbps`,
        sampleRate: 44100,
        bitrate: (bitrateOverride ?? settings.streamBitrateKbps ?? 320) === 246 ? 246000 : 320000,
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
        externalId: item.videoId,
        isrc: item.isrc,
      };

      if (reason === 'select-new') {
        audioEngine.prepareManualTrackSwitch(pendingTrack);
        setActiveOnlineTrack(pendingTrack);
        setCurrentTrackId(pendingTrack.id);
      }

      try {
        const chosenBitrate = bitrateOverride ?? settings.streamBitrateKbps ?? 320;
        const resolved = await api.resolveOnlineStream({
          provider: item.provider,
          title: item.title,
          artist: item.artist,
          durationSec: item.durationSec || undefined,
          videoId: item.videoId,
          encryptedMediaUrl: item.encryptedMediaUrl,
          bitrate: chosenBitrate,
        });
        if (playRequestSeqRef.current !== reqSeq) return;
        const bitrateBps = chosenBitrate === 246 ? 246000 : 320000;
        const onlineTrack: Track = {
          ...pendingTrack,
          format: resolved.qualityLabel || `${chosenBitrate} kbps`,
          bitrate: bitrateBps,
          streamUrl: resolved.streamUrl,
          externalId: resolved.matchedVideoId || item.videoId,
          backupVideoIds: resolved.backupVideoIds,
        };
        if (!sessionRecentIdsRef.current.includes(onlineTrack.id)) {
          sessionRecentIdsRef.current = [...sessionRecentIdsRef.current.slice(-24), onlineTrack.id];
        }
        setActiveOnlineTrack(onlineTrack);
        setCurrentTrackId(onlineTrack.id);
        playedTrackerRef.current = { trackId: onlineTrack.id, recorded: false, startedAtSec: startSec };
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
                ? prev.map((t) => (t.id === persisted.track.id ? persisted.track : t))
                : [persisted.track, ...prev];
            });
            persistPlayback({ currentTrackId: persisted.track.id, positionSec: 0 });
          })
          .catch(() => {});

        // Automatically fetch synced lyrics in background for online tracks
        if (settings.onlineProvidersEnabled) {
          void api
            .fetchOnlineLyrics({
              title: onlineTrack.title,
              artist: onlineTrack.artist,
              album: onlineTrack.album,
              durationSec: onlineTrack.durationSec,
              videoId: onlineTrack.externalId,
            })
            .then((lrc) => {
              setActiveOnlineTrack((prev) =>
                prev && prev.id === onlineTrack.id
                  ? { ...prev, lyricsRaw: lrc.lyricsRaw, lyricsProvider: 'Synced' }
                  : prev
              );
              void api
                .updateTrack(onlineTrack.id, {
                  lyricsRaw: lrc.lyricsRaw,
                  lyricsProvider: 'Synced',
                })
                .catch(() => {});
            })
            .catch(() => {});
        }
      } catch (err) {
        if (playRequestSeqRef.current !== reqSeq) return;
        const msg =
          err instanceof Error
            ? err.message
            : `Unable to play "${item.title}" right now.`;
        audioEngine.reportError(msg);
        showToast(msg);
      }
    },
    [activePage, settings.accentColor, settings.streamBitrateKbps, settings.onlineProvidersEnabled, showToast]
  );

  const handleEnqueueDownload = useCallback(
    async (item: OnlineTrackItem, bitrate: 320 | 246) => {
      try {
        const res = await api.enqueueDownload({
          title: item.title,
          artist: item.artist,
          album: item.album,
          artworkUrl: item.artworkUrl,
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
      forceRefresh = false
    ): Promise<{
      ok: boolean;
      message: string;
      attempts?: LyricsProviderAttempt[];
      candidates?: LyricsCandidateSummary[];
      attribution?: string;
    }> => {
      const requestSeq = ++lyricsFetchSeqRef.current;
      try {
        const res = await api.fetchOnlineLyrics({
          title: track.title,
          artist: track.artist,
          album: track.album,
          durationSec: track.durationSec,
          videoId: track.externalId,
          isrc: track.isrc,
          forceRefresh,
        });
        const trimmedRaw = (res.lyricsRaw || '').trim();
        if (!trimmedRaw) {
          return {
            ok: false,
            message: 'No verified lyrics found for this track.',
            attempts: res.attempts,
          };
        }
        if (track.sourceType === 'local') {
          const updated = await api.updateTrack(track.id, {
            lyricsRaw: trimmedRaw,
            lyricsProvider: res.provider || 'Synced',
          });
          setTracks((prev) => prev.map((t) => (t.id === track.id ? updated.track : t)));
        } else if (requestSeq === lyricsFetchSeqRef.current) {
          setActiveOnlineTrack((prev) =>
            prev && prev.id === track.id
              ? { ...prev, lyricsRaw: trimmedRaw, lyricsProvider: res.provider || 'Synced' }
              : prev
          );
        }
        return {
          ok: true,
          message: res.wordSynced
            ? `Loaded word-synced lyrics from ${res.provider}.`
            : res.synced
              ? `Loaded synced lyrics from ${res.provider}.`
              : `Loaded plain lyrics from ${res.provider}.`,
          attempts: res.attempts,
          candidates: res.candidates,
          attribution: res.attribution,
        };
      } catch {
        return {
          ok: false,
          message: 'No synced lyrics found for this track.',
        };
      }
    },
    [settings.lyricsEnabledProviders]
  );

  const triggerAutoRadioNext = useCallback(async () => {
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
        await playTrackById(res.track.id, undefined, { origin: 'radio' });
      } else if (res.source === 'online' && res.item) {
        showToast(`${label}: ${res.item.title}`);
        await handlePlayOnlineItem(res.item, undefined, { origin: 'radio' });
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
    (manual = true) => {
      // Track early manual skips so Smart Shuffle adapts away from skipped tracks
      if (manual && currentTrackId && snap.currentTime > 1 && snap.currentTime < 22) {
        if (!skippedTrackIdsRef.current.includes(currentTrackId)) {
          skippedTrackIdsRef.current = [...skippedTrackIdsRef.current.slice(-20), currentTrackId];
        }
      }

      if (repeatMode === 'one' && !manual && currentTrackId) {
        audioEngine.seek(0);
        void audioEngine.play();
        return;
      }

      // Respect explicit manual Play Next items first (queue integrity)
      const nextManual = manualNextIdsRef.current.find((id) => queueIds.includes(id) && id !== currentTrackId);
      if (nextManual) {
        void playTrackById(nextManual);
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
        void triggerAutoRadioNext();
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
            void triggerAutoRadioNext();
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
          void playTrackById(draw.nextTrackId);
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
          void triggerAutoRadioNext();
        }
        return;
      }
      void playTrackById(nextId);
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

      // Preserve exact playback position during seamless YouTube Audio deck failover
      if (
        track &&
        track.sourceType === 'online' &&
        track.externalId &&
        /^[a-zA-Z0-9_-]{6,20}$/.test(track.externalId) &&
        !track.streamUrl?.startsWith('yt-embed://')
      ) {
        streamRecoveryRef.current = { trackId: failedTrackId, attempts: attemptCount + 1 };
        audioEngine.clearError();
        const ytFallbackTrack: Track = {
          ...track,
          streamUrl: `yt-embed://${track.externalId}`,
          format: 'YouTube Audio',
        };
        setActiveOnlineTrack(ytFallbackTrack);
        void audioEngine.loadTrack(ytFallbackTrack, true, resumeSec, 'stream-refresh');
        return;
      }

      // Silently re-resolve once for online tracks while preserving playback position
      if (track && track.sourceType === 'online' && attemptCount < 1) {
        streamRecoveryRef.current = { trackId: failedTrackId, attempts: attemptCount + 1 };
        audioEngine.clearError();
        if (tracksById.has(failedTrackId)) {
          void playTrackById(failedTrackId, undefined, { reason: 'stream-refresh', resumeSec });
        } else {
          void handlePlayOnlineItem(
            {
              id: track.id,
              provider: 'spotdl',
              kind: 'song',
              title: track.title,
              artist: track.artist,
              album: track.album,
              durationSec: track.durationSec,
              artworkUrl: track.artworkUrl,
              videoId: track.externalId,
              streamable: true,
            },
            undefined,
            { reason: 'stream-refresh', resumeSec }
          );
        }
        return;
      }

      audioEngine.reportError(
        'Unable to stream this track right now. Try retrying or skipping to the next track.'
      );
      if (!settings.dontSkipOnFailure && queueIds.length > 1) {
        showToast('Stream unavailable — skipping to next track.');
        setTimeout(() => handleNext(false), 1200);
      }
    });
    return () => {
      audioEngine.onPlaybackError(null);
    };
  }, [
    activeOnlineTrack,
    tracksById,
    playTrackById,
    handlePlayOnlineItem,
    settings.dontSkipOnFailure,
    queueIds.length,
    handleNext,
    showToast,
  ]);

  useEffect(() => {
    audioEngine.onEnded(() => {
      if (currentTrack && !playedTrackerRef.current.recorded) {
        playedTrackerRef.current.recorded = true;
        void api
          .recordHistoryEvent(
            currentTrack.id,
            Math.max(4, Math.round(currentTrack.durationSec || snap.currentTime || 4)),
            true,
            {
              title: currentTrack.title,
              artist: currentTrack.artist,
              album: currentTrack.album,
              durationSec: currentTrack.durationSec,
              artworkUrl: currentTrack.artworkUrl,
              externalId: currentTrack.externalId,
            }
          )
          .then((res) => {
            setStats(res.stats);
            setTracks(res.tracks);
          })
          .catch(() => {});
      }
      handleNext(false);
    });
    audioEngine.onTransitionRequest(() => {
      handleNext(false);
    });
    audioEngine.setMediaActionCallbacks({
      onNext: () => handleNext(true),
      onPrev: () => handlePrev(),
    });
  }, [currentTrack, handleNext, handlePrev]);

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
    if (track.sourceType === 'online') {
      setActiveOnlineTrack((prev) => (prev && prev.id === track.id ? { ...prev, liked: !prev.liked } : prev));
      return;
    }
    const res = await api.updateTrack(track.id, { liked: !track.liked });
    setTracks((prev) => prev.map((t) => (t.id === track.id ? res.track : t)));
    showToast(
      res.track.liked
        ? `Liked "${res.track.title}"`
        : `Removed "${res.track.title}" from Liked Music`
    );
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
      }
    });
  }, [handleTogglePlay, handleNext, handlePrev]);

  const handleSaveSettings = async (patch: Partial<AppSettings>) => {
    if (typeof patch.floatingLyricsEnabled === 'boolean') {
      setFloatingLyricsOpen(patch.floatingLyricsEnabled);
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
        <div className="styopify-card p-6 max-w-md space-y-3 text-center">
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
          aria-label="Workspace Content"
          className="flex-1 min-w-0 h-full overflow-y-auto px-6 lg:px-8 pt-6"
        >
          {snap.error && (
            <div
              role="alert"
              className="mb-4 px-4 py-3 styopify-card border-red-500/40 text-xs text-red-400 flex items-center justify-between gap-3"
            >
              <span>{snap.error}</span>
              <button
                type="button"
                onClick={() => handleNext(true)}
                className="px-2.5 py-1 text-xs font-medium bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] rounded"
              >
                Skip to Next
              </button>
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
              activePage === 'albums' ||
              activePage === 'artists' ||
              activePage === 'liked' ||
              activePage === 'folders') && (
              <LibraryPage
                mode={activePage}
                tracks={tracks}
                folders={folders}
                currentTrackId={currentTrackId}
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
                  onSeek={(sec) => audioEngine.seek(sec)}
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
                pauseHistoryRecording={settings.pauseHistoryRecording}
                accentColor={effectiveAccent}
                onTogglePauseHistory={(paused) => void handleSaveSettings({ pauseHistoryRecording: paused })}
                onClearHistory={async () => {
                  const res = await api.clearHistory();
                  setStats(res.stats);
                  setTracks(res.tracks);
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
        isPlaying={snap.isPlaying}
        currentTime={snap.currentTime}
        duration={snap.duration}
        volume={volume}
        muted={muted}
        shuffle={shuffle}
        repeatMode={repeatMode}
        accentColor={effectiveAccent}
        showWaveform={settings.showWaveformInBar}
        performanceMode={settings.performanceMode}
        queueOpen={queueOpen}
        floatingLyricsOpen={floatingLyricsOpen}
        autoRadioLabel={autoRadioReason}
        onTogglePlay={handleTogglePlay}
        onPrev={handlePrev}
        onNext={() => handleNext(true)}
        onSeek={(sec) => {
          audioEngine.seek(sec);
          persistPlayback({ positionSec: sec });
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
        onSeek={(sec) => audioEngine.seek(sec)}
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
          persistPlayback({ positionSec: sec });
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

      {/* Subtle Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-4 right-5 z-[65] styopify-card styopify-glass px-4 py-2.5 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
