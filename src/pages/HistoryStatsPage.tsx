import { useState } from 'react';
import { Play, Trash2 } from 'lucide-react';
import { formatDuration } from '../core/queueLogic';
import type { ListeningStats } from '../core/types';
import { TrackArtwork } from '../components/TrackArtwork';
import { ToggleSwitch } from '../components/ToggleSwitch';

interface HistoryStatsPageProps {
  stats: ListeningStats;
  pauseHistoryRecording: boolean;
  accentColor: string;
  onTogglePauseHistory: (paused: boolean) => void;
  onClearHistory: () => Promise<void>;
  onPlayTrack: (trackId: string) => void;
}

export function HistoryStatsPage({
  stats,
  pauseHistoryRecording,
  accentColor,
  onTogglePauseHistory,
  onClearHistory,
  onPlayTrack,
}: HistoryStatsPageProps) {
  const [confirmClear, setConfirmClear] = useState(false);

  const totalMinutes = Math.round(stats.totalListenedSec / 60);

  return (
    <div className="space-y-6 pb-8 max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold">Listening History & Recap</h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
            Based on playback sessions stored locally in SQLite.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2.5 text-xs px-3 py-2 styopify-card">
            <span className="text-[var(--styopify-text-muted)]">Pause history recording</span>
            <ToggleSwitch
              size="sm"
              checked={pauseHistoryRecording}
              onChange={(checked) => onTogglePauseHistory(checked)}
              ariaLabel="Pause history recording"
            />
          </div>
          {confirmClear ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  await onClearHistory();
                  setConfirmClear(false);
                }}
                className="px-3 py-2 text-xs font-medium bg-red-600 text-white rounded-lg"
              >
                Confirm Clear All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-3 py-2 text-xs bg-[var(--styopify-surface)] border border-[var(--styopify-border)] rounded-lg"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={stats.totalPlays === 0}
              className="px-3.5 py-2 text-xs font-medium bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:text-red-400 disabled:opacity-40 flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <Trash2 size={13} /> Clear Local History
            </button>
          )}
        </div>
      </div>

      {/* Recap Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="styopify-card p-5">
          <div className="text-xs text-[var(--styopify-text-muted)]">Recorded Plays</div>
          <div className="font-display text-3xl font-semibold font-mono-tabular mt-1">{stats.totalPlays}</div>
        </div>
        <div className="styopify-card p-5">
          <div className="text-xs text-[var(--styopify-text-muted)]">Listening Time</div>
          <div className="font-display text-3xl font-semibold font-mono-tabular mt-1">
            {totalMinutes > 0 ? `${totalMinutes} min` : `${Math.round(stats.totalListenedSec)}s`}
          </div>
        </div>
        <div className="styopify-card p-5">
          <div className="text-xs text-[var(--styopify-text-muted)]">Unique Tracks Played</div>
          <div className="font-display text-3xl font-semibold font-mono-tabular mt-1">
            {stats.uniqueTracksPlayed}
          </div>
        </div>
      </div>

      {stats.totalPlays === 0 ? (
        <div className="styopify-card p-10 text-center space-y-2">
          <div className="text-sm font-semibold">No playback events recorded yet</div>
          <p className="text-xs text-[var(--styopify-text-muted)] max-w-md mx-auto">
            Play any song for a few seconds to record real listening statistics, top songs, and top artists in your private SQLite database.
          </p>
        </div>
      ) : (
        <>
          {/* Real 7-Day Listening Activity Chart from SQLite recentEvents */}
          <section className="styopify-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">7-Day Listening Activity</h2>
              <span className="text-[11px] font-mono-tabular text-[var(--styopify-text-muted)]">
                Real local playback minutes per day
              </span>
            </div>
            {(() => {
              const days: Array<{ key: string; label: string; sec: number; plays: number }> = [];
              const now = new Date();
              for (let i = 6; i >= 0; i--) {
                const d = new Date(now);
                d.setDate(now.getDate() - i);
                const key = d.toISOString().slice(0, 10);
                const label = d.toLocaleDateString(undefined, { weekday: 'short' });
                days.push({ key, label, sec: 0, plays: 0 });
              }
              const byKey = new Map(days.map((d) => [d.key, d]));
              for (const ev of stats.recentEvents) {
                const k = (ev.playedAt || '').slice(0, 10);
                const bucket = byKey.get(k);
                if (bucket) {
                  bucket.sec += ev.listenedSec || 0;
                  bucket.plays += 1;
                }
              }
              const maxSec = Math.max(60, ...days.map((d) => d.sec));
              return (
                <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
                  {days.map((d) => {
                    const pct = d.sec > 0 ? Math.max(10, Math.round((d.sec / maxSec) * 100)) : 4;
                    return (
                      <div
                        key={d.key}
                        title={`${d.label}: ${Math.round(d.sec / 60)} min (${d.plays} plays)`}
                        className="flex flex-col items-center gap-1.5 h-full justify-end"
                      >
                        <div className="w-full max-w-[34px] flex-1 flex items-end bg-[#0d0d0e] rounded-md overflow-hidden p-0.5 border border-white/5">
                          <div
                            className="w-full rounded-sm transition-all duration-300"
                            style={{
                              height: `${pct}%`,
                              backgroundColor: d.sec > 0 ? accentColor : 'rgba(255,255,255,0.1)',
                            }}
                          />
                        </div>
                        <span className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                          {d.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="styopify-card p-5 space-y-3">
            <h2 className="text-sm font-semibold">Most Played Tracks</h2>
            <div className="divide-y divide-[var(--styopify-border)]">
              {stats.topTracks.map((t, i) => (
                <div key={t.trackId} className="py-2.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onPlayTrack(t.trackId)}
                    className="flex items-center gap-3 min-w-0 text-left flex-1"
                  >
                    <span className="font-mono-tabular text-xs text-[var(--styopify-text-muted)] w-5">{i + 1}</span>
                    <TrackArtwork src={t.artworkUrl} alt={t.title} accent={accentColor} className="w-9 h-9" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{t.title}</div>
                      <div className="text-xs text-[var(--styopify-text-muted)] truncate">{t.artist}</div>
                    </div>
                  </button>
                  <div className="text-right font-mono-tabular text-xs text-[var(--styopify-text-muted)] shrink-0">
                    <div>{t.plays} plays</div>
                    <div>{formatDuration(t.listenedSec)}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="styopify-card p-5 space-y-3">
            <h2 className="text-sm font-semibold">Top Artists</h2>
            <div className="divide-y divide-[var(--styopify-border)]">
              {stats.topArtists.map((a, i) => (
                <div key={a.artist} className="py-3 flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono-tabular text-xs text-[var(--styopify-text-muted)] w-5">{i + 1}</span>
                    <span className="font-medium truncate">{a.artist}</span>
                  </div>
                  <span className="font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
                    {a.plays} plays · {formatDuration(a.listenedSec)}
                  </span>
                </div>
              ))}
            </div>
          </section>
          </div>
        </>
      )}

      {/* Chronological History */}
      {stats.recentEvents.length > 0 && (
        <section className="styopify-card p-5 space-y-3">
          <h2 className="text-sm font-semibold">Recent Playback Activity</h2>
          <div className="divide-y divide-[var(--styopify-border)]">
            {stats.recentEvents.map((ev) => (
              <div key={ev.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => onPlayTrack(ev.trackId)}
                    aria-label={`Replay ${ev.title}`}
                    className="p-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
                  >
                    <Play size={11} fill="currentColor" />
                  </button>
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{ev.title}</div>
                    <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                      {ev.artist} · {ev.album}
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono-tabular text-[var(--styopify-text-muted)] shrink-0">
                  <div>{formatDuration(ev.listenedSec)} listened</div>
                  <div>{new Date(ev.playedAt).toLocaleString()}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
