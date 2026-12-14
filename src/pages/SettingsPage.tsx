import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Captions,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Info,
  Layers,
  ListMusic,
  MessageSquare,
  Monitor,
  Music,
  Palette,
  Play,
  Radio,
  Repeat,
  Search,
  Shield,
  ShieldCheck,
  Shuffle,
  Sliders,
  Trash2,
  Upload,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { STYOPIFY_PLAYER_STYLES } from '../core/colorLogic';
import { searchSettings } from '../core/settingsSearch';
import { describePackageFormatLabel } from '../core/updaterLogic';
import {
  DEFAULT_DISCORD_CONFIG,
  DEFAULT_LYRICS_ENABLED_PROVIDERS,
  DEFAULT_LYRICS_PROVIDER_ORDER,
  type AppSettings,
  type AutoUpdateState,
  type BackupSummary,
  type FontFamilyOption,
  type HomeStyle,
  type LyricsAnimationStyle,
  type LyricsTextAlign,
  type NavPage,
  type PlaylistStyle,
  type ShuffleMode,
  type Track,
  type TransitionMode,
  type VisualizerColorMode,
  type VisualizerStyle,
} from '../core/types';
import { DiscordPresenceStudio } from '../components/DiscordPresenceStudio';
import {
  BlurSettingPreview,
  CrossfadeSettingPreview,
  FloatingBubblePreview,
  LyricsSettingPreview,
  PlayerStyleSettingPreview,
  TypographySettingPreview,
  VisualizerSettingPreview,
} from '../components/SettingPreviews';
import { StyopifyLogo } from '../components/StyopifyLogo';
import { ToggleSwitch } from '../components/ToggleSwitch';

interface SettingsPageProps {
  initialTab?: string;
  settings: AppSettings;
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  platformInfo: {
    runtime: string;
    os: string;
    arch: string;
    version?: string;
    sqliteEngine: string;
    audioEngine: string;
    dataDir?: string;
  } | null;
  updaterState?: AutoUpdateState | null;
  onCheckForUpdates?: () => Promise<void>;
  onDownloadUpdate?: () => Promise<void>;
  onInstallUpdate?: () => Promise<void>;
  onOpenReleasesPage?: (url?: string) => Promise<void>;
  onOpenReleaseNotes?: () => void;
  accentColor: string;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onAfterRestore: () => Promise<void>;
  onNavigate?: (page: NavPage) => void;
}

const TABS = [
  { id: 'playback', label: 'Playback', sub: 'Smart Shuffle & transitions', icon: Play },
  { id: 'nowplaying', label: 'Now Playing', sub: '10 styles & 7 visualizers', icon: Music },
  { id: 'playerbar', label: 'Player Bar', sub: 'Bar variants & modules', icon: Sliders },
  { id: 'lyrics', label: 'Lyrics', sub: 'Providers, sync & translation', icon: Captions },
  { id: 'appearance', label: 'Appearance', sub: 'Blur, typography & layouts', icon: Palette },
  { id: 'search', label: 'Search & Match', sub: 'Original studio priority', icon: Search },
  { id: 'desktop', label: 'Desktop & Floating', sub: 'Floating bubble & keys', icon: Monitor },
  { id: 'discord', label: 'Discord RPC', sub: 'Live profile activity', icon: MessageSquare },
  { id: 'general', label: 'General', sub: 'Startup & performance', icon: Sliders },
  { id: 'privacy', label: 'Privacy', sub: 'Offline & history controls', icon: Shield },
  { id: 'backup', label: 'Backup', sub: 'Secret-free export & merge', icon: Database },
  { id: 'about', label: 'About', sub: 'GPL-3.0, credits & runtime', icon: Info },
] as const;

export function SettingsPage({
  initialTab = 'playback',
  settings,
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  platformInfo,
  updaterState = null,
  onCheckForUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onOpenReleasesPage,
  onOpenReleaseNotes,
  accentColor,
  onSaveSettings,
  onAfterRestore,
  onNavigate,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<string>(initialTab || 'playback');
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [backupPreview, setBackupPreview] = useState<BackupSummary | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [lyricsCacheMsg, setLyricsCacheMsg] = useState<string | null>(null);
  const [discordCopied, setDiscordCopied] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const searchMatches = useMemo(() => searchSettings(searchQuery), [searchQuery]);

  const handleCopyDiscordHandle = async () => {
    const handle = 'itzboyashu';
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(handle);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = handle;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setDiscordCopied(true);
      setTimeout(() => setDiscordCopied(false), 2000);
    } else {
      setDiscordCopied(false);
    }
  };

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!highlightedId) return;
    const el = document.querySelector(`[data-setting-card="${highlightedId}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const timer = setTimeout(() => setHighlightedId(null), 2600);
    return () => clearTimeout(timer);
  }, [highlightedId, activeTab]);

  const providerOrder =
    settings.lyricsProviderOrder && settings.lyricsProviderOrder.length > 0
      ? settings.lyricsProviderOrder
      : DEFAULT_LYRICS_PROVIDER_ORDER;
  const enabledProviders = {
    ...DEFAULT_LYRICS_ENABLED_PROVIDERS,
    ...(settings.lyricsEnabledProviders || {}),
  };

  const moveLyricsProvider = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= providerOrder.length) return;
    const next = [...providerOrder];
    [next[index], next[target]] = [next[target], next[index]];
    void onSaveSettings({ lyricsProviderOrder: next });
  };

  const toggleLyricsProvider = (name: string, enabled: boolean) => {
    void onSaveSettings({
      lyricsEnabledProviders: { ...enabledProviders, [name]: enabled },
    });
  };

  const handleClearLyricsCache = async () => {
    try {
      const res = await api.clearLyricsCache();
      setLyricsCacheMsg(`Cleared ${res.cleared} cached lyrics entries.`);
    } catch {
      setLyricsCacheMsg('Lyrics cache cleared.');
    }
  };

  const handleDownloadBackup = async () => {
    const data = await api.exportBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `styopify-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupMsg(
      `Exported secret-free backup (${data.counts.playlists} playlists, ${data.counts.audioPresets} presets, ${data.counts.tracks} tracks).`
    );
  };

  const handleLoadBackupFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as BackupSummary;
      if ((parsed.app !== 'Styopify' && parsed.app !== 'Mochy-Desktop') || !parsed.payload) {
        setBackupMsg('Selected file is not a valid Styopify backup.');
        return;
      }
      setBackupPreview(parsed);
      setBackupMsg('Backup loaded for review. Confirm below to merge safely.');
    } catch {
      setBackupMsg('Could not parse backup JSON file.');
    }
  };

  const handleApplyRestore = async (mode: 'merge' | 'settings-only') => {
    if (!backupPreview) return;
    const res = await api.restoreBackup(backupPreview, mode);
    await onAfterRestore();
    setBackupPreview(null);
    setBackupMsg(
      `Restore complete (${mode}): ${res.summary.restoredPlaylists} playlists merged, ${res.summary.restoredPresets} presets added, ${res.summary.updatedTracks} track overrides synced.`
    );
  };

  const cardHighlightClass = (id: string) =>
    highlightedId === id
      ? 'ring-2 ring-offset-2 ring-offset-black transition-shadow'
      : 'transition-colors';

  const normalizedTransition =
    settings.transitionMode === 'automix'
      ? 'crossmix'
      : settings.transitionMode === 'crossfade'
        ? 'manual-crossfade'
        : settings.transitionMode || 'crossmix';

  return (
    <div className="space-y-6 pb-12 max-w-6xl">
      {/* Header + Dedicated Settings Search (Strictly isolated from Music Search) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Settings</h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
            All changes save automatically and persist across restarts.
          </p>
        </div>

        <div className="relative w-full sm:w-80">
          <Search
            size={14}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--styopify-text-muted)] pointer-events-none"
          />
          <input
            type="search"
            aria-label="Search settings"
            placeholder="Search settings (shuffle, lyrics, bubble, discord)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-8 py-2.5 text-xs bg-[var(--styopify-surface)] border border-[var(--styopify-border)] rounded-full focus:outline-none focus:border-white/30"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear settings search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--styopify-text-muted)] hover:text-white"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Live Settings Search Jump Results */}
      {searchQuery.trim() && (
        <section
          aria-label="Settings Search Results"
          className="p-4 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] space-y-2.5"
          style={{ borderRadius: 'var(--styopify-radius)' }}
        >
          <div className="text-[11px] font-semibold text-[var(--styopify-text-muted)]">
            {searchMatches.length} matching {searchMatches.length === 1 ? 'setting' : 'settings'}
          </div>
          {searchMatches.length === 0 ? (
            <div className="text-xs text-[var(--styopify-text-muted)] py-1">
              No settings match &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {searchMatches.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    if (m.page === 'settings' && m.tab) {
                      setActiveTab(m.tab);
                      setHighlightedId(m.id);
                    } else if (onNavigate) {
                      onNavigate(m.page);
                    }
                    setSearchQuery('');
                  }}
                  className="p-3 text-left bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:border-white/35 transition-colors"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{m.label}</span>
                    <span className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                      {m.section}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--styopify-text-muted)] mt-0.5 line-clamp-2">
                    {m.description}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Category rail on the left, grouped settings on the right */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-6 items-start">
        <nav
          role="tablist"
          aria-label="Settings Categories"
          className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible pb-2 lg:pb-0 lg:sticky lg:top-4"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className="flex items-center gap-3 px-3 py-2.5 text-left shrink-0 lg:w-full border transition-colors"
                style={{
                  borderRadius: 'var(--styopify-radius)',
                  borderColor: active ? accentColor : 'var(--styopify-border)',
                  backgroundColor: active ? 'var(--styopify-surface)' : 'transparent',
                }}
              >
                <span
                  className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center border border-[var(--styopify-border)]"
                  style={{
                    backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                    color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text)',
                  }}
                >
                  <Icon size={15} />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{t.label}</div>
                  <div className="hidden lg:block text-[10px] text-[var(--styopify-text-muted)] truncate">
                    {t.sub}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 space-y-5">
          {/* 1. PLAYBACK & SMART SHUFFLE */}
          {activeTab === 'playback' && (
            <div className="space-y-5">
              {/* Smart Shuffle Card */}
              <section
                data-setting-card="smart-shuffle"
                className={`p-5 space-y-4 ${cardHighlightClass('smart-shuffle')}`}
                style={{
                  borderRadius: 'var(--styopify-radius)',
                  ...(highlightedId === 'smart-shuffle' ? { boxShadow: `0 0 0 2px ${accentColor}` } : {}),
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-sm font-bold">Smart Shuffle &amp; Queue Bag</h2>
                    <p className="text-xs text-[var(--styopify-text-muted)] mt-0.5">
                      Balances listening history, likes, long-unplayed rediscovery, mood consistency, and artist/album spacing.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'smart', label: 'Smart Shuffle' },
                        { id: 'standard', label: 'Standard Random' },
                      ] as Array<{ id: ShuffleMode; label: string }>
                    ).map((opt) => {
                      const active = (settings.shuffleMode || 'smart') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void onSaveSettings({ shuffleMode: opt.id })}
                          className="px-3 py-1.5 text-xs font-semibold border transition-colors"
                          style={{
                            borderRadius: 'var(--styopify-radius-sm)',
                            borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                            backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                            color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {(settings.shuffleMode || 'smart') === 'smart' && (
                  <div className="space-y-4 pt-3 border-t border-white/10">
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <label htmlFor="smart-shuffle-strength">Smart Shuffle Strength</label>
                        <span className="font-mono-tabular">
                          {Math.round((settings.smartShuffleStrength ?? 0.7) * 100)}%
                        </span>
                      </div>
                      <input
                        id="smart-shuffle-strength"
                        type="range"
                        min={0.1}
                        max={1.0}
                        step={0.05}
                        value={settings.smartShuffleStrength ?? 0.7}
                        onChange={(e) =>
                          void onSaveSettings({ smartShuffleStrength: Number(e.target.value) })
                        }
                        className="styopify-slider w-full"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <ToggleSwitch
                        id="ss-artist-div"
                        size="sm"
                        checked={settings.smartShuffleArtistDiversity ?? true}
                        onChange={(v) => void onSaveSettings({ smartShuffleArtistDiversity: v })}
                        label="Artist Diversity"
                        description="Avoids playing the same artist back-to-back."
                      />
                      <ToggleSwitch
                        id="ss-album-div"
                        size="sm"
                        checked={settings.smartShuffleAlbumDiversity ?? true}
                        onChange={(v) => void onSaveSettings({ smartShuffleAlbumDiversity: v })}
                        label="Album Diversity"
                        description="Spreads tracks from the same album apart."
                      />
                      <ToggleSwitch
                        id="ss-avoid-recent"
                        size="sm"
                        checked={settings.smartShuffleAvoidRecent ?? true}
                        onChange={(v) => void onSaveSettings({ smartShuffleAvoidRecent: v })}
                        label="Rediscover Long-Unplayed"
                        description="Deprioritizes recently played songs and surfaces older favorites."
                      />
                      <ToggleSwitch
                        id="ss-prefer-unplayed"
                        size="sm"
                        checked={Boolean(settings.smartShufflePreferUnplayed)}
                        onChange={(v) => void onSaveSettings({ smartShufflePreferUnplayed: v })}
                        label="Prefer Unplayed Tracks"
                        description="Boosts 0-play songs in your active playlist or library."
                      />
                    </div>
                  </div>
                )}
              </section>

              {/* While you listen */}
              <section
                data-setting-card="playback-behaviors"
                className={`space-y-2.5 ${cardHighlightClass('playback-behaviors')}`}
              >
                <h2 className="font-display text-xs font-bold uppercase tracking-wider text-[var(--styopify-text-muted)] px-1">
                  While you listen
                </h2>
                <div
                  className="divide-y divide-[var(--styopify-border)]"
                  style={{ borderRadius: 'var(--styopify-radius)' }}
                >
                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0">
                        <ListMusic size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium">Keep playing even when closed</div>
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">
                          Keeps music alive with the floating lyrics bubble when closing the main window.
                        </div>
                      </div>
                    </div>
                    <ToggleSwitch
                      id="pb-keep-playing"
                      size="sm"
                      checked={settings.keepPlayingWhenClosed ?? true}
                      onChange={(v) => void onSaveSettings({ keepPlayingWhenClosed: v })}
                      ariaLabel="Keep playing even when closed"
                    />
                  </div>

                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0">
                        <VolumeX size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium">Pause music when muted</div>
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">
                          Automatically pauses playback whenever output volume is muted.
                        </div>
                      </div>
                    </div>
                    <ToggleSwitch
                      id="pb-pause-mute"
                      size="sm"
                      checked={Boolean(settings.pauseOnMute)}
                      onChange={(v) => void onSaveSettings({ pauseOnMute: v })}
                      ariaLabel="Pause music when muted"
                    />
                  </div>

                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0">
                        <Repeat size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium">Save player&apos;s last state</div>
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">
                          Restores your queue, playback position, shuffle order, and repeat mode when reopening.
                        </div>
                      </div>
                    </div>
                    <ToggleSwitch
                      id="ss-remember-state"
                      size="sm"
                      checked={settings.rememberShuffleAndRepeat ?? true}
                      onChange={(v) => void onSaveSettings({ rememberShuffleAndRepeat: v })}
                      ariaLabel="Save player's last state"
                    />
                  </div>

                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0">
                        <Shuffle size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium">Keep shuffle bag across queues</div>
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">
                          Plays every eligible track once before starting a new cycle.
                        </div>
                      </div>
                    </div>
                    <ToggleSwitch
                      id="ss-persist-queues"
                      size="sm"
                      checked={settings.persistentShuffleAcrossQueues ?? true}
                      onChange={(v) => void onSaveSettings({ persistentShuffleAcrossQueues: v })}
                      ariaLabel="Keep shuffle bag across queues"
                    />
                  </div>

                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0">
                        <Layers size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium">Skip silence &amp; gapless preload</div>
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">
                          Skips prolonged silent passages (-46 dB RMS) and preloads upcoming tracks.
                        </div>
                      </div>
                    </div>
                    <ToggleSwitch
                      id="pb-skip-silence"
                      size="sm"
                      checked={Boolean(settings.skipSilence)}
                      onChange={(v) => void onSaveSettings({ skipSilence: v })}
                      ariaLabel="Skip silence"
                    />
                  </div>

                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0">
                        <Radio size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium">Continue with similar music (Auto Radio)</div>
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">
                          Automatically queues genre- and artist-matched tracks after standalone or discovery songs end, without interrupting explicit playlists or Play Next queues.
                        </div>
                      </div>
                    </div>
                    <ToggleSwitch
                      id="pb-auto-radio"
                      size="sm"
                      checked={settings.autoRadioEnabled ?? true}
                      onChange={(v) => void onSaveSettings({ autoRadioEnabled: v })}
                      ariaLabel="Continue with similar music (Auto Radio)"
                    />
                  </div>
                </div>
              </section>

              {/* When a song will not play */}
              <section className="space-y-2.5">
                <h2 className="font-display text-xs font-bold uppercase tracking-wider text-[var(--styopify-text-muted)] px-1">
                  When a song won&apos;t play
                </h2>
                <div
                  className="divide-y divide-[var(--styopify-border)]"
                  style={{ borderRadius: 'var(--styopify-radius)' }}
                >
                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-full bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0">
                        <AlertCircle size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium">Preserve queue on playback failure</div>
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">
                          Always keeps your selected track in the queue at its current position and offers same-track recovery instead of auto-skipping.
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                      Always Active
                    </span>
                  </div>

                  <div className="p-4 space-y-2">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="pb-timeout" className="font-medium">
                        Stream Retry Timeout
                      </label>
                      <span className="font-mono-tabular">{settings.streamFailureTimeoutSec ?? 12}s</span>
                    </div>
                    <input
                      id="pb-timeout"
                      type="range"
                      min={5}
                      max={30}
                      step={1}
                      value={settings.streamFailureTimeoutSec ?? 12}
                      onChange={(e) =>
                        void onSaveSettings({ streamFailureTimeoutSec: Number(e.target.value) })
                      }
                      className="styopify-slider w-full"
                    />
                  </div>
                </div>
              </section>

              {/* Transitions & Default Audio Quality */}
              <section
                data-setting-card="playback-transitions"
                className={`p-5 space-y-4 ${cardHighlightClass('playback-transitions')}`}
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold">Song Transition Mode</div>
                    <ToggleSwitch
                      id="pb-transport-fade"
                      size="sm"
                      checked={settings.transportFadeEnabled ?? true}
                      onChange={(v) => void onSaveSettings({ transportFadeEnabled: v })}
                      label="Play/Pause Fade"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {(
                      [
                        { id: 'crossmix', label: 'CrossMix' },
                        { id: 'auto-crossfade', label: 'Auto Crossfade' },
                        { id: 'manual-crossfade', label: 'Manual Crossfade' },
                        { id: 'gapless', label: 'Gapless' },
                        { id: 'off', label: 'Off' },
                      ] as Array<{ id: TransitionMode; label: string }>
                    ).map((opt) => {
                      const active = normalizedTransition === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => void onSaveSettings({ transitionMode: opt.id })}
                          className="py-2 px-2 text-xs font-semibold border transition-colors"
                          style={{
                            borderRadius: 'var(--styopify-radius-sm)',
                            borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                            backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                            color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <CrossfadeSettingPreview
                    transitionMode={settings.transitionMode || 'crossmix'}
                    crossfadeSec={settings.audioConfig.crossfadeSec}
                    accentColor={accentColor}
                  />
                </div>

                <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold">Default Audio Quality</div>
                    <div className="text-xs text-[var(--styopify-text-muted)]">
                      Preferred streaming and download bitrate.
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {([320, 246, 'original'] as const).map((opt) => {
                      const active = (settings.streamBitrateKbps ?? 320) === opt;
                      return (
                        <button
                          key={String(opt)}
                          type="button"
                          aria-pressed={active}
                          onClick={() => void onSaveSettings({ streamBitrateKbps: opt })}
                          className="px-3 py-1.5 text-xs font-semibold border transition-colors"
                          style={{
                            borderRadius: 'var(--styopify-radius-sm)',
                            borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                            backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                            color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                          }}
                        >
                          {opt === 'original' ? 'Original' : `${opt} kbps`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* 2. NOW PLAYING & 7-MODE VISUALIZER */}
          {activeTab === 'nowplaying' && (
            <div className="space-y-5">
              <section
                data-setting-card="player-style"
                className="p-5 space-y-4"
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <h2 className="font-display text-sm font-bold">Player Deck Style</h2>
                <PlayerStyleSettingPreview style={settings.playerStyle} accentColor={accentColor} />
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {STYOPIFY_PLAYER_STYLES.map((st) => {
                    const active = settings.playerStyle === st.id;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => void onSaveSettings({ playerStyle: st.id })}
                        className="py-2 px-2 text-xs font-semibold border transition-colors"
                        style={{
                          borderRadius: 'var(--styopify-radius-sm)',
                          borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                          backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                          color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                        }}
                      >
                        {st.label}
                      </button>
                    );
                  })}
                </div>
              </section>

              <section
                data-setting-card="visualizer"
                className="p-5 space-y-4"
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-sm font-bold">7-Mode Audio-Reactive Visualizer</h2>
                    <p className="text-xs text-[var(--styopify-text-muted)]">
                      Driven by real Web Audio FFT frequency and time-domain audio frames.
                    </p>
                  </div>
                  <ToggleSwitch
                    id="vis-enabled"
                    size="sm"
                    checked={settings.visualizerEnabled ?? true}
                    onChange={(v) => void onSaveSettings({ visualizerEnabled: v })}
                    ariaLabel="Enable audio visualizer"
                  />
                </div>

                <VisualizerSettingPreview
                  style={settings.visualizerStyle || 'bars'}
                  colorMode={settings.visualizerColorMode || 'artwork'}
                  barCount={settings.visualizerBarCount ?? 48}
                  sensitivity={settings.visualizerSensitivity ?? 1.0}
                  smoothness={settings.visualizerSmoothness ?? 0.78}
                  quality={settings.visualizerQuality || 'high'}
                  accentColor={accentColor}
                />

                <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                  {(
                    ['bars', 'waveform', 'circular', 'rings', 'ambient', 'radial', 'minimal'] as VisualizerStyle[]
                  ).map((mode) => {
                    const active = (settings.visualizerStyle || 'bars') === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => void onSaveSettings({ visualizerStyle: mode })}
                        className="py-1.5 text-[11px] font-semibold capitalize border transition-colors"
                        style={{
                          borderRadius: 'var(--styopify-radius-sm)',
                          borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                          backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                          color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                        }}
                      >
                        {mode}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Color Mode</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(['artwork', 'accent', 'spectrum', 'monochrome'] as VisualizerColorMode[]).map((cm) => {
                        const active = (settings.visualizerColorMode || 'artwork') === cm;
                        return (
                          <button
                            key={cm}
                            type="button"
                            onClick={() => void onSaveSettings({ visualizerColorMode: cm })}
                            className="py-1.5 text-[11px] font-semibold capitalize border"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                              backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                            }}
                          >
                            {cm}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Render Quality</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['low', 'medium', 'high'] as const).map((q) => {
                        const active = (settings.visualizerQuality || 'high') === q;
                        return (
                          <button
                            key={q}
                            type="button"
                            onClick={() => void onSaveSettings({ visualizerQuality: q })}
                            className="py-1.5 text-[11px] font-semibold capitalize border"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                              backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                            }}
                          >
                            {q}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="vis-bars">Band Count</label>
                      <span className="font-mono-tabular">{settings.visualizerBarCount ?? 48}</span>
                    </div>
                    <input
                      id="vis-bars"
                      type="range"
                      min={24}
                      max={96}
                      step={4}
                      value={settings.visualizerBarCount ?? 48}
                      onChange={(e) => void onSaveSettings({ visualizerBarCount: Number(e.target.value) })}
                      className="styopify-slider w-full"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="vis-sens">Sensitivity</label>
                      <span className="font-mono-tabular">
                        {(settings.visualizerSensitivity ?? 1.0).toFixed(2)}x
                      </span>
                    </div>
                    <input
                      id="vis-sens"
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={settings.visualizerSensitivity ?? 1.0}
                      onChange={(e) =>
                        void onSaveSettings({ visualizerSensitivity: Number(e.target.value) })
                      }
                      className="styopify-slider w-full"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="vis-smooth">Smoothness</label>
                      <span className="font-mono-tabular">
                        {Math.round((settings.visualizerSmoothness ?? 0.78) * 100)}%
                      </span>
                    </div>
                    <input
                      id="vis-smooth"
                      type="range"
                      min={0.4}
                      max={0.95}
                      step={0.05}
                      value={settings.visualizerSmoothness ?? 0.78}
                      onChange={(e) =>
                        void onSaveSettings({ visualizerSmoothness: Number(e.target.value) })
                      }
                      className="styopify-slider w-full"
                    />
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* 2b. PLAYER BAR SETTINGS */}
          {activeTab === 'playerbar' && (
            <div className="space-y-5">
              <section
                data-setting-card="player-bar-modules"
                className="p-5 space-y-4"
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <div>
                  <h2 className="font-display text-sm font-bold">Player Bar Modules</h2>
                  <p className="text-xs text-[var(--styopify-text-muted)]">
                    Modules can be hidden independently and the bar reflows to keep the transport centred.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                  {[
                    { key: 'playerBarShowArtwork', label: 'Album Artwork', description: 'Cover thumbnail beside the track info.', bool: false },
                    { key: 'playerBarShowLike', label: 'Like Button', description: 'Quick like/unlike next to the track info.', bool: false },
                    { key: 'playerBarShowShuffle', label: 'Shuffle', description: 'Shuffle toggle in the transport cluster.', bool: false },
                    { key: 'playerBarShowRepeat', label: 'Repeat', description: 'Repeat mode cycle in the transport cluster.', bool: false },
                    { key: 'playerBarShowQueue', label: 'Queue Button', description: 'Opens the playback queue.', bool: false },
                    { key: 'playerBarShowStudio', label: 'Studio Shortcuts', description: 'Lyrics Studio and Audio Lab quick actions.', bool: false },
                    { key: 'playerBarShowVisualizer', label: 'Spectrum Mini-Visualizer', description: 'Live FFT bars at the right of the bar.', bool: false },
                    { key: 'playerBarShowVolume', label: 'Volume Slider', description: 'Mute toggle plus master volume.', bool: false },
                    { key: 'playerBarShowTime', label: 'Elapsed / Total Time', description: 'Timestamps on both sides of the seek bar.', bool: false },
                    { key: 'playerBarShowQuality', label: 'Audio Quality Badge', description: 'Real codec/bitrate descriptor; hidden when unknown.', bool: false },
                    { key: 'playerBarCentered', label: 'Wide Centred Transport', description: 'Gives the transport cluster more room in the middle of the bar.', bool: true },
                    { key: 'playerBarAutoHide', label: 'Dim When Idle', description: 'Fades the bar until you hover or focus it.', bool: true },
                  ].map((m) => {
                    const current = (settings as unknown as Record<string, unknown>)[m.key];
                    const checked = m.bool ? Boolean(current) : current !== false;
                    return (
                      <ToggleSwitch
                        key={m.key}
                        size="sm"
                        checked={checked}
                        onChange={(val) => {
                          const patch = { [m.key]: val } as Partial<AppSettings>;
                          void onSaveSettings(patch);
                        }}
                        label={m.label}
                        description={m.description}
                      />
                    );
                  })}
                </div>
              </section>

              <section
                data-setting-card="player-bar-progress"
                className="p-5 space-y-4"
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Progress Style</div>
                    <div className="flex gap-1.5">
                      {(
                        [
                          { id: 'line', label: 'Line' },
                          { id: 'wave', label: 'Wave' },
                        ] as const
                      ).map((opt) => {
                        const active = (settings.playerBarProgressStyle || 'wave') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void onSaveSettings({ playerBarProgressStyle: opt.id })}
                            className="px-3 py-1.5 text-xs font-medium border styopify-transition"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'var(--styopify-border)',
                              backgroundColor: active ? accentColor : 'transparent',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text)',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Density</div>
                    <div className="flex gap-1.5">
                      {(
                        [
                          { id: 'compact', label: 'Compact' },
                          { id: 'comfortable', label: 'Comfortable' },
                          { id: 'spacious', label: 'Spacious' },
                        ] as const
                      ).map((opt) => {
                        const active = (settings.playerBarDensity || 'comfortable') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void onSaveSettings({ playerBarDensity: opt.id })}
                            className="px-3 py-1.5 text-xs font-medium border styopify-transition"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'var(--styopify-border)',
                              backgroundColor: active ? accentColor : 'transparent',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text)',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* 3. LYRICS ENGINE */}
          {activeTab === 'lyrics' && (
            <div className="space-y-5">
              <section
                data-setting-card="lyrics-providers"
                className="p-5 space-y-4"
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <h2 className="font-display text-sm font-bold">Lyrics Appearance &amp; Live Animation Preview</h2>
                <LyricsSettingPreview
                  style={settings.lyricsStyle || 'apple'}
                  align={settings.lyricsTextAlign || 'center'}
                  textSize={settings.lyricsTextSize || 'lg'}
                  showRomanization={Boolean(settings.lyricsShowRomanization)}
                  showTranslation={Boolean(settings.lyricsShowTranslation)}
                  accentColor={settings.lyricsAccentColor || accentColor}
                />

                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {(
                    ['apple', 'karaoke', 'glow', 'motion', 'slide', 'fade', 'legacy', 'boring', 'plain'] as LyricsAnimationStyle[]
                  ).map((st) => {
                    const active = settings.lyricsStyle === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => void onSaveSettings({ lyricsStyle: st })}
                        className="py-1.5 text-xs font-semibold capitalize border"
                        style={{
                          borderRadius: 'var(--styopify-radius-sm)',
                          borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                          backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                          color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                        }}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Text Alignment</div>
                    <div className="grid grid-cols-3 gap-1">
                      {(['left', 'center', 'right'] as LyricsTextAlign[]).map((al) => {
                        const active = (settings.lyricsTextAlign || 'center') === al;
                        return (
                          <button
                            key={al}
                            type="button"
                            onClick={() => void onSaveSettings({ lyricsTextAlign: al })}
                            className="py-1.5 text-[11px] font-semibold capitalize border"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                              backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                            }}
                          >
                            {al}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Text Size</div>
                    <div className="grid grid-cols-4 gap-1">
                      {(['sm', 'md', 'lg', 'xl'] as const).map((sz) => {
                        const active = settings.lyricsTextSize === sz;
                        return (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => void onSaveSettings({ lyricsTextSize: sz })}
                            className="py-1.5 text-[11px] font-semibold uppercase border"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                              backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                            }}
                          >
                            {sz}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="lyrics-trans-lang" className="text-xs text-[var(--styopify-text-muted)]">
                      Translation Language
                    </label>
                    <select
                      id="lyrics-trans-lang"
                      value={settings.lyricsTranslationLang || 'en'}
                      onChange={(e) => void onSaveSettings({ lyricsTranslationLang: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                    >
                      <option value="en">English</option>
                      <option value="es">Spanish</option>
                      <option value="fr">French</option>
                      <option value="de">German</option>
                      <option value="hi">Hindi</option>
                      <option value="ja">Japanese</option>
                      <option value="ko">Korean</option>
                      <option value="pt">Portuguese</option>
                      <option value="ar">Arabic</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-white/10">
                  <ToggleSwitch
                    id="lyr-word-sync"
                    size="sm"
                    checked={settings.lyricsPreferWordSync ?? true}
                    onChange={(v) => void onSaveSettings({ lyricsPreferWordSync: v })}
                    label="Prefer Word & Syllable Sync"
                  />
                  <ToggleSwitch
                    id="lyr-translation"
                    size="sm"
                    checked={Boolean(settings.lyricsShowTranslation)}
                    onChange={(v) => void onSaveSettings({ lyricsShowTranslation: v })}
                    label="Show Live Translations"
                  />
                  <ToggleSwitch
                    id="lyr-roman"
                    size="sm"
                    checked={Boolean(settings.lyricsShowRomanization)}
                    onChange={(v) => void onSaveSettings({ lyricsShowRomanization: v })}
                    label="Offline Romanization"
                  />
                  <ToggleSwitch
                    id="lyr-rtl"
                    size="sm"
                    checked={settings.rtlLyricsAuto}
                    onChange={(v) => void onSaveSettings({ rtlLyricsAuto: v })}
                    label="Automatic RTL Detection"
                  />
                </div>
              </section>

              <section className="p-5 space-y-4" style={{ borderRadius: 'var(--styopify-radius)' }}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-sm font-bold">Lyrics Providers &amp; Priority</h2>
                    <p className="text-xs text-[var(--styopify-text-muted)]">
                      Track identity wins over timing; priority order breaks close ties.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleClearLyricsCache()}
                    className="px-3 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:text-red-400 flex items-center gap-1.5"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  >
                    <Trash2 size={12} /> Clear Cache
                  </button>
                </div>

                {lyricsCacheMsg && <div className="text-xs text-emerald-400">{lyricsCacheMsg}</div>}

                <div className="space-y-1.5">
                  {providerOrder.map((name, idx) => (
                    <div
                      key={name}
                      className="px-3 py-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center justify-between gap-3"
                      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="font-mono-tabular text-[11px] text-[var(--styopify-text-muted)] w-5">
                          {idx + 1}
                        </span>
                        <span className="text-xs font-medium truncate">{name}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveLyricsProvider(idx, -1)}
                          aria-label={`Move ${name} up`}
                          className="p-1 text-[var(--styopify-text-muted)] hover:text-white disabled:opacity-25"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === providerOrder.length - 1}
                          onClick={() => moveLyricsProvider(idx, 1)}
                          aria-label={`Move ${name} down`}
                          className="p-1 text-[var(--styopify-text-muted)] hover:text-white disabled:opacity-25"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <ToggleSwitch
                          id={`lyr-prov-${name}`}
                          size="sm"
                          checked={enabledProviders[name] !== false}
                          onChange={(v) => toggleLyricsProvider(name, v)}
                          ariaLabel={`Enable ${name} lyrics provider`}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* 4. APPEARANCE */}
          {activeTab === 'appearance' && (
            <div className="space-y-5">
              <section
                data-setting-card="blur"
                className="p-5 space-y-4"
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <h2 className="font-display text-sm font-bold">Liquid Glass Blur &amp; Surface Opacity</h2>
                <BlurSettingPreview
                  blurEnabled={settings.blurEnabled && !settings.performanceMode}
                  blurIntensity={settings.blurIntensity}
                  surfaceOpacity={settings.surfaceOpacity ?? 0.92}
                  cornerRadius={settings.cornerRadius}
                  accentColor={accentColor}
                />
                <ToggleSwitch
                  id="app-blur-toggle"
                  size="sm"
                  checked={settings.blurEnabled}
                  onChange={(v) => void onSaveSettings({ blurEnabled: v })}
                  label="Enable Frosted Backdrop Blur"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="app-blur-px">Blur Strength</label>
                      <span className="font-mono-tabular">{settings.blurIntensity}px</span>
                    </div>
                    <input
                      id="app-blur-px"
                      type="range"
                      min={0}
                      max={32}
                      step={2}
                      value={settings.blurIntensity}
                      onChange={(e) => void onSaveSettings({ blurIntensity: Number(e.target.value) })}
                      className="styopify-slider w-full"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="app-opacity">Surface Opacity</label>
                      <span className="font-mono-tabular">
                        {Math.round((settings.surfaceOpacity ?? 0.92) * 100)}%
                      </span>
                    </div>
                    <input
                      id="app-opacity"
                      type="range"
                      min={0.65}
                      max={1}
                      step={0.02}
                      value={settings.surfaceOpacity ?? 0.92}
                      onChange={(e) => void onSaveSettings({ surfaceOpacity: Number(e.target.value) })}
                      className="styopify-slider w-full"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="app-radius">Corner Radius</label>
                      <span className="font-mono-tabular">{settings.cornerRadius}px</span>
                    </div>
                    <input
                      id="app-radius"
                      type="range"
                      min={4}
                      max={24}
                      step={2}
                      value={settings.cornerRadius}
                      onChange={(e) => void onSaveSettings({ cornerRadius: Number(e.target.value) })}
                      className="styopify-slider w-full"
                    />
                  </div>
                </div>
              </section>

              <section
                data-setting-card="theme"
                className="p-5 space-y-4"
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <h2 className="font-display text-sm font-bold">Typography, Home &amp; Playlist Styles</h2>
                <TypographySettingPreview fontFamily={settings.fontFamily} />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'bricolage', label: 'Bricolage + Jakarta' },
                      { id: 'jakarta', label: 'Jakarta Clean' },
                      { id: 'outfit', label: 'Outfit Display' },
                      { id: 'system', label: 'System Native' },
                    ] as Array<{ id: FontFamilyOption; label: string }>
                  ).map((f) => {
                    const active = settings.fontFamily === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => void onSaveSettings({ fontFamily: f.id })}
                        className="py-2 text-xs font-semibold border"
                        style={{
                          borderRadius: 'var(--styopify-radius-sm)',
                          borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                          backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                          color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                        }}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/10">
                  <div className="space-y-1.5">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Home Layout</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'editorial', label: 'Editorial' },
                          { id: 'listen-now', label: 'Listen Now' },
                          { id: 'hop-in', label: 'Hop In' },
                        ] as Array<{ id: HomeStyle; label: string }>
                      ).map((h) => {
                        const active = settings.homeStyle === h.id;
                        return (
                          <button
                            key={h.id}
                            type="button"
                            onClick={() => void onSaveSettings({ homeStyle: h.id })}
                            className="py-1.5 text-xs font-semibold border"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                              backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                            }}
                          >
                            {h.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Playlist Style</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'flow', label: 'Flow' },
                          { id: 'classic', label: 'Classic' },
                          { id: 'minimal', label: 'Minimal' },
                        ] as Array<{ id: PlaylistStyle; label: string }>
                      ).map((p) => {
                        const active = settings.playlistStyle === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => void onSaveSettings({ playlistStyle: p.id })}
                            className="py-1.5 text-xs font-semibold border"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                              backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                            }}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* 5. SEARCH & MATCHING */}
          {activeTab === 'search' && (
            <section
              data-setting-card="original-matching"
              className="p-5 space-y-4"
              style={{ borderRadius: 'var(--styopify-radius)' }}
            >
              <h2 className="font-display text-sm font-bold">Original Recording Matching &amp; Music Search</h2>
              <ToggleSwitch
                id="match-prefer-studio"
                checked={settings.preferOriginalStudio ?? true}
                onChange={(v) => void onSaveSettings({ preferOriginalStudio: v })}
                label="Prefer Original Studio Version"
                description="Ranks official studio recordings above remixes, live concerts, covers, slowed, and karaoke uploads."
              />
              <div className="pt-3 border-t border-white/10">
                <ToggleSwitch
                  id="match-show-alternates"
                  checked={Boolean(settings.showAlternateVersions)}
                  onChange={(v) => void onSaveSettings({ showAlternateVersions: v })}
                  label="Reveal Alternate Versions & Remixes in Search"
                  description="Shows live takes, remixes, covers, and acoustic versions alongside studio tracks."
                />
              </div>
            </section>
          )}

          {/* 6. DESKTOP & FLOATING LYRICS BUBBLE */}
          {activeTab === 'desktop' && (
            <div className="space-y-5">
              <section
                data-setting-card="floating-lyrics"
                className="p-5 space-y-4"
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-sm font-bold">Floating Lyrics Bubble</h2>
                    <p className="text-xs text-[var(--styopify-text-muted)]">
                      Always-on-top speech-bubble lyrics overlay with circular album avatar, WCAG contrast ink, hover-only playback controls, and automatic display on minimize/close.
                    </p>
                  </div>
                  <ToggleSwitch
                    id="fl-enable"
                    size="sm"
                    checked={settings.floatingLyricsEnabled}
                    onChange={(v) => void onSaveSettings({ floatingLyricsEnabled: v })}
                    ariaLabel="Enable Floating Lyrics"
                  />
                </div>

                <FloatingBubblePreview
                  opacity={settings.floatingLyricsOpacity ?? 0.9}
                  radius={settings.floatingLyricsRadius ?? 22}
                  scale={settings.floatingLyricsScale || 'compact'}
                  accentColor={accentColor}
                  clickThrough={Boolean(settings.floatingLyricsClickThrough)}
                  shape={settings.floatingLyricsShape || 'circle'}
                  dockSide={settings.floatingLyricsDockSide || 'right'}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="fl-opacity">Bubble Opacity</label>
                      <span className="font-mono-tabular">
                        {Math.round((settings.floatingLyricsOpacity ?? 0.9) * 100)}%
                      </span>
                    </div>
                    <input
                      id="fl-opacity"
                      type="range"
                      min={0.55}
                      max={1}
                      step={0.05}
                      value={settings.floatingLyricsOpacity ?? 0.9}
                      onChange={(e) =>
                        void onSaveSettings({ floatingLyricsOpacity: Number(e.target.value) })
                      }
                      className="styopify-slider w-full"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <label htmlFor="fl-radius">Bubble Corner Radius</label>
                      <span className="font-mono-tabular">{settings.floatingLyricsRadius ?? 22}px</span>
                    </div>
                    <input
                      id="fl-radius"
                      type="range"
                      min={14}
                      max={30}
                      step={2}
                      value={settings.floatingLyricsRadius ?? 22}
                      onChange={(e) =>
                        void onSaveSettings({ floatingLyricsRadius: Number(e.target.value) })
                      }
                      className="styopify-slider w-full"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Bubble Scale</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['compact', 'normal', 'large', 'wide'] as const).map((sc) => {
                        const active = (settings.floatingLyricsScale || 'compact') === sc;
                        return (
                          <button
                            key={sc}
                            type="button"
                            onClick={() => void onSaveSettings({ floatingLyricsScale: sc })}
                            className="py-1.5 text-xs font-semibold capitalize border"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                              backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                            }}
                          >
                            {sc}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Cover Shape</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['circle', 'rounded'] as const).map((sh) => {
                        const active = (settings.floatingLyricsShape || 'circle') === sh;
                        return (
                          <button
                            key={sh}
                            type="button"
                            onClick={() => void onSaveSettings({ floatingLyricsShape: sh })}
                            className="py-1.5 text-xs font-semibold capitalize border"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                              backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                            }}
                          >
                            {sh}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-xs text-[var(--styopify-text-muted)]">Dock Side</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['left', 'right'] as const).map((side) => {
                        const active = (settings.floatingLyricsDockSide || 'right') === side;
                        return (
                          <button
                            key={side}
                            type="button"
                            onClick={() => void onSaveSettings({ floatingLyricsDockSide: side })}
                            className="py-1.5 text-xs font-semibold capitalize border"
                            style={{
                              borderRadius: 'var(--styopify-radius-sm)',
                              borderColor: active ? accentColor : 'rgba(255,255,255,0.12)',
                              backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                              color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                            }}
                          >
                            {side}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-white/10">
                  <ToggleSwitch
                    id="fl-auto-show"
                    size="sm"
                    checked={settings.floatingLyricsAutoShow ?? true}
                    onChange={(v) => void onSaveSettings({ floatingLyricsAutoShow: v })}
                    label="Auto-Show on Minimize/Close"
                  />
                  <ToggleSwitch
                    id="fl-hide-paused"
                    size="sm"
                    checked={Boolean(settings.floatingLyricsHideWhenPaused)}
                    onChange={(v) => void onSaveSettings({ floatingLyricsHideWhenPaused: v })}
                    label="Hide When Paused"
                  />
                  <ToggleSwitch
                    id="fl-click-through"
                    size="sm"
                    checked={Boolean(settings.floatingLyricsClickThrough)}
                    onChange={(v) => void onSaveSettings({ floatingLyricsClickThrough: v })}
                    label="Click-Through Mode"
                  />
                </div>

                <div className="p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-xl text-[11px] text-[var(--styopify-text-muted)] leading-relaxed">
                  <span className="font-semibold text-white">Desktop Overlay Compatibility:</span> Native always-on-top floating windows over other apps work directly on Windows 10/11 and Linux X11. On strict Linux Wayland compositors (e.g., GNOME Mutter), global window positioning and always-on-top pinning may be restricted by the compositor unless XWayland or a KWin/Hyprland window rule is enabled.
                </div>
              </section>

              <section
                data-setting-card="desktop-integration"
                className="p-5 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] space-y-3"
                style={{ borderRadius: 'var(--styopify-radius)' }}
              >
                <h2 className="font-display text-sm font-bold">Desktop Media &amp; Keyboard Shortcuts</h2>
                <ToggleSwitch
                  id="set-desktop-notifs"
                  checked={settings.desktopNotifications}
                  onChange={(val) => void onSaveSettings({ desktopNotifications: val })}
                  label="OS Media Session Controls (SMTC / MPRIS)"
                  description="Exposes track artwork and hardware media keys to Windows SMTC and Linux MPRIS."
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-2">
                  {[
                    ['Space', 'Play / Pause active track'],
                    ['Ctrl / Cmd + K', 'Open Music Search'],
                    ['Ctrl + Shift + L', 'Toggle Native Floating Lyrics Window'],
                    ['F', 'Toggle In-App Floating Lyrics Bubble'],
                    ['Arrow Left / Right', 'Seek backward / forward 5 seconds'],
                    ['N / P', 'Next / Previous track'],
                  ].map(([key, desc]) => (
                    <div
                      key={key}
                      className="flex items-center justify-between px-3 py-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                    >
                      <span className="text-[var(--styopify-text-muted)]">{desc}</span>
                      <kbd className="font-mono-tabular font-semibold">{key}</kbd>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* 7. DISCORD RICH PRESENCE STUDIO */}
          {activeTab === 'discord' && (
            <div data-setting-card="discord-rpc">
              <DiscordPresenceStudio
                enabled={settings.discordPresenceEnabled}
                config={settings.discordConfig || DEFAULT_DISCORD_CONFIG}
                customPresets={settings.discordCustomPresets || []}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                currentTime={currentTime}
                duration={duration}
                accentColor={accentColor}
                onToggleEnabled={(enabled) => onSaveSettings({ discordPresenceEnabled: enabled })}
                onUpdateConfig={(discordConfig) => onSaveSettings({ discordConfig })}
                onSaveCustomPresets={(discordCustomPresets) =>
                  onSaveSettings({ discordCustomPresets })
                }
              />
            </div>
          )}

          {/* 8. GENERAL */}
          {activeTab === 'general' && (
            <section className="p-5 space-y-4" style={{ borderRadius: 'var(--styopify-radius)' }}>
              <h2 className="font-display text-sm font-bold">General Behavior</h2>
              <ToggleSwitch
                id="set-resume-startup"
                checked={settings.resumeOnStartup}
                onChange={(val) => void onSaveSettings({ resumeOnStartup: val })}
                label="Resume previous playback session on startup"
                description="Restores your last active track, exact saved position, queue, volume, shuffle bag, and repeat mode."
              />
              <div className="pt-3 border-t border-white/10">
                <ToggleSwitch
                  id="set-perf-mode"
                  checked={settings.performanceMode}
                  onChange={(val) => void onSaveSettings({ performanceMode: val })}
                  label="Performance Mode"
                  description="Reduces blur, decorative animations, and visualizer CPU load on modest hardware."
                />
              </div>
            </section>
          )}

          {/* 9. PRIVACY */}
          {activeTab === 'privacy' && (
            <section
              data-setting-card="privacy"
              className="p-5 space-y-4"
              style={{ borderRadius: 'var(--styopify-radius)' }}
            >
              <h2 className="font-display text-sm font-bold">Privacy Controls</h2>
              <ToggleSwitch
                id="set-online-catalog"
                checked={settings.onlineProvidersEnabled}
                onChange={(val) => void onSaveSettings({ onlineProvidersEnabled: val })}
                label="Online Music Discovery, Search & Synced Lyrics"
                description="Disable to keep Styopify 100% offline with zero external network requests."
              />
              <div className="pt-3 border-t border-white/10">
                <ToggleSwitch
                  id="set-pause-history"
                  checked={settings.pauseHistoryRecording}
                  onChange={(val) => void onSaveSettings({ pauseHistoryRecording: val })}
                  label="Pause Local Listening History Recording"
                  description="Temporarily stops saving play counts and listening history."
                />
              </div>
              <p className="text-xs text-[var(--styopify-text-muted)] pt-2 border-t border-white/10">
                Zero telemetry, zero advertisements, zero analytics SDKs, and zero mandatory accounts.
              </p>
            </section>
          )}

          {/* 10. BACKUP & RESTORE */}
          {activeTab === 'backup' && (
            <section
              data-setting-card="backup"
              className="p-5 space-y-4"
              style={{ borderRadius: 'var(--styopify-radius)' }}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="font-display text-sm font-bold">Secret-Free Backup &amp; Merge-Safe Restore</h2>
                  <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
                    Exports settings, playlists, Audio Lab presets, and track metadata while stripping cookies and tokens. Restoring merges safely without deleting local files.
                  </p>
                </div>
                <ShieldCheck size={18} style={{ color: accentColor }} className="shrink-0" />
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleDownloadBackup()}
                  className="px-4 py-2 text-xs font-semibold flex items-center gap-1.5"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    backgroundColor: accentColor,
                    color: 'var(--styopify-accent-ink)',
                  }}
                >
                  <Download size={14} /> Export Secret-Free Backup (.json)
                </button>

                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleLoadBackupFile(file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => restoreInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  <Upload size={14} /> Inspect Backup to Restore
                </button>
              </div>

              {backupMsg && <div className="text-xs text-[var(--styopify-text-muted)]">{backupMsg}</div>}

              {backupPreview && (
                <div
                  className="p-4 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-3"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  <div className="text-xs font-semibold">
                    Backup Preview · Exported {new Date(backupPreview.exportedAt).toLocaleString()}
                  </div>
                  <div className="text-xs font-mono-tabular text-[var(--styopify-text-muted)]">
                    Secrets stripped: {String(backupPreview.secretsStripped)} · {backupPreview.counts.playlists}{' '}
                    playlists · {backupPreview.counts.audioPresets} presets · {backupPreview.counts.tracks} tracks
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleApplyRestore('merge')}
                      className="px-3.5 py-1.5 text-xs font-semibold"
                      style={{
                        borderRadius: 'var(--styopify-radius-sm)',
                        backgroundColor: accentColor,
                        color: 'var(--styopify-accent-ink)',
                      }}
                    >
                      Merge Into Library
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleApplyRestore('settings-only')}
                      className="px-3.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)]"
                      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                    >
                      Restore Settings Only
                    </button>
                    <button
                      type="button"
                      onClick={() => setBackupPreview(null)}
                      className="px-3.5 py-1.5 text-xs text-[var(--styopify-text-muted)]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* 11. ABOUT & OPEN-SOURCE NOTICES */}
          {activeTab === 'about' && (
            <section
              data-setting-card="about"
              className="p-6 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] space-y-6 text-xs leading-relaxed"
              style={{ borderRadius: 'var(--styopify-radius)' }}
            >
              {/* Project Identity */}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-4 min-w-0">
                  <StyopifyLogo size={52} className="shrink-0" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h2 className="font-display text-lg font-bold text-[var(--styopify-text)]">Styopify</h2>
                      <span className="font-mono-tabular text-[11px] px-2 py-0.5 rounded bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)]">
                        v{updaterState?.currentVersion || platformInfo?.version || '1.2.1'}
                      </span>
                      {updaterState && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)]">
                          {describePackageFormatLabel(updaterState.packageFormat)}
                        </span>
                      )}
                    </div>
                    <p className="text-[var(--styopify-text-muted)] mt-1 max-w-xl">
                      Local-first desktop music player with lossless library indexing, Smart Shuffle, Auto Radio, word-synced &amp; floating lyrics, Audio Lab DSP, and Discord Rich Presence.
                    </p>
                  </div>
                </div>
                <a
                  href="https://github.com/StylixXD/Styopify-Desktop"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold border border-[var(--styopify-border)] bg-[var(--styopify-surface-elevated)] hover:border-[var(--styopify-accent)] transition-colors shrink-0"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  Official Repository <ExternalLink size={12} />
                </a>
              </div>

              {/* Software Updates & Release Channel */}
              <div
                className="p-4 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-3"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-[var(--styopify-text)]">Software Updates</div>
                    <div className="text-[11px] text-[var(--styopify-text-muted)] mt-0.5">
                      {updaterState?.statusMessage ||
                        'Checks GitHub Releases (StylixXD/Styopify-Desktop). Updates never install without your confirmation.'}
                    </div>
                    {updaterState?.lastCheckedAt && (
                      <div className="text-[10px] text-[var(--styopify-text-muted)] mt-0.5">
                        Last checked: {new Date(updaterState.lastCheckedAt).toLocaleString()}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={updaterState?.phase === 'checking' || updaterState?.phase === 'downloading'}
                      onClick={() => void onCheckForUpdates?.()}
                      className="px-3 py-1.5 text-xs font-semibold border border-[var(--styopify-border)] bg-[var(--styopify-surface)] hover:border-[var(--styopify-accent)] disabled:opacity-50"
                      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                    >
                      {updaterState?.phase === 'checking' ? 'Checking...' : 'Check for Updates'}
                    </button>
                    {updaterState?.phase === 'available' && (
                      <button
                        type="button"
                        onClick={() => void onDownloadUpdate?.()}
                        className="px-3 py-1.5 text-xs font-semibold"
                        style={{
                          borderRadius: 'var(--styopify-radius-sm)',
                          backgroundColor: accentColor,
                          color: 'var(--styopify-accent-ink)',
                        }}
                      >
                        Update Now (v{updaterState.availableVersion})
                      </button>
                    )}
                    {updaterState?.phase === 'downloaded' && (
                      <button
                        type="button"
                        onClick={() => void onInstallUpdate?.()}
                        className="px-3 py-1.5 text-xs font-semibold"
                        style={{
                          borderRadius: 'var(--styopify-radius-sm)',
                          backgroundColor: accentColor,
                          color: 'var(--styopify-accent-ink)',
                        }}
                      >
                        Restart &amp; Install
                      </button>
                    )}
                    {updaterState?.phase === 'manual-available' && (
                      <button
                        type="button"
                        onClick={() => void onOpenReleasesPage?.(updaterState.releaseUrl)}
                        className="px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1"
                        style={{
                          borderRadius: 'var(--styopify-radius-sm)',
                          backgroundColor: accentColor,
                          color: 'var(--styopify-accent-ink)',
                        }}
                      >
                        Open Releases Page <ExternalLink size={11} />
                      </button>
                    )}
                    {updaterState?.releaseNotes && (
                      <button
                        type="button"
                        onClick={() => onOpenReleaseNotes?.()}
                        className="px-2.5 py-1.5 text-xs border border-[var(--styopify-border)] bg-[var(--styopify-surface)]"
                        style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                      >
                        Release Notes
                      </button>
                    )}
                  </div>
                </div>

                {updaterState?.phase === 'downloading' && (
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-200"
                        style={{
                          width: `${Math.max(0, Math.min(100, updaterState.downloadProgress))}%`,
                          backgroundColor: accentColor,
                        }}
                      />
                    </div>
                  </div>
                )}

                {updaterState?.errorMessage && (
                  <div className="text-[11px] text-amber-300">{updaterState.errorMessage}</div>
                )}

                <div className="pt-2 border-t border-[var(--styopify-border)]">
                  <ToggleSwitch
                    id="auto-check-updates-toggle"
                    size="sm"
                    checked={settings.autoCheckUpdates !== false}
                    onChange={(v) => void onSaveSettings({ autoCheckUpdates: v })}
                    label="Check for updates on launch"
                    description="Downloads never start automatically. Package formats outside Windows Installer and Linux AppImage link directly to GitHub Releases."
                  />
                </div>
              </div>

              {/* Developer Social Profiles (Vector SVG Brand Icons) */}
              <div className="pt-4 border-t border-[var(--styopify-border)] space-y-3">
                <h3 className="font-display text-xs font-bold uppercase tracking-wider text-[var(--styopify-text-muted)]">
                  Developer Social Profiles
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {/* GitHub */}
                  <a
                    href="https://github.com/StylixXD/styopify-desktop"
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open Styopify GitHub repository StylixXD/styopify-desktop"
                    className="flex items-center justify-between gap-3 p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:border-[var(--styopify-accent)] transition-colors"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-[var(--styopify-surface)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0 text-[var(--styopify-text)]">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                          <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">GitHub</div>
                        <div className="font-semibold text-[var(--styopify-text)] truncate">StylixXD / styopify-desktop</div>
                      </div>
                    </div>
                    <ExternalLink size={13} className="text-[var(--styopify-text-muted)] shrink-0" />
                  </a>

                  {/* Telegram */}
                  <a
                    href="https://t.me/Stylixxd"
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open Telegram profile @Stylixxd"
                    className="flex items-center justify-between gap-3 p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:border-[var(--styopify-accent)] transition-colors"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-[var(--styopify-surface)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0 text-[#26A5E4]">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                          <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">Telegram</div>
                        <div className="font-semibold text-[var(--styopify-text)] truncate">@Stylixxd</div>
                      </div>
                    </div>
                    <ExternalLink size={13} className="text-[var(--styopify-text-muted)] shrink-0" />
                  </a>

                  {/* Discord (Handle + Copy Action only — no fabricated user ID or URL) */}
                  <div
                    className="flex items-center justify-between gap-3 p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-[var(--styopify-surface)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0 text-[#5865F2]">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                          <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">Discord</div>
                        <div className="font-semibold text-[var(--styopify-text)] font-mono-tabular truncate">itzboyashu</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyDiscordHandle()}
                      aria-label="Copy Discord handle itzboyashu"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:border-[var(--styopify-accent)] transition-colors shrink-0"
                      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                    >
                      {discordCopied ? (
                        <>
                          <Check size={12} className="text-emerald-400" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy size={12} /> Copy
                        </>
                      )}
                    </button>
                  </div>

                  {/* Instagram */}
                  <a
                    href="https://www.instagram.com/heyy.ashu_here/"
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open Instagram profile @heyy.ashu_here"
                    className="flex items-center justify-between gap-3 p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:border-[var(--styopify-accent)] transition-colors"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-[var(--styopify-surface)] border border-[var(--styopify-border)] flex items-center justify-center shrink-0 text-[#E4405F]">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
                          <path d="M12 0C8.74 0 8.333.015 7.053.072 5.775.132 4.905.333 4.14.63c-.789.306-1.459.717-2.126 1.384S.935 3.35.63 4.14C.333 4.905.131 5.775.072 7.053.012 8.333 0 8.74 0 12s.015 3.667.072 4.947c.06 1.277.261 2.148.558 2.913.306.788.717 1.459 1.384 2.126.667.666 1.336 1.079 2.126 1.384.766.296 1.636.499 2.913.558C8.333 23.988 8.74 24 12 24s3.667-.015 4.947-.072c1.277-.06 2.148-.262 2.913-.558.788-.306 1.459-.718 2.126-1.384.666-.667 1.079-1.335 1.384-2.126.296-.765.499-1.636.558-2.913.06-1.28.072-1.687.072-4.947s-.015-3.667-.072-4.947c-.06-1.277-.262-2.149-.558-2.913-.306-.789-.718-1.459-1.384-2.126C21.319 1.347 20.651.935 19.86.63c-.765-.297-1.636-.499-2.913-.558C15.667.012 15.26 0 12 0zm0 2.16c3.203 0 3.585.016 4.85.071 1.17.055 1.805.249 2.227.415.562.217.96.477 1.382.896.419.42.679.819.896 1.381.164.422.36 1.057.413 2.227.057 1.266.07 1.646.07 4.85s-.015 3.585-.074 4.85c-.061 1.17-.256 1.805-.421 2.227-.224.562-.479.96-.899 1.382-.419.419-.824.679-1.38.896-.42.164-1.065.36-2.235.413-1.274.057-1.649.07-4.859.07-3.211 0-3.586-.015-4.859-.074-1.171-.061-1.816-.256-2.236-.421-.569-.224-.96-.479-1.379-.899-.421-.419-.69-.824-.9-1.38-.165-.42-.359-1.065-.42-2.235-.045-1.26-.061-1.649-.061-4.844 0-3.196.016-3.586.061-4.861.061-1.17.255-1.814.42-2.234.21-.57.479-.96.9-1.381.419-.419.81-.689 1.379-.898.42-.166 1.051-.361 2.221-.421 1.275-.045 1.65-.06 4.859-.06l.045.03zm0 3.678c-3.405 0-6.162 2.76-6.162 6.162 0 3.405 2.76 6.162 6.162 6.162 3.405 0 6.162-2.76 6.162-6.162 0-3.405-2.76-6.162-6.162-6.162zM12 16c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm7.846-10.405c0 .795-.646 1.44-1.44 1.44-.795 0-1.44-.646-1.44-1.44 0-.794.646-1.439 1.44-1.439.793-.001 1.44.645 1.44 1.439z" />
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <div className="text-[11px] text-[var(--styopify-text-muted)]">Instagram</div>
                        <div className="font-semibold text-[var(--styopify-text)] truncate">@heyy.ashu_here</div>
                      </div>
                    </div>
                    <ExternalLink size={13} className="text-[var(--styopify-text-muted)] shrink-0" />
                  </a>
                </div>
              </div>

              {/* Runtime & Legal / Open-Source Notices */}
              <div className="pt-4 border-t border-[var(--styopify-border)] grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="font-semibold text-[var(--styopify-text)] flex items-center gap-1.5">
                    <HardDrive size={13} /> Runtime &amp; Storage
                  </div>
                  <div className="font-mono-tabular text-[var(--styopify-text-muted)] break-all">
                    Platform: {platformInfo?.os}/{platformInfo?.arch} · Database: {platformInfo?.sqliteEngine} ·
                    Data Directory: {platformInfo?.dataDir || './data'}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-[var(--styopify-text)]">License</div>
                  <p className="text-[var(--styopify-text-muted)]">
                    Distributed under the GNU General Public License v3.0 (GPL-3.0). Always free and open source.
                  </p>
                  <a
                    href="https://www.gnu.org/licenses/gpl-3.0.html"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[var(--styopify-text)] hover:underline"
                  >
                    GNU GPL-3.0 License Text <ExternalLink size={11} />
                  </a>
                </div>
              </div>

              <details className="pt-3 border-t border-[var(--styopify-border)]">
                <summary className="cursor-pointer font-semibold text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] select-none">
                  Open-Source Notices &amp; Third-Party Acknowledgements
                </summary>
                <div className="mt-2.5 p-3.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-[11px] text-[var(--styopify-text-muted)] space-y-2" style={{ borderRadius: 'var(--styopify-radius-sm)' }}>
                  <p>
                    Styopify is free software licensed under the GNU General Public License v3.0 (see <code className="font-mono-tabular">LICENSE</code> and <code className="font-mono-tabular">NOTICE</code> in the source distribution).
                  </p>
                  <p>
                    Built with Electron, React, TypeScript, Express, Tailwind CSS, Lucide Icons, and music-metadata. Upstream GPL-3.0 attribution and third-party licence notices are preserved in <code className="font-mono-tabular">THIRD_PARTY_NOTICES.md</code> and <code className="font-mono-tabular">LICENSE</code>.
                  </p>
                </div>
              </details>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
