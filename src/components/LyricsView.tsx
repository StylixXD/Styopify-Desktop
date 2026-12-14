import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Check,
  Download,
  Edit3,
  Globe,
  Image as ImageIcon,
  Languages,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Upload,
  Wand2,
} from 'lucide-react';
import { api } from '../api/client';
import { romanizeLyricLine } from '../core/desktopParityLogic';
import { analyzeAudioUrlForLyricsAutoSync, type AutoSyncProposal } from '../core/lyricsAutoSync';
import { findActiveLyricState, parseAnyLyricsToCanonical } from '../core/lyricsEngine';
import { exportLyricsToLrc, parseLrcLyrics } from '../core/lrcParser';
import type {
  LyricsAnimationStyle,
  LyricsCandidateSummary,
  LyricsProviderAttempt,
  LyricsTextAlign,
  Track,
} from '../core/types';

interface LyricsViewProps {
  track: Track | null;
  currentTime: number;
  accentColor: string;
  rtlAuto: boolean;
  compact?: boolean;
  /** Immersive stage mode: lyrics only, no toolbar, no translation/romanization, silent auto-fetch. */
  minimal?: boolean;
  lyricsStyle?: LyricsAnimationStyle;
  lyricsTextSize?: 'sm' | 'md' | 'lg' | 'xl';
  lyricsLineSpacing?: 'compact' | 'normal' | 'relaxed';
  lyricsTextAlign?: LyricsTextAlign;
  lyricsAccentColor?: string;
  showRomanization?: boolean;
  showTranslation?: boolean;
  translationLang?: string;
  floatingLyricsOpen?: boolean;
  onToggleFloatingLyrics?: () => void;
  onSeek: (sec: number) => void;
  onUpdateTrackLyrics: (
    trackId: string,
    lyricsRaw: string,
    provider: string,
    offsetMs: number
  ) => Promise<void>;
  onFetchOnlineLyrics: (
    track: Track,
    forceRefresh?: boolean,
    options?: { syncedOnly?: boolean }
  ) => Promise<{
    ok: boolean;
    synced?: boolean;
    message: string;
    attempts?: LyricsProviderAttempt[];
    candidates?: LyricsCandidateSummary[];
    attribution?: string;
  }>;
}

export function LyricsView({
  track,
  currentTime,
  accentColor,
  rtlAuto,
  compact = false,
  minimal = false,
  lyricsStyle = 'apple',
  lyricsTextSize = 'lg',
  lyricsLineSpacing = 'normal',
  lyricsTextAlign = 'left',
  lyricsAccentColor = '',
  showRomanization = false,
  showTranslation = false,
  translationLang = 'en',
  floatingLyricsOpen = false,
  onToggleFloatingLyrics,
  onSeek,
  onUpdateTrackLyrics,
  onFetchOnlineLyrics,
}: LyricsViewProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [offsetMs, setOffsetMs] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [candidates, setCandidates] = useState<LyricsCandidateSummary[]>([]);
  const [attempts, setAttempts] = useState<LyricsProviderAttempt[]>([]);
  const [sourceSheetOpen, setSourceSheetOpen] = useState(false);
  const [attribution, setAttribution] = useState<string>('');
  const [localTranslateOn, setLocalTranslateOn] = useState(showTranslation);
  const [translations, setTranslations] = useState<string[]>([]);
  const [translating, setTranslating] = useState(false);
  const [autoSyncing, setAutoSyncing] = useState(false);
  const [autoSyncProposal, setAutoSyncProposal] = useState<AutoSyncProposal | null>(null);
  const [previousOffsetForUndo, setPreviousOffsetForUndo] = useState<number | null>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLocalTranslateOn(showTranslation);
  }, [showTranslation]);

  useEffect(() => {
    setDraft(track?.lyricsRaw || '');
    setOffsetMs(track?.lyricsOffsetMs || 0);
    setEditing(false);
    setStatusMsg(null);
    setCandidates([]);
    setAttribution(track?.lyricsProvider || '');
    setTranslations([]);
    setAutoSyncProposal(null);
    setPreviousOffsetForUndo(null);
  }, [track?.id, track?.lyricsRaw, track?.lyricsOffsetMs, track?.lyricsProvider]);

  const canonical = useMemo(
    () => parseAnyLyricsToCanonical(track?.lyricsRaw || ''),
    [track?.lyricsRaw]
  );

  // Lyrics retrieval is owned by the application-level playback lifecycle
  // (independent of whether this component is mounted). The stage only renders
  // the result and keeps manual Fetch Lyrics as a recovery action.

  // O(log n) binary search for active line + word/syllable index with word endSec progress
  const active = useMemo(() => {
    const state = findActiveLyricState(canonical, currentTime, offsetMs);
    return {
      lineIndex: state.lineIndex,
      wordIndex: state.activeWordIndex,
      wordProgress: state.wordProgress,
    };
  }, [canonical, currentTime, offsetMs]);

  useEffect(() => {
    if (!editing && lyricsStyle !== 'plain' && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [active.lineIndex, editing, lyricsStyle]);

  // Fetch line-aligned translations when translation is enabled
  useEffect(() => {
    if (!localTranslateOn || canonical.lines.length === 0) {
      setTranslations([]);
      return;
    }
    let cancelled = false;
    setTranslating(true);
    void api
      .translateLyrics(
        canonical.lines.map((l) => l.text),
        translationLang
      )
      .then((res) => {
        if (!cancelled && res.ok) setTranslations(res.translations || []);
      })
      .catch(() => {
        if (!cancelled) setStatusMsg('Translation unavailable while offline.');
      })
      .finally(() => {
        if (!cancelled) setTranslating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [localTranslateOn, track?.id, track?.lyricsRaw, translationLang]);

  if (!track) {
    return (
      <div className="h-full flex items-center justify-center p-8 text-center text-sm text-[var(--styopify-text-muted)]">
        Play any song to display animated synchronized lyrics.
      </div>
    );
  }

  const isRtl = rtlAuto && canonical.isRtl;
  const highlightColor = lyricsAccentColor || accentColor;

  const sizeClass = minimal
    ? lyricsTextSize === 'sm'
      ? 'text-xl sm:text-2xl'
      : lyricsTextSize === 'md'
        ? 'text-2xl sm:text-3xl'
        : lyricsTextSize === 'xl'
          ? 'text-4xl sm:text-5xl'
          : 'text-3xl sm:text-4xl'
    : compact
    ? lyricsTextSize === 'sm'
      ? 'text-sm sm:text-base'
      : lyricsTextSize === 'md'
        ? 'text-base sm:text-lg'
        : lyricsTextSize === 'xl'
          ? 'text-xl sm:text-2xl'
          : 'text-lg sm:text-xl'
    : lyricsTextSize === 'sm'
      ? 'text-lg sm:text-xl'
      : lyricsTextSize === 'md'
        ? 'text-xl sm:text-2xl'
        : lyricsTextSize === 'xl'
          ? 'text-3xl sm:text-4xl'
          : 'text-2xl sm:text-3xl';

  const spacingClass =
    lyricsLineSpacing === 'compact'
      ? 'space-y-2.5'
      : lyricsLineSpacing === 'relaxed'
        ? 'space-y-7'
        : 'space-y-5';

  const alignClass =
    lyricsTextAlign === 'center'
      ? 'text-center origin-center'
      : lyricsTextAlign === 'right' || isRtl
        ? 'text-right origin-right'
        : 'text-left origin-left';

  const handleOffsetChange = async (nextOffset: number) => {
    const clamped = Math.max(-4000, Math.min(4000, nextOffset));
    setOffsetMs(clamped);
    await onUpdateTrackLyrics(track.id, track.lyricsRaw, track.lyricsProvider, clamped);
  };

  const directAudioUrl =
    track.streamUrl && !track.streamUrl.startsWith('yt-embed://')
      ? track.streamUrl
      : track.sourceType === 'local'
        ? `/api/tracks/${encodeURIComponent(track.id)}/stream`
        : '';

  const canRunAutoSync = canonical.timing !== 'plain' && canonical.lines.length >= 3 && Boolean(directAudioUrl);

  const handleRunAutoSync = async () => {
    if (!canRunAutoSync || autoSyncing) return;
    setAutoSyncing(true);
    setAutoSyncProposal(null);
    setStatusMsg(null);
    try {
      const proposal = await analyzeAudioUrlForLyricsAutoSync(
        directAudioUrl,
        canonical.lines,
        offsetMs
      );
      setAutoSyncProposal(proposal);
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? `Auto Sync failed: ${err.message}` : 'Auto Sync could not decode this audio stream.'
      );
    } finally {
      setAutoSyncing(false);
    }
  };

  const handleApplyAutoSync = async () => {
    if (!autoSyncProposal) return;
    setPreviousOffsetForUndo(offsetMs);
    await handleOffsetChange(autoSyncProposal.recommendedOffsetMs);
    setStatusMsg(
      `Applied Auto Sync offset (${autoSyncProposal.recommendedOffsetMs > 0 ? '+' : ''}${autoSyncProposal.recommendedOffsetMs} ms).`
    );
    setAutoSyncProposal(null);
  };

  const handleUndoAutoSync = async () => {
    if (previousOffsetForUndo === null) return;
    const prev = previousOffsetForUndo;
    setPreviousOffsetForUndo(null);
    await handleOffsetChange(prev);
    setStatusMsg(`Restored previous sync offset (${prev > 0 ? '+' : ''}${prev} ms).`);
  };

  const handleSaveDraft = async () => {
    await onUpdateTrackLyrics(track.id, draft, 'Manual LRC Editor', offsetMs);
    setEditing(false);
    setStatusMsg('Lyrics saved to library.');
  };

  const handleImportFile = async (file: File) => {
    const text = await file.text();
    setDraft(text);
    await onUpdateTrackLyrics(track.id, text, 'Local LRC', offsetMs);
    setStatusMsg(`Imported lyrics from ${file.name}.`);
  };

  const handleExportLrc = () => {
    const legacyParsed = parseLrcLyrics(track.lyricsRaw || '');
    const content = exportLyricsToLrc(legacyParsed, track.title, track.artist);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${track.artist} - ${track.title}.lrc`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Exported .lrc file.');
  };

  const handleShareLyricsCard = () => {
    if (canonical.lines.length === 0) return;
    const start = Math.max(0, active.lineIndex >= 0 ? active.lineIndex - 1 : 0);
    const excerpt = canonical.lines.slice(start, start + 4).map((l) => l.text);

    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, 1080, 1080);
    grad.addColorStop(0, '#0a0a0e');
    grad.addColorStop(1, '#181820');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1080);

    const glow = ctx.createRadialGradient(220, 220, 40, 220, 220, 620);
    glow.addColorStop(0, `${highlightColor}40`);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1080, 1080);

    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 3;
    ctx.strokeRect(54, 54, 972, 972);

    ctx.fillStyle = '#f4f4f6';
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText(track.title.slice(0, 38), 108, 160);
    ctx.fillStyle = '#9ca3af';
    ctx.font = '500 28px sans-serif';
    ctx.fillText(track.artist.slice(0, 46), 108, 210);

    let y = 370;
    excerpt.forEach((line, idx) => {
      const isMain = idx === (active.lineIndex > 0 ? 1 : 0);
      ctx.fillStyle = isMain ? highlightColor : 'rgba(244,244,246,0.78)';
      ctx.font = isMain ? 'bold 52px sans-serif' : '600 44px sans-serif';
      const words = line.split(' ');
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width > 860 && current) {
          ctx.fillText(current, 108, y);
          y += 66;
          current = word;
        } else {
          current = test;
        }
      }
      if (current) {
        ctx.fillText(current, 108, y);
        y += 88;
      }
    });

    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '600 24px monospace';
    ctx.fillText(`STYOPIFY · ${(attribution || track.lyricsProvider || 'LYRICS').toUpperCase()}`, 108, 970);

    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${track.artist} - ${track.title} (Lyrics Card).png`;
    a.click();
    setStatusMsg('Saved shareable PNG lyrics card.');
  };

  const handleOnlineLookup = async (forceRefresh = false) => {
    setFetching(true);
    setStatusMsg(null);
    // If the track already shows plain lyrics, a manual refresh should ask for a
    // timed version instead of re-saving the same plain text.
    const wantsSyncedUpgrade = canonical.lines.length > 0 && canonical.timing === 'plain';
    const res = await onFetchOnlineLyrics(track, forceRefresh, { syncedOnly: wantsSyncedUpgrade });
    if (res.candidates && res.candidates.length > 0) {
      setCandidates(res.candidates);
    }
    if (res.attempts && res.attempts.length > 0) {
      setAttempts(res.attempts);
    }
    if (res.attribution) {
      setAttribution(res.attribution);
    }
    setStatusMsg(res.ok ? res.message || 'Synced lyrics updated.' : 'No synced lyrics found for this track.');
    setFetching(false);
  };

  const handleSelectCandidate = async (cand: LyricsCandidateSummary) => {
    await onUpdateTrackLyrics(track.id, cand.lyricsRaw, cand.attribution || cand.provider, offsetMs);
    setAttribution(cand.attribution || cand.provider);
    setStatusMsg(`Switched lyrics source to ${cand.provider} (${cand.timing}).`);
  };

  const modeLabel =
    canonical.lines.length === 0
      ? 'No Lyrics'
      : canonical.timing === 'syllable'
        ? 'Syllable-Synced'
        : canonical.timing === 'word'
          ? 'Word-Synced'
          : canonical.timing === 'line'
            ? 'Line-Synced'
            : 'Plain Lyrics';

  const hasLines = canonical.lines.length > 0;
  const isSynced = canonical.timing !== 'plain' && hasLines;

  return (
    <div className={`flex flex-col h-full ${compact || minimal ? '' : 'max-w-4xl mx-auto w-full'}`}>
      {!minimal && (
        <>
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--styopify-border)]">
        <div className="min-w-0">
          <div className="font-display text-base font-semibold truncate">{track.title}</div>
          <div className="text-xs text-[var(--styopify-text-muted)] flex flex-wrap items-center gap-1.5">
            <span>{track.artist}</span>
            <span aria-hidden="true">·</span>
            <span>{modeLabel}</span>
            {canonical.hasDuet && (
              <>
                <span aria-hidden="true">·</span>
                <span>Duet</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="capitalize">{lyricsStyle}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".lrc,.ttml,.txt"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportFile(file);
              e.target.value = '';
            }}
          />
          {onToggleFloatingLyrics && (
            <button
              type="button"
              onClick={onToggleFloatingLyrics}
              aria-pressed={floatingLyricsOpen}
              className="px-2.5 py-1.5 text-xs font-medium border flex items-center gap-1.5 whitespace-nowrap styopify-transition"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                borderColor: floatingLyricsOpen ? 'var(--styopify-accent)' : 'var(--styopify-border)',
                backgroundColor: floatingLyricsOpen
                  ? 'var(--styopify-accent-soft)'
                  : 'var(--styopify-surface-elevated)',
              }}
            >
              <Captions size={13} /> Floating
            </button>
          )}
          <button
            type="button"
            onClick={() => setLocalTranslateOn((v) => !v)}
            disabled={!hasLines || translating}
            aria-pressed={localTranslateOn}
            className="px-2.5 py-1.5 text-xs font-medium border flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 styopify-transition"
            style={{
              borderRadius: 'var(--styopify-radius-sm)',
              borderColor: localTranslateOn ? accentColor : 'var(--styopify-border)',
              backgroundColor: localTranslateOn
                ? 'var(--styopify-accent-soft)'
                : 'var(--styopify-surface-elevated)',
            }}
          >
            <Languages size={13} /> {translating ? 'Translating...' : 'Translate'}
          </button>
          <button
            type="button"
            onClick={handleShareLyricsCard}
            disabled={!hasLines}
            className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface-elevated)] hover:opacity-90 border border-[var(--styopify-border)] disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap styopify-transition"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <ImageIcon size={13} /> Share Card
          </button>
          <button
            type="button"
            onClick={() => setSourceSheetOpen((v) => !v)}
            aria-expanded={sourceSheetOpen}
            className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface-elevated)] hover:opacity-90 border border-[var(--styopify-border)] flex items-center gap-1.5 whitespace-nowrap styopify-transition"
            style={{
              borderRadius: 'var(--styopify-radius-sm)',
              borderColor: sourceSheetOpen ? accentColor : undefined,
            }}
          >
            <Upload size={13} /> Sources &amp; Upload
          </button>
          <button
            type="button"
            onClick={handleExportLrc}
            disabled={!hasLines}
            className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface-elevated)] hover:opacity-90 border border-[var(--styopify-border)] disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap styopify-transition"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <Download size={13} /> Export
          </button>
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="px-2.5 py-1.5 text-xs font-medium bg-[var(--styopify-surface-elevated)] hover:opacity-90 border border-[var(--styopify-border)] flex items-center gap-1.5 whitespace-nowrap styopify-transition"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <Edit3 size={13} /> {editing ? 'Cancel' : 'Edit'}
          </button>
          <button
            type="button"
            onClick={() => void handleOnlineLookup(true)}
            disabled={fetching}
            className="px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap styopify-transition disabled:opacity-50"
            style={{
              borderRadius: 'var(--styopify-radius-sm)',
              backgroundColor: accentColor,
              color: 'var(--styopify-accent-ink)',
            }}
          >
            {fetching ? <RefreshCw size={13} className="animate-spin" /> : <Globe size={13} />}
            {fetching ? 'Searching...' : 'Fetch Lyrics'}
          </button>
        </div>
      </div>

      {/* Mochy-style Lyrics Provider & Manual File Upload Panel */}
      {sourceSheetOpen && (
        <div
          className="mt-3 p-4 bg-[#1c1c1e] border border-white/10 space-y-3"
          style={{ borderRadius: 'var(--styopify-radius)' }}
        >
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-3.5 px-4 border border-dashed border-white/25 hover:border-white/50 bg-[#0d0d0e] flex items-center justify-center gap-2 text-xs font-semibold transition-colors"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <Plus size={14} style={{ color: accentColor }} />
            <span>Add lyrics (.lrc, .ttml or .txt file)</span>
          </button>

          {candidates.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--styopify-text-muted)]">
                Available Lyrics Providers ({candidates.length} matched)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {candidates.map((cand, idx) => {
                  const selected =
                    (attribution || track.lyricsProvider || '').toLowerCase() ===
                    (cand.attribution || cand.provider).toLowerCase();
                  return (
                    <button
                      key={`${cand.provider}-${idx}`}
                      type="button"
                      onClick={() => void handleSelectCandidate(cand)}
                      className="px-3 py-2.5 text-left bg-[#0d0d0e] border transition-colors flex items-center justify-between gap-2"
                      style={{
                        borderRadius: 'var(--styopify-radius-sm)',
                        borderColor: selected ? accentColor : 'rgba(255,255,255,0.1)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{cand.provider}</div>
                        <div className="text-[10px] text-emerald-400 font-mono-tabular">
                          {cand.timing} sync · {cand.score} pts
                        </div>
                      </div>
                      {selected && <Check size={14} style={{ color: accentColor }} />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {attempts.length > 0 && (
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--styopify-text-muted)] pt-1 border-t border-white/10">
              {attempts.map((a, idx) => (
                <span key={`${a.provider}-${idx}`} className="inline-flex items-center gap-1">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      a.status === 'matched' ? 'bg-emerald-400' : 'bg-red-400/75'
                    }`}
                  />
                  {a.provider}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sync Offset + Manual Source Candidate Selector */}
      <div className="py-3 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--styopify-border)] text-xs">
        <div className="flex items-center gap-2 flex-1 min-w-[220px]">
          <label htmlFor="lyrics-offset-slider" className="text-[var(--styopify-text-muted)] whitespace-nowrap">
            Sync Offset
          </label>
          <button
            type="button"
            onClick={() => void handleOffsetChange(offsetMs - 100)}
            aria-label="Nudge lyrics 100ms earlier"
            className="p-1 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded"
          >
            <Minus size={11} />
          </button>
          <input
            id="lyrics-offset-slider"
            type="range"
            min={-4000}
            max={4000}
            step={50}
            value={offsetMs}
            onChange={(e) => void handleOffsetChange(Number(e.target.value))}
            className="styopify-slider flex-1 max-w-[180px]"
          />
          <button
            type="button"
            onClick={() => void handleOffsetChange(offsetMs + 100)}
            aria-label="Nudge lyrics 100ms later"
            className="p-1 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded"
          >
            <Plus size={11} />
          </button>
          <span className="font-mono-tabular w-14 text-right">
            {offsetMs > 0 ? `+${offsetMs}ms` : `${offsetMs}ms`}
          </span>
          {offsetMs !== 0 && (
            <button
              type="button"
              onClick={() => void handleOffsetChange(0)}
              aria-label="Reset lyrics timing offset"
              className="p-1 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
            >
              <RotateCcw size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleRunAutoSync()}
            disabled={!canRunAutoSync || autoSyncing}
            title={
              canRunAutoSync
                ? 'Analyze audio onsets and suggest a timing offset (preview before applying)'
                : !isSynced
                  ? 'Requires time-synced lyrics'
                  : 'Requires a direct audio stream or local file (unavailable in YouTube embed mode)'
            }
            className="px-2.5 py-1 text-[11px] font-medium bg-[var(--styopify-surface-elevated)] hover:opacity-90 border border-[var(--styopify-border)] disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap styopify-transition"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            {autoSyncing ? <RefreshCw size={11} className="animate-spin" /> : <Wand2 size={11} />}
            {autoSyncing ? 'Analyzing...' : 'Auto Sync'}
          </button>
          {previousOffsetForUndo !== null && (
            <button
              type="button"
              onClick={() => void handleUndoAutoSync()}
              className="px-2 py-1 text-[11px] font-medium text-amber-300 bg-amber-500/10 border border-amber-400/30 rounded whitespace-nowrap hover:bg-amber-500/20"
            >
              Undo Auto Sync
            </button>
          )}
        </div>

        {/* Manual Candidate Switcher when multiple providers matched */}
        {candidates.length > 1 && (
          <div className="flex items-center gap-2">
            <label htmlFor="lyrics-source-switcher" className="text-[var(--styopify-text-muted)]">
              Source
            </label>
            <select
              id="lyrics-source-switcher"
              onChange={(e) => {
                const chosen = candidates[Number(e.target.value)];
                if (chosen) void handleSelectCandidate(chosen);
              }}
              className="px-2.5 py-1 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              {candidates.map((cand, idx) => (
                <option key={`${cand.provider}-${idx}`} value={idx}>
                  {cand.provider} ({cand.timing} · {cand.score}pts)
                </option>
              ))}
            </select>
          </div>
        )}

        {statusMsg && <div className="text-xs text-emerald-400">{statusMsg}</div>}
      </div>

      {/* Optional Auto Sync Preview Card — Never Auto-Overwrites */}
      {autoSyncProposal && (
        <div
          className="mt-3 p-3.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-2.5 text-xs"
          style={{ borderRadius: 'var(--styopify-radius)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wand2 size={14} style={{ color: accentColor }} />
              <span className="font-semibold">
                Suggested Offset:{' '}
                <span className="font-mono-tabular">
                  {autoSyncProposal.recommendedOffsetMs > 0
                    ? `+${autoSyncProposal.recommendedOffsetMs} ms`
                    : `${autoSyncProposal.recommendedOffsetMs} ms`}
                </span>
              </span>
              <span
                className={`px-1.5 py-0.5 text-[10px] font-mono-tabular rounded ${
                  autoSyncProposal.confidence >= 55
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : autoSyncProposal.confidence >= 25
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-white/10 text-[var(--styopify-text-muted)]'
                }`}
              >
                {autoSyncProposal.confidence}% confidence
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAutoSyncProposal(null)}
                className="px-2.5 py-1 text-[11px] font-medium bg-white/5 hover:bg-white/10 border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                Dismiss
              </button>
              <button
                type="button"
                onClick={() => void handleApplyAutoSync()}
                className="px-3 py-1 text-[11px] font-semibold flex items-center gap-1"
                style={{
                  borderRadius: 'var(--styopify-radius-sm)',
                  backgroundColor: accentColor,
                  color: 'var(--styopify-accent-ink)',
                }}
              >
                <Check size={12} /> Apply Offset
              </button>
            </div>
          </div>

          <p className="text-[11px] text-[var(--styopify-text-muted)]">
            {autoSyncProposal.reason} (Analyzed {autoSyncProposal.analyzedDurationSec.toFixed(0)}s ·{' '}
            {autoSyncProposal.matchedLines} lines)
          </p>

          {autoSyncProposal.previewLines.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-[var(--styopify-border)]/60">
              {autoSyncProposal.previewLines.map((pl, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3 text-[11px]">
                  <span className="truncate text-[var(--styopify-text)]/85">{pl.text}</span>
                  <span className="font-mono-tabular text-[var(--styopify-text-muted)] shrink-0">
                    {pl.beforeSec.toFixed(2)}s → {pl.afterSec.toFixed(2)}s
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
        </>
      )}

      {/* Main Lyrics Body or Editor */}
      {editing ? (
        <div className="flex-1 flex flex-col gap-3 pt-4">
          <label htmlFor="lrc-editor-textarea" className="text-xs text-[var(--styopify-text-muted)]">
            Supports TTML, QRC, Enhanced Word LRC (`[00:12.40]&lt;00:12.40&gt;Word`), and standard LRC.
          </label>
          <textarea
            id="lrc-editor-textarea"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            dir={isRtl ? 'rtl' : 'ltr'}
            className="flex-1 min-h-[260px] p-4 font-mono-tabular text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-[var(--styopify-text)] focus:outline-2 focus:outline-[var(--styopify-accent)]"
            style={{ borderRadius: 'var(--styopify-radius)' }}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-4 py-2 text-xs font-medium bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSaveDraft()}
              className="px-4 py-2 text-xs font-semibold flex items-center gap-1.5"
              style={{
                borderRadius: 'var(--styopify-radius-sm)',
                backgroundColor: accentColor,
                color: 'var(--styopify-accent-ink)',
              }}
            >
              <Check size={14} /> Save Lyrics
            </button>
          </div>
        </div>
      ) : (
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          className={`flex-1 overflow-y-auto overflow-x-hidden ${minimal ? 'py-4 px-1' : 'py-8 pr-2'} ${spacingClass}`}
          data-testid="lyrics-lines-container"
        >
          {!hasLines && (
            minimal ? (
              <div className="h-full min-h-[320px] flex flex-col items-center justify-center gap-4 text-center">
                <div className="relative h-1 w-52 rounded-full bg-white/10 overflow-hidden text-white styopify-lyrics-search" />
                <p className="text-sm font-medium text-white/75">
                  {fetching ? 'Finding the words…' : 'Lyrics warming up'}
                </p>
                <p className="text-xs text-white/35">
                  {track.title} · {track.artist}
                </p>
              </div>
            ) : (
            <div className="py-12 text-center space-y-3">
              <p className="text-sm font-medium">No lyrics loaded for this track yet.</p>
              <p className="text-xs text-[var(--styopify-text-muted)]">
                Fetch multi-provider synced lyrics (YouLyPlus, Better Lyrics, Unison, lrc.red, LRCLIB, Deezer, QQ Music), import a `.lrc`/`.ttml` file, or edit manually.
              </p>
              <button
                type="button"
                onClick={() => void handleOnlineLookup(false)}
                disabled={fetching}
                className="px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                style={{
                  borderRadius: 'var(--styopify-radius-sm)',
                  backgroundColor: accentColor,
                  color: 'var(--styopify-accent-ink)',
                }}
              >
                <Globe size={13} /> {fetching ? 'Searching providers...' : 'Fetch Synced Lyrics'}
              </button>
            </div>
            )
          )}

          {hasLines && (!isSynced || lyricsStyle === 'plain') && (
            <div className={spacingClass}>
              {canonical.lines.map((line, i) => {
                const rom = showRomanization ? romanizeLyricLine(line.text) : null;
                const trans = localTranslateOn ? translations[i] : null;
                return (
                  <div key={i} className={`space-y-1 ${alignClass}`}>
                    <p
                      className={`font-display ${sizeClass} leading-relaxed ${
                        line.isBackground
                          ? minimal
                            ? 'text-white/45 italic text-[0.82em]'
                            : 'text-[var(--styopify-text-muted)] italic text-[0.82em]'
                          : minimal
                            ? 'text-white/85'
                            : 'text-[var(--styopify-text)]/88'
                      }`}
                    >
                      {line.text}
                    </p>
                    {rom && <p className="text-xs italic text-white/40">{rom}</p>}
                    {trans && trans !== line.text && (
                      <p className="text-xs text-white/40">{trans}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {isSynced &&
            lyricsStyle !== 'plain' &&
            canonical.lines.map((line, idx) => {
              const isActive = idx === active.lineIndex;
              const isPassed = active.lineIndex > idx;
              const distance = active.lineIndex >= 0 ? Math.abs(idx - active.lineIndex) : 0;

              const blurPx =
                lyricsStyle === 'apple' || lyricsStyle === 'motion'
                  ? isActive
                    ? 0
                    : distance >= 4
                      ? 1.8
                      : distance >= 2
                        ? 0.8
                        : 0
                  : 0;

              const baseOpacity =
                lyricsStyle === 'boring' || lyricsStyle === 'legacy'
                  ? isActive
                    ? 1
                    : 0.55
                  : isActive
                    ? 1
                    : distance === 1
                      ? 0.62
                      : distance === 2
                        ? 0.42
                        : 0.26;

              const scaleTransform =
                (lyricsStyle === 'apple' || lyricsStyle === 'motion' || lyricsStyle === 'glow') &&
                isActive
                  ? 'scale(1.025)'
                  : lyricsStyle === 'slide' && isActive
                    ? 'translateX(6px)'
                    : 'none';

              // Duet alignment: v2 aligns right when overall alignment isn't forced right
              const isSecondarySpeaker =
                canonical.hasDuet && line.speaker && /v2|2|b/i.test(line.speaker);
              const lineAlign = isSecondarySpeaker ? 'text-right origin-right' : alignClass;

              const rom = showRomanization ? romanizeLyricLine(line.text) : null;
              const trans = localTranslateOn ? translations[idx] : null;

              return (
                <button
                  key={`${line.timeSec}-${idx}`}
                  ref={isActive ? activeLineRef : null}
                  type="button"
                  onClick={() => {
                    if (line.timeSec !== null) {
                      onSeek(Math.max(0, line.timeSec - offsetMs / 1000));
                    }
                  }}
                  className={`group block w-full ${lineAlign} font-display transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-2 focus-visible:outline-[var(--styopify-accent)] rounded-lg py-1 hover:!opacity-95 hover:!blur-none ${
                    line.isBackground ? 'text-base sm:text-lg italic' : sizeClass
                  } ${isActive ? 'font-bold' : 'font-medium'}`}
                  style={{
                    opacity: line.isBackground ? baseOpacity * 0.78 : baseOpacity,
                    filter: blurPx > 0 ? `blur(${blurPx}px)` : undefined,
                    transform: scaleTransform,
                    textShadow: minimal ? '0 2px 26px rgba(0,0,0,0.78), 0 1px 3px rgba(0,0,0,0.6)' : undefined,
                  }}
                >
                  <div>
                    {line.isInstrumental ? (
                      <span
                        className="tracking-[0.35em] text-sm"
                        style={isActive ? { color: highlightColor } : undefined}
                      >
                        • • •
                      </span>
                    ) : line.words && line.words.length > 0 && lyricsStyle !== 'boring' ? (
                      line.words.map((word, wIdx) => {
                        const wordPassed = isPassed || (isActive && active.wordIndex > wIdx);
                        const wordCurrent = isActive && active.wordIndex === wIdx;
                        return (
                          <span
                            key={wIdx}
                            className="inline transition-all duration-150"
                            style={
                              wordCurrent
                                ? {
                                    color: highlightColor,
                                    textShadow:
                                      lyricsStyle === 'glow' ||
                                      lyricsStyle === 'apple' ||
                                      lyricsStyle === 'motion' ||
                                      lyricsStyle === 'karaoke'
                                        ? `0 0 22px ${highlightColor}66`
                                        : undefined,
                                  }
                                : wordPassed
                                  ? { color: 'var(--styopify-text)' }
                                  : undefined
                            }
                          >
                            {word.text}
                          </span>
                        );
                      })
                    ) : (
                      <span
                        style={
                          isActive
                            ? {
                                color: highlightColor,
                                textShadow:
                                  lyricsStyle === 'glow' ? `0 0 18px ${highlightColor}55` : undefined,
                              }
                            : undefined
                        }
                      >
                        {line.text}
                      </span>
                    )}
                  </div>

                  {rom && (
                    <div className="text-xs font-normal italic text-[var(--styopify-text-muted)] mt-1">
                      {rom}
                    </div>
                  )}
                  {trans && trans !== line.text && (
                    <div className="text-xs font-normal text-[var(--styopify-text-muted)] mt-0.5">
                      {trans}
                    </div>
                  )}
                </button>
              );
            })}

          {/* Lyrics Source Attribution Footer */}
          {hasLines && (
            <div className="pt-8 mt-6 border-t border-[var(--styopify-border)]/60 text-[11px] text-[var(--styopify-text-muted)] flex flex-wrap items-center justify-between gap-2">
              <span>
                Source: {attribution || canonical.attribution || track.lyricsProvider || 'Local LRC'}
              </span>
              <span className="font-mono-tabular uppercase">{canonical.timing} sync</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
