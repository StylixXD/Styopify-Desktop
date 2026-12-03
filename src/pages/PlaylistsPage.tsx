import { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Edit3,
  FileDown,
  GripVertical,
  Link2,
  Loader2,
  Play,
  Plus,
  Shuffle,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { parseExternalPlaylistText } from '../core/desktopParityLogic';
import { formatDuration } from '../core/queueLogic';
import type { Playlist, PlaylistStyle, Track } from '../core/types';
import { TrackArtwork } from '../components/TrackArtwork';

interface PlaylistsPageProps {
  playlists: Playlist[];
  tracks: Track[];
  tracksById: Map<string, Track>;
  accentColor: string;
  playlistStyle: PlaylistStyle;
  onChangePlaylistStyle: (next: PlaylistStyle) => Promise<void>;
  onPlayTrack: (trackId: string, queueIds?: string[]) => void;
  onCreatePlaylist: (name: string, description: string, trackIds: string[]) => Promise<string | null>;
  onUpdatePlaylist: (
    id: string,
    patch: { name?: string; description?: string; trackIds?: string[] }
  ) => Promise<void>;
  onDeletePlaylist: (id: string) => Promise<void>;
  onDownloadPlaylist: (
    playlistId: string
  ) => Promise<{ queuedCount: number; alreadyLocalCount: number } | null>;
  onOpenDownloads: () => void;
  onPlaylistsAndTracksUpdated: (playlists: Playlist[], tracks?: Track[]) => void;
}

export function PlaylistsPage({
  playlists,
  tracks,
  tracksById,
  accentColor,
  playlistStyle,
  onChangePlaylistStyle,
  onPlayTrack,
  onCreatePlaylist,
  onUpdatePlaylist,
  onDeletePlaylist,
  onDownloadPlaylist,
  onOpenDownloads,
  onPlaylistsAndTracksUpdated,
}: PlaylistsPageProps) {
  const [selectedId, setSelectedId] = useState<string | null>(playlists[0]?.id || null);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);
  const [showUrlImport, setShowUrlImport] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importingUrl, setImportingUrl] = useState(false);
  const [queueingDownload, setQueueingDownload] = useState(false);
  const [showDownloadsShortcut, setShowDownloadsShortcut] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  const selected = useMemo(
    () => playlists.find((p) => p.id === selectedId) || playlists[0] || null,
    [playlists, selectedId]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const id = await onCreatePlaylist(newName.trim(), newDesc.trim(), []);
    if (id) setSelectedId(id);
    setNewName('');
    setNewDesc('');
    setCreating(false);
    setStatusMsg('Playlist created and persisted in SQLite.');
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importUrl.trim()) return;
    setImportingUrl(true);
    setStatusMsg(null);
    try {
      const res = await api.importPlaylistUrl(importUrl.trim(), false, 320);
      onPlaylistsAndTracksUpdated(res.playlists, res.tracks);
      if (res.playlistId) setSelectedId(res.playlistId);
      setImportUrl('');
      setShowUrlImport(false);
      const noteSuffix = res.note ? ` ${res.note}` : '';
      const dedupDetail =
        typeof res.addedCount === 'number' && typeof res.alreadyInLibraryCount === 'number'
          ? ` (${res.addedCount} added, ${res.alreadyInLibraryCount} already in library)`
          : '';
      setShowDownloadsShortcut(false);
      setStatusMsg(
        `Imported "${res.playlistName}" with ${res.trackCount} playable tracks${dedupDetail}.${noteSuffix}`
      );
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'Unable to import playlist URL right now.'
      );
    } finally {
      setImportingUrl(false);
    }
  };

  const handleDownloadPlaylistToApp = async () => {
    if (!selected || selected.trackIds.length === 0 || queueingDownload) return;
    setQueueingDownload(true);
    setStatusMsg(null);
    setShowDownloadsShortcut(false);
    try {
      const res = await onDownloadPlaylist(selected.id);
      if (res && res.queuedCount > 0) {
        setShowDownloadsShortcut(true);
        setStatusMsg(
          `Queued ${res.queuedCount} ${res.queuedCount === 1 ? 'track' : 'tracks'} from "${selected.name}" into Styopify Downloads.`
        );
      } else if (res && res.alreadyLocalCount > 0) {
        setStatusMsg(
          `All ${res.alreadyLocalCount} tracks in "${selected.name}" are already downloaded in your local library.`
        );
      }
    } finally {
      setQueueingDownload(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !editName.trim()) return;
    await onUpdatePlaylist(selected.id, { name: editName.trim(), description: editDesc.trim() });
    setEditingMeta(false);
    setStatusMsg('Playlist details updated.');
  };

  const handleAddTrack = async (trackId: string) => {
    if (!selected || selected.trackIds.includes(trackId)) return;
    await onUpdatePlaylist(selected.id, { trackIds: [...selected.trackIds, trackId] });
  };

  const handleRemoveTrack = async (trackId: string) => {
    if (!selected) return;
    await onUpdatePlaylist(selected.id, {
      trackIds: selected.trackIds.filter((id) => id !== trackId),
    });
  };

  const handleMoveTrack = async (index: number, delta: number) => {
    if (!selected) return;
    const target = index + delta;
    if (target < 0 || target >= selected.trackIds.length) return;
    const next = [...selected.trackIds];
    [next[index], next[target]] = [next[target], next[index]];
    await onUpdatePlaylist(selected.id, { trackIds: next });
  };

  const handleDropReorder = async (targetIndex: number) => {
    if (!selected || dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      return;
    }
    const next = [...selected.trackIds];
    const [moved] = next.splice(dragIndex, 1);
    next.splice(targetIndex, 0, moved);
    setDragIndex(null);
    await onUpdatePlaylist(selected.id, { trackIds: next });
  };

  const handleExportM3u = () => {
    if (!selected) return;
    const lines = ['#EXTM3U', `#PLAYLIST:${selected.name}`];
    for (const id of selected.trackIds) {
      const t = tracksById.get(id);
      if (t) {
        lines.push(`#EXTINF:${Math.round(t.durationSec)},${t.artist} - ${t.title}`);
        lines.push(t.filePath);
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'audio/x-mpegurl' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selected.name}.m3u8`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg(`Exported ${selected.name}.m3u8`);
  };

  // Imports ALL tracks from M3U/M3U8, CSV, JSON, or plain tracklist as immediately playable entries
  const handleImportExternalPlaylist = async (file: File) => {
    try {
      const text = await file.text();
      const entries = parseExternalPlaylistText(text);
      const plName = file.name.replace(/\.[^.]+$/, '');
      if (entries.length === 0) {
        setStatusMsg(`No tracks could be parsed from "${file.name}".`);
        return;
      }
      const res = await api.importPlaylistEntries({
        name: plName,
        description: `Imported from ${file.name} (${entries.length} tracks)`,
        entries,
      });
      onPlaylistsAndTracksUpdated(res.playlists, res.tracks);
      if (res.playlistId) setSelectedId(res.playlistId);
      setStatusMsg(`Imported "${plName}" with ${res.trackCount} playable tracks.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to import playlist file.');
    }
  };

  const selectedTotalSec = useMemo(() => {
    if (!selected) return 0;
    return selected.trackIds.reduce((sum, id) => sum + (tracksById.get(id)?.durationSec || 0), 0);
  }, [selected, tracksById]);

  const handleShufflePlaySelected = () => {
    if (!selected || selected.trackIds.length === 0) return;
    const shuffled = [...selected.trackIds].sort(() => Math.random() - 0.5);
    onPlayTrack(shuffled[0], shuffled);
  };

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Playlists</h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
            Create, drag-reorder, import any public playlist URL, or import M3U / CSV / JSON tracklists.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Playlist Styles Switcher */}
          <div
            role="group"
            aria-label="Playlist display style"
            className="flex items-center gap-1 p-1 bg-[var(--styopify-surface)] border border-[var(--styopify-border)]"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            {(
              [
                { id: 'flow', label: 'Flow' },
                { id: 'classic', label: 'Classic' },
                { id: 'minimal', label: 'Minimal' },
              ] as Array<{ id: PlaylistStyle; label: string }>
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => void onChangePlaylistStyle(st.id)}
                className="px-2.5 py-1 text-[11px] font-medium styopify-transition"
                style={{
                  borderRadius: 'calc(var(--styopify-radius-sm) - 3px)',
                  backgroundColor: playlistStyle === st.id ? accentColor : 'transparent',
                  color:
                    playlistStyle === st.id ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                }}
              >
                {st.label}
              </button>
            ))}
          </div>

          <input
            ref={importRef}
            type="file"
            accept=".m3u,.m3u8,.csv,.json,.txt"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportExternalPlaylist(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => setShowUrlImport((v) => !v)}
            className="px-3 py-2 text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] flex items-center gap-1.5 whitespace-nowrap"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <Link2 size={13} /> Import URL
          </button>
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="px-3 py-2 text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-[var(--styopify-surface-elevated)] flex items-center gap-1.5 whitespace-nowrap"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <Upload size={13} /> Import File
          </button>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            style={{
              borderRadius: 'var(--styopify-radius-sm)',
              backgroundColor: accentColor,
              color: 'var(--styopify-accent-ink)',
            }}
          >
            <Plus size={14} /> New Playlist
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          role="status"
          className="styopify-card px-4 py-2.5 text-xs text-emerald-400 flex flex-wrap items-center justify-between gap-3"
        >
          <span>{statusMsg}</span>
          {showDownloadsShortcut && (
            <button
              type="button"
              onClick={onOpenDownloads}
              className="px-2.5 py-1 text-[11px] font-semibold shrink-0"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                backgroundColor: accentColor,
                color: 'var(--styopify-accent-ink)',
              }}
            >
              Open Downloads
            </button>
          )}
        </div>
      )}

      {/* Direct Public Playlist URL Importer */}
      {showUrlImport && (
        <form onSubmit={handleImportUrl} className="styopify-card p-5 space-y-3 max-w-2xl">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Import Public Playlist URL</h2>
            <button
              type="button"
              onClick={() => setShowUrlImport(false)}
              className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            >
              <X size={14} />
            </button>
          </div>
          <p className="text-xs text-[var(--styopify-text-muted)]">
            Paste any public Spotify, YouTube, or YouTube Music playlist or album URL to import all tracks ready to play.
          </p>
          <div className="flex gap-2">
            <input
              type="url"
              required
              aria-label="Playlist URL to import"
              placeholder="https://open.spotify.com/playlist/... or https://youtube.com/playlist?list=..."
              value={importUrl}
              onChange={(e) => setImportUrl(e.target.value)}
              className="flex-1 px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
            <button
              type="submit"
              disabled={importingUrl || !importUrl.trim()}
              className="px-4 py-2 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                backgroundColor: accentColor,
                color: 'var(--styopify-accent-ink)',
              }}
            >
              {importingUrl ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />}
              {importingUrl ? 'Importing...' : 'Import'}
            </button>
          </div>
        </form>
      )}

      {creating && (
        <form onSubmit={handleCreate} className="styopify-card p-5 space-y-3 max-w-xl">
          <h2 className="text-sm font-semibold">Create New Playlist</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="Playlist name"
              aria-label="New playlist name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="px-3 py-2 text-sm bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
            <input
              type="text"
              placeholder="Description (optional)"
              aria-label="New playlist description"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              className="px-3 py-2 text-sm bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-3.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-medium"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                backgroundColor: accentColor,
                color: 'var(--styopify-accent-ink)',
              }}
            >
              Create Playlist
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left List */}
        <div className="lg:col-span-4 space-y-2">
          {playlists.map((pl) => {
            const active = selected?.id === pl.id;
            return (
              <button
                key={pl.id}
                type="button"
                onClick={() => {
                  setSelectedId(pl.id);
                  setEditingMeta(false);
                }}
                className={`w-full styopify-card p-3 flex items-center gap-3 text-left styopify-transition ${
                  active
                    ? 'ring-1 ring-[var(--styopify-accent)] bg-[var(--styopify-accent-soft)]/40'
                    : 'hover:bg-[var(--styopify-surface-elevated)]/60'
                }`}
              >
                <TrackArtwork
                  src={pl.artworkUrl}
                  alt={pl.name}
                  accent={accentColor}
                  className="w-12 h-12"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold truncate">{pl.name}</div>
                  <div className="text-xs text-[var(--styopify-text-muted)] font-mono-tabular">
                    {pl.trackIds.length} {pl.trackIds.length === 1 ? 'track' : 'tracks'}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Detail (Adapts cleanly across Flow / Classic / Minimal styles) */}
        <div className="lg:col-span-8">
          {!selected ? (
            <div className="styopify-card p-10 text-center text-sm text-[var(--styopify-text-muted)]">
              Create your first playlist or click Import URL above to bring in tracks.
            </div>
          ) : (
            <div className="styopify-card overflow-hidden">
              {editingMeta ? (
                <form onSubmit={handleSaveEdit} className="p-6 space-y-3">
                  <input
                    type="text"
                    required
                    aria-label="Edit playlist name"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  />
                  <input
                    type="text"
                    aria-label="Edit playlist description"
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 text-xs font-medium"
                      style={{
                        borderRadius: 'var(--styopify-radius-sm)',
                        backgroundColor: accentColor,
                        color: 'var(--styopify-accent-ink)',
                      }}
                    >
                      Save Changes
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingMeta(false)}
                      className="px-3.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <div
                  className={`relative border-b border-[var(--styopify-border)] ${
                    playlistStyle === 'flow'
                      ? 'p-6 sm:p-7'
                      : playlistStyle === 'minimal'
                        ? 'px-6 py-4'
                        : 'p-6'
                  }`}
                >
                  {playlistStyle === 'flow' && (
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 opacity-20 pointer-events-none"
                      style={{
                        background: `linear-gradient(135deg, ${accentColor}55 0%, transparent 65%)`,
                      }}
                    />
                  )}
                  <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-center gap-4 min-w-0">
                      {playlistStyle !== 'minimal' && (
                        <TrackArtwork
                          src={selected.artworkUrl}
                          alt={selected.name}
                          accent={accentColor}
                          className={playlistStyle === 'flow' ? 'w-24 h-24 shadow-lg' : 'w-20 h-20'}
                          iconSize={28}
                        />
                      )}
                      <div className="min-w-0">
                        <h2
                          className={`font-display font-bold truncate ${
                            playlistStyle === 'flow' ? 'text-2xl' : 'text-xl'
                          }`}
                        >
                          {selected.name}
                        </h2>
                        {playlistStyle !== 'minimal' && (
                          <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
                            {selected.description || 'Playlist'}
                          </p>
                        )}
                        <p className="text-xs font-mono-tabular text-[var(--styopify-text-muted)] mt-1">
                          {selected.trackIds.length}{' '}
                          {selected.trackIds.length === 1 ? 'track' : 'tracks'}
                          {selectedTotalSec > 0 ? ` · ${formatDuration(selectedTotalSec)}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={selected.trackIds.length === 0}
                        onClick={() => onPlayTrack(selected.trackIds[0], selected.trackIds)}
                        className="px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
                        style={{
                          borderRadius: 'var(--styopify-radius-sm)',
                          backgroundColor: accentColor,
                          color: 'var(--styopify-accent-ink)',
                        }}
                      >
                        <Play size={13} fill="currentColor" /> Play
                      </button>
                      <button
                        type="button"
                        disabled={selected.trackIds.length < 2}
                        onClick={handleShufflePlaySelected}
                        aria-label="Shuffle play playlist"
                        className="px-3 py-1.5 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5 disabled:opacity-40"
                        style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                      >
                        <Shuffle size={12} /> Shuffle
                      </button>
                      <button
                        type="button"
                        disabled={selected.trackIds.length === 0 || queueingDownload}
                        onClick={() => void handleDownloadPlaylistToApp()}
                        aria-label="Download playlist tracks to Downloads section"
                        title="Download all playlist tracks into Styopify Downloads"
                        className="px-3 py-1.5 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:border-[var(--styopify-accent)] flex items-center gap-1.5 disabled:opacity-40 styopify-transition"
                        style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                      >
                        {queueingDownload ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Download size={12} />
                        )}
                        {queueingDownload ? 'Queueing...' : 'Download'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditName(selected.name);
                          setEditDesc(selected.description);
                          setEditingMeta(true);
                        }}
                        aria-label="Edit playlist details"
                        title="Edit playlist details"
                        className="p-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-lg"
                      >
                        <Edit3 size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={handleExportM3u}
                        aria-label="Export playlist tracklist as M3U8"
                        title="Export M3U8 tracklist file"
                        className="p-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-lg text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
                      >
                        <FileDown size={14} />
                      </button>
                      {confirmDeleteId === selected.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              await onDeletePlaylist(selected.id);
                              setConfirmDeleteId(null);
                              setSelectedId(null);
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium bg-red-600 text-white rounded-lg"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] rounded-lg"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(selected.id)}
                          aria-label={`Delete playlist ${selected.name}`}
                          className="p-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)] hover:text-red-400 rounded-lg"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="p-6 space-y-6">
                {/* Tracks inside Playlist (Draggable + Clickable) */}
                <div className={playlistStyle === 'minimal' ? 'divide-y divide-[var(--styopify-border)]' : 'space-y-1.5'}>
                  {selected.trackIds.length === 0 ? (
                    <p className="text-xs text-[var(--styopify-text-muted)] py-4">
                      This playlist has no tracks yet. Add songs from your library below or use Import URL above.
                    </p>
                  ) : (
                    selected.trackIds.map((tid, idx) => {
                      const t = tracksById.get(tid);
                      if (!t) return null;
                      return (
                        <div
                          key={`${tid}-${idx}`}
                          draggable
                          onDragStart={() => setDragIndex(idx)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => void handleDropReorder(idx)}
                          onClick={() => onPlayTrack(t.id, selected.trackIds)}
                          className={`flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--styopify-surface-elevated)]/65 styopify-transition ${
                            playlistStyle === 'minimal' ? 'py-2 px-2' : 'p-2.5'
                          } ${dragIndex === idx ? 'opacity-50' : ''}`}
                          style={{
                            borderRadius:
                              playlistStyle === 'minimal' ? undefined : 'var(--styopify-radius-sm)',
                          }}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1 text-left">
                            <GripVertical
                              size={13}
                              className="text-[var(--styopify-text-muted)]/50 shrink-0 cursor-grab"
                            />
                            <span className="font-mono-tabular text-xs text-[var(--styopify-text-muted)] w-5">
                              {idx + 1}
                            </span>
                            {playlistStyle !== 'minimal' && (
                              <TrackArtwork
                                src={t.artworkUrl}
                                alt={t.title}
                                accent={t.accentColor}
                                className="w-9 h-9 shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="text-sm font-medium truncate">{t.title}</div>
                              <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                                {t.artist}
                                {t.durationSec > 0 ? ` · ${formatDuration(t.durationSec)}` : ''}
                              </div>
                            </div>
                          </div>
                          <div
                            className="flex items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => void handleMoveTrack(idx, -1)}
                              aria-label={`Move ${t.title} up`}
                              className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] disabled:opacity-25"
                            >
                              <ArrowUp size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === selected.trackIds.length - 1}
                              onClick={() => void handleMoveTrack(idx, 1)}
                              aria-label={`Move ${t.title} down`}
                              className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] disabled:opacity-25"
                            >
                              <ArrowDown size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemoveTrack(tid)}
                              aria-label={`Remove ${t.title} from playlist`}
                              className="p-1 text-[var(--styopify-text-muted)] hover:text-red-400"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Add Tracks From Local Library */}
                {tracks.filter((t) => !selected.trackIds.includes(t.id)).length > 0 && (
                  <div className="border-t border-[var(--styopify-border)] pt-4 space-y-2.5">
                    <h3 className="text-xs font-semibold text-[var(--styopify-text-muted)]">
                      Add Tracks From Library
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {tracks
                        .filter((t) => !selected.trackIds.includes(t.id))
                        .slice(0, 12)
                        .map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => void handleAddTrack(t.id)}
                            className="flex items-center justify-between gap-2 px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] hover:opacity-90 text-left"
                            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                          >
                            <span className="truncate">
                              {t.title}{' '}
                              <span className="text-[var(--styopify-text-muted)]">· {t.artist}</span>
                            </span>
                            <Plus size={13} className="shrink-0" style={{ color: accentColor }} />
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
