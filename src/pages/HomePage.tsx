import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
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
} from 'lucide-react';
import { api } from '../api/client';
import { streamPrefetcher } from '../core/prefetchController';
import { TrackArtwork } from '../components/TrackArtwork';
import { formatAudioQualityBadge } from '../core/audioFormats';
import { formatDuration } from '../core/queueLogic';
import type {
  DiscoverSection,
  HomeStyle,
  ListeningStats,
  NavPage,
  OnlineTrackItem,
  Playlist,
  PodcastEpisode,
  Track,
} from '../core/types';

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
  /** Accepted for app-shell compatibility; Cool's home has no podcast shelf. */
  onPlayPodcastEpisode?: (episode: PodcastEpisode) => Promise<void>;
}

interface HorizontalShelfProps {
  title: string;
  subtitle?: string;
  id?: string;
  action?: ReactNode;
  children: ReactNode;
}

function HorizontalShelf({ title, subtitle, id, action, children }: HorizontalShelfProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const syncScrollButtons = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanPrev(el.scrollLeft > 8);
    setCanNext(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, []);

  useEffect(() => {
    syncScrollButtons();
    const el = scrollerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(syncScrollButtons);
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncScrollButtons, children]);

  const scrollByPage = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const delta = Math.max(260, Math.round(el.clientWidth * 0.78)) * direction;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <section aria-labelledby={id} className="space-y-3.5">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="font-display text-lg sm:text-xl font-bold tracking-tight truncate">
            {title}
          </h2>
          {subtitle && (
            <p className="text-xs text-[var(--styopify-text-muted)] truncate mt-0.5">{subtitle}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {action}
          <div className="flex items-center gap-1" role="group" aria-label={`Scroll ${title}`}>
            <button
              type="button"
              onClick={() => scrollByPage(-1)}
              disabled={!canPrev}
              aria-label={`Scroll ${title} left`}
              className="w-8 h-8 rounded-full flex items-center justify-center bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-[var(--styopify-text)] hover:bg-[var(--styopify-surface-elevated)] disabled:opacity-30 disabled:cursor-default transition-all"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={() => scrollByPage(1)}
              disabled={!canNext}
              aria-label={`Scroll ${title} right`}
              className="w-8 h-8 rounded-full flex items-center justify-center bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-[var(--styopify-text)] hover:bg-[var(--styopify-surface-elevated)] disabled:opacity-30 disabled:cursor-default transition-all"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={scrollerRef}
        onScroll={syncScrollButtons}
        className="flex gap-4 overflow-x-auto pb-2 scroll-smooth snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
    </section>
  );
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
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [queueingId, setQueueingId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [rollingRandom, setRollingRandom] = useState(false);

  const loadDiscoverFeed = useCallback(
    async (tab: 'home' | 'explore' | 'charts') => {
      if (!onlineProvidersEnabled) {
        setDiscoverSections([]);
        setDiscoverError(null);
        return;
      }
      setDiscoverLoading(true);
      setDiscoverError(null);
      try {
        const res = await api.getDiscoverFeed(tab);
        setDiscoverSections(res.sections || []);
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
        .slice(0, 14),
    [tracks]
  );

  const mostPlayedTracks = useMemo(
    () =>
      [...tracks]
        .filter((t) => t.playCount > 0)
        .sort((a, b) => b.playCount - a.playCount)
        .slice(0, 14),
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
    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 12);
  }, [tracks]);

  const handlePlayOnline = async (item: OnlineTrackItem) => {
    setResolvingId(item.id);
    setStatusNotice(null);
    try {
      if (item.streamable) {
        await onPlayOnlineItem(item);
      } else if (item.browseId) {
        const col = await api.browseCollection(item.browseId);
        const firstPlayable = (col.items || []).find((c) => c.streamable);
        if (firstPlayable) {
          await onPlayOnlineItem(firstPlayable);
        } else {
          await onPlayOnlineItem({ ...item, streamable: true });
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
        setStatusNotice('Add tracks or enable Online Catalog to pick a random song.');
        return;
      }
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      if (chosen.kind === 'local') {
        onPlayTrack(
          chosen.track.id,
          tracks.map((t) => t.id)
        );
        setStatusNotice(`Playing "${chosen.track.title}" by ${chosen.track.artist}`);
      } else {
        await handlePlayOnline(chosen.item);
        setStatusNotice(`Playing "${chosen.item.title}" by ${chosen.item.artist}`);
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

  const renderBorderlessDiscoverCard = (item: OnlineTrackItem) => {
    const isBusy = resolvingId === item.id;
    const isCurrent =
      currentTrack &&
      currentTrack.title.toLowerCase() === item.title.toLowerCase() &&
      currentTrack.artist.toLowerCase() === item.artist.toLowerCase();

    const prefetch = () => {
      if (!item.streamable) return;
      streamPrefetcher.scheduleHover(
        {
          id: item.id,
          provider: item.provider,
          title: item.title,
          artist: item.artist,
          durationSec: item.durationSec || undefined,
          videoId: item.videoId,
          encryptedMediaUrl: item.encryptedMediaUrl,
        },
        (payload) => api.prefetchOnlineStream(payload)
      );
    };

    return (
      <div
        key={item.id}
        role="button"
        tabIndex={0}
        onClick={() => void handlePlayOnline(item)}
        onKeyDown={(e) => handleCardKeyDown(e, () => void handlePlayOnline(item))}
        onMouseEnter={prefetch}
        onFocus={prefetch}
        onMouseLeave={() => streamPrefetcher.cancelHover(item)}
        aria-label={`Play ${item.title} by ${item.artist}`}
        className="group w-[168px] sm:w-[182px] shrink-0 snap-start flex flex-col gap-2.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] rounded-xl"
      >
        <div
          className={`relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--styopify-surface)] shadow-md transition-transform duration-300 group-hover:-translate-y-0.5 ${
            isCurrent ? 'ring-2 ring-[var(--styopify-accent)]' : ''
          }`}
        >
          <TrackArtwork
            src={item.artworkUrl}
            alt={item.title}
            accent={accentColor}
            className="w-full h-full transition-transform duration-500 group-hover:scale-[1.04]"
            iconSize={30}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200" />
          <span
            aria-hidden="true"
            className="absolute bottom-2.5 right-2.5 w-10 h-10 rounded-full flex items-center justify-center shadow-xl translate-y-1.5 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-all duration-200"
            style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
          >
            {isBusy ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Play size={16} fill="currentColor" className="ml-0.5" />
            )}
          </span>
          {item.streamable && (
            <button
              type="button"
              disabled={queueingId === item.id}
              onClick={(e) => void handleDownloadOnline(e, item)}
              aria-label={`Download ${item.title}`}
              title="Download"
              className="absolute top-2.5 right-2.5 p-1.5 rounded-full bg-black/60 backdrop-blur-sm text-white opacity-0 group-hover:opacity-100 hover:bg-black/80 transition-opacity"
            >
              <Download size={13} />
            </button>
          )}
        </div>
        <div className="min-w-0 px-0.5 space-y-0.5">
          <div
            className="text-[13.5px] font-semibold leading-snug truncate"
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
  };

  return (
    <div className="space-y-8 pb-10">
      {/* Top Bar: Feed Mode + Surprise Me + Layout Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {onlineProvidersEnabled && (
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
          )}

          <button
            type="button"
            disabled={rollingRandom}
            onClick={() => void handleSurpriseMe()}
            className="px-3 py-1.5 text-xs font-semibold bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:border-[var(--styopify-accent)] flex items-center gap-1.5 styopify-transition disabled:opacity-50"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <Dices size={13} style={{ color: accentColor }} className={rollingRandom ? 'animate-spin' : ''} />
            Surprise Me
          </button>

          {onlineProvidersEnabled && (
            <button
              type="button"
              onClick={() => void loadDiscoverFeed(discoverTab)}
              disabled={discoverLoading}
              aria-label="Refresh discovery feed"
              title="Refresh feed"
              className="p-2 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] disabled:opacity-50"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <RefreshCw size={13} className={discoverLoading ? 'animate-spin' : ''} />
            </button>
          )}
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
        <div role="status" className="styopify-card px-4 py-2.5 text-xs text-amber-300">
          {statusNotice}
        </div>
      )}

      {/* Hero Section */}
      {homeStyle === 'hop-in' ? (
        <section
          aria-label="Hop In Quick Launcher"
          className="styopify-card p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-bold tracking-tight">Jump right in</h1>
            <p className="text-xs text-[var(--styopify-text-muted)]">
              Pick any cover below to play immediately, or shuffle a fresh session.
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
          className="relative overflow-hidden rounded-2xl p-6 sm:p-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 border border-[var(--styopify-border)] bg-[var(--styopify-surface)]"
        >
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-25 pointer-events-none"
            style={{
              background: `radial-gradient(circle at 12% 35%, ${featured.accentColor || accentColor}, transparent 62%)`,
            }}
          />
          <div className="relative z-10 flex items-center gap-5 min-w-0">
            <TrackArtwork
              src={featured.artworkUrl}
              alt={featured.title}
              accent={featured.accentColor}
              className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl shadow-xl"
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
                {(() => {
                  const badge = formatAudioQualityBadge(featured);
                  return badge ? ` · ${badge}` : '';
                })()}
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
          className="rounded-2xl p-6 sm:p-7 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5 border border-[var(--styopify-border)] bg-[var(--styopify-surface)]"
        >
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
              Your Music, Ready to Play
            </h1>
            <p className="text-xs sm:text-sm text-[var(--styopify-text-muted)] max-w-xl">
              Stream tracks below, search songs or playlists, listen to podcasts, or drop local folders directly into Styopify.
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

      {/* Top Artists Circular Shelf (Listen Now style) */}
      {homeStyle === 'listen-now' && topArtists.length > 0 && (
        <HorizontalShelf title="Your Top Artists" id="home-top-artists-heading">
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
              className="group w-[136px] shrink-0 snap-start flex flex-col items-center text-center gap-2.5 focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] rounded-xl"
            >
              <div className="w-[120px] h-[120px] rounded-full overflow-hidden shadow-md transition-transform duration-300 group-hover:scale-[1.04]">
                <TrackArtwork
                  src={a.artworkUrl}
                  alt={a.artist}
                  accent={accentColor}
                  className="w-full h-full rounded-full"
                  iconSize={26}
                />
              </div>
              <div className="w-full px-1">
                <div className="text-xs font-semibold truncate">{a.artist}</div>
                <div className="text-[11px] text-[var(--styopify-text-muted)]">
                  {a.count} {a.count === 1 ? 'track' : 'tracks'}
                </div>
              </div>
            </button>
          ))}
        </HorizontalShelf>
      )}

      {/* Live Discover Horizontal Shelves with Left/Right Arrows */}
      {!onlineProvidersEnabled ? (
        <div className="styopify-card p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-semibold">Offline Library Mode</div>
            <p className="text-xs text-[var(--styopify-text-muted)] max-w-xl">
              Online music discovery is paused in Settings. Turn on the online catalog to stream live releases and charts.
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
        <div className="space-y-4">
          <div className="h-5 w-40 rounded bg-[var(--styopify-surface-elevated)] animate-pulse" />
          <div className="flex gap-4 overflow-hidden">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="w-[176px] shrink-0 space-y-2.5 animate-pulse">
                <div className="aspect-square w-full rounded-xl bg-[var(--styopify-surface-elevated)]" />
                <div className="h-3.5 w-3/4 rounded bg-[var(--styopify-surface-elevated)]" />
                <div className="h-3 w-1/2 rounded bg-[var(--styopify-surface-elevated)]" />
              </div>
            ))}
          </div>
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
          No recommendations loaded right now. Try Refresh or use Search.
        </div>
      ) : (
        <div className="space-y-8">
          {discoverSections.slice(0, 5).map((section) => (
            <HorizontalShelf
              key={section.id}
              id={`discover-shelf-${section.id}`}
              title={section.title}
              subtitle={section.subtitle}
            >
              {section.items.slice(0, 16).map((item) => renderBorderlessDiscoverCard(item))}
            </HorizontalShelf>
          ))}
        </div>
      )}

      {/* Jump Back In — Horizontal Borderless Shelf */}
      {recentTracks.length > 0 && (
        <HorizontalShelf title="Jump Back In" id="home-library-heading">
          {recentTracks.map((track) => {
            const active = currentTrack?.id === track.id;
            const qualityBadge = formatAudioQualityBadge(track);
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
                className="group w-[168px] sm:w-[182px] shrink-0 snap-start flex flex-col gap-2.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] rounded-xl"
              >
                <div
                  className={`relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--styopify-surface)] shadow-md transition-transform duration-300 group-hover:-translate-y-0.5 ${
                    active ? 'ring-2 ring-[var(--styopify-accent)]' : ''
                  }`}
                >
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    accent={track.accentColor}
                    className="w-full h-full transition-transform duration-500 group-hover:scale-[1.04]"
                    iconSize={30}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200" />
                  <span
                    aria-hidden="true"
                    className="absolute bottom-2.5 right-2.5 w-10 h-10 rounded-full flex items-center justify-center shadow-xl translate-y-1.5 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-all duration-200"
                    style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
                  >
                    <Play size={16} fill="currentColor" className="ml-0.5" />
                  </span>
                  <div
                    className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleLike(track)}
                      aria-label={track.liked ? `Unlike ${track.title}` : `Like ${track.title}`}
                      className="p-1.5 rounded-full bg-black/60 backdrop-blur-sm text-white hover:bg-black/80"
                    >
                      <Heart
                        size={13}
                        fill={track.liked ? accentColor : 'none'}
                        style={track.liked ? { color: accentColor } : undefined}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onAddToQueue(track.id)}
                      aria-label={`Add ${track.title} to queue`}
                      className="p-1.5 rounded-full bg-black/60 backdrop-blur-sm text-white hover:bg-black/80"
                    >
                      <ListPlus size={13} />
                    </button>
                  </div>
                </div>
                <div className="min-w-0 px-0.5 space-y-0.5">
                  <div
                    className="text-[13.5px] font-semibold leading-snug truncate"
                    style={active ? { color: accentColor } : undefined}
                  >
                    {track.title}
                  </div>
                  <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                    {track.artist}
                    {qualityBadge ? ` · ${qualityBadge}` : ''}
                  </div>
                </div>
              </div>
            );
          })}
        </HorizontalShelf>
      )}

      {/* Most Played — Horizontal Borderless Shelf */}
      {mostPlayedTracks.length > 0 && (
        <HorizontalShelf title="Most Played" id="home-most-played-heading">
          {mostPlayedTracks.map((track, idx) => (
            <div
              key={track.id}
              role="button"
              tabIndex={0}
              onClick={() =>
                onPlayTrack(
                  track.id,
                  mostPlayedTracks.map((t) => t.id)
                )
              }
              onKeyDown={(e) =>
                handleCardKeyDown(e, () =>
                  onPlayTrack(
                    track.id,
                    mostPlayedTracks.map((t) => t.id)
                  )
                )
              }
              aria-label={`Play ${track.title} by ${track.artist}`}
              className="group w-[168px] sm:w-[182px] shrink-0 snap-start flex flex-col gap-2.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] rounded-xl"
            >
              <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--styopify-surface)] shadow-md transition-transform duration-300 group-hover:-translate-y-0.5">
                <TrackArtwork
                  src={track.artworkUrl}
                  alt={track.title}
                  accent={track.accentColor}
                  className="w-full h-full transition-transform duration-500 group-hover:scale-[1.04]"
                  iconSize={28}
                />
                <span className="absolute top-2.5 left-2.5 px-2 py-0.5 text-[11px] font-mono-tabular font-bold rounded-md bg-black/70 backdrop-blur-sm text-white">
                  #{idx + 1}
                </span>
                <span
                  aria-hidden="true"
                  className="absolute bottom-2.5 right-2.5 w-10 h-10 rounded-full flex items-center justify-center shadow-xl translate-y-1.5 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-all duration-200"
                  style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
                >
                  <Play size={16} fill="currentColor" className="ml-0.5" />
                </span>
              </div>
              <div className="min-w-0 px-0.5 space-y-0.5">
                <div className="text-[13.5px] font-semibold truncate">{track.title}</div>
                <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                  {track.artist} · <span className="font-mono-tabular">{track.playCount} plays</span>
                </div>
              </div>
            </div>
          ))}
        </HorizontalShelf>
      )}

      {/* Your Playlists — Horizontal Borderless Shelf */}
      {playlists.length > 0 && (
        <HorizontalShelf title="Your Playlists" id="home-playlists-heading">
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
              className="group w-[168px] sm:w-[182px] shrink-0 snap-start flex flex-col gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] rounded-xl"
            >
              <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-[var(--styopify-surface)] shadow-md transition-transform duration-300 group-hover:-translate-y-0.5">
                <TrackArtwork
                  src={pl.artworkUrl}
                  alt={pl.name}
                  accent={accentColor}
                  className="w-full h-full transition-transform duration-500 group-hover:scale-[1.04]"
                  iconSize={32}
                />
                <span
                  aria-hidden="true"
                  className="absolute bottom-2.5 right-2.5 w-10 h-10 rounded-full flex items-center justify-center shadow-xl translate-y-1.5 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 transition-all duration-200"
                  style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
                >
                  <Play size={16} fill="currentColor" className="ml-0.5" />
                </span>
              </div>
              <div className="min-w-0 px-0.5 space-y-0.5">
                <div className="text-[13.5px] font-semibold truncate">{pl.name}</div>
                <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                  {pl.trackIds.length} {pl.trackIds.length === 1 ? 'track' : 'tracks'}
                  {pl.description ? ` · ${pl.description}` : ''}
                </div>
              </div>
            </button>
          ))}
        </HorizontalShelf>
      )}
    </div>
  );
}
