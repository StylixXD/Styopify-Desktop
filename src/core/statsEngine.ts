import type { ListeningEventStatus } from './listeningSessionTracker';

export type StatsPeriodId = 'today' | '7d' | '30d' | '90d' | '365d' | 'all';

export const STATS_PERIODS: ReadonlyArray<{
  id: StatsPeriodId;
  label: string;
  shortLabel: string;
  days: number | null;
}> = [
  { id: 'today', label: 'Today', shortLabel: 'Today', days: 1 },
  { id: '7d', label: '7 Days', shortLabel: '7D', days: 7 },
  { id: '30d', label: '30 Days', shortLabel: '30D', days: 30 },
  { id: '90d', label: '90 Days', shortLabel: '90D', days: 90 },
  { id: '365d', label: '12 Months', shortLabel: '12M', days: 365 },
  { id: 'all', label: 'All Time', shortLabel: 'All', days: null },
];

/** Fallback track length only when an old imported row lacks both listened_sec and duration_sec. */
export const FALLBACK_ESTIMATED_SEC = 210;
export const SESSION_GAP_SEC = 20 * 60;
const DAY_SEC = 86400;
const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export interface PlayLogTrackMeta {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  artworkUrl: string;
  durationSec: number;
}

export interface PlayLogPayload {
  tracks: PlayLogTrackMeta[];
  trackIdx: number[];
  atSec: number[];
  listenedSec: number[];
  durationSec: number[];
  status: ListeningEventStatus[];
  estimated: boolean[];
  sessionId: string[];
}

export interface IndexedPlayLog {
  log: PlayLogPayload;
  day: Int32Array;
  hour: Uint8Array;
  /** 0 = Mon ... 6 = Sun */
  weekday: Uint8Array;
  trackArtists: string[][];
  firstTrackDay: Int32Array;
  firstArtistDay: Map<string, number>;
  firstAlbumDay: Map<string, number>;
  todayDay: number;
  nowSec: number;
}

export interface PeriodTotals {
  plays: number;
  completedPlays: number;
  skippedPlays: number;
  measuredSec: number;
  estimatedSec: number;
  totalSec: number;
  hasEstimated: boolean;
  uniqueTracks: number;
  uniqueArtists: number;
  uniqueAlbums: number;
  activeDays: number;
  spanDays: number;
  sessionCount: number;
  avgSessionSec: number;
  longestSessionSec: number;
  avgPlaysPerActiveDay: number;
  replayRatio: number;
  completionRatePct: number;
}

export interface TimelineBucket {
  key: string;
  label: string;
  shortLabel: string;
  fromDay: number;
  toDay: number;
  plays: number;
  seconds: number;
  measuredSec: number;
  estimatedSec: number;
  uniqueTracks: number;
  sessionCount: number;
  eventIndices: number[];
}

export interface RankedItemSummary {
  key: string;
  trackId?: string;
  name: string;
  subtitle: string;
  artworkUrl: string;
  plays: number;
  listenedSec: number;
  estimated: boolean;
  rank: number;
  prevRank: number | null;
  rankDelta: number | null;
  isNew: boolean;
  completionPct: number;
}

export interface GenreBreakdownItem {
  genre: string;
  plays: number;
  listenedSec: number;
  sharePct: number;
  trackCount: number;
}

export interface StatsHistoryItem {
  index: number;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  artworkUrl: string;
  atSec: number;
  listenedSec: number;
  durationSec: number;
  status: ListeningEventStatus;
  estimated: boolean;
  sessionId: string;
}

export interface ListeningPersona {
  id: string;
  label: string;
  evidence: string;
  accentHint: string;
}

export interface StreakSummary {
  currentDays: number;
  longestDays: number;
  longestEndDayKey: string | null;
  activeToday: boolean;
}

export interface ClockCell {
  weekday: number;
  hour: number;
  seconds: number;
  plays: number;
}

export interface StatsAnalyticsResult {
  periodId: StatsPeriodId;
  periodLabel: string;
  totals: PeriodTotals;
  prevTotals: PeriodTotals | null;
  streaks: StreakSummary;
  timeline: {
    unit: 'hour' | 'day' | 'week' | 'month';
    buckets: TimelineBucket[];
  };
  clockGrid: ClockCell[][];
  hourlyTotals: Array<{ hour: number; plays: number; seconds: number }>;
  weekdayTotals: Array<{ weekday: number; label: string; plays: number; seconds: number }>;
  peakHour: number | null;
  peakWeekday: number | null;
  topTracks: RankedItemSummary[];
  topArtists: RankedItemSummary[];
  topAlbums: RankedItemSummary[];
  genres: GenreBreakdownItem[];
  categorizedSharePct: number;
  newArtistsCount: number;
  newTracksCount: number;
  newArtists: RankedItemSummary[];
  onRepeat: {
    trackId: string;
    title: string;
    artist: string;
    artworkUrl: string;
    runCount: number;
  } | null;
  personas: ListeningPersona[];
  history: StatsHistoryItem[];
}

export interface YearCalendarCell {
  day: number;
  dateKey: string;
  weekday: number;
  plays: number;
  seconds: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface YearCalendarSummary {
  year: number;
  availableYears: number[];
  totalPlays: number;
  totalSec: number;
  activeDays: number;
  weeks: YearCalendarCell[][];
}

export function localDay(atSec: number): number {
  const offsetSec = -new Date(atSec * 1000).getTimezoneOffset() * 60;
  return Math.floor((atSec + offsetSec) / DAY_SEC);
}

export function dayToDate(day: number): Date {
  const utcNoon = new Date(day * DAY_SEC * 1000 + 12 * 3600 * 1000);
  return new Date(utcNoon.getUTCFullYear(), utcNoon.getUTCMonth(), utcNoon.getUTCDate(), 12);
}

export function dayKey(day: number): string {
  const d = dayToDate(day);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${dd}`;
}

const CREDIT_SPLIT = /\s*(?:,|;|\s&\s|\s\+\s|\s(?:feat\.?|ft\.?|featuring|with|x|vs\.?)\s)\s*/i;

export function splitArtists(credit: string): string[] {
  const raw = (credit || '').trim();
  if (!raw) return [];
  const parts = raw
    .split(CREDIT_SPLIT)
    .map((p) => p.replace(/[()[\]]/g, '').trim())
    .filter(Boolean);
  return parts.length > 0 ? [...new Set(parts)] : [raw];
}

function normalizeAlbumKey(album: string, artist: string): string {
  return `${album.trim().toLowerCase()}\u0000${artist.trim().toLowerCase()}`;
}

export function effectivePlayDuration(
  log: PlayLogPayload,
  idx: number
): { sec: number; estimated: boolean } {
  const listened = Number(log.listenedSec[idx] || 0);
  const expected = Number(log.durationSec[idx] || 0);
  const flaggedEstimated = Boolean(log.estimated[idx]);
  if (listened > 0) {
    return { sec: listened, estimated: flaggedEstimated };
  }
  if (expected > 0) {
    return { sec: expected, estimated: true };
  }
  return { sec: FALLBACK_ESTIMATED_SEC, estimated: true };
}

export function indexPlayLog(log: PlayLogPayload, nowSec = Date.now() / 1000): IndexedPlayLog {
  const n = log.atSec.length;
  const day = new Int32Array(n);
  const hour = new Uint8Array(n);
  const weekday = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const at = log.atSec[i];
    const offsetSec = -new Date(at * 1000).getTimezoneOffset() * 60;
    const local = at + offsetSec;
    const d = Math.floor(local / DAY_SEC);
    day[i] = d;
    hour[i] = Math.max(0, Math.min(23, Math.floor((local - d * DAY_SEC) / 3600)));
    weekday[i] = ((d + 3) % 7 + 7) % 7; // 1970-01-01 was Thursday (3) -> Mon=0..Sun=6
  }

  const trackArtists = log.tracks.map((t) => splitArtists(t.artist));
  const firstTrackDay = new Int32Array(log.tracks.length).fill(Number.MAX_SAFE_INTEGER);
  const firstArtistDay = new Map<string, number>();
  const firstAlbumDay = new Map<string, number>();

  for (let i = 0; i < n; i++) {
    const ti = log.trackIdx[i];
    const d = day[i];
    if (d < firstTrackDay[ti]) firstTrackDay[ti] = d;
    for (const a of trackArtists[ti]) {
      const k = a.toLowerCase();
      const prev = firstArtistDay.get(k);
      if (prev === undefined || d < prev) firstArtistDay.set(k, d);
    }
    const tr = log.tracks[ti];
    if (tr && tr.album && tr.album !== 'Single' && tr.album !== 'Unknown') {
      const ak = normalizeAlbumKey(tr.album, tr.artist);
      const prev = firstAlbumDay.get(ak);
      if (prev === undefined || d < prev) firstAlbumDay.set(ak, d);
    }
  }

  return {
    log,
    day,
    hour,
    weekday,
    trackArtists,
    firstTrackDay,
    firstArtistDay,
    firstAlbumDay,
    todayDay: localDay(nowSec),
    nowSec,
  };
}

export function computeStreaks(activeDaysSet: Set<number>, todayDay: number): StreakSummary {
  if (activeDaysSet.size === 0) {
    return { currentDays: 0, longestDays: 0, longestEndDayKey: null, activeToday: false };
  }
  const activeToday = activeDaysSet.has(todayDay);
  let currentDays = 0;
  let probe = todayDay;
  while (activeDaysSet.has(probe)) {
    currentDays += 1;
    probe -= 1;
  }

  const sorted = [...activeDaysSet].sort((a, b) => a - b);
  let longestDays = 1;
  let longestEndDay = sorted[0];
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1] + 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run >= longestDays) {
      longestDays = run;
      longestEndDay = sorted[i];
    }
  }

  return {
    currentDays,
    longestDays,
    longestEndDayKey: dayKey(longestEndDay),
    activeToday,
  };
}

function resolveDayBounds(
  indexed: IndexedPlayLog,
  periodId: StatsPeriodId
): { fromDay: number; toDay: number; prevFromDay: number | null; prevToDay: number | null } {
  const { todayDay, day } = indexed;
  if (periodId === 'all') {
    const minDay = day.length > 0 ? Math.min(...Array.from(day)) : todayDay;
    return {
      fromDay: minDay,
      toDay: todayDay,
      prevFromDay: null,
      prevToDay: null,
    };
  }
  const spec = STATS_PERIODS.find((p) => p.id === periodId)!;
  const days = spec.days || 7;
  const fromDay = todayDay - (days - 1);
  const toDay = todayDay;
  const prevToDay = fromDay - 1;
  const prevFromDay = prevToDay - (days - 1);
  return { fromDay, toDay, prevFromDay, prevToDay };
}

function collectIndicesInDayRange(dayArr: Int32Array, fromDay: number, toDay: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < dayArr.length; i++) {
    if (dayArr[i] >= fromDay && dayArr[i] <= toDay) {
      out.push(i);
    }
  }
  return out;
}

function computeTotalsAndRankMaps(
  indexed: IndexedPlayLog,
  indices: number[],
  fromDay: number,
  toDay: number
): {
  totals: PeriodTotals;
  trackMap: Map<string, { trackId: string; name: string; subtitle: string; artworkUrl: string; plays: number; sec: number; estimated: boolean; completedPlays: number; isNew: boolean }>;
  artistMap: Map<string, { name: string; artworkUrl: string; plays: number; sec: number; estimated: boolean; completedPlays: number; isNew: boolean }>;
  albumMap: Map<string, { name: string; subtitle: string; artworkUrl: string; plays: number; sec: number; estimated: boolean; completedPlays: number; isNew: boolean }>;
  genreMap: Map<string, { genre: string; plays: number; sec: number; trackIds: Set<number> }>;
  activeDaysSet: Set<number>;
} {
  const { log, day, trackArtists, firstTrackDay, firstArtistDay } = indexed;
  const trackMap = new Map<string, { trackId: string; name: string; subtitle: string; artworkUrl: string; plays: number; sec: number; estimated: boolean; completedPlays: number; isNew: boolean }>();
  const artistMap = new Map<string, { name: string; artworkUrl: string; plays: number; sec: number; estimated: boolean; completedPlays: number; isNew: boolean }>();
  const albumMap = new Map<string, { name: string; subtitle: string; artworkUrl: string; plays: number; sec: number; estimated: boolean; completedPlays: number; isNew: boolean }>();
  const genreMap = new Map<string, { genre: string; plays: number; sec: number; trackIds: Set<number> }>();
  const activeDaysSet = new Set<number>();
  const uniqueTracks = new Set<number>();
  const uniqueArtists = new Set<string>();
  const uniqueAlbums = new Set<string>();

  let plays = 0;
  let completedPlays = 0;
  let skippedPlays = 0;
  let measuredSec = 0;
  let estimatedSec = 0;
  let hasEstimated = false;

  // Session calculation
  const sessionIds = new Set<string>();
  const sessionSecMap = new Map<string, number>();
  let fallbackSessionCounter = 0;
  let prevAtSec = -1;

  for (const idx of indices) {
    const ti = log.trackIdx[idx];
    const tr = log.tracks[ti];
    if (!tr) continue;

    plays += 1;
    const status = log.status[idx];
    if (status === 'completed') completedPlays += 1;
    if (status === 'skipped') skippedPlays += 1;

    const eff = effectivePlayDuration(log, idx);
    if (eff.estimated) {
      hasEstimated = true;
      estimatedSec += eff.sec;
    } else {
      measuredSec += eff.sec;
    }

    const d = day[idx];
    activeDaysSet.add(d);
    uniqueTracks.add(ti);

    // Track session
    let sid = log.sessionId[idx];
    if (!sid) {
      if (prevAtSec < 0 || log.atSec[idx] - prevAtSec > SESSION_GAP_SEC) {
        fallbackSessionCounter += 1;
      }
      sid = `auto_${fallbackSessionCounter}`;
    }
    prevAtSec = log.atSec[idx];
    sessionIds.add(sid);
    sessionSecMap.set(sid, (sessionSecMap.get(sid) || 0) + eff.sec);

    const tKey = tr.id;
    const tPrev = trackMap.get(tKey);
    const trackIsNew = firstTrackDay[ti] >= fromDay && firstTrackDay[ti] <= toDay && fromDay > Number.MIN_SAFE_INTEGER;
    if (tPrev) {
      tPrev.plays += 1;
      tPrev.sec += eff.sec;
      if (eff.estimated) tPrev.estimated = true;
      if (status === 'completed') tPrev.completedPlays += 1;
    } else {
      trackMap.set(tKey, {
        trackId: tr.id,
        name: tr.title,
        subtitle: tr.artist,
        artworkUrl: tr.artworkUrl,
        plays: 1,
        sec: eff.sec,
        estimated: eff.estimated,
        completedPlays: status === 'completed' ? 1 : 0,
        isNew: trackIsNew,
      });
    }

    const credits = trackArtists[ti] || [];
    for (const a of credits) {
      const aKey = a.toLowerCase();
      uniqueArtists.add(aKey);
      const firstA = firstArtistDay.get(aKey);
      const aNew = firstA !== undefined && firstA >= fromDay && firstA <= toDay;
      const aPrev = artistMap.get(aKey);
      if (aPrev) {
        aPrev.plays += 1;
        aPrev.sec += eff.sec;
        if (eff.estimated) aPrev.estimated = true;
        if (!aPrev.artworkUrl && tr.artworkUrl) aPrev.artworkUrl = tr.artworkUrl;
        if (status === 'completed') aPrev.completedPlays += 1;
      } else {
        artistMap.set(aKey, {
          name: a,
          artworkUrl: tr.artworkUrl,
          plays: 1,
          sec: eff.sec,
          estimated: eff.estimated,
          completedPlays: status === 'completed' ? 1 : 0,
          isNew: aNew,
        });
      }
    }

    if (tr.album && tr.album !== 'Unknown') {
      const albKey = normalizeAlbumKey(tr.album, tr.artist);
      uniqueAlbums.add(albKey);
      const firstAlb = indexed.firstAlbumDay.get(albKey);
      const albNew = firstAlb !== undefined && firstAlb >= fromDay && firstAlb <= toDay;
      const albPrev = albumMap.get(albKey);
      if (albPrev) {
        albPrev.plays += 1;
        albPrev.sec += eff.sec;
        if (eff.estimated) albPrev.estimated = true;
        if (!albPrev.artworkUrl && tr.artworkUrl) albPrev.artworkUrl = tr.artworkUrl;
        if (status === 'completed') albPrev.completedPlays += 1;
      } else {
        albumMap.set(albKey, {
          name: tr.album,
          subtitle: tr.artist,
          artworkUrl: tr.artworkUrl,
          plays: 1,
          sec: eff.sec,
          estimated: eff.estimated,
          completedPlays: status === 'completed' ? 1 : 0,
          isNew: albNew,
        });
      }
    }

    const rawGenre = (tr.genre || '').trim();
    const genreName =
      !rawGenre || /^unknown$|^music$/i.test(rawGenre) ? 'Uncategorized' : rawGenre;
    const gKey = genreName.toLowerCase();
    const gPrev = genreMap.get(gKey);
    if (gPrev) {
      gPrev.plays += 1;
      gPrev.sec += eff.sec;
      gPrev.trackIds.add(ti);
    } else {
      genreMap.set(gKey, {
        genre: genreName,
        plays: 1,
        sec: eff.sec,
        trackIds: new Set([ti]),
      });
    }
  }

  const totalSec = measuredSec + estimatedSec;
  const sessionDurations = [...sessionSecMap.values()];
  const sessionCount = sessionDurations.length;
  const avgSessionSec = sessionCount > 0 ? Math.round(totalSec / sessionCount) : 0;
  const longestSessionSec = sessionDurations.length > 0 ? Math.max(...sessionDurations) : 0;
  const spanDays = Math.max(1, toDay - fromDay + 1);
  const activeDays = activeDaysSet.size;
  const avgPlaysPerActiveDay = activeDays > 0 ? Number((plays / activeDays).toFixed(1)) : 0;
  const replayRatio = uniqueTracks.size > 0 ? Number((plays / uniqueTracks.size).toFixed(2)) : 0;
  const completionRatePct = plays > 0 ? Math.round((completedPlays / plays) * 100) : 0;

  return {
    totals: {
      plays,
      completedPlays,
      skippedPlays,
      measuredSec: Math.round(measuredSec),
      estimatedSec: Math.round(estimatedSec),
      totalSec: Math.round(totalSec),
      hasEstimated,
      uniqueTracks: uniqueTracks.size,
      uniqueArtists: uniqueArtists.size,
      uniqueAlbums: uniqueAlbums.size,
      activeDays,
      spanDays,
      sessionCount,
      avgSessionSec,
      longestSessionSec: Math.round(longestSessionSec),
      avgPlaysPerActiveDay,
      replayRatio,
      completionRatePct,
    },
    trackMap,
    artistMap,
    albumMap,
    genreMap,
    activeDaysSet,
  };
}

function rankEntries<
  T extends {
    name: string;
    subtitle?: string;
    trackId?: string;
    artworkUrl: string;
    plays: number;
    sec: number;
    estimated: boolean;
    completedPlays: number;
    isNew: boolean;
  }
>(
  currentMap: Map<string, T>,
  prevMap: Map<string, T> | null,
  limit = 40
): RankedItemSummary[] {
  const prevRanks = new Map<string, number>();
  if (prevMap) {
    const prevSorted = [...prevMap.entries()].sort(
      (a, b) => b[1].sec - a[1].sec || b[1].plays - a[1].plays
    );
    prevSorted.forEach(([k], idx) => prevRanks.set(k, idx + 1));
  }

  const curSorted = [...currentMap.entries()].sort(
    (a, b) => b[1].sec - a[1].sec || b[1].plays - a[1].plays
  );

  return curSorted.slice(0, limit).map(([key, item], idx) => {
    const rank = idx + 1;
    const prevRank = prevRanks.get(key) ?? null;
    const rankDelta = prevRank !== null ? prevRank - rank : null;
    return {
      key,
      trackId: item.trackId,
      name: item.name,
      subtitle: item.subtitle || '',
      artworkUrl: item.artworkUrl,
      plays: item.plays,
      listenedSec: Math.round(item.sec),
      estimated: item.estimated,
      rank,
      prevRank,
      rankDelta,
      isNew: item.isNew,
      completionPct: item.plays > 0 ? Math.round((item.completedPlays / item.plays) * 100) : 0,
    };
  });
}

function buildTimeline(
  indexed: IndexedPlayLog,
  indices: number[],
  periodId: StatsPeriodId,
  fromDay: number,
  toDay: number
): { unit: 'hour' | 'day' | 'week' | 'month'; buckets: TimelineBucket[] } {
  const { log, day, hour } = indexed;

  if (periodId === 'today') {
    const buckets: TimelineBucket[] = Array.from({ length: 24 }, (_, h) => ({
      key: `h-${h}`,
      label: `${String(h).padStart(2, '0')}:00`,
      shortLabel: h % 6 === 0 ? `${h}h` : '',
      fromDay,
      toDay,
      plays: 0,
      seconds: 0,
      measuredSec: 0,
      estimatedSec: 0,
      uniqueTracks: 0,
      sessionCount: 0,
      eventIndices: [],
    }));
    const trackSets = buckets.map(() => new Set<number>());
    const sessSets = buckets.map(() => new Set<string>());

    for (const idx of indices) {
      const h = hour[idx];
      const b = buckets[h];
      const eff = effectivePlayDuration(log, idx);
      b.plays += 1;
      b.seconds += Math.round(eff.sec);
      if (eff.estimated) b.estimatedSec += Math.round(eff.sec);
      else b.measuredSec += Math.round(eff.sec);
      trackSets[h].add(log.trackIdx[idx]);
      if (log.sessionId[idx]) sessSets[h].add(log.sessionId[idx]);
      b.eventIndices.push(idx);
    }
    buckets.forEach((b, i) => {
      b.uniqueTracks = trackSets[i].size;
      b.sessionCount = sessSets[i].size;
    });
    return { unit: 'hour', buckets };
  }

  if (periodId === '7d' || periodId === '30d') {
    const buckets: TimelineBucket[] = [];
    const byDay = new Map<number, { bucket: TimelineBucket; tracks: Set<number>; sess: Set<string> }>();
    for (let d = fromDay; d <= toDay; d++) {
      const dt = dayToDate(d);
      const bucket: TimelineBucket = {
        key: dayKey(d),
        label: dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }),
        shortLabel:
          periodId === '7d'
            ? dt.toLocaleDateString(undefined, { weekday: 'short' })
            : String(dt.getDate()),
        fromDay: d,
        toDay: d,
        plays: 0,
        seconds: 0,
        measuredSec: 0,
        estimatedSec: 0,
        uniqueTracks: 0,
        sessionCount: 0,
        eventIndices: [],
      };
      buckets.push(bucket);
      byDay.set(d, { bucket, tracks: new Set(), sess: new Set() });
    }
    for (const idx of indices) {
      const entry = byDay.get(day[idx]);
      if (!entry) continue;
      const eff = effectivePlayDuration(log, idx);
      entry.bucket.plays += 1;
      entry.bucket.seconds += Math.round(eff.sec);
      if (eff.estimated) entry.bucket.estimatedSec += Math.round(eff.sec);
      else entry.bucket.measuredSec += Math.round(eff.sec);
      entry.tracks.add(log.trackIdx[idx]);
      if (log.sessionId[idx]) entry.sess.add(log.sessionId[idx]);
      entry.bucket.eventIndices.push(idx);
    }
    for (const entry of byDay.values()) {
      entry.bucket.uniqueTracks = entry.tracks.size;
      entry.bucket.sessionCount = entry.sess.size;
    }
    return { unit: 'day', buckets };
  }

  if (periodId === '90d') {
    const buckets: TimelineBucket[] = [];
    const weeks = Math.ceil((toDay - fromDay + 1) / 7);
    const meta: Array<{ bucket: TimelineBucket; tracks: Set<number>; sess: Set<string> }> = [];
    for (let w = 0; w < weeks; w++) {
      const wf = fromDay + w * 7;
      const wt = Math.min(toDay, wf + 6);
      const dt = dayToDate(wf);
      const bucket: TimelineBucket = {
        key: `w-${dayKey(wf)}`,
        label: `Week of ${dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
        shortLabel: dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        fromDay: wf,
        toDay: wt,
        plays: 0,
        seconds: 0,
        measuredSec: 0,
        estimatedSec: 0,
        uniqueTracks: 0,
        sessionCount: 0,
        eventIndices: [],
      };
      buckets.push(bucket);
      meta.push({ bucket, tracks: new Set(), sess: new Set() });
    }
    for (const idx of indices) {
      const wIdx = Math.min(meta.length - 1, Math.max(0, Math.floor((day[idx] - fromDay) / 7)));
      const entry = meta[wIdx];
      const eff = effectivePlayDuration(log, idx);
      entry.bucket.plays += 1;
      entry.bucket.seconds += Math.round(eff.sec);
      if (eff.estimated) entry.bucket.estimatedSec += Math.round(eff.sec);
      else entry.bucket.measuredSec += Math.round(eff.sec);
      entry.tracks.add(log.trackIdx[idx]);
      if (log.sessionId[idx]) entry.sess.add(log.sessionId[idx]);
      entry.bucket.eventIndices.push(idx);
    }
    meta.forEach((m) => {
      m.bucket.uniqueTracks = m.tracks.size;
      m.bucket.sessionCount = m.sess.size;
    });
    return { unit: 'week', buckets };
  }

  // Monthly buckets for 365d / all
  const bucketsMap = new Map<string, { bucket: TimelineBucket; tracks: Set<number>; sess: Set<string> }>();
  const startDt = dayToDate(fromDay);
  const endDt = dayToDate(toDay);
  const cursor = new Date(startDt.getFullYear(), startDt.getMonth(), 1, 12);
  while (cursor <= endDt) {
    const ymKey = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
    const mStart = Math.floor(
      (cursor.getTime() / 1000 - cursor.getTimezoneOffset() * 60) / DAY_SEC
    );
    const nextM = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1, 12);
    const mEnd = Math.floor(
      (nextM.getTime() / 1000 - nextM.getTimezoneOffset() * 60) / DAY_SEC
    ) - 1;
    bucketsMap.set(ymKey, {
      bucket: {
        key: ymKey,
        label: cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
        shortLabel: cursor.toLocaleDateString(undefined, { month: 'short' }),
        fromDay: Math.max(fromDay, mStart),
        toDay: Math.min(toDay, mEnd),
        plays: 0,
        seconds: 0,
        measuredSec: 0,
        estimatedSec: 0,
        uniqueTracks: 0,
        sessionCount: 0,
        eventIndices: [],
      },
      tracks: new Set(),
      sess: new Set(),
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }

  for (const idx of indices) {
    const dt = dayToDate(day[idx]);
    const ymKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const entry = bucketsMap.get(ymKey);
    if (!entry) continue;
    const eff = effectivePlayDuration(log, idx);
    entry.bucket.plays += 1;
    entry.bucket.seconds += Math.round(eff.sec);
    if (eff.estimated) entry.bucket.estimatedSec += Math.round(eff.sec);
    else entry.bucket.measuredSec += Math.round(eff.sec);
    entry.tracks.add(log.trackIdx[idx]);
    if (log.sessionId[idx]) entry.sess.add(log.sessionId[idx]);
    entry.bucket.eventIndices.push(idx);
  }

  const buckets = [...bucketsMap.values()].map((entry) => {
    entry.bucket.uniqueTracks = entry.tracks.size;
    entry.bucket.sessionCount = entry.sess.size;
    return entry.bucket;
  });
  return { unit: 'month', buckets };
}

function buildPersonas(
  totals: PeriodTotals,
  hourlyTotals: Array<{ hour: number; plays: number; seconds: number }>,
  weekdayTotals: Array<{ weekday: number; label: string; plays: number; seconds: number }>,
  topTracks: RankedItemSummary[],
  onRepeatRun: number
): ListeningPersona[] {
  if (totals.plays < 3) return [];
  const personas: ListeningPersona[] = [];
  const nightSec = hourlyTotals
    .filter((h) => h.hour >= 22 || h.hour <= 3)
    .reduce((acc, h) => acc + h.seconds, 0);
  const morningSec = hourlyTotals
    .filter((h) => h.hour >= 5 && h.hour <= 10)
    .reduce((acc, h) => acc + h.seconds, 0);
  const weekendSec = weekdayTotals
    .filter((w) => w.weekday >= 5)
    .reduce((acc, w) => acc + w.seconds, 0);

  if (totals.totalSec > 0 && nightSec / totals.totalSec >= 0.35) {
    personas.push({
      id: 'night-owl',
      label: 'After-Hours Listener',
      evidence: `${Math.round((nightSec / totals.totalSec) * 100)}% of your time landed between 10 PM and 3 AM`,
      accentHint: 'late-night',
    });
  } else if (totals.totalSec > 0 && morningSec / totals.totalSec >= 0.32) {
    personas.push({
      id: 'morning-ritual',
      label: 'Morning Ritual',
      evidence: `${Math.round((morningSec / totals.totalSec) * 100)}% of listening started before 11 AM`,
      accentHint: 'morning',
    });
  }

  if (onRepeatRun >= 3 || totals.replayRatio >= 2.1) {
    personas.push({
      id: 'loyal-looper',
      label: 'Deep Replay Loyalist',
      evidence:
        onRepeatRun >= 3
          ? `${onRepeatRun} consecutive plays of ${topTracks[0]?.name || 'a favorite track'}`
          : `${totals.replayRatio} plays per unique track across this window`,
      accentHint: 'repeat',
    });
  } else if (totals.uniqueArtists >= 12 && totals.replayRatio < 1.5) {
    personas.push({
      id: 'crate-digger',
      label: 'Wide Crate Digger',
      evidence: `${totals.uniqueArtists} distinct artists across ${totals.plays} plays`,
      accentHint: 'discovery',
    });
  }

  if (totals.completionRatePct >= 80 && totals.plays >= 5) {
    personas.push({
      id: 'album-finisher',
      label: 'Front-to-Back Finisher',
      evidence: `${totals.completionRatePct}% track completion without premature skips`,
      accentHint: 'complete',
    });
  } else if (totals.totalSec > 0 && weekendSec / totals.totalSec >= 0.45) {
    personas.push({
      id: 'weekend-heavy',
      label: 'Weekend Deep Dive',
      evidence: `${Math.round((weekendSec / totals.totalSec) * 100)}% of listening happened on Saturday & Sunday`,
      accentHint: 'weekend',
    });
  }

  return personas.slice(0, 3);
}

export function computeStatsSummary(
  indexed: IndexedPlayLog,
  periodId: StatsPeriodId
): StatsAnalyticsResult {
  const { fromDay, toDay, prevFromDay, prevToDay } = resolveDayBounds(indexed, periodId);
  const currentIndices = collectIndicesInDayRange(indexed.day, fromDay, toDay);
  const prevIndices =
    prevFromDay !== null && prevToDay !== null
      ? collectIndicesInDayRange(indexed.day, prevFromDay, prevToDay)
      : null;

  const cur = computeTotalsAndRankMaps(indexed, currentIndices, fromDay, toDay);
  const prev =
    prevIndices && prevFromDay !== null && prevToDay !== null
      ? computeTotalsAndRankMaps(indexed, prevIndices, prevFromDay, prevToDay)
      : null;

  // All-time active days for streak computation
  const allDaysSet = new Set<number>();
  for (let i = 0; i < indexed.day.length; i++) allDaysSet.add(indexed.day[i]);
  const streaks = computeStreaks(allDaysSet, indexed.todayDay);

  const timeline = buildTimeline(indexed, currentIndices, periodId, fromDay, toDay);

  // Clock Grid (7 weekdays x 24 hours) + hourly & weekday distributions
  const clockGrid: ClockCell[][] = Array.from({ length: 7 }, (_, w) =>
    Array.from({ length: 24 }, (_, h) => ({ weekday: w, hour: h, seconds: 0, plays: 0 }))
  );
  const hourlyTotals = Array.from({ length: 24 }, (_, h) => ({ hour: h, plays: 0, seconds: 0 }));
  const weekdayTotals = Array.from({ length: 7 }, (_, w) => ({
    weekday: w,
    label: WEEKDAY_LABELS[w],
    plays: 0,
    seconds: 0,
  }));

  for (const idx of currentIndices) {
    const w = indexed.weekday[idx];
    const h = indexed.hour[idx];
    const eff = effectivePlayDuration(indexed.log, idx);
    const sec = Math.round(eff.sec);
    clockGrid[w][h].plays += 1;
    clockGrid[w][h].seconds += sec;
    hourlyTotals[h].plays += 1;
    hourlyTotals[h].seconds += sec;
    weekdayTotals[w].plays += 1;
    weekdayTotals[w].seconds += sec;
  }

  let peakHour: number | null = null;
  let peakHourSec = 0;
  for (const h of hourlyTotals) {
    if (h.seconds > peakHourSec) {
      peakHourSec = h.seconds;
      peakHour = h.hour;
    }
  }
  let peakWeekday: number | null = null;
  let peakWeekdaySec = 0;
  for (const w of weekdayTotals) {
    if (w.seconds > peakWeekdaySec) {
      peakWeekdaySec = w.seconds;
      peakWeekday = w.weekday;
    }
  }

  const topTracks = rankEntries(cur.trackMap, prev?.trackMap ?? null, 50);
  const topArtists = rankEntries(cur.artistMap, prev?.artistMap ?? null, 50);
  const topAlbums = rankEntries(cur.albumMap, prev?.albumMap ?? null, 50);

  const newArtists = topArtists.filter((a) => a.isNew);
  const newArtistsCount = [...cur.artistMap.values()].filter((a) => a.isNew).length;
  const newTracksCount = [...cur.trackMap.values()].filter((t) => t.isNew).length;

  // Genres
  const genreTotalSec = Math.max(1, cur.totals.totalSec);
  const genres: GenreBreakdownItem[] = [...cur.genreMap.values()]
    .sort((a, b) => b.sec - a.sec || b.plays - a.plays)
    .map((g) => ({
      genre: g.genre,
      plays: g.plays,
      listenedSec: Math.round(g.sec),
      sharePct: Math.round((g.sec / genreTotalSec) * 100),
      trackCount: g.trackIds.size,
    }));
  const uncatPlays = cur.genreMap.get('uncategorized')?.plays || 0;
  const categorizedSharePct =
    cur.totals.plays > 0
      ? Math.round(((cur.totals.plays - uncatPlays) / cur.totals.plays) * 100)
      : 0;

  // Longest consecutive repeat run
  let bestRunTrackIdx = -1;
  let bestRunCount = 0;
  let curRunTrackIdx = -1;
  let curRunCount = 0;
  for (const idx of currentIndices) {
    const ti = indexed.log.trackIdx[idx];
    if (ti === curRunTrackIdx) {
      curRunCount += 1;
    } else {
      curRunTrackIdx = ti;
      curRunCount = 1;
    }
    if (curRunCount > bestRunCount) {
      bestRunCount = curRunCount;
      bestRunTrackIdx = ti;
    }
  }
  const onRepeatTrack = bestRunTrackIdx >= 0 ? indexed.log.tracks[bestRunTrackIdx] : null;
  const onRepeat =
    onRepeatTrack && bestRunCount >= 2
      ? {
          trackId: onRepeatTrack.id,
          title: onRepeatTrack.title,
          artist: onRepeatTrack.artist,
          artworkUrl: onRepeatTrack.artworkUrl,
          runCount: bestRunCount,
        }
      : null;

  // History reverse chronological
  const history: StatsHistoryItem[] = [...currentIndices].reverse().map((idx) => {
    const ti = indexed.log.trackIdx[idx];
    const tr = indexed.log.tracks[ti];
    const eff = effectivePlayDuration(indexed.log, idx);
    return {
      index: idx,
      trackId: tr?.id || '',
      title: tr?.title || 'Unknown Track',
      artist: tr?.artist || 'Unknown Artist',
      album: tr?.album || 'Single',
      genre: tr?.genre || 'Uncategorized',
      artworkUrl: tr?.artworkUrl || '',
      atSec: indexed.log.atSec[idx],
      listenedSec: Math.round(eff.sec),
      durationSec: Math.round(indexed.log.durationSec[idx] || tr?.durationSec || 0),
      status: indexed.log.status[idx] || 'started',
      estimated: eff.estimated,
      sessionId: indexed.log.sessionId[idx] || '',
    };
  });

  const periodLabel = STATS_PERIODS.find((p) => p.id === periodId)?.label || periodId;

  return {
    periodId,
    periodLabel,
    totals: cur.totals,
    prevTotals: prev ? prev.totals : null,
    streaks,
    timeline,
    clockGrid,
    hourlyTotals,
    weekdayTotals,
    peakHour,
    peakWeekday,
    topTracks,
    topArtists,
    topAlbums,
    genres,
    categorizedSharePct,
    newArtistsCount,
    newTracksCount,
    newArtists,
    onRepeat,
    personas: buildPersonas(cur.totals, hourlyTotals, weekdayTotals, topTracks, bestRunCount),
    history,
  };
}

export function computeYearCalendar(
  indexed: IndexedPlayLog,
  requestedYear?: number
): YearCalendarSummary {
  const dayCounts = new Map<number, { plays: number; sec: number }>();
  const yearsSet = new Set<number>([new Date(indexed.nowSec * 1000).getFullYear()]);

  for (let i = 0; i < indexed.day.length; i++) {
    const d = indexed.day[i];
    const dt = dayToDate(d);
    yearsSet.add(dt.getFullYear());
    const eff = effectivePlayDuration(indexed.log, i);
    const prev = dayCounts.get(d);
    if (prev) {
      prev.plays += 1;
      prev.sec += eff.sec;
    } else {
      dayCounts.set(d, { plays: 1, sec: eff.sec });
    }
  }

  const availableYears = [...yearsSet].sort((a, b) => b - a);
  const year =
    requestedYear && availableYears.includes(requestedYear) ? requestedYear : availableYears[0];

  const jan1 = new Date(year, 0, 1, 12);
  const dec31 = new Date(year, 11, 31, 12);
  const jan1Day = localDay(jan1.getTime() / 1000);
  const dec31Day = localDay(dec31.getTime() / 1000);
  const jan1Weekday = ((jan1Day + 3) % 7 + 7) % 7; // Mon=0..Sun=6
  const startGridDay = jan1Day - jan1Weekday;

  const yearSeconds: number[] = [];
  let totalPlays = 0;
  let totalSec = 0;
  let activeDays = 0;
  for (let d = jan1Day; d <= dec31Day; d++) {
    const c = dayCounts.get(d);
    if (c && c.sec > 0) {
      yearSeconds.push(c.sec);
      totalPlays += c.plays;
      totalSec += c.sec;
      activeDays += 1;
    }
  }
  yearSeconds.sort((a, b) => a - b);
  const q1 = yearSeconds[Math.floor(yearSeconds.length * 0.25)] || 0;
  const q2 = yearSeconds[Math.floor(yearSeconds.length * 0.5)] || 0;
  const q3 = yearSeconds[Math.floor(yearSeconds.length * 0.75)] || 0;

  const toLevel = (sec: number): 0 | 1 | 2 | 3 | 4 => {
    if (sec <= 0) return 0;
    if (sec <= q1) return 1;
    if (sec <= q2) return 2;
    if (sec <= q3) return 3;
    return 4;
  };

  const weeks: YearCalendarCell[][] = [];
  for (let w = 0; w < 54; w++) {
    const weekStart = startGridDay + w * 7;
    if (weekStart > dec31Day) break;
    const col: YearCalendarCell[] = [];
    for (let r = 0; r < 7; r++) {
      const d = weekStart + r;
      if (d < jan1Day || d > dec31Day) {
        col.push({ day: d, dateKey: '', weekday: r, plays: 0, seconds: 0, level: 0 });
      } else {
        const c = dayCounts.get(d);
        const sec = Math.round(c?.sec || 0);
        col.push({
          day: d,
          dateKey: dayKey(d),
          weekday: r,
          plays: c?.plays || 0,
          seconds: sec,
          level: toLevel(sec),
        });
      }
    }
    weeks.push(col);
  }

  return {
    year,
    availableYears,
    totalPlays,
    totalSec: Math.round(totalSec),
    activeDays,
    weeks,
  };
}
