import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Rss,
  Search,
  ChevronLeft,
} from 'lucide-react';
import { api } from '../api/client';
import type { PodcastEpisode, PodcastShow, Track } from '../core/types';

interface PodcastsPageProps {
  accentColor: string;
  currentTrack: Track | null;
  isPlaying: boolean;
  playbackSpeed: number;
  onChangePlaybackSpeed: (speed: number) => void;
  onPlayPodcastEpisode: (episode: PodcastEpisode, show: PodcastShow) => void;
  onTogglePlay: () => void;
  onShowToast: (msg: string) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2];

function formatDuration(sec?: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  if (s <= 0) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)} min`;
}

function formatDate(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function PodcastsPage({
  accentColor,
  currentTrack,
  isPlaying,
  playbackSpeed,
  onChangePlaybackSpeed,
  onPlayPodcastEpisode,
  onTogglePlay,
  onShowToast,
}: PodcastsPageProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<Array<{ id: string; label: string; query: string; genreId: number }>>([]);
  const [activeCategoryId, setActiveCategoryId] = useState<string>('technology');
  const [featured, setFeatured] = useState<PodcastShow[]>([]);
  const [trending, setTrending] = useState<PodcastShow[]>([]);
  const [categoryShows, setCategoryShows] = useState<PodcastShow[]>([]);
  const [following, setFollowing] = useState<PodcastShow[]>([]);
  const [continueListening, setContinueListening] = useState<Array<{ episode: PodcastEpisode; show: PodcastShow }>>([]);

  // In-page filter (Discover default vs Following filter — NO separate sidebar split)
  const [filterMode, setFilterMode] = useState<'discover' | 'following'>('discover');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PodcastShow[] | null>(null);
  const [searching, setSearching] = useState(false);

  // Manual RSS URL input
  const [rssOpen, setRssOpen] = useState(false);
  const [rssUrl, setRssUrl] = useState('');
  const [addingRss, setAddingRss] = useState(false);

  // Active show detail view
  const [selectedShow, setSelectedShow] = useState<PodcastShow | null>(null);
  const [showEpisodes, setShowEpisodes] = useState<PodcastEpisode[]>([]);
  const [loadingShow, setLoadingShow] = useState(false);

  const loadDiscovery = useCallback(async (catId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getPodcastDiscover(catId);
      setCategories(res.categories);
      setActiveCategoryId(res.activeCategory.id);
      setFeatured(res.featured);
      setTrending(res.trending);
      setCategoryShows(res.categoryShows);
      setFollowing(res.following);
      setContinueListening(res.continueListening);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load podcast discovery.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDiscovery();
  }, [loadDiscovery]);

  const handleSelectCategory = async (catId: string) => {
    setActiveCategoryId(catId);
    try {
      const res = await api.getPodcastDiscover(catId);
      setCategoryShows(res.categoryShows);
      setFollowing(res.following);
      setContinueListening(res.continueListening);
    } catch {
      // keep existing items
    }
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    if (/^https?:\/\//i.test(q)) {
      await handleAddRssUrl(q);
      return;
    }
    setSearching(true);
    try {
      const res = await api.searchPodcasts(q);
      setSearchResults(res.shows);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Podcast search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleAddRssUrl = async (urlInput?: string) => {
    const target = (urlInput ?? rssUrl).trim();
    if (!target) return;
    setAddingRss(true);
    try {
      const res = await api.addPodcastFeed(target, true);
      setRssUrl('');
      setRssOpen(false);
      setSelectedShow(res.show);
      setShowEpisodes(res.episodes);
      setFollowing((prev) =>
        prev.some((s) => s.id === res.show.id) ? prev : [res.show, ...prev]
      );
      onShowToast(`Added "${res.show.title}" (${res.episodes.length} episodes).`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Failed to parse RSS feed.');
    } finally {
      setAddingRss(false);
    }
  };

  const openShowDetail = async (show: PodcastShow, refresh = false) => {
    setSelectedShow(show);
    setLoadingShow(true);
    try {
      const res = await api.getPodcastShow(show.id, show.feedUrl, refresh);
      setSelectedShow(res.show);
      setShowEpisodes(res.episodes);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Unable to load episodes for this show.');
    } finally {
      setLoadingShow(false);
    }
  };

  const handleToggleSubscribe = async (show: PodcastShow) => {
    const next = !show.followed;
    try {
      // Ensure the show exists in the local DB first: discovery results carry
      // their own directory id, while persistence keys off the feed URL.
      let targetId = show.id;
      if (next) {
        const added = await api.addPodcastFeed(show.feedUrl, true, show.artworkUrl);
        if (added.show) targetId = added.show.id;
      }
      if (!next && (!selectedShow || selectedShow.id !== show.id)) {
        const added = await api.addPodcastFeed(show.feedUrl, false, show.artworkUrl);
        if (added.show) targetId = added.show.id;
      }
      const res = await api.setPodcastSubscription(targetId, next);
      setFollowing(res.following);
      const matches = (s: PodcastShow) => s.id === show.id || s.feedUrl === show.feedUrl;
      const syncList = (list: PodcastShow[]) =>
        list.map((s) => (matches(s) ? { ...s, followed: next } : s));
      setFeatured(syncList);
      setTrending(syncList);
      setCategoryShows(syncList);
      setSearchResults((prev) => (prev ? syncList(prev) : null));
      setSelectedShow((prev) => (prev && matches(prev) ? { ...prev, followed: next } : prev));
      onShowToast(next ? `Following "${show.title}"` : `Unfollowed "${show.title}"`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Unable to update subscription.');
    }
  };

  // Show Detail View
  if (selectedShow) {
    return (
      <div className="space-y-6 pb-8">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setSelectedShow(null)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            Back to Podcasts
          </button>

          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--styopify-text-muted)] mr-1">Speed</span>
            {SPEED_OPTIONS.map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => onChangePlaybackSpeed(sp)}
                className={`px-2 py-1 text-xs rounded-md tabular-nums transition-colors ${
                  Math.abs(playbackSpeed - sp) < 0.05
                    ? 'font-semibold'
                    : 'text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] bg-[var(--styopify-surface-elevated)]/60'
                }`}
                style={
                  Math.abs(playbackSpeed - sp) < 0.05
                    ? { backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }
                    : undefined
                }
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>

        {/* Show Hero */}
        <div className="flex flex-col sm:flex-row gap-6 items-start">
          <div className="w-44 h-44 rounded-xl overflow-hidden shrink-0 bg-[var(--styopify-surface-elevated)] shadow-lg">
            {selectedShow.artworkUrl ? (
              <img
                src={selectedShow.artworkUrl}
                alt={selectedShow.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <Radio className="w-12 h-12 text-[var(--styopify-text-muted)]" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-2.5">
            <p className="text-xs font-medium uppercase tracking-wider text-[var(--styopify-text-muted)]">
              {selectedShow.categories[0] || 'Podcast'}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--styopify-text)] leading-tight">
              {selectedShow.title}
            </h1>
            <p className="text-sm text-[var(--styopify-text-muted)]">
              {selectedShow.author} · {showEpisodes.length || selectedShow.episodeCount} episodes
            </p>
            {selectedShow.description && (
              <p className="text-sm text-[var(--styopify-text-muted)] line-clamp-3 max-w-3xl leading-relaxed">
                {selectedShow.description}
              </p>
            )}
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => void handleToggleSubscribe(selectedShow)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors"
                style={
                  selectedShow.followed
                    ? { backgroundColor: 'var(--styopify-surface-elevated)', color: 'var(--styopify-text)' }
                    : { backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }
                }
              >
                {selectedShow.followed ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                {selectedShow.followed ? 'Following' : 'Follow Show'}
              </button>
              <button
                type="button"
                onClick={() => void openShowDetail(selectedShow, true)}
                disabled={loadingShow}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingShow ? 'animate-spin' : ''}`} />
                Refresh Feed
              </button>
            </div>
          </div>
        </div>

        {/* Episodes List */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-[var(--styopify-text-muted)]">
            Episodes
          </h2>
          {loadingShow && showEpisodes.length === 0 ? (
            <div className="py-12 text-center text-sm text-[var(--styopify-text-muted)]">
              Loading episodes from RSS feed...
            </div>
          ) : showEpisodes.length === 0 ? (
            <div className="py-12 text-center text-sm text-[var(--styopify-text-muted)]">
              No playable audio episodes found in this feed.
            </div>
          ) : (
            <div className="divide-y divide-[var(--styopify-border)]/60 rounded-xl bg-[var(--styopify-surface)]/50 border border-[var(--styopify-border)]/60">
              {showEpisodes.map((ep) => {
                const trackId = ep.id;
                const isActive = currentTrack?.id === trackId;
                const pct =
                  ep.durationSec > 0 && ep.resumePosSec
                    ? Math.min(100, Math.round((ep.resumePosSec / ep.durationSec) * 100))
                    : 0;
                return (
                  <div
                    key={ep.id}
                    className="p-4 flex items-start gap-4 hover:bg-[var(--styopify-surface-elevated)]/45 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => (isActive ? onTogglePlay() : onPlayPodcastEpisode(ep, selectedShow))}
                      className="w-10 h-10 rounded-full shrink-0 flex items-center justify-center mt-0.5 transition-transform hover:scale-105"
                      style={{
                        backgroundColor: isActive ? accentColor : 'var(--styopify-surface-elevated)',
                        color: isActive ? 'var(--styopify-accent-ink)' : 'var(--styopify-text)',
                      }}
                      aria-label={isActive && isPlaying ? `Pause ${ep.title}` : `Play ${ep.title}`}
                    >
                      {isActive && isPlaying ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4 ml-0.5" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-3">
                        <h3
                          className="text-sm font-semibold truncate"
                          style={isActive ? { color: accentColor } : undefined}
                        >
                          {ep.title}
                        </h3>
                        <span className="text-xs text-[var(--styopify-text-muted)] shrink-0 tabular-nums">
                          {[formatDate(ep.publishedAt || undefined), formatDuration(ep.durationSec)]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                      {ep.description && (
                        <p className="text-xs text-[var(--styopify-text-muted)] line-clamp-2 leading-relaxed">
                          {ep.description}
                        </p>
                      )}
                      {pct > 0 && !ep.completed && (
                        <div className="flex items-center gap-2 pt-1 max-w-xs">
                          <div className="h-1 flex-1 rounded-full bg-[var(--styopify-surface-elevated)] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${pct}%`, backgroundColor: accentColor }}
                            />
                          </div>
                          <span className="text-[11px] text-[var(--styopify-text-muted)] tabular-nums">
                            {pct}%
                          </span>
                        </div>
                      )}
                      {ep.completed && (
                        <p className="text-[11px] text-emerald-400 font-medium">Completed</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  const renderShowCard = (show: PodcastShow) => (
    <button
      key={show.id}
      type="button"
      onClick={() => void openShowDetail(show)}
      className="group text-left flex flex-col gap-2.5 focus:outline-none"
    >
      <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[var(--styopify-surface-elevated)]">
        {show.artworkUrl ? (
          <img
            src={show.artworkUrl}
            alt={show.title}
            loading="lazy"
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Radio className="w-8 h-8 text-[var(--styopify-text-muted)]" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-[var(--styopify-text)] truncate group-hover:underline">
          {show.title}
        </p>
        <p className="text-xs text-[var(--styopify-text-muted)] truncate mt-0.5">
          {show.author}
          {show.categories[0] ? ` · ${show.categories[0]}` : ''}
        </p>
      </div>
    </button>
  );

  return (
    <div className="space-y-8 pb-8">
      {/* Header & Search */}
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--styopify-text)]">
            Podcasts
          </h1>
          <p className="text-sm text-[var(--styopify-text-muted)] mt-1">
            Discover shows, follow creators, or subscribe directly via RSS.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <form onSubmit={handleSearchSubmit} className="relative">
            <Search className="w-4 h-4 text-[var(--styopify-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value.trim()) setSearchResults(null);
              }}
              placeholder="Search shows or paste RSS URL..."
              className="pl-9 pr-3 py-2 text-sm rounded-lg bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-[var(--styopify-text)] placeholder:text-[var(--styopify-text-muted)] w-64 sm:w-72 focus:outline-none focus:border-[var(--styopify-accent)]"
            />
          </form>

          <button
            type="button"
            onClick={() => setRssOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-[var(--styopify-text)] hover:bg-[var(--styopify-surface-elevated)] transition-colors"
          >
            <Rss className="w-3.5 h-3.5" />
            Add RSS
          </button>

          <div className="inline-flex rounded-lg bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFilterMode('discover')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                filterMode === 'discover' ? '' : 'text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]'
              }`}
              style={
                filterMode === 'discover'
                  ? { backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }
                  : undefined
              }
            >
              Discover
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('following')}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors tabular-nums ${
                filterMode === 'following' ? '' : 'text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]'
              }`}
              style={
                filterMode === 'following'
                  ? { backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }
                  : undefined
              }
            >
              Following ({following.length})
            </button>
          </div>
        </div>
      </header>

      {/* Expandable RSS URL Input */}
      {rssOpen && (
        <div className="p-4 rounded-xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            type="url"
            value={rssUrl}
            onChange={(e) => setRssUrl(e.target.value)}
            placeholder="https://feeds.example.com/show.xml"
            className="flex-1 px-3 py-2 text-sm rounded-lg bg-[var(--styopify-bg)] border border-[var(--styopify-border)] text-[var(--styopify-text)] focus:outline-none focus:border-[var(--styopify-accent)]"
          />
          <button
            type="button"
            disabled={addingRss || !rssUrl.trim()}
            onClick={() => void handleAddRssUrl()}
            className="px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-50"
            style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
          >
            {addingRss ? 'Loading Feed...' : 'Subscribe'}
          </button>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadDiscovery(activeCategoryId)}
            className="px-3 py-1.5 rounded-lg bg-[var(--styopify-surface-elevated)] text-xs font-medium text-[var(--styopify-text)]"
          >
            Retry
          </button>
        </div>
      )}

      {/* Search Results */}
      {searchResults !== null ? (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[var(--styopify-text)]">
              {searching ? 'Searching podcasts...' : `Search Results (${searchResults.length})`}
            </h2>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchResults(null);
              }}
              className="text-xs text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            >
              Clear Search
            </button>
          </div>
          {searchResults.length === 0 ? (
            <p className="text-sm text-[var(--styopify-text-muted)]">
              No matching podcasts found. You can also paste any RSS feed URL above.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
              {searchResults.map(renderShowCard)}
            </div>
          )}
        </section>
      ) : filterMode === 'following' ? (
        <section className="space-y-4">
          <h2 className="text-base font-semibold text-[var(--styopify-text)]">Following Shows</h2>
          {following.length === 0 ? (
            <div className="py-12 rounded-xl border border-dashed border-[var(--styopify-border)] text-center space-y-2">
              <p className="text-sm font-medium text-[var(--styopify-text)]">
                You are not following any podcasts yet.
              </p>
              <p className="text-xs text-[var(--styopify-text-muted)]">
                Browse Discover or click Add RSS to follow your favorite shows.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
              {following.map(renderShowCard)}
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Continue Listening */}
          {continueListening.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-[var(--styopify-text)] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[var(--styopify-text-muted)]" />
                Continue Listening
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {continueListening.slice(0, 6).map(({ episode, show }) => {
                  const pct =
                    episode.durationSec > 0 && episode.resumePosSec
                      ? Math.min(100, Math.round((episode.resumePosSec / episode.durationSec) * 100))
                      : 0;
                  return (
                    <div
                      key={episode.id}
                      className="p-3 rounded-xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)]/70 flex items-center gap-3 hover:bg-[var(--styopify-surface-elevated)]/60 transition-colors"
                    >
                      <img
                        src={episode.artworkUrl || show.artworkUrl}
                        alt={episode.title}
                        className="w-12 h-12 rounded-lg object-cover shrink-0 bg-[var(--styopify-surface-elevated)]"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold truncate text-[var(--styopify-text)]">
                          {episode.title}
                        </p>
                        <p className="text-xs text-[var(--styopify-text-muted)] truncate">{show.title}</p>
                        <div className="mt-1.5 h-1 rounded-full bg-[var(--styopify-surface-elevated)] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, backgroundColor: accentColor }}
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onPlayPodcastEpisode(episode, show)}
                        className="w-9 h-9 rounded-full shrink-0 flex items-center justify-center"
                        style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
                        aria-label={`Resume ${episode.title}`}
                      >
                        <Play className="w-4 h-4 ml-0.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Following quick row inside Discover (no separate sidebar tab!) */}
          {following.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-[var(--styopify-text)]">Your Shows</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
                {following.slice(0, 6).map(renderShowCard)}
              </div>
            </section>
          )}

          {/* Featured Shows */}
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-[var(--styopify-text)]">Featured Shows</h2>
            {loading && featured.length === 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="space-y-2">
                    <div className="aspect-square rounded-xl bg-[var(--styopify-surface-elevated)]/60 animate-pulse" />
                    <div className="h-3.5 w-3/4 rounded bg-[var(--styopify-surface-elevated)]/60 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
                {featured.slice(0, 6).map(renderShowCard)}
              </div>
            )}
          </section>

          {/* Trending */}
          {trending.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-[var(--styopify-text)]">Trending</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
                {trending.slice(0, 6).map(renderShowCard)}
              </div>
            </section>
          )}

          {/* Browse by Category */}
          {categories.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold text-[var(--styopify-text)]">Browse Categories</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {categories.map((cat) => {
                  const active = cat.id === activeCategoryId;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => void handleSelectCategory(cat.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        active
                          ? ''
                          : 'bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]'
                      }`}
                      style={
                        active
                          ? { backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }
                          : undefined
                      }
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-5">
                {categoryShows.slice(0, 12).map(renderShowCard)}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
