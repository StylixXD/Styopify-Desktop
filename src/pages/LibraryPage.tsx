import { memo, useMemo, useRef, useState } from 'react';
import {
  Download,
  Edit3,
  FolderPlus,
  FolderSync,
  Heart,
  ListPlus,
  Play,
  PlayCircle,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { formatDuration } from '../core/queueLogic';
import {
  extractArtistTokens,
  formatTrackTechSummary,
  groupTracksByAlbum,
  groupTracksByArtist,
} from '../core/libraryGrouping';
import type { NavPage, Track, WatchedFolder } from '../core/types';
import { TrackArtwork } from '../components/TrackArtwork';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { TrackPlayingIndicator } from '../components/TrackPlayingIndicator';

interface LibraryPageProps {
  mode: Extract<NavPage, 'songs' | 'albums' | 'artists' | 'liked' | 'folders'>;
  tracks: Track[];
  folders: WatchedFolder[];
  currentTrackId: string | null;
  isPlaying?: boolean;
  accentColor: string;
  scanning: boolean;
  scanMessage: string | null;
  onPlayTrack: (trackId: string, queueIds?: string[]) => void;
  onPlayNext: (trackId: string) => void;
  onAddToQueue: (trackId: string) => void;
  onToggleLike: (track: Track) => void;
  onEditMetadata: (track: Track) => void;
  onRescanLibrary: () => Promise<void>;
  onImportFiles: (files: FileList | File[]) => Promise<void>;
  onImportLocalPaths?: (paths: string[], mode: 'in-place' | 'copy') => Promise<void>;
  onToggleFolderWatch: (folderId: string, enabled: boolean) => Promise<void>;
  onRemoveFolder?: (folderId: string) => Promise<void>;
}

interface LibraryTrackRowProps {
  track: Track;
  index: number;
  isCurrent: boolean;
  isPlaying: boolean;
  accentColor: string;
  onPlay: (trackId: string) => void;
  onToggleLike: (track: Track) => void;
  onPlayNext: (trackId: string) => void;
  onAddToQueue: (trackId: string) => void;
  onEditMetadata: (track: Track) => void;
}

const LibraryTrackRow = memo(function LibraryTrackRow({
  track,
  index,
  isCurrent,
  isPlaying,
  accentColor,
  onPlay,
  onToggleLike,
  onPlayNext,
  onAddToQueue,
  onEditMetadata,
}: LibraryTrackRowProps) {
  return (
    <tr
      className={`perf-row group hover:bg-[var(--styopify-surface-elevated)]/60 styopify-transition ${
        isCurrent ? 'bg-[var(--styopify-accent-soft)]/50' : ''
      }`}
    >
      <td className="py-2.5 pl-4 pr-2 font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
        {isCurrent ? <TrackPlayingIndicator isPlaying={isPlaying} color={accentColor} /> : index + 1}
      </td>
      <td className="py-2.5 px-2">
        <button
          type="button"
          onClick={() => onPlay(track.id)}
          className="flex items-center gap-3 text-left min-w-0"
        >
          <TrackArtwork
            src={track.artworkUrl}
            alt={track.title}
            accent={track.accentColor}
            className="w-10 h-10"
            iconSize={15}
          />
          <div className="min-w-0">
            <div
              className="font-medium truncate max-w-[260px]"
              style={isCurrent ? { color: accentColor } : undefined}
            >
              {track.title}
              {track.missing && ' (Missing)'}
            </div>
            <div className="text-xs text-[var(--styopify-text-muted)] truncate max-w-[260px]">
              {track.artist} · {track.genre}
            </div>
          </div>
        </button>
      </td>
      <td className="py-2.5 px-2 text-xs text-[var(--styopify-text-muted)] hidden md:table-cell max-w-[180px] truncate">
        {track.album}
      </td>
      <td className="py-2.5 px-2 text-xs font-mono-tabular text-[var(--styopify-text-muted)] hidden lg:table-cell whitespace-nowrap">
        {formatTrackTechSummary(track)}
      </td>
      <td className="py-2.5 px-2 text-right font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
        {formatDuration(track.durationSec)}
      </td>
      <td className="py-2.5 pl-2 pr-4">
        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => onToggleLike(track)}
            aria-label={track.liked ? `Unlike ${track.title}` : `Like ${track.title}`}
            className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded"
          >
            <Heart
              size={14}
              fill={track.liked ? accentColor : 'none'}
              style={track.liked ? { color: accentColor } : undefined}
            />
          </button>
          <button
            type="button"
            onClick={() => onPlayNext(track.id)}
            aria-label={`Play ${track.title} next`}
            title="Play next"
            className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded"
          >
            <PlayCircle size={14} />
          </button>
          <button
            type="button"
            onClick={() => onAddToQueue(track.id)}
            aria-label={`Add ${track.title} to queue`}
            title="Add to queue"
            className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded"
          >
            <ListPlus size={14} />
          </button>
          <button
            type="button"
            onClick={() => onEditMetadata(track)}
            aria-label={`Edit metadata for ${track.title}`}
            title="Edit metadata"
            className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded"
          >
            <Edit3 size={14} />
          </button>
          <a
            href={`/api/tracks/${encodeURIComponent(track.id)}/export`}
            download
            aria-label={`Export local audio file for ${track.title}`}
            title="Export local file"
            className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded"
          >
            <Download size={14} />
          </a>
        </div>
      </td>
    </tr>
  );
});

export function LibraryPage({
  mode,
  tracks,
  folders,
  currentTrackId,
  isPlaying = false,
  accentColor,
  scanning,
  scanMessage,
  onPlayTrack,
  onPlayNext,
  onAddToQueue,
  onToggleLike,
  onEditMetadata,
  onRescanLibrary,
  onImportFiles,
  onImportLocalPaths,
  onToggleFolderWatch,
  onRemoveFolder,
}: LibraryPageProps) {
  const [sortBy, setSortBy] = useState<'title' | 'artist' | 'album' | 'duration' | 'plays'>('title');
  const [genreFilter, setGenreFilter] = useState<string>('all');
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [importMode, setImportMode] = useState<'in-place' | 'copy'>('in-place');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const desktopBridge = (
    typeof window !== 'undefined'
      ? (window as unknown as {
          styopifyDesktop?: {
            pickLocalFiles?: () => Promise<string[]>;
            pickLocalFolder?: () => Promise<string[]>;
          };
        }).styopifyDesktop
      : undefined
  );

  const handlePickFiles = async () => {
    if (desktopBridge?.pickLocalFiles && onImportLocalPaths) {
      const picked = await desktopBridge.pickLocalFiles();
      if (picked && picked.length > 0) {
        await onImportLocalPaths(picked, importMode);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handlePickFolder = async () => {
    if (desktopBridge?.pickLocalFolder && onImportLocalPaths) {
      const picked = await desktopBridge.pickLocalFolder();
      if (picked && picked.length > 0) {
        await onImportLocalPaths(picked, importMode);
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const genres = useMemo(
    () => ['all', ...Array.from(new Set(tracks.map((t) => t.genre))).sort()],
    [tracks]
  );

  const visibleTracks = useMemo(() => {
    let list = mode === 'liked' ? tracks.filter((t) => t.liked) : [...tracks];
    if (genreFilter !== 'all') {
      list = list.filter((t) => t.genre === genreFilter);
    }
    if (mode === 'albums' && selectedGroup) {
      const targetKey = selectedGroup.trim().toLowerCase();
      list = list.filter((t) => ((t.album || '').trim() || 'Single').toLowerCase() === targetKey);
    }
    if (mode === 'artists' && selectedGroup) {
      const targetKey = selectedGroup.trim().toLowerCase();
      list = list.filter((t) =>
        extractArtistTokens(t.artist).some((tok) => tok.toLowerCase() === targetKey)
      );
    }
    list.sort((a, b) => {
      if (sortBy === 'artist') return a.artist.localeCompare(b.artist);
      if (sortBy === 'album') return a.album.localeCompare(b.album);
      if (sortBy === 'duration') return b.durationSec - a.durationSec;
      if (sortBy === 'plays') return b.playCount - a.playCount;
      return a.title.localeCompare(b.title);
    });
    return list;
  }, [tracks, mode, genreFilter, selectedGroup, sortBy]);

  const albums = useMemo(() => groupTracksByAlbum(tracks), [tracks]);

  const artists = useMemo(() => groupTracksByArtist(tracks), [tracks]);

  const totalStorageMb = useMemo(
    () => (tracks.reduce((acc, t) => acc + t.fileSize, 0) / (1024 * 1024)).toFixed(1),
    [tracks]
  );

  const titleByMode: Record<LibraryPageProps['mode'], string> = {
    songs: 'Local Songs',
    albums: 'Albums',
    artists: 'Artists',
    liked: 'Liked Music',
    folders: 'Your music folders',
  };

  return (
    <div
      className="space-y-6 pb-8"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) {
          void onImportFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold">{titleByMode[mode]}</h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1 font-mono-tabular">
            {visibleTracks.length} tracks · {totalStorageMb} MB in your library
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center p-0.5 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-[11px]"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            role="group"
            aria-label="Local import storage mode"
          >
            <button
              type="button"
              onClick={() => setImportMode('in-place')}
              aria-pressed={importMode === 'in-place'}
              className="px-2.5 py-1 font-medium transition-colors"
              style={{
                borderRadius: 'calc(var(--styopify-radius-sm) - 2px)',
                backgroundColor: importMode === 'in-place' ? accentColor : 'transparent',
                color: importMode === 'in-place' ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
              }}
              title="Index files directly from their original folder without duplicating audio"
            >
              Index in Place
            </button>
            <button
              type="button"
              onClick={() => setImportMode('copy')}
              aria-pressed={importMode === 'copy'}
              className="px-2.5 py-1 font-medium transition-colors"
              style={{
                borderRadius: 'calc(var(--styopify-radius-sm) - 2px)',
                backgroundColor: importMode === 'copy' ? accentColor : 'transparent',
                color: importMode === 'copy' ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
              }}
              title="Copy imported audio files into Styopify's managed library folder"
            >
              Copy to Library
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".flac,.wav,.mp3,.ogg,.opus,.m4a,.aac,.webm,.aiff,.aif,.alac"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void onImportFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void onImportFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => void handlePickFiles()}
            className="px-3.5 py-2 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap styopify-transition"
            style={{ borderRadius: 'var(--styopify-radius-sm)', backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
          >
            <Upload size={14} /> Import Files
          </button>
          <button
            type="button"
            onClick={() => void handlePickFolder()}
            className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] flex items-center gap-1.5 whitespace-nowrap styopify-transition"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <FolderPlus size={14} /> Add Folder
          </button>
          <button
            type="button"
            onClick={() => void onRescanLibrary()}
            disabled={scanning}
            className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <RefreshCw size={14} className={scanning ? 'animate-spin' : ''} />
            {scanning ? 'Scanning...' : 'Rescan Library'}
          </button>
        </div>
      </div>

      {scanMessage && (
        <div role="status" className="styopify-card px-4 py-2.5 text-xs text-[var(--styopify-text-muted)]">
          {scanMessage}
        </div>
      )}

      {dragOver && (
        <div
          className="p-8 border-2 border-dashed text-center text-sm font-medium"
          style={{ borderColor: accentColor, borderRadius: 'var(--styopify-radius)' }}
        >
          Drop MP3, FLAC, WAV, M4A, AAC, OGG, OPUS, AIFF, or ALAC files here to import into your library
        </div>
      )}

      {/* Folders & Library Management View */}
      {mode === 'folders' && (
        <section className="space-y-4">
          {folders.length === 0 ? (
            <div className="styopify-card p-6 text-center space-y-2">
              <div className="text-sm font-medium">No music folders connected yet</div>
              <p className="text-xs text-[var(--styopify-text-muted)]">
                Add a folder or import local audio files to build your offline collection.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {folders.map((folder) => (
                <div key={folder.id} className="styopify-card p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold flex items-center gap-2">
                        <FolderSync size={16} style={{ color: accentColor }} />
                        <span className="truncate">{folder.label}</span>
                      </div>
                      <div className="text-xs text-[var(--styopify-text-muted)] mt-1">
                        {folder.trackCount} {folder.trackCount === 1 ? 'song' : 'songs'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 text-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => void onRescanLibrary()}
                        disabled={scanning}
                        className="px-2.5 py-1 rounded bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] hover:opacity-90 disabled:opacity-50"
                      >
                        Rescan
                      </button>
                      <span className="text-[var(--styopify-text-muted)]">Watch</span>
                      <ToggleSwitch
                        size="sm"
                        checked={folder.watchEnabled}
                        onChange={(checked) => void onToggleFolderWatch(folder.id, checked)}
                        ariaLabel={`Monitor ${folder.label}`}
                      />
                      {onRemoveFolder && folder.id !== 'folder-default' && (
                        <button
                          type="button"
                          onClick={() => void onRemoveFolder(folder.id)}
                          aria-label={`Remove watched folder ${folder.label}`}
                          title="Remove folder from library"
                          className="p-1.5 text-[var(--styopify-text-muted)] hover:text-red-400 rounded transition-colors"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                  <details className="advanced-details">
                    <summary>Folder details</summary>
                    <div className="advanced-details__body space-y-1 text-[11px] text-[var(--styopify-text-muted)]">
                      <div className="font-mono-tabular break-all">{folder.path}</div>
                      <div>
                        Last scanned:{' '}
                        {folder.lastScannedAt
                          ? new Date(folder.lastScannedAt).toLocaleString([], {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })
                          : 'Not scanned yet'}
                      </div>
                    </div>
                  </details>
                </div>
              ))}
            </div>
          )}

          <details className="advanced-details">
            <summary>Import options &amp; supported formats</summary>
            <p className="advanced-details__body text-xs text-[var(--styopify-text-muted)] leading-relaxed">
              Choose <strong>Index in Place</strong> to reference existing folders without duplicating audio files, or <strong>Copy to Library</strong> to keep managed copies inside Styopify. Supported formats: MP3, FLAC, WAV, M4A, AAC, OGG Vorbis, Opus, AIFF, ALAC, and WebM audio.
            </p>
          </details>
        </section>
      )}

      {/* Albums Grid */}
      {mode === 'albums' && (
        <section className="space-y-4">
          {selectedGroup && (
            <button
              type="button"
              onClick={() => setSelectedGroup(null)}
              className="text-xs font-medium hover:underline"
              style={{ color: accentColor }}
            >
              ← All Albums
            </button>
          )}
          {!selectedGroup && (
            <div className="discovery-grid">
              {albums.map((alb) => (
                <article key={alb.key} className="discovery-card discovery-card--tile">
                  <button
                    type="button"
                    onClick={() => setSelectedGroup(alb.name)}
                    className="discovery-card__play"
                  >
                    <span className="discovery-card__art">
                      <TrackArtwork
                        src={alb.artworkUrl}
                        alt={alb.name}
                        accent={alb.accent}
                        className="w-full h-full"
                        iconSize={32}
                      />
                      <span className="discovery-card__play-icon" aria-hidden="true">
                        <Play size={18} fill="currentColor" />
                      </span>
                    </span>
                    <span className="discovery-card__copy">
                      <span className="discovery-card__title" title={alb.name}>
                        {alb.name}
                      </span>
                      <span className="discovery-card__artist" title={alb.artist}>
                        {alb.artist} · {alb.count} {alb.count === 1 ? 'song' : 'songs'}
                      </span>
                    </span>
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Artists Grid */}
      {mode === 'artists' && (
        <section className="space-y-4">
          {selectedGroup && (
            <button
              type="button"
              onClick={() => setSelectedGroup(null)}
              className="text-xs font-medium hover:underline"
              style={{ color: accentColor }}
            >
              ← All Artists
            </button>
          )}
          {!selectedGroup && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
              {artists.map((art) => (
                <button
                  key={art.key}
                  type="button"
                  onClick={() => setSelectedGroup(art.name)}
                  className="p-3.5 text-left rounded-[var(--styopify-radius)] hover:bg-[var(--styopify-surface)] styopify-transition flex items-center gap-3.5"
                >
                  <TrackArtwork
                    src={art.artworkUrl}
                    alt={art.name}
                    accent={art.accent}
                    className="w-14 h-14 rounded-full"
                    iconSize={22}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{art.name}</div>
                    <div className="text-xs text-[var(--styopify-text-muted)]">
                      {art.count} {art.count === 1 ? 'song' : 'songs'} · {art.albums.size} {art.albums.size === 1 ? 'album' : 'albums'}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Track Table (Shown for songs, liked, folders, or drilled-down album/artist) */}
      {(mode === 'songs' || mode === 'liked' || mode === 'folders' || selectedGroup !== null) && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="library-sort" className="text-[var(--styopify-text-muted)]">
                Sort
              </label>
              <select
                id="library-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="px-2.5 py-1.5 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-xs"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <option value="title">Title</option>
                <option value="artist">Artist</option>
                <option value="album">Album</option>
                <option value="duration">Duration</option>
                <option value="plays">Most Played</option>
              </select>

              <label htmlFor="library-genre" className="text-[var(--styopify-text-muted)] ml-2">
                Genre
              </label>
              <select
                id="library-genre"
                value={genreFilter}
                onChange={(e) => setGenreFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-xs"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                {genres.map((g) => (
                  <option key={g} value={g}>
                    {g === 'all' ? 'All Genres' : g}
                  </option>
                ))}
              </select>
            </div>

            {visibleTracks.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onPlayTrack(
                    visibleTracks[0].id,
                    visibleTracks.map((t) => t.id)
                  )
                }
                className="px-3 py-1.5 text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] flex items-center gap-1.5"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <Play size={13} /> Play All ({visibleTracks.length})
              </button>
            )}
          </div>

          {visibleTracks.length === 0 ? (
            <div className="styopify-card p-10 text-center space-y-3">
              <p className="text-sm text-[var(--styopify-text-muted)]">
                {mode === 'liked'
                  ? 'No liked tracks yet. Click the heart icon on any track to save it here.'
                  : tracks.length === 0
                    ? 'Your local library is empty. Import audio files or drag folders anywhere onto Styopify.'
                    : 'No tracks match your current filter.'}
              </p>
              {mode !== 'liked' && tracks.length === 0 && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    backgroundColor: accentColor,
                    color: 'var(--styopify-accent-ink)',
                  }}
                >
                  <Upload size={14} /> Import Audio Files
                </button>
              )}
            </div>
          ) : (
            <div className="styopify-card overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--styopify-border)] text-[11px] font-medium text-[var(--styopify-text-muted)]">
                    <th className="py-2.5 pl-4 pr-2 w-10">#</th>
                    <th className="py-2.5 px-2">Track</th>
                    <th className="py-2.5 px-2 hidden md:table-cell">Album</th>
                    <th className="py-2.5 px-2 hidden lg:table-cell">Format</th>
                    <th className="py-2.5 px-2 text-right">Time</th>
                    <th className="py-2.5 pl-2 pr-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--styopify-border)] text-sm">
                  {visibleTracks.map((track, idx) => (
                    <LibraryTrackRow
                      key={track.id}
                      track={track}
                      index={idx}
                      isCurrent={track.id === currentTrackId}
                      isPlaying={isPlaying}
                      accentColor={accentColor}
                      onPlay={(id) => onPlayTrack(id, visibleTracks.map((t) => t.id))}
                      onToggleLike={onToggleLike}
                      onPlayNext={onPlayNext}
                      onAddToQueue={onAddToQueue}
                      onEditMetadata={onEditMetadata}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
