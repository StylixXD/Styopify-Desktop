import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Dices,
  Download,
  FolderPlus,
  Heart,
  ListPlus,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { api } from '../api/client';
import { formatDuration } from '../core/queueLogic';
import type {
  DiscoverSection,
  HomeStyle,
  ListeningStats,
  NavPage,
  OnlineTrackItem,
  Playlist,
  Track,
} from '../core/types';
import { TrackArtwork } from '../components/TrackArtwork';

interface HomePageProps {
  tracks: Track[];
  playlists: Playlist[];
  stats: ListeningStats;
  currentTrack: Track | null;
  isPlaying: boolean;
  accentColor: string;
  homeStyle: HomeStyle;
  onlineProvidersEnabled: boolean;
  onChangeHomeStyle: (next: HomeStyle) => Promise<void>;
  onEnableOnlineProviders: () => Promise<void>;
  onPlayTrack: (trackId: string, queueIds?: string[]) => void;
  onPlayOnlineItem: (item: OnlineTrackItem) => Promise<void>;
  onEnqueueDownload: (item: OnlineTrackItem, bitrate: 320 | 246) => Promise<void>;
  onAddToQueue: (trackId: string) => void;
  onToggleLike: (track: Track) => void;
  onNavigate: (page: NavPage) => void;
  onOpenNowPlaying: () => void;
}

export function HomePage({
  tracks,
  playlists,
  stats,
  currentTrack,
  isPlaying,
  accentColor,
  homeStyle,
  onlineProvidersEnabled,
  onChangeHomeStyle,
  onEnableOnlineProviders,
  onPlayTrack,
  onPlayOnlineItem,
  onEnqueueDownload,
  onAddToQueue,
  onToggleLike,
  onNavigate,
  onOpenNowPlaying,
}: HomePageProps) {
  const [discoverTab, setDiscoverTab] = useState<'home' | 'explore' | 'charts'>('home');
  const [discoverSections, setDiscoverSections] = useState<DiscoverSection[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoverFetchedAt, setDiscoverFetchedAt] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [queueingId, setQueueingId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [rollingRandom, setRollingRandom] = useState(false);

  const loadDiscoverFeed = useCallback(
    async (tab: 'home' | 'explore' | 'charts') => {
      if (!onlineProvidersEnabled) {
        setDiscoverSections([]);
        setDiscoverError(null);
        setDiscoverFetchedAt(null);
        return;
      }
      setDiscoverLoading(true);
      setDiscoverError(null);
      try {
        const res = await api.getDiscoverFeed(tab);
        setDiscoverSections(res.sections || []);
        setDiscoverFetchedAt(res.fetchedAt);
        if (res.errors && res.errors.length > 0 && res.sections.length === 0) {
          setDiscoverError('Unable to reach live music catalog right now. Try refreshing.');
        }
      } catch {
        setDiscoverError('Unable to reach live music catalog right now. Try refreshing.');
      } finally {
        setDiscoverLoading(false);
      }
    },
    [onlineProvidersEnabled]
  );

  useEffect(() => {
    void loadDiscoverFeed(discoverTab);
  }, [discoverTab, loadDiscoverFeed]);

  const featured = currentTrack || tracks[0] || null;
  const recentTracks = useMemo(
    () =>
      [...tracks]
        .sort((a, b) => (b.lastPlayedAt || b.addedAt).localeCompare(a.lastPlayedAt || a.addedAt))
        .slice(0, 6),
    [tracks]
  );

  const mostPlayedTracks = useMemo(
    () =>
      [...tracks]
        .filter((t) => t.playCount > 0)
        .sort((a, b) => b.playCount - a.playCount)
        .slice(0, 6),
    [tracks]
  );

  const topArtists = useMemo(() => {
    const map = new Map<string, { artist: string; count: number; artworkUrl: string; trackId: string }>();
    for (const t of tracks) {
      const existing = map.get(t.artist);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(t.artist, {
          artist: t.artist,
          count: 1,
          artworkUrl: t.artworkUrl,
          trackId: t.id,
        });
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 6);
  }, [tracks]);

  const handlePlayOnline = async (item: OnlineTrackItem) => {
    setResolvingId(item.id);
    setStatusNotice(null);
    try {
      if (item.streamable) {
        await onPlayOnlineItem(item);
      } else if (item.browseId) {
        // Resolve album/playlist card and immediately play its first playable track
        const col = await api.browseCollection(item.browseId);
        const firstPlayable = (col.items || []).find((c) => c.streamable);
        if (firstPlayable) {
          await onPlayOnlineItem(firstPlayable);
        } else {
          await onPlayOnlineItem({
            ...item,
            streamable: true,
          });
        }
      } else {
        await onPlayOnlineItem({ ...item, streamable: true });
      }
    } catch {
      setStatusNotice(`Could not start playback for "${item.title}". Try another track.`);
    } finally {
      setResolvingId((prev) => (prev === item.id ? null : prev));
    }
  };

  const handleDownloadOnline = async (e: React.MouseEvent, item: OnlineTrackItem) => {
    e.stopPropagation();
    setQueueingId(item.id);
    try {
      await onEnqueueDownload(item, 320);
    } finally {
      setQueueingId(null);
    }
  };

  const handleShuffleAll = () => {
    if (tracks.length > 0) {
      const shuffled = [...tracks].sort(() => Math.random() - 0.5);
      onPlayTrack(
        shuffled[0].id,
        shuffled.map((t) => t.id)
      );
      return;
    }
    const allDiscover = discoverSections.flatMap((s) => s.items).filter((i) => i.streamable);
    if (allDiscover.length > 0) {
      const pick = allDiscover[Math.floor(Math.random() * allDiscover.length)];
      void handlePlayOnline(pick);
    }
  };

  const handleSurpriseMe = async () => {
    if (rollingRandom) return;
    setRollingRandom(true);
    setStatusNotice(null);
    try {
      const pool: Array<{ kind: 'local'; track: Track } | { kind: 'online'; item: OnlineTrackItem }> = [];
      for (const t of tracks) {
        if (t.id !== currentTrack?.id) pool.push({ kind: 'local', track: t });
      }
      for (const sec of discoverSections) {
        for (const item of sec.items) {
          if (item.streamable) pool.push({ kind: 'online', item });
        }
      }
      if (pool.length === 0) {
        setStatusNotice('Add tracks or enable Online Catalog to roll a random discovery.');
        return;
      }
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      if (chosen.kind === 'local') {
        onPlayTrack(
          chosen.track.id,
          tracks.map((t) => t.id)
        );
        setStatusNotice(`Surprise Pick: "${chosen.track.title}" by ${chosen.track.artist}`);
      } else {
        await handlePlayOnline(chosen.item);
        setStatusNotice(`Surprise Pick: "${chosen.item.title}" by ${chosen.item.artist}`);
      }
    } finally {
      setRollingRandom(false);
    }
  };

  const handleCardKeyDown = (e: React.KeyboardEvent, action: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      action();
    }
  };

  const renderDiscoverCard = (item: OnlineTrackItem, variant: 'row' | 'tile' = 'row') => {
    const isBusy = resolvingId === item.id;
    const isCurrent =
      currentTrack &&
      currentTrack.title.toLowerCase() === item.title.toLowerCase() &&
      currentTrack.artist.toLowerCase() === item.artist.toLowerCase();

    if (variant === 'tile') {
      return (
        <div
          key={item.id}
          role="button"
          tabIndex={0}
          onClick={() => void handlePlayOnline(item)}
          onKeyDown={(e) => handleCardKeyDown(e, () => void handlePlayOnline(item))}
          aria-label={`Play ${item.title} by ${item.artist}`}
          className={`group styopify-card p-3 flex flex-col gap-2.5 cursor-pointer hover:bg-[var(--styopify-surface-elevated)]/80 styopify-transition focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] ${
            isCurrent ? 'ring-1 ring-[var(--styopify-accent)]/70' : ''
          }`}
        >
          <div className="relative aspect-square w-full overflow-hidden rounded-[var(--styopify-radius-sm)]">
            <TrackArtwork
              src={item.artworkUrl}
              alt={item.title}
              accent={accentColor}
              className="w-full h-full"
              iconSize={28}
            />
            <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 flex items-center justify-center styopify-transition">
              <span
                className="w-10 h-10 rounded-full flex items-center justify-center shadow-lg"
                style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
              >
                {isBusy ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Play size={16} fill="currentColor" className="ml-0.5" />
                )}
              </span>
            </div>
            {item.streamable && (
              <button
                type="button"
                disabled={queueingId === item.id}
                onClick={(e) => void handleDownloadOnline(e, item)}
                aria-label={`Download ${item.title}`}
                title="Download"
                className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60 text-white opacity-0 group-hover:opacity-100 hover:bg-black/80 styopify-transition"
              >
                <Download size={12} />
              </button>
            )}
          </div>
          <div className="min-w-0">
            <div
              className="text-sm font-medium truncate"
              style={isCurrent ? { color: accentColor } : undefined}
            >
              {item.title}
            </div>
            <div className="text-xs text-[var(--styopify-text-muted)] truncate">
              {item.artist}
              {item.durationSec > 0 ? ` · ${formatDuration(item.durationSec)}` : ''}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        key={item.id}
        role="button"
        tabIndex={0}
        onClick={() => void handlePlayOnline(item)}
        onKeyDown={(e) => handleCardKeyDown(e, () => void handlePlayOnline(item))}
        aria-label={`Play ${item.title} by ${item.artist}`}
        className={`group styopify-card p-3 flex items-center gap-3 cursor-pointer hover:bg-[var(--styopify-surface-elevated)]/80 styopify-transition focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] ${
          isCurrent ? 'ring-1 ring-[var(--styopify-accent)]/70' : ''
        }`}
      >
        <div className="relative shrink-0">
          <TrackArtwork
            src={item.artworkUrl}
            alt={item.title}
            accent={accentColor}
            className="w-12 h-12"
            iconSize={18}
          />
          <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white rounded-[var(--styopify-radius-sm)] styopify-transition">
            {isBusy ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <Play size={15} fill="currentColor" className="ml-0.5" />
            )}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div
            className="text-sm font-medium truncate"
            style={isCurrent ? { color: accentColor } : undefined}
          >
            {item.title}
          </div>
          <div className="text-xs text-[var(--styopify-text-muted)] truncate">
            {item.artist}
            {item.durationSec > 0 ? ` · ${formatDuration(item.durationSec)}` : ''}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {item.streamable && (
            <button
              type="button"
              disabled={queueingId === item.id}
              onClick={(e) => void handleDownloadOnline(e, item)}
              aria-label={`Download ${item.title}`}
              title="Download"
              className="p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-full disabled:opacity-40 styopify-transition"
            >
              <Download size={13} />
            </button>
          )}
          <span
            aria-hidden="true"
            className="p-2 rounded-full shrink-0 group-hover:scale-105 styopify-transition flex items-center justify-center"
            style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
          >
            {isBusy ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Play size={13} fill="currentColor" />
            )}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-7 pb-8">
      {/* Home Style Switcher Strip + Surprise Me Gacha Discovery */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="text-xs text-[var(--styopify-text-muted)]">
            {homeStyle === 'listen-now'
              ? 'Listen Now · Editorial picks & quick plays'
              : homeStyle === 'hop-in'
                ? 'Hop In · Instant-play launchpad'
                : 'Styopify Home'}
          </span>
          <button
            type="button"
            disabled={rollingRandom}
            onClick={() => void handleSurpriseMe()}
            className="px-2.5 py-1 text-[11px] font-semibold bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:border-[var(--styopify-accent)] flex items-center gap-1.5 styopify-transition disabled:opacity-50"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <Dices size={12} style={{ color: accentColor }} className={rollingRandom ? 'animate-spin' : ''} />
            Surprise Me
          </button>
        </div>
        <div
          role="group"
          aria-label="Home layout style"
          className="flex items-center gap-1 p-1 bg-[var(--styopify-surface)] border border-[var(--styopify-border)]"
          style={{ borderRadius: 'var(--styopify-radius-sm)' }}
        >
          {(
            [
              { id: 'editorial', label: 'Editorial' },
              { id: 'listen-now', label: 'Listen Now' },
              { id: 'hop-in', label: 'Hop In' },
            ] as const
          ).map((styleOpt) => (
            <button
              key={styleOpt.id}
              type="button"
              onClick={() => void onChangeHomeStyle(styleOpt.id)}
              className="px-2.5 py-1 text-[11px] font-medium styopify-transition"
              style={{
                borderRadius: 'calc(var(--styopify-radius-sm) - 3px)',
                backgroundColor: homeStyle === styleOpt.id ? accentColor : 'transparent',
                color:
                  homeStyle === styleOpt.id ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
              }}
            >
              {styleOpt.label}
            </button>
          ))}
        </div>
      </div>

      {statusNotice && (
        <div role="status" className="styopify-card px-4 py-2.5 text-xs text-amber-400">
          {statusNotice}
        </div>
      )}

      {/* Hero Banner adapted per Home Style */}
      {homeStyle === 'hop-in' ? (
        <section
          aria-label="Hop In Quick Launcher"
          className="styopify-card p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-bold tracking-tight">Jump right in</h1>
            <p className="text-xs text-[var(--styopify-text-muted)]">
              Click any tile below to start playing immediately, or shuffle a fresh session.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleShuffleAll}
              className="px-4 py-2 text-xs font-semibold flex items-center gap-2 hover:opacity-90 active:scale-95 styopify-transition"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                backgroundColor: accentColor,
                color: 'var(--styopify-accent-ink)',
              }}
            >
              <Shuffle size={14} /> Shuffle Session
            </button>
            <button
              type="button"
              onClick={() => onNavigate('search')}
              className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <Search size={13} /> Search
            </button>
            <button
              type="button"
              onClick={() => onNavigate('folders')}
              className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <FolderPlus size={13} /> Import
            </button>
          </div>
        </section>
      ) : featured ? (
        <section
          aria-label="Featured Session"
          className="relative overflow-hidden styopify-card p-6 sm:p-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6"
        >
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-20 pointer-events-none"
            style={{
              background: `radial-gradient(circle at 12% 40%, ${featured.accentColor || accentColor}, transparent 62%)`,
            }}
          />
          <div className="relative z-10 flex items-center gap-5 min-w-0">
            <TrackArtwork
              src={featured.artworkUrl}
              alt={featured.title}
              accent={featured.accentColor}
              className="w-24 h-24 sm:w-28 sm:h-28 shadow-lg"
              iconSize={34}
            />
            <div className="min-w-0 space-y-1.5">
              <div className="text-xs font-medium text-[var(--styopify-text-muted)]">
                {currentTrack ? 'Now Playing' : 'Resume Listening'}
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight truncate">
                {featured.title}
              </h1>
              <p className="text-sm text-[var(--styopify-text-muted)] truncate">
                {featured.artist}
                {featured.album ? ` · ${featured.album}` : ''}
                {featured.bitrate > 0 ? ` · ${Math.round(featured.bitrate / 1000)} kbps` : ''}
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    onPlayTrack(
                      featured.id,
                      tracks.map((t) => t.id)
                    )
                  }
                  className="px-4 py-2 text-xs font-semibold flex items-center gap-2 hover:opacity-90 active:scale-95 styopify-transition whitespace-nowrap"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    backgroundColor: accentColor,
                    color: 'var(--styopify-accent-ink)',
                  }}
                >
                  <Play size={14} fill="currentColor" />
                  {isPlaying && currentTrack?.id === featured.id ? 'Playing' : 'Play'}
                </button>
                <button
                  type="button"
                  onClick={onOpenNowPlaying}
                  className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:opacity-90 styopify-transition whitespace-nowrap"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  Now Playing
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('audiolab')}
                  className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:opacity-90 flex items-center gap-1.5 styopify-transition whitespace-nowrap"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  <Sliders size={13} /> Audio Lab
                </button>
              </div>
            </div>
          </div>

          <div className="relative z-10 hidden xl:flex flex-col items-end text-right gap-1 shrink-0 text-xs text-[var(--styopify-text-muted)]">
            <span className="font-mono-tabular text-lg font-semibold text-[var(--styopify-text)]">
              {tracks.length} {tracks.length === 1 ? 'saved track' : 'saved tracks'}
            </span>
            <span>
              {playlists.length} {playlists.length === 1 ? 'playlist' : 'playlists'} ·{' '}
              {stats.totalPlays} plays
            </span>
            <button
              type="button"
              onClick={() => onNavigate('folders')}
              className="mt-2 text-xs font-medium hover:underline flex items-center gap-1 text-[var(--styopify-text)]"
            >
              <FolderPlus size={13} /> Add local music
            </button>
          </div>
        </section>
      ) : (
        <section
          aria-label="Styopify Home Header"
          className="styopify-card p-6 sm:p-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5"
        >
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
              Play music
            </h1>
            <p className="text-xs sm:text-sm text-[var(--styopify-text-muted)] max-w-xl">
              Search for a track, paste a playlist link, or drop a folder to import.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('search')}
              className="px-4 py-2 text-xs font-semibold flex items-center gap-2 hover:opacity-90 styopify-transition whitespace-nowrap"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                backgroundColor: accentColor,
                color: 'var(--styopify-accent-ink)',
              }}
            >
              <Search size={14} /> Search Music
            </button>
            <button
              type="button"
              onClick={() => onNavigate('folders')}
              className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:opacity-90 flex items-center gap-1.5 whitespace-nowrap"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <FolderPlus size={14} /> Import Folder
            </button>
          </div>
        </section>
      )}

      {/* Listen Now Top Artists Strip */}
      {homeStyle === 'listen-now' && topArtists.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold">Your Top Artists</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {topArtists.map((a) => (
              <button
                key={a.artist}
                type="button"
                onClick={() =>
                  onPlayTrack(
                    a.trackId,
                    tracks.filter((t) => t.artist === a.artist).map((t) => t.id)
                  )
                }
                className="styopify-card p-3 flex flex-col items-center text-center gap-2 hover:bg-[var(--styopify-surface-elevated)]/80 styopify-transition"
              >
                <TrackArtwork
                  src={a.artworkUrl}
                  alt={a.artist}
                  accent={accentColor}
                  className="w-16 h-16 rounded-full"
                  iconSize={20}
                />
                <div className="text-xs font-semibold truncate w-full">{a.artist}</div>
                <div className="text-[11px] text-[var(--styopify-text-muted)]">
                  {a.count} {a.count === 1 ? 'track' : 'tracks'}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Live Discover Feed (Click anywhere on any card to play immediately) */}
      <section aria-labelledby="home-discover-heading" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="home-discover-heading" className="font-display text-lg font-bold flex items-center gap-2">
              <Sparkles size={16} style={{ color: accentColor }} />
              {homeStyle === 'listen-now' ? 'Quick Picks & Discover' : 'Discover'}
            </h2>
            <p className="text-xs text-[var(--styopify-text-muted)]">
              Fresh releases, curated picks, and live charts — click anywhere on a song to play.
              {discoverFetchedAt &&
                ` Updated ${new Date(discoverFetchedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}.`}
            </p>
          </div>

          {onlineProvidersEnabled && (
            <div className="flex items-center gap-2">
              <div
                role="group"
                aria-label="Discovery feed tabs"
                className="flex items-center gap-1 p-1 bg-[var(--styopify-surface)] border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                {(
                  [
                    { id: 'home', label: 'For You' },
                    { id: 'explore', label: 'Explore' },
                    { id: 'charts', label: 'Charts' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDiscoverTab(tab.id)}
                    className="px-3 py-1 text-xs font-medium styopify-transition"
                    style={{
                      borderRadius: 'calc(var(--styopify-radius-sm) - 3px)',
                      backgroundColor: discoverTab === tab.id ? accentColor : 'transparent',
                      color:
                        discoverTab === tab.id ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void loadDiscoverFeed(discoverTab)}
                disabled={discoverLoading}
                aria-label="Refresh discovery feed"
                className="p-2 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] disabled:opacity-50"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <RefreshCw size={14} className={discoverLoading ? 'animate-spin' : ''} />
              </button>
            </div>
          )}
        </div>

        {!onlineProvidersEnabled ? (
          <div className="styopify-card p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-medium">Offline Library Mode</div>
              <p className="text-xs text-[var(--styopify-text-muted)] max-w-xl">
                Online music discovery is currently paused in Settings. Enable online catalog to stream and download live music.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onEnableOnlineProviders()}
              className="px-4 py-2 text-xs font-semibold shrink-0 hover:opacity-90 styopify-transition whitespace-nowrap"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                backgroundColor: accentColor,
                color: 'var(--styopify-accent-ink)',
              }}
            >
              Enable Online Catalog
            </button>
          </div>
        ) : discoverLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="styopify-card p-3 flex items-center gap-3 animate-pulse">
                <div className="w-12 h-12 rounded-[var(--styopify-radius-sm)] bg-[var(--styopify-surface-elevated)] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-3/4 rounded bg-[var(--styopify-surface-elevated)]" />
                  <div className="h-2.5 w-1/2 rounded bg-[var(--styopify-surface-elevated)]" />
                </div>
              </div>
            ))}
          </div>
        ) : discoverError ? (
          <div className="styopify-card p-5 text-xs text-red-400 flex items-center justify-between gap-3">
            <span>{discoverError}</span>
            <button
              type="button"
              onClick={() => void loadDiscoverFeed(discoverTab)}
              className="px-3 py-1.5 bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] border border-[var(--styopify-border)] rounded"
            >
              Retry
            </button>
          </div>
        ) : discoverSections.length === 0 ? (
          <div className="styopify-card p-5 text-xs text-[var(--styopify-text-muted)]">
            No recommendations loaded right now. Try Refresh or use Search above.
          </div>
        ) : (
          <div className="space-y-6">
            {discoverSections.slice(0, 4).map((section) => (
              <div key={section.id} className="space-y-3">
                <div>
                  <h3 className="font-display text-sm font-semibold">{section.title}</h3>
                  {section.subtitle && (
                    <div className="text-xs text-[var(--styopify-text-muted)]">{section.subtitle}</div>
                  )}
                </div>
                <div
                  className={
                    homeStyle === 'hop-in'
                      ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3'
                      : homeStyle === 'listen-now'
                        ? 'grid grid-cols-1 md:grid-cols-2 gap-2.5'
                        : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3'
                  }
                >
                  {section.items
                    .slice(0, homeStyle === 'hop-in' ? 6 : 6)
                    .map((item) =>
                      renderDiscoverCard(item, homeStyle === 'hop-in' ? 'tile' : 'row')
                    )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Local Jump Back In (Full card click-to-play) */}
      {recentTracks.length > 0 && (
        <section aria-labelledby="home-library-heading" className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 id="home-library-heading" className="font-display text-lg font-bold">
              Jump Back In
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('songs')}
              className="text-xs font-medium text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            >
              View all songs
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {recentTracks.map((track) => {
              const active = currentTrack?.id === track.id;
              return (
                <div
                  key={track.id}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    onPlayTrack(
                      track.id,
                      tracks.map((t) => t.id)
                    )
                  }
                  onKeyDown={(e) =>
                    handleCardKeyDown(e, () =>
                      onPlayTrack(
                        track.id,
                        tracks.map((t) => t.id)
                      )
                    )
                  }
                  aria-label={`Play ${track.title} by ${track.artist}`}
                  className={`group styopify-card p-3 flex items-center gap-3.5 cursor-pointer styopify-transition hover:bg-[var(--styopify-surface-elevated)]/80 ${
                    active ? 'ring-1 ring-[var(--styopify-accent)]/60' : ''
                  }`}
                >
                  <div className="relative shrink-0">
                    <TrackArtwork
                      src={track.artworkUrl}
                      alt={track.title}
                      accent={track.accentColor}
                      className="w-14 h-14"
                    />
                    <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white rounded-[var(--styopify-radius-sm)] styopify-transition">
                      <Play size={18} fill="currentColor" />
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div
                      className="text-sm font-medium truncate"
                      style={active ? { color: accentColor } : undefined}
                    >
                      {track.title}
                    </div>
                    <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                      {track.artist}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-[var(--styopify-text-muted)] mt-0.5">
                      {track.format} · {formatDuration(track.durationSec)}
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleLike(track)}
                      aria-label={track.liked ? `Unlike ${track.title}` : `Like ${track.title}`}
                      className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded-lg"
                    >
                      <Heart
                        size={15}
                        fill={track.liked ? accentColor : 'none'}
                        style={track.liked ? { color: accentColor } : undefined}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddToQueue(track.id)}
                      aria-label={`Add ${track.title} to queue`}
                      className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded-lg"
                    >
                      <ListPlus size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Most Played Shelf */}
      {mostPlayedTracks.length > 0 && (
        <section aria-labelledby="home-most-played-heading" className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 id="home-most-played-heading" className="font-display text-lg font-bold">
              Most Played
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-medium text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            >
              Listening stats
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {mostPlayedTracks.map((track, idx) => (
              <button
                key={track.id}
                type="button"
                onClick={() =>
                  onPlayTrack(
                    track.id,
                    mostPlayedTracks.map((t) => t.id)
                  )
                }
                className="styopify-card p-3 flex items-center gap-3 text-left hover:bg-[var(--styopify-surface-elevated)]/80 styopify-transition"
              >
                <span className="font-mono-tabular text-xs font-bold text-[var(--styopify-text-muted)] w-5 text-center shrink-0">
                  {idx + 1}
                </span>
                <TrackArtwork
                  src={track.artworkUrl}
                  alt={track.title}
                  accent={track.accentColor}
                  className="w-11 h-11 shrink-0"
                  iconSize={16}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{track.title}</div>
                  <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                    {track.artist} · <span className="font-mono-tabular">{track.playCount} plays</span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Playlists Strip */}
      {playlists.length > 0 && (
        <section aria-labelledby="home-playlists-heading" className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 id="home-playlists-heading" className="font-display text-lg font-bold">
              Your Playlists
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('playlists')}
              className="text-xs font-medium text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            >
              Manage playlists
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {playlists.map((pl) => (
              <button
                key={pl.id}
                type="button"
                onClick={() => {
                  if (pl.trackIds.length > 0) {
                    onPlayTrack(pl.trackIds[0], pl.trackIds);
                  } else {
                    onNavigate('playlists');
                  }
                }}
                className="styopify-card p-3.5 text-left hover:bg-[var(--styopify-surface-elevated)]/70 styopify-transition flex items-center gap-4"
              >
                <TrackArtwork
                  src={pl.artworkUrl}
                  alt={pl.name}
                  accent={accentColor}
                  className="w-16 h-16"
                  iconSize={24}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold truncate">{pl.name}</div>
                  <div className="text-xs text-[var(--styopify-text-muted)] line-clamp-2 mt-0.5">
                    {pl.trackIds.length} {pl.trackIds.length === 1 ? 'track' : 'tracks'} ·{' '}
                    {pl.description || 'Playlist'}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
