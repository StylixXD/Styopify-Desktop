import {
  AlertCircle,
  CheckCircle2,
  Download,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { formatUserFacingError } from '../core/errorHandling';
import type { DownloadJob, NavPage, StreamBitrateOption } from '../core/types';
import { TrackArtwork } from '../components/TrackArtwork';

interface DownloadsPageProps {
  downloads: DownloadJob[];
  accentColor: string;
  streamBitrateKbps: StreamBitrateOption;
  onChangeStreamBitrate: (next: StreamBitrateOption) => Promise<void>;
  onRefresh: () => Promise<void>;
  onRetry: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onPlayTrack: (trackId: string) => void;
  onNavigate: (page: NavPage) => void;
}

export function DownloadsPage({
  downloads,
  accentColor,
  streamBitrateKbps,
  onChangeStreamBitrate,
  onRefresh,
  onRetry,
  onDelete,
  onPlayTrack,
  onNavigate,
}: DownloadsPageProps) {
  const activeJobs = downloads.filter(
    (d) => d.status === 'queued' || d.status === 'downloading' || d.status === 'encoding'
  );
  const completedJobs = downloads.filter((d) => d.status === 'completed');
  const failedJobs = downloads.filter((d) => d.status === 'failed' || d.status === 'cancelled');

  return (
    <div className="space-y-6 pb-8 max-w-5xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Download size={22} style={{ color: accentColor }} />
            Downloads
          </h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
            Offline MP3 downloads with embedded cover art and ID3 metadata, automatically indexed into your library.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-xs" style={{ borderRadius: 'var(--styopify-radius-sm)' }}>
            {([320, 246] as const).map((br) => {
              const active = (streamBitrateKbps === 246 ? 246 : 320) === br;
              return (
                <button
                  key={br}
                  type="button"
                  onClick={() => void onChangeStreamBitrate(br)}
                  className="px-2.5 py-1 font-medium styopify-transition"
                  style={{
                    borderRadius: 'calc(var(--styopify-radius-sm) - 3px)',
                    backgroundColor: active ? accentColor : 'transparent',
                    color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                  }}
                >
                  {br} kbps
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => void onRefresh()}
            aria-label="Refresh download queue"
            className="p-2 bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-3 gap-3">
        <div className="styopify-card p-4">
          <div className="text-xs text-[var(--styopify-text-muted)]">Active Queue</div>
          <div className="font-display font-mono-tabular text-2xl font-bold mt-1">{activeJobs.length}</div>
        </div>
        <div className="styopify-card p-4">
          <div className="text-xs text-[var(--styopify-text-muted)]">Saved Offline</div>
          <div className="font-display font-mono-tabular text-2xl font-bold mt-1">{completedJobs.length}</div>
        </div>
        <div className="styopify-card p-4">
          <div className="text-xs text-[var(--styopify-text-muted)]">Needs Attention</div>
          <div className="font-display font-mono-tabular text-2xl font-bold mt-1">{failedJobs.length}</div>
        </div>
      </div>

      {downloads.length === 0 ? (
        <div className="styopify-card p-10 text-center space-y-3">
          <Download size={28} className="mx-auto text-[var(--styopify-text-muted)]" />
          <div className="font-display text-base font-semibold">No downloads yet</div>
          <p className="text-xs text-[var(--styopify-text-muted)] max-w-md mx-auto">
            Click the download button on any track in Home or Search to save tagged 320 kbps or 246 kbps MP3 files directly into your local library.
          </p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => onNavigate('search')}
              className="px-4 py-2 text-xs font-semibold flex items-center gap-1.5"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                backgroundColor: accentColor,
                color: 'var(--styopify-accent-ink)',
              }}
            >
              <Search size={13} /> Find Music
            </button>
            <button
              type="button"
              onClick={() => onNavigate('folders')}
              className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <FolderOpen size={13} /> Local Folders
            </button>
          </div>
        </div>
      ) : (
        <div className="styopify-card divide-y divide-[var(--styopify-border)]">
          {downloads.map((job) => {
            const isActive =
              job.status === 'queued' || job.status === 'downloading' || job.status === 'encoding';
            const isDone = job.status === 'completed';
            const isFailed = job.status === 'failed' || job.status === 'cancelled';

            return (
              <div key={job.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <TrackArtwork
                    src={job.artworkUrl}
                    alt={job.title}
                    accent={accentColor}
                    className="w-12 h-12 shrink-0"
                    iconSize={18}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold truncate">{job.title}</span>
                      <span className="font-mono-tabular text-[10px] px-1.5 py-0.5 rounded bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)] shrink-0">
                        {job.bitrateKbps} kbps
                      </span>
                    </div>
                    <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                      {job.artist}
                      {job.album ? ` · ${job.album}` : ''}
                    </div>

                    {isActive && (
                      <div className="flex items-center gap-2.5 pt-1">
                        <div className="flex-1 h-1.5 rounded-full bg-[var(--styopify-border)] overflow-hidden max-w-xs">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.max(4, job.progressPct)}%`,
                              backgroundColor: accentColor,
                            }}
                          />
                        </div>
                        <span className="font-mono-tabular text-[11px] text-[var(--styopify-text-muted)] flex items-center gap-1 capitalize">
                          <Loader2 size={11} className="animate-spin" />
                          {job.status} {job.progressPct}%
                        </span>
                      </div>
                    )}

                    {isDone && (
                      <div className="text-[11px] text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 size={12} /> Saved to library
                      </div>
                    )}

                    {isFailed && (
                      <div className="text-[11px] text-red-400 flex items-center gap-1">
                        <AlertCircle size={12} /> {formatUserFacingError(job.error, 'Download interrupted.')}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isDone && job.trackId && (
                    <button
                      type="button"
                      onClick={() => onPlayTrack(job.trackId!)}
                      className="px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5"
                      style={{
                        borderRadius: 'var(--styopify-radius-sm)',
                        backgroundColor: accentColor,
                        color: 'var(--styopify-accent-ink)',
                      }}
                    >
                      <Play size={12} fill="currentColor" /> Play
                    </button>
                  )}

                  {isFailed && (
                    <button
                      type="button"
                      onClick={() => void onRetry(job.id)}
                      className="px-3 py-1.5 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
                      style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                    >
                      <RefreshCw size={12} /> Retry
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void onDelete(job.id)}
                    aria-label={isActive ? `Cancel download ${job.title}` : `Remove ${job.title} from history`}
                    className="p-2 text-[var(--styopify-text-muted)] hover:text-red-400 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
