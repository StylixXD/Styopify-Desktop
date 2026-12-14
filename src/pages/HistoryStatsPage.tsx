import { memo, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  BarChart3,
  Calendar,
  Clock,
  Disc3,
  Flame,
  History,
  Layers,
  Moon,
  PauseCircle,
  Play,
  PlayCircle,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserCheck,
  X,
} from 'lucide-react';
import {
  computeStatsSummary,
  computeYearCalendar,
  dayToDate,
  indexPlayLog,
  STATS_PERIODS,
  type PlayLogPayload,
  type RankedItemSummary,
  type StatsHistoryItem,
  type StatsPeriodId,
  type TimelineBucket,
} from '../core/statsEngine';
import type { ListeningStats } from '../core/types';
import { formatDuration } from '../core/queueLogic';

interface HistoryStatsPageProps {
  stats: ListeningStats;
  playLog: PlayLogPayload | null;
  pauseHistoryRecording: boolean;
  accentColor: string;
  onTogglePauseHistory: (paused: boolean) => void;
  onClearHistory: () => Promise<void>;
  onPlayTrack: (trackId: string) => void;
}

type StatsTabId = 'overview' | 'tracks' | 'artists' | 'albums' | 'genres' | 'history';

const TABS: ReadonlyArray<{ id: StatsTabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'tracks', label: 'Top Tracks' },
  { id: 'artists', label: 'Top Artists' },
  { id: 'albums', label: 'Top Albums' },
  { id: 'genres', label: 'Genres' },
  { id: 'history', label: 'History' },
];

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const CLOCK_AXIS = [
  { col: 0, label: '12a' },
  { col: 3, label: '3a' },
  { col: 6, label: '6a' },
  { col: 9, label: '9a' },
  { col: 12, label: '12p' },
  { col: 15, label: '3p' },
  { col: 18, label: '6p' },
  { col: 21, label: '9p' },
] as const;

function formatHumanDuration(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  return remM > 0 ? `${hrs}h ${remM}m` : `${hrs}h`;
}

function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12:00 AM';
  if (h === 12) return '12:00 PM';
  return h < 12 ? `${h}:00 AM` : `${h - 12}:00 PM`;
}

function computeDelta(cur: number, prev: number | null): { label: string; positive: boolean | null } {
  if (prev === null) return { label: 'All-time total', positive: null };
  if (prev === 0 && cur === 0) return { label: 'Steady vs prior window', positive: null };
  if (prev === 0) return { label: `+${cur > 60 ? formatHumanDuration(cur) : cur} new`, positive: true };
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return { label: 'Even with prior period', positive: null };
  return {
    label: `${pct > 0 ? '+' : ''}${pct}% vs prior`,
    positive: pct > 0,
  };
}

export const HistoryStatsPage = memo(function HistoryStatsPage({
  stats,
  playLog,
  pauseHistoryRecording,
  accentColor,
  onTogglePauseHistory,
  onClearHistory,
  onPlayTrack,
}: HistoryStatsPageProps) {
  const [period, setPeriod] = useState<StatsPeriodId>('30d');
  const [tab, setTab] = useState<StatsTabId>('overview');
  const [metric, setMetric] = useState<'time' | 'plays'>('time');
  const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(null);
  const [hoveredBucket, setHoveredBucket] = useState<TimelineBucket | null>(null);
  const [hoveredClockCell, setHoveredClockCell] = useState<{
    weekday: number;
    hour: number;
    seconds: number;
    plays: number;
  } | null>(null);
  const [hoveredCalCell, setHoveredCalCell] = useState<{
    dateKey: string;
    seconds: number;
    plays: number;
  } | null>(null);
  const [selectedYear, setSelectedYear] = useState<number | undefined>(undefined);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'completed' | 'meaningful' | 'started' | 'skipped'>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  const effectiveLog = useMemo<PlayLogPayload>(() => {
    if (playLog && playLog.atSec.length > 0) return playLog;
    if (stats.recentEvents.length === 0) {
      return {
        tracks: [],
        trackIdx: [],
        atSec: [],
        listenedSec: [],
        durationSec: [],
        status: [],
        estimated: [],
        sessionId: [],
      };
    }
    const tracks: PlayLogPayload['tracks'] = [];
    const idxMap = new Map<string, number>();
    const trackIdx: number[] = [];
    const atSec: number[] = [];
    const listenedSec: number[] = [];
    const durationSec: number[] = [];
    const status: PlayLogPayload['status'] = [];
    const estimated: boolean[] = [];
    const sessionId: string[] = [];

    const chronological = [...stats.recentEvents].reverse();
    for (const ev of chronological) {
      const ms = Date.parse(ev.playedAt);
      if (!Number.isFinite(ms)) continue;
      let ti = idxMap.get(ev.trackId);
      if (ti === undefined) {
        ti = tracks.length;
        idxMap.set(ev.trackId, ti);
        tracks.push({
          id: ev.trackId,
          title: ev.title || 'Track',
          artist: ev.artist || 'Unknown Artist',
          album: ev.album || 'Single',
          genre: ev.genre || 'Uncategorized',
          artworkUrl: ev.artworkUrl || '',
          durationSec: ev.durationSec || 0,
        });
      }
      trackIdx.push(ti);
      atSec.push(Math.floor(ms / 1000));
      listenedSec.push(ev.listenedSec || 0);
      durationSec.push(ev.durationSec || 0);
      status.push(ev.status || (ev.completed ? 'completed' : 'started'));
      estimated.push(Boolean(ev.estimated));
      sessionId.push(ev.sessionId || '');
    }
    return { tracks, trackIdx, atSec, listenedSec, durationSec, status, estimated, sessionId };
  }, [playLog, stats.recentEvents]);

  const indexed = useMemo(() => indexPlayLog(effectiveLog), [effectiveLog]);
  const analytics = useMemo(() => computeStatsSummary(indexed, period), [indexed, period]);
  const yearCal = useMemo(() => computeYearCalendar(indexed, selectedYear), [indexed, selectedYear]);

  const selectedBucket: TimelineBucket | null = useMemo(() => {
    if (!selectedBucketKey) return null;
    return analytics.timeline.buckets.find((b) => b.key === selectedBucketKey) || null;
  }, [analytics.timeline.buckets, selectedBucketKey]);

  const selectedBucketEvents: StatsHistoryItem[] = useMemo(() => {
    if (!selectedBucket) return [];
    const set = new Set(selectedBucket.eventIndices);
    return analytics.history.filter((h) => set.has(h.index)).slice(0, 12);
  }, [selectedBucket, analytics.history]);

  const maxBucketVal = useMemo(() => {
    const vals = analytics.timeline.buckets.map((b) => (metric === 'time' ? b.seconds : b.plays));
    return Math.max(1, ...vals);
  }, [analytics.timeline.buckets, metric]);

  const avgBucketDisplay = useMemo(() => {
    const activeBuckets = analytics.timeline.buckets.filter((b) =>
      metric === 'time' ? b.seconds > 0 : b.plays > 0
    );
    if (activeBuckets.length === 0) return metric === 'time' ? 'avg 0m' : 'avg 0 plays';
    if (metric === 'time') {
      const avgSec = activeBuckets.reduce((s, b) => s + b.seconds, 0) / activeBuckets.length;
      return `avg ${formatHumanDuration(avgSec)}`;
    }
    const avgPlays = (activeBuckets.reduce((s, b) => s + b.plays, 0) / activeBuckets.length).toFixed(1);
    return `avg ${avgPlays} plays`;
  }, [analytics.timeline.buckets, metric]);

  const maxClockVal = useMemo(() => {
    let m = 1;
    for (const row of analytics.clockGrid) {
      for (const c of row) {
        const v = metric === 'time' ? c.seconds : c.plays;
        if (v > m) m = v;
      }
    }
    return m;
  }, [analytics.clockGrid, metric]);

  const maxHourVal = useMemo(
    () => Math.max(1, ...analytics.hourlyTotals.map((h) => (metric === 'time' ? h.seconds : h.plays))),
    [analytics.hourlyTotals, metric]
  );

  const maxWeekdayVal = useMemo(
    () => Math.max(1, ...analytics.weekdayTotals.map((w) => (metric === 'time' ? w.seconds : w.plays))),
    [analytics.weekdayTotals, metric]
  );

  const filteredHistory = useMemo(() => {
    if (historyFilter === 'all') return analytics.history;
    return analytics.history.filter((h) => h.status === historyFilter);
  }, [analytics.history, historyFilter]);

  const calendarMonthLabels = useMemo(() => {
    const out: Array<{ weekIdx: number; label: string }> = [];
    let prevMonth = -1;
    yearCal.weeks.forEach((col, wi) => {
      const valid = col.find((c) => c.dateKey);
      if (!valid) return;
      const dt = dayToDate(valid.day);
      const m = dt.getMonth();
      if (m !== prevMonth) {
        prevMonth = m;
        out.push({
          weekIdx: wi,
          label: dt.toLocaleDateString(undefined, { month: 'short' }),
        });
      }
    });
    return out;
  }, [yearCal.weeks]);

  const timeDelta = computeDelta(analytics.totals.totalSec, analytics.prevTotals ? analytics.prevTotals.totalSec : null);
  const topArtist = analytics.topArtists[0] || null;
  const artistLoyaltyPct =
    topArtist && analytics.totals.totalSec > 0
      ? Math.min(100, Math.round((topArtist.listenedSec / analytics.totals.totalSec) * 100))
      : topArtist && analytics.totals.plays > 0
        ? Math.min(100, Math.round((topArtist.plays / analytics.totals.plays) * 100))
        : 0;
  const dailyAverageSec =
    analytics.totals.activeDays > 0 ? Math.round(analytics.totals.totalSec / analytics.totals.activeDays) : 0;
  const playsDelta = computeDelta(analytics.totals.plays, analytics.prevTotals ? analytics.prevTotals.plays : null);
  const artistsDelta = computeDelta(
    analytics.totals.uniqueArtists,
    analytics.prevTotals ? analytics.prevTotals.uniqueArtists : null
  );

  const renderLeaderboard = (items: RankedItemSummary[], emptyText: string, allowPlay = false) => {
    if (items.length === 0) {
      return (
        <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-12 text-center space-y-2">
          <p className="text-sm font-semibold text-[var(--styopify-text)]">No recorded data in {analytics.periodLabel}</p>
          <p className="text-xs text-[var(--styopify-text-muted)]">{emptyText}</p>
        </div>
      );
    }

    const leader = items[0];
    const maxSec = Math.max(1, ...items.map((x) => x.listenedSec));

    return (
      <div className="space-y-4">
        {/* Top #1 Spotlight Podium Card */}
        <div className="relative overflow-hidden rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-5 flex flex-col sm:flex-row items-center gap-5">
          {leader.artworkUrl && (
            <div
              className="pointer-events-none absolute -right-10 -top-10 w-64 h-64 rounded-full opacity-20 blur-3xl"
              style={{ backgroundColor: accentColor }}
            />
          )}
          <div className="relative w-24 h-24 rounded-xl overflow-hidden bg-[var(--styopify-surface-elevated)] shrink-0 shadow-lg group">
            {leader.artworkUrl ? (
              <img src={leader.artworkUrl} alt="" className="w-full h-full object-cover" />
            ) : (
              <div className="w-full h-full grid place-items-center text-[var(--styopify-text-muted)]">
                <Disc3 size={28} />
              </div>
            )}
            {allowPlay && leader.trackId && (
              <button
                type="button"
                onClick={() => onPlayTrack(leader.trackId!)}
                aria-label={`Play ${leader.name}`}
                className="absolute inset-0 grid place-items-center bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <Play size={22} fill="white" className="text-white ml-0.5" />
              </button>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-1 text-center sm:text-left">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] px-2 py-0.5 rounded-full bg-white/[0.08] text-[var(--styopify-text)]">
              <Award size={11} style={{ color: accentColor }} /> #1 in {analytics.periodLabel}
            </span>
            <h3 className="font-display text-xl font-bold truncate">{leader.name}</h3>
            {leader.subtitle && (
              <p className="text-xs text-[var(--styopify-text-muted)] truncate">{leader.subtitle}</p>
            )}
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 pt-1 font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
              <span className="text-[var(--styopify-text)] font-semibold">
                {formatHumanDuration(leader.listenedSec)}
                {leader.estimated ? ' est.' : ''}
              </span>
              <span>· {leader.plays} {leader.plays === 1 ? 'play' : 'plays'}</span>
              <span>· {leader.completionPct}% avg completion</span>
            </div>
          </div>
          {allowPlay && leader.trackId && (
            <button
              type="button"
              onClick={() => onPlayTrack(leader.trackId!)}
              className="px-4 py-2 rounded-full text-xs font-semibold shrink-0 flex items-center gap-1.5 hover:opacity-90"
              style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
            >
              <Play size={13} fill="currentColor" /> Play #1
            </button>
          )}
        </div>

        {/* Ranked Leaderboard Table */}
        <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] overflow-hidden divide-y divide-[var(--styopify-border)]">
          {items.map((item) => {
            const widthPct = Math.max(4, Math.round((item.listenedSec / maxSec) * 100));
            return (
              <div
                key={item.key}
                className="px-4 py-3 flex items-center gap-3.5 hover:bg-white/[0.025] transition-colors group"
              >
                <span
                  className={`font-mono-tabular text-xs w-6 text-right shrink-0 ${
                    item.rank <= 3 ? 'font-bold text-[var(--styopify-text)]' : 'text-[var(--styopify-text-muted)]'
                  }`}
                >
                  {item.rank}
                </span>

                <div className="w-10 h-10 rounded-lg overflow-hidden bg-[var(--styopify-surface-elevated)] shrink-0 relative">
                  {item.artworkUrl ? (
                    <img src={item.artworkUrl} alt="" loading="lazy" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full grid place-items-center text-[var(--styopify-text-muted)]">
                      <Disc3 size={16} />
                    </div>
                  )}
                  {allowPlay && item.trackId && (
                    <button
                      type="button"
                      onClick={() => onPlayTrack(item.trackId!)}
                      aria-label={`Play ${item.name}`}
                      className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                    >
                      <Play size={14} fill="white" className="text-white ml-0.5" />
                    </button>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-semibold text-[var(--styopify-text)] truncate">
                      {item.name}
                    </span>
                    {item.isNew && (
                      <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-semibold text-[var(--styopify-text)] shrink-0">
                        NEW
                      </span>
                    )}
                    {!item.isNew && item.rankDelta !== null && item.rankDelta !== 0 && (
                      <span
                        className={`inline-flex items-center gap-0.5 text-[10px] font-mono-tabular shrink-0 ${
                          item.rankDelta > 0 ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {item.rankDelta > 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                        {item.rankDelta > 0 ? `+${item.rankDelta}` : item.rankDelta}
                      </span>
                    )}
                  </div>
                  {item.subtitle && (
                    <p className="text-xs text-[var(--styopify-text-muted)] truncate">{item.subtitle}</p>
                  )}
                  <div className="h-1 w-full rounded-full bg-white/[0.05] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-[width] duration-300"
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: item.rank === 1 ? '#f4f4f5' : accentColor,
                        opacity: item.rank === 1 ? 0.92 : 0.62,
                      }}
                    />
                  </div>
                </div>

                <div className="text-right font-mono-tabular text-xs shrink-0 space-y-0.5">
                  <div className="font-semibold text-[var(--styopify-text)]">
                    {formatHumanDuration(item.listenedSec)}
                    {item.estimated ? ' est.' : ''}
                  </div>
                  <div className="text-[11px] text-[var(--styopify-text-muted)]">
                    {item.plays} {item.plays === 1 ? 'play' : 'plays'} · {item.completionPct}%
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5 pb-10">
      {/* Header & Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow uppercase">On-Device Telemetry</span>
            {analytics.totals.plays > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono-tabular bg-white/[0.06] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)]">
                {analytics.totals.hasEstimated
                  ? `${formatHumanDuration(analytics.totals.measuredSec)} measured · ${formatHumanDuration(analytics.totals.estimatedSec)} est.`
                  : `${analytics.totals.completedPlays}/${analytics.totals.plays} completed (${analytics.totals.completionRatePct}%)`}
              </span>
            )}
          </div>
          <h1 className="font-display text-2xl lg:text-3xl font-bold mt-1 tracking-tight">
            Listening Stats
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Time window"
            className="inline-flex flex-wrap items-center rounded-xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-1 gap-0.5"
          >
            {STATS_PERIODS.map((p) => {
              const active = period === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setPeriod(p.id);
                    setSelectedBucketKey(null);
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-colors ${
                    active
                      ? 'bg-zinc-100 text-zinc-950 shadow-sm'
                      : 'text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]'
                  }`}
                >
                  {p.shortLabel}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onTogglePauseHistory(!pauseHistoryRecording)}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] hover:bg-white/[0.04]"
          >
            {pauseHistoryRecording ? (
              <>
                <PlayCircle size={14} className="text-amber-400" />
                <span>Resume</span>
              </>
            ) : (
              <>
                <PauseCircle size={14} className="text-[var(--styopify-text-muted)]" />
                <span>Pause</span>
              </>
            )}
          </button>

          {confirmClear ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  await onClearHistory();
                  setConfirmClear(false);
                }}
                className="px-3 py-2 text-xs font-semibold rounded-xl bg-red-500/90 text-white"
              >
                Confirm Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-2.5 py-2 text-xs rounded-xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              aria-label="Clear History"
              title="Clear listening history"
              className="p-2 rounded-xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-red-400 hover:bg-red-500/10"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      {/* View Tabs Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--styopify-border)] pb-2.5">
        <div role="tablist" aria-label="Analytics sections" className="flex flex-wrap items-center gap-1">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  active
                    ? 'bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text)] border border-[var(--styopify-border)]'
                    : 'text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div
          role="group"
          aria-label="Chart metric mode"
          className="inline-flex items-center rounded-full bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-0.5"
        >
          {(['time', 'plays'] as const).map((m) => {
            const active = metric === m;
            return (
              <button
                key={m}
                type="button"
                aria-pressed={active}
                onClick={() => setMetric(m)}
                className={`px-3 py-1 text-[11px] font-semibold rounded-full transition-colors ${
                  active ? 'bg-zinc-100 text-zinc-950' : 'text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]'
                }`}
              >
                {m === 'time' ? 'Time' : 'Plays'}
              </button>
            );
          })}
        </div>
      </div>

      {/* OVERVIEW TAB */}
      {tab === 'overview' && (
        <div className="space-y-4">
          {/* Top KPI Grid — Clean High-Contrast Monochrome Telemetry Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              {
                label: 'Time Listened',
                value: formatHumanDuration(analytics.totals.totalSec),
                sub: analytics.totals.hasEstimated
                  ? `${formatHumanDuration(analytics.totals.measuredSec)} measured · ${timeDelta.label}`
                  : timeDelta.label,
                positive: timeDelta.positive,
                icon: Clock,
              },
              {
                label: 'Total Plays',
                value: analytics.totals.plays.toLocaleString(),
                sub:
                  analytics.totals.plays > 0
                    ? `${analytics.totals.completedPlays} completed · ${playsDelta.label}`
                    : playsDelta.label,
                positive: playsDelta.positive,
                icon: BarChart3,
              },
              {
                label: 'Daily Average',
                value: formatHumanDuration(dailyAverageSec),
                sub: `${analytics.totals.avgPlaysPerActiveDay}/day · ${analytics.totals.activeDays}d of ${analytics.totals.spanDays}d`,
                positive: null,
                icon: Calendar,
              },
              {
                label: 'Listening Streak',
                value: `${analytics.streaks.currentDays}d`,
                sub: `Longest ${analytics.streaks.longestDays}d${analytics.streaks.activeToday ? ' · Active today' : ''}`,
                positive: analytics.streaks.activeToday ? true : null,
                icon: Flame,
              },
              {
                label: 'Discoveries',
                value: (analytics.newTracksCount + analytics.newArtistsCount).toLocaleString(),
                sub: `${analytics.newTracksCount} tracks · ${analytics.newArtistsCount} artists new`,
                positive: analytics.newTracksCount + analytics.newArtistsCount > 0 ? true : null,
                icon: Sparkles,
              },
              {
                label: 'Listening Sessions',
                value: analytics.totals.sessionCount.toLocaleString(),
                sub:
                  analytics.totals.sessionCount > 0
                    ? `Avg ${formatHumanDuration(analytics.totals.avgSessionSec)} · Max ${formatHumanDuration(analytics.totals.longestSessionSec)}`
                    : 'No sessions yet',
                positive: null,
                icon: History,
              },
              {
                label: 'Peak Listening Hour',
                value: analytics.peakHour !== null ? formatHourLabel(analytics.peakHour) : '—',
                sub:
                  analytics.peakWeekday !== null
                    ? `Busiest on ${WEEKDAYS[analytics.peakWeekday]}`
                    : 'No hourly activity yet',
                positive: null,
                icon: Moon,
              },
              {
                label: 'Artist Loyalty',
                value: topArtist ? `${artistLoyaltyPct}%` : '—',
                sub: topArtist
                  ? `${topArtist.name} · ${analytics.totals.uniqueArtists} artists heard`
                  : `${analytics.totals.uniqueTracks} unique tracks`,
                positive: null,
                icon: UserCheck,
              },
            ].map((kpi) => {
              const Icon = kpi.icon;
              return (
                <div
                  key={kpi.label}
                  className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-4 flex flex-col justify-between gap-2 hover:border-white/15 transition-colors"
                >
                  <div className="flex items-center justify-between text-[11px] font-medium text-[var(--styopify-text-muted)]">
                    <span>{kpi.label}</span>
                    <span className="w-6 h-6 rounded-md bg-white/[0.04] border border-white/[0.06] grid place-items-center">
                      <Icon size={12} />
                    </span>
                  </div>
                  <div className="font-mono-tabular text-2xl font-bold tracking-tight text-[var(--styopify-text)]">
                    {kpi.value}
                  </div>
                  <div
                    className={`text-[11px] truncate ${
                      kpi.positive === true
                        ? 'text-emerald-400'
                        : kpi.positive === false
                          ? 'text-amber-400'
                          : 'text-[var(--styopify-text-muted)]'
                    }`}
                  >
                    {kpi.sub}
                  </div>
                </div>
              );
            })}
          </div>

          {analytics.totals.plays === 0 ? (
            <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-12 text-center space-y-2.5">
              <Sparkles size={22} className="mx-auto text-zinc-300" />
              <p className="text-sm font-semibold">No playback events recorded in {analytics.periodLabel}</p>
              <p className="text-xs text-[var(--styopify-text-muted)] max-w-md mx-auto">
                Play local songs or online music across Styopify to populate verified listening duration, sessions, and activity clocks.
              </p>
            </div>
          ) : (
            <>
              {/* Modern Rounded-Bar Listening Activity Card */}
              <section className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.07] grid place-items-center text-zinc-200 shrink-0">
                      <BarChart3 size={14} />
                    </span>
                    <div className="flex flex-wrap items-baseline gap-2">
                      <h2 className="text-sm font-semibold text-[var(--styopify-text)]">Listening activity</h2>
                      <span className="text-xs text-[var(--styopify-text-muted)]">
                        by {analytics.timeline.unit} · click a bar to inspect
                      </span>
                    </div>
                  </div>

                  <div className="text-right font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
                    {hoveredBucket ? (
                      <span className="text-[var(--styopify-text)]">
                        {hoveredBucket.label} ·{' '}
                        {metric === 'time'
                          ? formatHumanDuration(hoveredBucket.seconds)
                          : `${hoveredBucket.plays} plays`}
                      </span>
                    ) : (
                      <span>{avgBucketDisplay}</span>
                    )}
                  </div>
                </div>

                <div className="h-48 flex items-end gap-1.5 pt-3">
                  {analytics.timeline.buckets.map((bucket, idx) => {
                    const val = metric === 'time' ? bucket.seconds : bucket.plays;
                    const heightPct = val > 0 ? Math.max(6, Math.round((val / maxBucketVal) * 100)) : 2;
                    const isSelected = selectedBucketKey === bucket.key;
                    const isLatest = idx === analytics.timeline.buckets.length - 1;
                    const showTick =
                      analytics.timeline.buckets.length <= 12
                        ? true
                        : idx === analytics.timeline.buckets.length - 1 || idx % 3 === 0;

                    return (
                      <button
                        key={bucket.key}
                        type="button"
                        onMouseEnter={() => setHoveredBucket(bucket)}
                        onMouseLeave={() => setHoveredBucket(null)}
                        onClick={() =>
                          setSelectedBucketKey((prev) => (prev === bucket.key ? null : bucket.key))
                        }
                        title={`${bucket.label}: ${formatHumanDuration(bucket.seconds)} (${bucket.plays} plays)`}
                        className="flex-1 h-full flex flex-col justify-end items-center gap-1.5 group min-w-[6px]"
                      >
                        <div className="w-full flex-1 flex items-end">
                          <div
                            className={`w-full rounded-t-[6px] rounded-b-[2px] transition-all duration-150 ${
                              isSelected || isLatest
                                ? 'bg-zinc-100'
                                : val > 0
                                  ? 'bg-zinc-500/80 group-hover:bg-zinc-200'
                                  : 'bg-white/[0.04]'
                            }`}
                            style={{
                              height: `${heightPct}%`,
                              outline: isSelected ? `2px solid ${accentColor}` : 'none',
                              outlineOffset: '2px',
                            }}
                          />
                        </div>
                        <span className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)] truncate max-w-full h-3.5">
                          {showTick ? bucket.shortLabel : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {selectedBucket && (
                  <div className="p-4 rounded-xl bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-3 styopify-modal-enter">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--styopify-text)]">
                          {selectedBucket.label}
                        </h3>
                        <p className="text-xs text-[var(--styopify-text-muted)] font-mono-tabular">
                          {formatHumanDuration(selectedBucket.seconds)} · {selectedBucket.plays} plays ·{' '}
                          {selectedBucket.uniqueTracks} unique tracks · {selectedBucket.sessionCount} sessions
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedBucketKey(null)}
                        aria-label="Close bucket inspector"
                        className="p-1.5 rounded-lg hover:bg-white/10"
                      >
                        <X size={14} />
                      </button>
                    </div>
                    {selectedBucketEvents.length === 0 ? (
                      <p className="text-xs text-[var(--styopify-text-muted)]">No plays in this bucket.</p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {selectedBucketEvents.map((ev) => (
                          <button
                            key={`${ev.index}-${ev.atSec}`}
                            type="button"
                            onClick={() => ev.trackId && onPlayTrack(ev.trackId)}
                            className="flex items-center gap-2.5 p-2 rounded-lg bg-[var(--styopify-surface)] border border-[var(--styopify-border)] text-left hover:border-white/20"
                          >
                            <div className="w-8 h-8 rounded bg-[var(--styopify-surface-elevated)] overflow-hidden shrink-0">
                              {ev.artworkUrl && (
                                <img src={ev.artworkUrl} alt="" className="w-full h-full object-cover" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium truncate">{ev.title}</div>
                              <div className="text-[11px] text-[var(--styopify-text-muted)] truncate">
                                {ev.artist} · {formatHumanDuration(ev.listenedSec)}
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Signature Bento Row: Listening Clock (Left 1.65fr) + Combined Time-of-Day & Weekday Panel (Right 1fr) */}
              <div className="grid grid-cols-1 xl:grid-cols-[1.65fr_1fr] gap-4">
                {/* Listening Clock Heatmap */}
                <section className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-5 flex flex-col justify-between gap-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.07] grid place-items-center text-zinc-200 shrink-0">
                        <Clock size={14} />
                      </span>
                      <div className="flex flex-wrap items-baseline gap-2">
                        <h2 className="text-sm font-semibold text-[var(--styopify-text)]">Listening clock</h2>
                        <span className="text-xs text-[var(--styopify-text-muted)]">
                          when you listen · {analytics.periodLabel.toLowerCase()}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs font-mono-tabular text-[var(--styopify-text-muted)]">
                      {hoveredClockCell ? (
                        <span className="text-[var(--styopify-text)]">
                          {WEEKDAYS[hoveredClockCell.weekday]} {formatHourLabel(hoveredClockCell.hour)} ·{' '}
                          {formatHumanDuration(hoveredClockCell.seconds)} ({hoveredClockCell.plays})
                        </span>
                      ) : analytics.peakHour !== null && analytics.peakWeekday !== null ? (
                        <span>
                          Peak {WEEKDAYS[analytics.peakWeekday]} {formatHourLabel(analytics.peakHour)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <div className="min-w-[540px] space-y-1.5">
                      {analytics.clockGrid.map((row, w) => (
                        <div key={w} className="grid grid-cols-[36px_repeat(24,minmax(0,1fr))] gap-1.5 items-center">
                          <span className="text-[11px] font-medium text-[var(--styopify-text-muted)]">
                            {WEEKDAYS[w]}
                          </span>
                          {row.map((cell) => {
                            const v = metric === 'time' ? cell.seconds : cell.plays;
                            const ratio = v / maxClockVal;
                            const cellBg =
                              v <= 0
                                ? 'bg-white/[0.04]'
                                : ratio > 0.82
                                  ? 'bg-zinc-100'
                                  : ratio > 0.56
                                    ? 'bg-zinc-400/80'
                                    : ratio > 0.3
                                      ? 'bg-zinc-500/55'
                                      : 'bg-zinc-600/35';
                            return (
                              <div
                                key={cell.hour}
                                onMouseEnter={() => setHoveredClockCell(cell)}
                                onMouseLeave={() => setHoveredClockCell(null)}
                                title={`${WEEKDAYS[w]} ${formatHourLabel(cell.hour)}: ${formatHumanDuration(cell.seconds)} (${cell.plays} plays)`}
                                className={`h-5 rounded-[4px] transition-transform duration-100 hover:scale-110 ${cellBg}`}
                              />
                            );
                          })}
                        </div>
                      ))}

                      <div className="grid grid-cols-[36px_repeat(24,minmax(0,1fr))] gap-1.5 pt-1 text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                        <span />
                        {Array.from({ length: 24 }, (_, h) => {
                          const axisMatch = CLOCK_AXIS.find((a) => a.col === h);
                          return (
                            <span key={h} className="whitespace-nowrap">
                              {axisMatch ? axisMatch.label : ''}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Combined Right Panel: Time of Day (24h bars) + Day of Week horizontal pills */}
                <section className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-5 flex flex-col justify-between gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.07] grid place-items-center text-zinc-200 shrink-0">
                        <Moon size={14} />
                      </span>
                      <div className="flex items-baseline gap-2">
                        <h2 className="text-sm font-semibold text-[var(--styopify-text)]">Time of day</h2>
                        {analytics.peakHour !== null && (
                          <span className="text-xs text-[var(--styopify-text-muted)]">
                            peaks at {formatHourLabel(analytics.peakHour)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 24h vertical micro-bars */}
                  <div className="space-y-1.5">
                    <div className="h-24 flex items-end gap-1">
                      {analytics.hourlyTotals.map((h) => {
                        const val = metric === 'time' ? h.seconds : h.plays;
                        const pct = val > 0 ? Math.max(7, Math.round((val / maxHourVal) * 100)) : 3;
                        const isPeak = analytics.peakHour === h.hour && val > 0;
                        return (
                          <div
                            key={h.hour}
                            title={`${formatHourLabel(h.hour)}: ${formatHumanDuration(h.seconds)} (${h.plays} plays)`}
                            className="flex-1 h-full flex items-end"
                          >
                            <div
                              className={`w-full rounded-t-[4px] rounded-b-[1px] ${
                                isPeak ? 'bg-zinc-100' : val > 0 ? 'bg-zinc-500/80' : 'bg-white/[0.05]'
                              }`}
                              style={{ height: `${pct}%` }}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex justify-between text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                      <span>12a</span>
                      <span>6a</span>
                      <span>12p</span>
                      <span>6p</span>
                      <span>11p</span>
                    </div>
                  </div>

                  {/* Mon-Sun sleek horizontal pill bars */}
                  <div className="space-y-2 pt-1 border-t border-[var(--styopify-border)]">
                    {analytics.weekdayTotals.map((w) => {
                      const val = metric === 'time' ? w.seconds : w.plays;
                      const pct = val > 0 ? Math.max(4, Math.round((val / maxWeekdayVal) * 100)) : 0;
                      const isPeak = analytics.peakWeekday === w.weekday && val > 0;
                      return (
                        <div key={w.weekday} className="grid grid-cols-[32px_1fr_52px] items-center gap-2.5 text-xs">
                          <span className="text-[11px] text-[var(--styopify-text-muted)]">{w.label}</span>
                          <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${isPeak ? 'bg-zinc-100' : 'bg-zinc-400/75'}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-right font-mono-tabular text-[11px] text-[var(--styopify-text-muted)]">
                            {metric === 'time' ? Math.round(w.seconds / 60) : w.plays}
                            {metric === 'time' ? 'm' : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>

              {/* 53-Week Year Calendar Heatmap */}
              <section className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="w-7 h-7 rounded-lg bg-white/[0.05] border border-white/[0.07] grid place-items-center text-zinc-200 shrink-0">
                      <Calendar size={14} />
                    </span>
                    <div>
                      <h2 className="text-sm font-semibold">Year calendar ({yearCal.year})</h2>
                      <p className="text-xs text-[var(--styopify-text-muted)] font-mono-tabular">
                        {hoveredCalCell
                          ? `${hoveredCalCell.dateKey}: ${formatHumanDuration(hoveredCalCell.seconds)} (${hoveredCalCell.plays} plays)`
                          : `${yearCal.activeDays} active days · ${yearCal.totalPlays} plays · ${formatHumanDuration(yearCal.totalSec)}`}
                      </p>
                    </div>
                  </div>
                  {yearCal.availableYears.length > 1 && (
                    <select
                      aria-label="Select calendar year"
                      value={yearCal.year}
                      onChange={(e) => setSelectedYear(Number(e.target.value))}
                      className="px-2.5 py-1 text-xs rounded-lg bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-[var(--styopify-text)]"
                    >
                      {yearCal.availableYears.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="overflow-x-auto pb-1 space-y-1">
                  <div className="relative h-3.5 min-w-[660px] text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                    {calendarMonthLabels.map((m) => (
                      <span
                        key={`${m.label}-${m.weekIdx}`}
                        className="absolute top-0"
                        style={{ left: `${m.weekIdx * 13}px` }}
                      >
                        {m.label}
                      </span>
                    ))}
                  </div>
                  <div className="inline-flex gap-[3px]">
                    {yearCal.weeks.map((week, wi) => (
                      <div key={wi} className="flex flex-col gap-[3px]">
                        {week.map((cell, di) => {
                          const cellStyle = !cell.dateKey
                            ? 'opacity-0 pointer-events-none'
                            : cell.level === 0
                              ? 'bg-white/[0.05]'
                              : cell.level === 1
                                ? 'bg-zinc-600/50'
                                : cell.level === 2
                                  ? 'bg-zinc-400/65'
                                  : cell.level === 3
                                    ? 'bg-zinc-200/85'
                                    : 'bg-zinc-50';
                          return (
                            <div
                              key={`${wi}-${di}`}
                              onMouseEnter={() => cell.dateKey && setHoveredCalCell(cell)}
                              onMouseLeave={() => setHoveredCalCell(null)}
                              title={
                                cell.dateKey
                                  ? `${cell.dateKey}: ${formatHumanDuration(cell.seconds)} (${cell.plays} plays)`
                                  : ''
                              }
                              className={`w-[10px] h-[10px] rounded-[2.5px] ${cellStyle}`}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* Personas + On-Repeat + Discoveries Row */}
              {(analytics.personas.length > 0 || analytics.onRepeat || analytics.newArtists.length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  {analytics.personas.length > 0 && (
                    <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-5 space-y-3">
                      <div className="flex items-center gap-2">
                        <Award size={15} className="text-zinc-200" />
                        <h2 className="text-sm font-semibold">Listening Signature</h2>
                      </div>
                      <div className="space-y-2">
                        {analytics.personas.map((p) => (
                          <div
                            key={p.id}
                            className="p-3 rounded-xl bg-white/[0.03] border border-[var(--styopify-border)]"
                          >
                            <div className="text-xs font-semibold text-[var(--styopify-text)]">{p.label}</div>
                            <div className="text-[11px] text-[var(--styopify-text-muted)] mt-0.5">{p.evidence}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {analytics.onRepeat && (
                    <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-5 flex flex-col justify-between gap-3">
                      <div className="space-y-3">
                        <div className="flex items-center gap-2">
                          <Flame size={15} className="text-zinc-200" />
                          <h2 className="text-sm font-semibold">On Repeat Streak</h2>
                        </div>
                        <div className="flex items-center gap-3.5">
                          <div className="w-16 h-16 rounded-xl overflow-hidden bg-[var(--styopify-surface-elevated)] shrink-0">
                            {analytics.onRepeat.artworkUrl ? (
                              <img src={analytics.onRepeat.artworkUrl} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full grid place-items-center text-[var(--styopify-text-muted)]">
                                <Disc3 size={20} />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="text-sm font-bold truncate">{analytics.onRepeat.title}</div>
                            <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                              {analytics.onRepeat.artist}
                            </div>
                            <div className="text-xs font-mono-tabular text-zinc-200">
                              Played {analytics.onRepeat.runCount}× consecutively
                            </div>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => analytics.onRepeat && onPlayTrack(analytics.onRepeat.trackId)}
                        className="w-full py-2 rounded-xl text-xs font-semibold bg-white/[0.06] border border-[var(--styopify-border)] hover:bg-white/[0.1]"
                      >
                        Play Again
                      </button>
                    </div>
                  )}

                  <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Sparkles size={15} className="text-zinc-200" />
                        <h2 className="text-sm font-semibold">Period Discoveries</h2>
                      </div>
                      <span className="font-mono-tabular text-xs text-[var(--styopify-text-muted)]">
                        {analytics.newArtistsCount} artists
                      </span>
                    </div>
                    {analytics.newArtists.length === 0 ? (
                      <p className="text-xs text-[var(--styopify-text-muted)]">
                        {period === 'all'
                          ? 'Switch to 7D or 30D to track artists debuting inside this timeframe.'
                          : 'No brand-new artists debuted inside this timeframe.'}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {analytics.newArtists.slice(0, 4).map((a) => (
                          <div
                            key={a.key}
                            className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-[var(--styopify-border)] last:border-none"
                          >
                            <span className="font-medium truncate">{a.name}</span>
                            <span className="font-mono-tabular text-[var(--styopify-text-muted)] shrink-0">
                              {a.plays} {a.plays === 1 ? 'play' : 'plays'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TOP TRACKS / ARTISTS / ALBUMS TABS */}
      {tab === 'tracks' &&
        renderLeaderboard(analytics.topTracks, 'Listen to songs across local files or streams to build track charts.', true)}

      {tab === 'artists' &&
        renderLeaderboard(analytics.topArtists, 'Multi-artist collaborations split cleanly once you start playing.')}

      {tab === 'albums' &&
        renderLeaderboard(analytics.topAlbums, 'Album listening statistics accumulate automatically as tracks play.')}

      {/* GENRES TAB */}
      {tab === 'genres' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] px-4 py-3 text-xs text-[var(--styopify-text-muted)] flex items-center justify-between">
            <span>
              Computed directly from audio metadata tags ({analytics.categorizedSharePct}% categorized in {analytics.periodLabel}).
            </span>
            <Activity size={13} />
          </div>
          {analytics.genres.length === 0 ? (
            <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-10 text-center text-xs text-[var(--styopify-text-muted)]">
              No genre data in this time period yet.
            </div>
          ) : (
            <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-5 space-y-3.5">
              {analytics.genres.map((g, idx) => (
                <div key={g.genre} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--styopify-text)]">
                      {g.genre}{' '}
                      <span className="text-[var(--styopify-text-muted)] font-normal">
                        ({g.trackCount} {g.trackCount === 1 ? 'track' : 'tracks'})
                      </span>
                    </span>
                    <span className="font-mono-tabular text-[var(--styopify-text-muted)]">
                      {formatHumanDuration(g.listenedSec)} · {g.plays} plays · {g.sharePct}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        g.genre === 'Uncategorized'
                          ? 'bg-zinc-600/60'
                          : idx === 0
                            ? 'bg-zinc-100'
                            : 'bg-zinc-400/80'
                      }`}
                      style={{ width: `${Math.max(3, g.sharePct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* HISTORY LOG TAB */}
      {tab === 'history' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Events' },
                { id: 'completed', label: 'Completed' },
                { id: 'meaningful', label: 'Meaningful' },
                { id: 'started', label: 'Started' },
                { id: 'skipped', label: 'Skipped Early' },
              ] as const
            ).map((f) => {
              const active = historyFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setHistoryFilter(f.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                    active
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'bg-[var(--styopify-surface)] text-[var(--styopify-text-muted)] border border-[var(--styopify-border)] hover:text-[var(--styopify-text)]'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          {filteredHistory.length === 0 ? (
            <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] p-10 text-center text-xs text-[var(--styopify-text-muted)]">
              No matching playback sessions recorded in {analytics.periodLabel}.
            </div>
          ) : (
            <div className="rounded-2xl bg-[var(--styopify-surface)] border border-[var(--styopify-border)] overflow-hidden divide-y divide-[var(--styopify-border)]">
              {filteredHistory.slice(0, 120).map((ev) => (
                <div
                  key={`${ev.index}-${ev.atSec}`}
                  className="px-4 py-3 flex items-center justify-between gap-3 text-xs hover:bg-white/[0.025]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => ev.trackId && onPlayTrack(ev.trackId)}
                      aria-label={`Replay ${ev.title}`}
                      className="p-1.5 rounded-full shrink-0 bg-zinc-100 text-zinc-950 hover:scale-105 transition-transform"
                    >
                      <Play size={11} fill="currentColor" />
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium truncate">{ev.title}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                            ev.status === 'completed'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : ev.status === 'meaningful'
                                ? 'bg-sky-500/15 text-sky-400'
                                : ev.status === 'skipped'
                                  ? 'bg-amber-500/15 text-amber-400'
                                  : 'bg-white/10 text-[var(--styopify-text-muted)]'
                          }`}
                        >
                          {ev.status === 'completed'
                            ? 'Completed'
                            : ev.status === 'meaningful'
                              ? 'Meaningful'
                              : ev.status === 'skipped'
                                ? 'Skipped'
                                : 'Started'}
                        </span>
                        {ev.estimated && (
                          <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-[var(--styopify-text-muted)]">
                            Est.
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--styopify-text-muted)] truncate">
                        {ev.artist} · {ev.album}
                      </div>
                    </div>
                  </div>
                  <div className="text-right font-mono-tabular text-[var(--styopify-text-muted)] shrink-0">
                    <div className="text-[var(--styopify-text)]">
                      {formatDuration(ev.listenedSec)} listened
                      {ev.durationSec > 0 ? ` / ${formatDuration(ev.durationSec)}` : ''}
                    </div>
                    <div>{new Date(ev.atSec * 1000).toLocaleString()}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
