import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  Disc3,
  Download,
  Loader2,
  Music2,
  Play,
  Search as SearchIcon,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { MOOD_AND_MOMENTS } from '../core/moodCatalog';
import { streamPrefetcher } from '../core/prefetchController';
import { formatDuration } from '../core/queueLogic';
import type {
  ArtistBio,
  DownloadJob,
  NavPage,
  OnlineTrackItem,
  Playlist,
  Track,
} from '../core/types';
import { TrackArtwork } from '../components/TrackArtwork';

interface SearchPageProps {
  accentColor: string;
  onlineProvidersEnabled: boolean;
  downloads: DownloadJob[];
  showAlternateVersions?: boolean;
  onToggleAlternateVersions?: (val: boolean) => void;
  onEnableOnlineProviders: () => Promise<void>;
  onPlayTrack: (trackId: string, queueIds?: string[]) => void;
  onPlayOnlineItem: (item: OnlineTrackItem) => Promise<void>;
  onEnqueueDownload: (item: OnlineTrackItem, bitrate: 320 | 246) => Promise<void>;
  onOpenPlaylists: () => void;
}

type SearchResultTab = 'all' | 'songs' | 'videos' | 'library' | 'playlists';

interface MoodCardItem {
  id: string;
  label: string;
  subtitle: string;
  gradientFrom: string;
  gradientTo: string;
  accentHex: string;
  localTrackCount: number;
  previewArtworks: string[];
}

export function SearchPage({
  accentColor,
  onlineProvidersEnabled,
  downloads,
  showAlternateVersions = false,
  onToggleAlternateVersions,
  onEnableOnlineProviders,
  onPlayTrack,
  onPlayOnlineItem,
  onEnqueueDownload,
  onOpenPlaylists,
}: SearchPageProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<SearchResultTab>('all');
  const [localAlternates, setLocalAlternates] = useState(showAlternateVersions);

  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [history, setHistory] = useState<Array<{ query: string; searched_at: string }>>([]);

  const [onlineItems, setOnlineItems] = useState<OnlineTrackItem[]>([]);
  const [collectionHeader, setCollectionHeader] = useState<{ title: string; subtitle: string } | null>(
    null
  );
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [moods, setMoods] = useState<MoodCardItem[]>(() =>
    MOOD_AND_MOMENTS.map((m) => ({
      ...m,
      localTrackCount: 0,
      previewArtworks: [],
    }))
  );
  const [selectedMood, setSelectedMood] = useState<{
    mood: { id: string; label: string; subtitle: string; gradientFrom: string; gradientTo: string; accentHex: string };
    localTracks: Track[];
    onlineItems: OnlineTrackItem[];
  } | null>(null);
  const [moodLoading, setMoodLoading] = useState(false);

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [queueingId, setQueueingId] = useState<string | null>(null);

  const [browseDetail, setBrowseDetail] = useState<{
    title: string;
    subtitle: string;
    items: OnlineTrackItem[];
  } | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);

  const [artistBio, setArtistBio] = useState<ArtistBio | null>(null);
  const [bioLoading, setBioLoading] = useState(false);
  const [bioError, setBioError] = useState<string | null>(null);

  useEffect(() => {
    setLocalAlternates(showAlternateVersions);
  }, [showAlternateVersions]);

  useEffect(() => {
    void api
      .getMoodCollections()
      .then((res) => {
        if (Array.isArray(res.moods) && res.moods.length > 0) {
          setMoods(res.moods);
        }
      })
      .catch(() => {});
  }, []);

  const downloadStatusByKey = useMemo(() => {
    const map = new Map<string, DownloadJob['status']>();
    for (const d of downloads) {
      const key = `${d.title.toLowerCase()}::${d.artist.toLowerCase()}`;
      map.set(key, d.status);
    }
    return map;
  }, [downloads]);

  const searchSeqRef = useRef(0);

  const runUnifiedSearch = async (q: string, save = false, alternates = localAlternates) => {
    const seq = ++searchSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    setBrowseDetail(null);
    try {
      const res = await api.unifiedSearch(q, save, alternates);
      if (searchSeqRef.current !== seq) return;
      setLocalTracks(res.localTracks || []);
      setPlaylists(res.playlists || []);
      setOnlineItems(res.onlineItems || []);
      if (onlineProvidersEnabled && (res.onlineItems || []).length > 0) {
        for (const topItem of (res.onlineItems || []).filter((i) => i.streamable).slice(0, 2)) {
          streamPrefetcher.trigger(
            {
              id: topItem.id,
              provider: topItem.provider,
              title: topItem.title,
              artist: topItem.artist,
              durationSec: topItem.durationSec || undefined,
              videoId: topItem.videoId,
              encryptedMediaUrl: topItem.encryptedMediaUrl,
            },
            (payload) => api.prefetchOnlineStream(payload)
          );
        }
      }
      setCollectionHeader(
        res.collectionTitle
          ? { title: res.collectionTitle, subtitle: res.collectionSubtitle || '' }
          : null
      );
      setHistory(res.history || []);
    } catch (err) {
      if (searchSeqRef.current !== seq) return;
      setErrorMsg(err instanceof Error ? err.message : 'Search request failed.');
    } finally {
      if (searchSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = query.trim();
      void runUnifiedSearch(trimmed, false, localAlternates);
      if (onlineProvidersEnabled && trimmed.length >= 2 && !trimmed.startsWith('http')) {
        void api
          .getSearchSuggestions(trimmed)
          .then((r) => setSuggestions((r.suggestions || []).slice(0, 6)))
          .catch(() => setSuggestions([]));
      } else {
        setSuggestions([]);
      }
    }, 240);
    return () => clearTimeout(timer);
  }, [query, onlineProvidersEnabled, localAlternates]);

  const handleOpenMood = async (moodId: string) => {
    setMoodLoading(true);
    setErrorMsg(null);
    try {
      const data = await api.getMoodTracks(moodId);
      setSelectedMood(data);
    } catch {
      setErrorMsg('Unable to load mood collection right now.');
    } finally {
      setMoodLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSelectedMood(null);
    void runUnifiedSearch(query.trim(), true, localAlternates);
  };

  const handleClearHistory = async () => {
    await api.clearSearchHistory();
    setHistory([]);
  };

  const handleBrowse = async (item: OnlineTrackItem) => {
    if (!item.browseId) return;
    setBrowseLoading(true);
    setBrowseDetail(null);
    try {
      const res = await api.browseCollection(item.browseId);
      setBrowseDetail({
        title: res.title || item.title,
        subtitle: res.subtitle || item.artist,
        items: res.items || [],
      });
    } catch {
      setErrorMsg('Unable to load collection tracks right now.');
    } finally {
      setBrowseLoading(false);
    }
  };

  const handleFetchBio = async (artistName: string) => {
    if (!onlineProvidersEnabled) return;
    setBioLoading(true);
    setBioError(null);
    setArtistBio(null);
    try {
      const res = await api.fetchArtistBio(artistName);
      setArtistBio(res.bio);
    } catch {
      setBioError('No artist biography summary found.');
    } finally {
      setBioLoading(false);
    }
  };

  const handlePlayOnline = async (item: OnlineTrackItem) => {
    if (resolvingId) return;
    setResolvingId(item.id);
    try {
      await onPlayOnlineItem(item);
    } finally {
      setResolvingId(null);
    }
  };

  const handleDownloadOnline = async (item: OnlineTrackItem) => {
    setQueueingId(item.id);
    try {
      await onEnqueueDownload(item, 320);
    } finally {
      setQueueingId(null);
    }
  };

  const getDownloadLabel = (item: OnlineTrackItem): { text: string; saved: boolean; busy: boolean } => {
    if (queueingId === item.id) return { text: 'Downloading...', saved: false, busy: true };
    const key = `${item.title.toLowerCase()}::${item.artist.toLowerCase()}`;
    const st = downloadStatusByKey.get(key);
    if (st === 'completed') return { text: 'Saved', saved: true, busy: false };
    if (st === 'downloading' || st === 'queued') return { text: 'Downloading...', saved: false, busy: true };
    return { text: 'Download', saved: false, busy: false };
  };

  const hasQuery = query.trim().length > 0;
  const songItems = useMemo(
    () => onlineItems.filter((i) => i.kind !== 'video'),
    [onlineItems]
  );
  const videoItems = useMemo(
    () => onlineItems.filter((i) => i.kind === 'video'),
    [onlineItems]
  );
  const filteredOnline =
    activeTab === 'songs' ? songItems : activeTab === 'videos' ? videoItems : onlineItems;
  const totalResults =
    onlineItems.length + localTracks.length + playlists.length;

  const renderOnlineRow = (item: OnlineTrackItem) => {
    const dl = getDownloadLabel(item);
    const isBusy = resolvingId === item.id;
    const versionTag =
      item.versionKind && item.versionKind !== 'studio'
        ? item.versionKind.replace('-', ' ')
        : null;

    const triggerHover = () => {
      if (!onlineProvidersEnabled || !item.streamable) return;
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
        onMouseEnter={triggerHover}
        onFocus={triggerHover}
        onMouseLeave={() => streamPrefetcher.cancelHover(item)}
        onClick={() => {
          if (item.streamable) void handlePlayOnline(item);
          else if (item.browseId) void handleBrowse(item);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (item.streamable) void handlePlayOnline(item);
            else if (item.browseId) void handleBrowse(item);
          }
        }}
        className="p-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--styopify-surface-elevated)]/70 styopify-transition"
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <TrackArtwork
            src={item.artworkUrl}
            alt={item.title}
            accent={accentColor}
            className="w-11 h-11 shrink-0"
            iconSize={16}
          />
          <div className="min-w-0">
            <div className="text-sm font-medium truncate flex items-center gap-2">
              <span className="truncate">{item.title}</span>
              {item.kind === 'video' && (
                <Video size={12} className="text-[var(--styopify-text-muted)] shrink-0" />
              )}
            </div>
            <div className="text-xs text-[var(--styopify-text-muted)] truncate">
              {item.artist}
              {item.album && !/^[,.\-•·\s&/]+$/.test(item.album) ? ` · ${item.album}` : ''}
              {versionTag ? ` · ${versionTag}` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
          {item.durationSec > 0 && (
            <span className="font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
              {formatDuration(item.durationSec)}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleFetchBio(item.kind === 'artist' ? item.title : item.artist)}
            aria-label={`Artist biography for ${item.kind === 'artist' ? item.title : item.artist}`}
            className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:opacity-90"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            Bio
          </button>
          {item.browseId && !item.streamable && (
            <button
              type="button"
              onClick={() => void handleBrowse(item)}
              className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:opacity-90"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              Open
            </button>
          )}
          {item.streamable && (
            <>
              <button
                type="button"
                disabled={dl.busy || dl.saved}
                onClick={() => void handleDownloadOnline(item)}
                aria-label={`Download ${item.title}`}
                className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:opacity-90 flex items-center gap-1.5 disabled:opacity-60"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                {dl.saved ? (
                  <Check size={12} className="text-emerald-400" />
                ) : dl.busy ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Download size={12} />
                )}
                {dl.text}
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handlePlayOnline(item)}
                aria-label={`Play ${item.title}`}
                className="p-2 rounded-full disabled:opacity-50 hover:scale-105 active:scale-95 styopify-transition"
                style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
              >
                {isBusy ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Play size={13} fill="currentColor" />
                )}
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 pb-8 max-w-5xl">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Search</h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
            Find songs, albums, artists, playlists, videos, and lyrics, or browse Mood &amp; Moments.
          </p>
        </div>

        {/* Original Studio vs Alternate Versions toggle */}
        <button
          type="button"
          onClick={() => {
            const next = !localAlternates;
            setLocalAlternates(next);
            onToggleAlternateVersions?.(next);
          }}
          aria-pressed={localAlternates}
          className="px-3 py-1.5 text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] flex items-center gap-2 styopify-transition"
          style={{ borderRadius: 'var(--styopify-radius-sm)' }}
        >
          <Sparkles size={13} style={{ color: localAlternates ? accentColor : 'var(--styopify-text-muted)' }} />
          <span>{localAlternates ? 'Showing Alternate Versions' : 'Original Studio Priority'}</span>
        </button>
      </div>

      {/* Unified Search Bar */}
      <form onSubmit={handleSubmit} className="flex gap-2.5">
        <div className="relative flex-1">
          <SearchIcon
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--styopify-text-muted)]"
          />
          <input
            type="text"
            role="searchbox"
            inputMode="search"
            aria-label="Search for tracks, albums, artists, playlists, or lyrics"
            placeholder="Search for tracks, albums, artists, lyrics, or paste a playlist link..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (selectedMood) setSelectedMood(null);
            }}
            className="w-full pl-10 pr-10 py-3 text-sm bg-[var(--styopify-surface)] border border-[var(--styopify-border)] focus:outline-2 focus:outline-[var(--styopify-accent)]"
            style={{ borderRadius: 'var(--styopify-radius)' }}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search query"
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            >
              <X size={15} />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="px-5 py-2.5 text-xs font-semibold shrink-0 disabled:opacity-45 styopify-transition"
          style={{
            borderRadius: 'var(--styopify-radius)',
            backgroundColor: accentColor,
            color: 'var(--styopify-accent-ink)',
          }}
        >
          {loading ? 'Searching...' : 'Search'}
        </button>
      </form>

      {/* Instant Suggestions */}
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[var(--styopify-text-muted)]">Suggestions:</span>
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setQuery(s)}
              className="px-2.5 py-1 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] styopify-transition"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {!onlineProvidersEnabled && (
        <div className="styopify-card p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-[var(--styopify-text-muted)]">
            Online discovery is paused (searching local library &amp; lyrics only).
          </span>
          <button
            type="button"
            onClick={() => void onEnableOnlineProviders()}
            className="px-3.5 py-1.5 font-semibold"
            style={{
              borderRadius: 'var(--styopify-radius-sm)',
              backgroundColor: accentColor,
              color: 'var(--styopify-accent-ink)',
            }}
          >
            Enable Online Catalog
          </button>
        </div>
      )}

      {/* Selected Mood Collection Detail View */}
      {!hasQuery && (moodLoading || selectedMood) && (
        <section className="space-y-4">
          <button
            type="button"
            onClick={() => setSelectedMood(null)}
            className="text-xs font-medium text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] flex items-center gap-1.5"
          >
            <ArrowLeft size={14} /> Back to Mood &amp; Moments
          </button>

          {moodLoading ? (
            <div className="styopify-card p-8 flex items-center justify-center gap-2.5 text-sm text-[var(--styopify-text-muted)]">
              <Loader2 size={16} className="animate-spin" /> Loading curated mood collection...
            </div>
          ) : selectedMood ? (
            <>
              <div
                className="p-6 border border-white/10 text-white relative overflow-hidden"
                style={{
                  borderRadius: 'calc(var(--styopify-radius) + 4px)',
                  background: `linear-gradient(135deg, ${selectedMood.mood.gradientFrom} 0%, ${selectedMood.mood.gradientTo} 100%)`,
                }}
              >
                <div className="text-[11px] font-mono-tabular uppercase tracking-widest opacity-75">
                  Mood &amp; Moments Collection
                </div>
                <h2 className="font-display text-3xl font-extrabold tracking-tight mt-1">
                  {selectedMood.mood.label}
                </h2>
                <p className="text-sm text-white/80 mt-1">{selectedMood.mood.subtitle}</p>
              </div>

              {selectedMood.localTracks.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-display text-sm font-bold">
                    From Your Library ({selectedMood.localTracks.length})
                  </h3>
                  <div className="styopify-card divide-y divide-[var(--styopify-border)]">
                    {selectedMood.localTracks.map((track) => (
                      <div
                        key={track.id}
                        role="button"
                        tabIndex={0}
                        onClick={() =>
                          onPlayTrack(
                            track.id,
                            selectedMood.localTracks.map((t) => t.id)
                          )
                        }
                        className="p-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--styopify-surface-elevated)]/60"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <TrackArtwork
                            src={track.artworkUrl}
                            alt={track.title}
                            accent={track.accentColor}
                            className="w-10 h-10 shrink-0"
                            iconSize={15}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">{track.title}</div>
                            <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                              {track.artist} · {track.album}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
                          {formatDuration(track.durationSec)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selectedMood.onlineItems.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-display text-sm font-bold">
                    Curated Picks ({selectedMood.onlineItems.length})
                  </h3>
                  <div className="styopify-card divide-y divide-[var(--styopify-border)]">
                    {selectedMood.onlineItems.map(renderOnlineRow)}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </section>
      )}

      {/* Empty Query -> Mood & Moments Artwork Cards + Recent Searches */}
      {!hasQuery && !selectedMood && !moodLoading && (
        <div className="space-y-7">
          {/* Mood & Moments 2-col / 3-col Rounded Gradient Cards with Overlapping Artwork */}
          <section className="space-y-3.5" aria-label="Mood and Moments">
            <div className="flex items-baseline justify-between">
              <h2 className="font-display text-lg font-bold tracking-tight">Mood &amp; Moments</h2>
              <span className="text-xs text-[var(--styopify-text-muted)]">
                Curated mixes &amp; instant vibes
              </span>
            </div>

            <div
              className="grid grid-cols-2 lg:grid-cols-3 gap-3.5"
              data-testid="mood-moments-grid"
            >
              {moods.map((mood) => (
                <button
                  key={mood.id}
                  type="button"
                  onClick={() => void handleOpenMood(mood.id)}
                  className="group relative h-[108px] sm:h-[118px] p-4 text-left overflow-hidden border border-white/10 hover:scale-[1.015] active:scale-[0.99] styopify-transition flex flex-col justify-between"
                  style={{
                    borderRadius: 'calc(var(--styopify-radius) + 4px)',
                    background: `linear-gradient(135deg, ${mood.gradientFrom} 0%, ${mood.gradientTo} 100%)`,
                  }}
                >
                  <div className="relative z-10 max-w-[66%] space-y-1">
                    <div className="font-display text-base sm:text-lg font-bold text-white tracking-tight leading-tight">
                      {mood.label}
                    </div>
                    <div className="text-[11px] text-white/75 line-clamp-2 leading-snug">
                      {mood.subtitle}
                    </div>
                  </div>

                  {mood.localTrackCount > 0 && (
                    <div className="relative z-10 text-[10px] font-mono-tabular text-white/70">
                      {mood.localTrackCount} in library
                    </div>
                  )}

                  {/* Overlapping Tilted Album Artwork Cards */}
                  <div
                    aria-hidden="true"
                    className="absolute -right-2 -bottom-2 w-[88px] h-[88px] pointer-events-none"
                  >
                    {mood.previewArtworks[1] && (
                      <img
                        src={mood.previewArtworks[1]}
                        alt=""
                        className="absolute right-6 bottom-3 w-14 h-14 object-cover rounded-lg shadow-xl border border-white/15 -rotate-12 opacity-85 group-hover:-rotate-6 styopify-transition"
                      />
                    )}
                    {mood.previewArtworks[0] ? (
                      <img
                        src={mood.previewArtworks[0]}
                        alt=""
                        className="absolute right-1 bottom-1 w-16 h-16 object-cover rounded-lg shadow-2xl border border-white/20 rotate-12 group-hover:rotate-6 styopify-transition"
                      />
                    ) : (
                      <div
                        className="absolute right-1 bottom-1 w-16 h-16 rounded-lg shadow-2xl border border-white/15 rotate-12 flex items-center justify-center"
                        style={{ backgroundColor: `${mood.accentHex}33` }}
                      >
                        <Music2 size={22} className="text-white/80" />
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Recent Searches */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Recent Searches</h2>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearHistory()}
                  className="text-xs text-[var(--styopify-text-muted)] hover:text-red-400 flex items-center gap-1"
                >
                  <Trash2 size={12} /> Clear history
                </button>
              )}
            </div>
            {history.length === 0 ? (
              <p className="text-xs text-[var(--styopify-text-muted)]">
                Search for any song, artist, album, lyric line, or paste a Spotify / YouTube Music link.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {history.map((item) => (
                  <button
                    key={item.query}
                    type="button"
                    onClick={() => setQuery(item.query)}
                    className="px-3 py-1.5 text-xs bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] flex items-center gap-1.5"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  >
                    <Clock size={12} className="text-[var(--styopify-text-muted)]" />
                    {item.query}
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Artist Biography Panel */}
      {(bioLoading || artistBio || bioError) && (
        <div className="styopify-card p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm font-semibold flex items-center gap-2">
              <BookOpen size={15} style={{ color: accentColor }} />
              {bioLoading ? 'Loading artist biography...' : artistBio?.title || 'Artist Bio'}
            </div>
            <button
              type="button"
              onClick={() => {
                setArtistBio(null);
                setBioError(null);
              }}
              aria-label="Close artist biography"
              className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            >
              <X size={15} />
            </button>
          </div>
          {bioError && <p className="text-xs text-red-400">{bioError}</p>}
          {artistBio && (
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              {artistBio.thumbnailUrl && (
                <img
                  src={artistBio.thumbnailUrl}
                  alt={artistBio.title}
                  className="w-20 h-20 object-cover rounded-[var(--styopify-radius-sm)] shrink-0"
                />
              )}
              <div className="space-y-2 text-xs leading-relaxed text-[var(--styopify-text-muted)]">
                <p>{artistBio.extract}</p>
                <a
                  href={artistBio.wikipediaUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block font-medium hover:underline text-[var(--styopify-text)]"
                >
                  Read full biography →
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Collection Detail Drawer */}
      {(browseLoading || browseDetail) && (
        <section className="styopify-card p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Disc3 size={15} style={{ color: accentColor }} />
                {browseLoading ? 'Loading tracks...' : browseDetail?.title}
              </h2>
              {browseDetail?.subtitle && (
                <p className="text-xs text-[var(--styopify-text-muted)] mt-0.5">{browseDetail.subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setBrowseDetail(null)}
              aria-label="Close collection view"
              className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            >
              <X size={15} />
            </button>
          </div>
          {browseDetail && browseDetail.items.length > 0 && (
            <div className="divide-y divide-[var(--styopify-border)]">
              {browseDetail.items.slice(0, 15).map(renderOnlineRow)}
            </div>
          )}
        </section>
      )}

      {/* Tabbed Search Results Filter Bar */}
      {hasQuery && !loading && totalResults > 0 && (
        <div
          role="tablist"
          aria-label="Search result filters"
          className="flex flex-wrap items-center gap-1.5 border-b border-[var(--styopify-border)] pb-3"
        >
          {(
            [
              { id: 'all', label: `All (${totalResults})` },
              { id: 'songs', label: `Songs (${songItems.length})` },
              { id: 'videos', label: `Videos (${videoItems.length})` },
              { id: 'library', label: `Library (${localTracks.length})` },
              { id: 'playlists', label: `Playlists (${playlists.length})` },
            ] as Array<{ id: SearchResultTab; label: string }>
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className="px-3 py-1.5 text-xs font-medium styopify-transition"
                style={{
                  borderRadius: 'var(--styopify-radius-sm)',
                  backgroundColor: active ? accentColor : 'var(--styopify-surface)',
                  color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {errorMsg && hasQuery && !loading && (
        <div className="styopify-card p-4 text-xs text-red-400">{errorMsg}</div>
      )}

      {hasQuery && !loading && totalResults === 0 && !errorMsg && (
        <div className="styopify-card p-8 text-center space-y-1.5">
          <div className="text-sm font-medium">No matches found for "{query}"</div>
          <p className="text-xs text-[var(--styopify-text-muted)]">
            Try another title, toggle "Showing Alternate Versions", or paste a direct track/playlist URL.
          </p>
        </div>
      )}

      {/* Online Music & Video Results */}
      {hasQuery &&
        (activeTab === 'all' || activeTab === 'songs' || activeTab === 'videos') &&
        filteredOnline.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold">
                  {collectionHeader?.title || (activeTab === 'videos' ? 'Videos' : 'Songs & Results')}
                </h2>
                {collectionHeader?.subtitle && (
                  <p className="text-xs text-[var(--styopify-text-muted)]">{collectionHeader.subtitle}</p>
                )}
              </div>
              <span className="font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
                {filteredOnline.length} {filteredOnline.length === 1 ? 'result' : 'results'}
              </span>
            </div>

            <div className="styopify-card divide-y divide-[var(--styopify-border)]">
              {filteredOnline.map(renderOnlineRow)}
            </div>
          </section>
        )}

      {/* Local Library Matches */}
      {hasQuery && (activeTab === 'all' || activeTab === 'library') && localTracks.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="font-display text-sm font-bold">In Your Library ({localTracks.length})</h2>
          <div className="styopify-card divide-y divide-[var(--styopify-border)]">
            {localTracks.map((track) => (
              <div
                key={track.id}
                role="button"
                tabIndex={0}
                onClick={() => onPlayTrack(track.id, localTracks.map((t) => t.id))}
                className="p-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--styopify-surface-elevated)]/60"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1 text-left">
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    accent={track.accentColor}
                    className="w-10 h-10"
                    iconSize={16}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{track.title}</div>
                    <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                      {track.artist} · {track.album}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
                    {track.format} · {formatDuration(track.durationSec)}
                  </span>
                  <span
                    aria-hidden="true"
                    className="p-2 rounded-full"
                    style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
                  >
                    <Play size={13} fill="currentColor" />
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Playlist Matches */}
      {hasQuery && (activeTab === 'all' || activeTab === 'playlists') && playlists.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="font-display text-sm font-bold">Playlists ({playlists.length})</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {playlists.map((pl) => (
              <button
                key={pl.id}
                type="button"
                onClick={onOpenPlaylists}
                className="styopify-card p-3.5 text-left flex items-center gap-3 hover:bg-[var(--styopify-surface-elevated)]/70"
              >
                <TrackArtwork
                  src={pl.artworkUrl}
                  alt={pl.name}
                  accent={accentColor}
                  className="w-12 h-12"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">{pl.name}</div>
                  <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                    {pl.trackIds.length} tracks · {pl.description || 'Playlist'}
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
