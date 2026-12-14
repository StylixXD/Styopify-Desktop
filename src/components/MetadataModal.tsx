import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { Track } from '../core/types';

interface MetadataModalProps {
  track: Track | null;
  accentColor: string;
  onClose: () => void;
  onSave: (
    trackId: string,
    patch: { title: string; artist: string; album: string; genre: string; year: number | null }
  ) => Promise<void>;
}

export function MetadataModal({ track, accentColor, onClose, onSave }: MetadataModalProps) {
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [genre, setGenre] = useState('');
  const [year, setYear] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!track) return;
    setTitle(track.title);
    setArtist(track.artist);
    setAlbum(track.album);
    setGenre(track.genre);
    setYear(track.year ? String(track.year) : '');
  }, [track]);

  if (!track) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const parsedYear = year.trim() ? Number(year.trim()) : null;
      await onSave(track.id, {
        title: title.trim(),
        artist: artist.trim() || 'Unknown Artist',
        album: album.trim() || 'Local Library',
        genre: genre.trim() || 'Uncategorized',
        year: Number.isFinite(parsedYear) ? parsedYear : null,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit Track Metadata"
      className="fixed inset-0 z-50 bg-black/60 styopify-glass flex items-center justify-center p-4"
    >
      <form onSubmit={handleSubmit} className="w-full max-w-md styopify-card-float p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold">Edit Track Metadata</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close metadata editor"
            className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded-lg"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3 text-sm">
          <div>
            <label htmlFor="meta-title" className="block text-xs text-[var(--styopify-text-muted)] mb-1">
              Title
            </label>
            <input
              id="meta-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-sm"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>

          <div>
            <label htmlFor="meta-artist" className="block text-xs text-[var(--styopify-text-muted)] mb-1">
              Artist
            </label>
            <input
              id="meta-artist"
              type="text"
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              className="w-full px-3 py-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-sm"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="meta-album" className="block text-xs text-[var(--styopify-text-muted)] mb-1">
                Album
              </label>
              <input
                id="meta-album"
                type="text"
                value={album}
                onChange={(e) => setAlbum(e.target.value)}
                className="w-full px-3 py-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-sm"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              />
            </div>

            <div>
              <label htmlFor="meta-genre" className="block text-xs text-[var(--styopify-text-muted)] mb-1">
                Genre
              </label>
              <input
                id="meta-genre"
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                className="w-full px-3 py-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-sm"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              />
            </div>
          </div>

          <div>
            <label htmlFor="meta-year" className="block text-xs text-[var(--styopify-text-muted)] mb-1">
              Release Year
            </label>
            <input
              id="meta-year"
              type="number"
              min={1900}
              max={2100}
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="w-full px-3 py-2 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-sm font-mono-tabular"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium disabled:opacity-50"
            style={{ borderRadius: 'var(--styopify-radius-sm)', backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
          >
            {saving ? 'Saving...' : 'Save Metadata'}
          </button>
        </div>
      </form>
    </div>
  );
}
