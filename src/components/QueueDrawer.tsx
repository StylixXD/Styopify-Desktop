import { ArrowDown, ArrowUp, ListPlus, Trash2, X } from 'lucide-react';
import { formatDuration } from '../core/queueLogic';
import type { Track } from '../core/types';
import { TrackArtwork } from './TrackArtwork';

interface QueueDrawerProps {
  open: boolean;
  queueIds: string[];
  tracksById: Map<string, Track>;
  currentTrackId: string | null;
  accentColor: string;
  autoRadioEnabled?: boolean;
  autoRadioReason?: string | null;
  onToggleAutoRadio?: (enabled: boolean) => void;
  onClose: () => void;
  onPlayTrack: (trackId: string) => void;
  onMoveItem: (fromIndex: number, toIndex: number) => void;
  onRemoveItem: (index: number) => void;
  onClearQueue: () => void;
  onSaveAsPlaylist: () => void;
}

export function QueueDrawer({
  open,
  queueIds,
  tracksById,
  currentTrackId,
  accentColor,
  autoRadioEnabled = true,
  autoRadioReason,
  onToggleAutoRadio,
  onClose,
  onPlayTrack,
  onMoveItem,
  onRemoveItem,
  onClearQueue,
  onSaveAsPlaylist,
}: QueueDrawerProps) {
  if (!open) return null;

  return (
    <aside
      aria-label="Playback Queue"
      className="w-[340px] shrink-0 h-full border-l border-[var(--styopify-border)] bg-[var(--styopify-surface)] flex flex-col"
    >
      <div className="px-4 py-4 border-b border-[var(--styopify-border)] flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display font-semibold text-base">Up Next Queue</h2>
          <p className="text-xs text-[var(--styopify-text-muted)] font-mono-tabular">
            {queueIds.length} {queueIds.length === 1 ? 'track' : 'tracks'} queued
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onSaveAsPlaylist}
            disabled={queueIds.length === 0}
            aria-label="Save queue as playlist"
            title="Save queue as playlist"
            className="p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] disabled:opacity-40 rounded-lg styopify-transition"
          >
            <ListPlus size={16} />
          </button>
          <button
            type="button"
            onClick={onClearQueue}
            disabled={queueIds.length === 0}
            aria-label="Clear playback queue"
            title="Clear queue"
            className="p-2 text-[var(--styopify-text-muted)] hover:text-red-400 disabled:opacity-40 rounded-lg styopify-transition"
          >
            <Trash2 size={16} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close queue drawer"
            className="p-2 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] rounded-lg styopify-transition"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {onToggleAutoRadio && (
        <div className="px-4 py-2.5 border-b border-[var(--styopify-border)] bg-[var(--styopify-surface-elevated)]/40 flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="font-medium text-[var(--styopify-text)]">Auto Radio</div>
            <div className="text-[11px] text-[var(--styopify-text-muted)] truncate">
              {autoRadioReason || (autoRadioEnabled ? 'Continues with similar music after standalone tracks' : 'Off')}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onToggleAutoRadio(!autoRadioEnabled)}
            aria-pressed={autoRadioEnabled}
            className="px-2.5 py-1 text-[11px] font-semibold shrink-0 border styopify-transition"
            style={{
              borderRadius: 'var(--styopify-radius-sm)',
              borderColor: autoRadioEnabled ? accentColor : 'var(--styopify-border)',
              backgroundColor: autoRadioEnabled ? accentColor : 'var(--styopify-surface)',
              color: autoRadioEnabled ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
            }}
          >
            {autoRadioEnabled ? 'On' : 'Off'}
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
        {queueIds.length === 0 ? (
          <div className="px-4 py-12 text-center text-sm text-[var(--styopify-text-muted)]">
            Your playback queue is empty. Select any track or playlist to begin listening.
          </div>
        ) : (
          queueIds.map((id, idx) => {
            const track = tracksById.get(id);
            if (!track) return null;
            const isCurrent = id === currentTrackId;
            return (
              <div
                key={`${id}-${idx}`}
                className={`group flex items-center gap-2.5 p-2 styopify-transition ${
                  isCurrent
                    ? 'bg-[var(--styopify-accent-soft)]'
                    : 'hover:bg-[var(--styopify-surface-elevated)]/70'
                }`}
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <button
                  type="button"
                  onClick={() => onPlayTrack(track.id)}
                  className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                >
                  <TrackArtwork
                    src={track.artworkUrl}
                    alt={track.title}
                    accent={track.accentColor}
                    className="w-9 h-9"
                    iconSize={15}
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className="text-xs font-medium truncate"
                      style={isCurrent ? { color: accentColor } : undefined}
                    >
                      {track.title}
                    </div>
                    <div className="text-[11px] text-[var(--styopify-text-muted)] truncate">
                      {track.artist} · <span className="font-mono-tabular">{formatDuration(track.durationSec)}</span>
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-0.5 opacity-75 group-hover:opacity-100">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => onMoveItem(idx, idx - 1)}
                    aria-label={`Move ${track.title} up in queue`}
                    className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] disabled:opacity-25 rounded"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={idx === queueIds.length - 1}
                    onClick={() => onMoveItem(idx, idx + 1)}
                    aria-label={`Move ${track.title} down in queue`}
                    className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)] disabled:opacity-25 rounded"
                  >
                    <ArrowDown size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(idx)}
                    aria-label={`Remove ${track.title} from queue`}
                    className="p-1 text-[var(--styopify-text-muted)] hover:text-red-400 rounded"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
