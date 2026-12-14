import { scoreTitleArtistMatch } from './spotdlLogic';
import { cleanTrackTitleForLyrics } from './lyricsRanking';

export type LyricsTimingPrecision = 'syllable' | 'word' | 'line' | 'plain';
export type LyricsFormatKind = 'ttml' | 'elrc' | 'lrc' | 'qrc' | 'plain';

export interface CanonicalLyricWord {
  startSec: number;
  endSec?: number;
  text: string;
  isBackground?: boolean;
}

export interface CanonicalLyricLine {
  timeSec: number | null;
  endSec?: number;
  text: string;
  words?: CanonicalLyricWord[];
  speaker?: string; // e.g. 'v1', 'v2' for duet distinction
  isBackground?: boolean;
  isInstrumental?: boolean;
  section?: string;
  translation?: string;
  romanization?: string;
}

export interface CanonicalLyricsDocument {
  format: LyricsFormatKind;
  timing: LyricsTimingPrecision;
  language?: string;
  script?: string;
  isRtl: boolean;
  hasDuet: boolean;
  hasBackgroundVocals: boolean;
  attribution?: string;
  sourceUrl?: string;
  lines: CanonicalLyricLine[];
}

export interface LyricsCandidateInput {
  provider: string;
  providerIndex: number;
  format: LyricsFormatKind;
  rawContent: string;
  matchedTitle?: string;
  matchedArtist?: string;
  matchedAlbum?: string;
  matchedDurationSec?: number;
  matchedIsrc?: string;
  matchedVideoId?: string;
  language?: string;
  attribution?: string;
  sourceUrl?: string;
  providerReliability?: number; // 0..10
}

export interface LyricsRankingTarget {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  isrc?: string;
  videoId?: string;
  preferWordSync?: boolean;
  preferOriginalLang?: boolean;
}

export interface RankedLyricsCandidate {
  candidate: LyricsCandidateInput;
  document: CanonicalLyricsDocument;
  serializedLrc: string;
  identityScore: number;
  timingBonus: number;
  qualityScore: number;
  totalScore: number;
  identityConfidence: 'exact' | 'high' | 'medium';
}

const RTL_CHAR_RE = /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;
const CJK_CHAR_RE = /[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const CYRILLIC_RE = /[\u0400-\u04FF]/;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

export function parseClockTimestampSec(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?s$/i.test(s)) return Number(s.slice(0, -1));
  if (/^\d+(?:\.\d+)?ms$/i.test(s)) return Number(s.slice(0, -2)) / 1000;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);

  const parts = s.split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return null;
}

export function formatLrcTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.round((rem - whole) * 100));
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function detectScript(text: string): string {
  if (RTL_CHAR_RE.test(text)) return 'rtl';
  if (CJK_CHAR_RE.test(text)) return 'cjk';
  if (DEVANAGARI_RE.test(text)) return 'devanagari';
  if (CYRILLIC_RE.test(text)) return 'cyrillic';
  return 'latin';
}

/**
 * Parses Apple Music / Better Lyrics / lrc.red / Unison TTML preserving:
 * - word & syllable spans
 * - duet speaker agents (ttm:agent="v1"/"v2")
 * - background vocals (ttm:role="x-bg")
 * - song sections (itunes:songPart="Chorus")
 */
export function parseTtmlToCanonical(
  ttml: string,
  meta?: { attribution?: string; sourceUrl?: string }
): CanonicalLyricsDocument {
  const lines: CanonicalLyricLine[] = [];
  let hasWordTiming = false;
  let hasSyllableTiming = false;
  let hasBg = false;
  const speakers = new Set<string>();

  const langMatch = ttml.match(/xml:lang="([^"]+)"/i);
  const language = langMatch?.[1];

  // Track sections via <div ... itunes:songPart="...">
  const divBlocks: Array<{ section?: string; body: string }> = [];
  const divRegex = /<div\b([^>]*)>([\s\S]*?)<\/div>/gi;
  let dm: RegExpExecArray | null;
  while ((dm = divRegex.exec(ttml)) !== null) {
    const attr = dm[1] || '';
    const partMatch = attr.match(/(?:itunes:)?songPart="([^"]+)"/i);
    divBlocks.push({ section: partMatch?.[1], body: dm[2] });
  }
  const blocks = divBlocks.length > 0 ? divBlocks : [{ section: undefined, body: ttml }];

  const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  for (const block of blocks) {
    let pm: RegExpExecArray | null;
    while ((pm = pRegex.exec(block.body)) !== null) {
      const pAttr = pm[1] || '';
      const pInner = pm[2] || '';
      const beginAttr = pAttr.match(/\bbegin="([^"]+)"/i)?.[1];
      const endAttr = pAttr.match(/\bend="([^"]+)"/i)?.[1];
      const agentAttr = pAttr.match(/(?:ttm:)?agent="([^"]+)"/i)?.[1];
      const pRole = pAttr.match(/(?:ttm:)?role="([^"]+)"/i)?.[1];
      const pStart = beginAttr ? parseClockTimestampSec(beginAttr) : null;
      const pEnd = endAttr ? parseClockTimestampSec(endAttr) ?? undefined : undefined;
      if (agentAttr) speakers.add(agentAttr);

      const words: CanonicalLyricWord[] = [];
      const bgWords: CanonicalLyricWord[] = [];

      // Check for nested background vocal container <span ttm:role="x-bg">...</span>
      const bgRegex = /<span\b[^>]*role="x-bg"[^>]*>([\s\S]*?)<\/span>/gi;
      let mainInner = pInner;
      let bgMatch: RegExpExecArray | null;
      while ((bgMatch = bgRegex.exec(pInner)) !== null) {
        hasBg = true;
        const bgContent = bgMatch[1];
        const innerSpans = [...bgContent.matchAll(/<span\b([^>]*)>([\s\S]*?)<\/span>/gi)];
        if (innerSpans.length > 0) {
          for (const sp of innerSpans) {
            const b = sp[1].match(/\bbegin="([^"]+)"/i)?.[1];
            const e = sp[1].match(/\bend="([^"]+)"/i)?.[1];
            const txt = decodeXmlEntities(sp[2].replace(/<[^>]+>/g, ''));
            const st = b ? parseClockTimestampSec(b) : pStart;
            if (txt.trim() && st !== null) {
              bgWords.push({
                startSec: st,
                endSec: e ? parseClockTimestampSec(e) ?? undefined : undefined,
                text: txt,
                isBackground: true,
              });
            }
          }
        } else {
          const cleanBg = decodeXmlEntities(bgContent.replace(/<[^>]+>/g, '')).trim();
          if (cleanBg && pStart !== null) {
            bgWords.push({ startSec: pStart, endSec: pEnd, text: cleanBg, isBackground: true });
          }
        }
        mainInner = mainInner.replace(bgMatch[0], '');
      }

      const spanRegex = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
      let sm: RegExpExecArray | null;
      let prevEndIdx = 0;
      while ((sm = spanRegex.exec(mainInner)) !== null) {
        const spanAttr = sm[1] || '';
        const spanTextRaw = decodeXmlEntities(sm[2].replace(/<[^>]+>/g, ''));
        const b = spanAttr.match(/\bbegin="([^"]+)"/i)?.[1];
        const e = spanAttr.match(/\bend="([^"]+)"/i)?.[1];
        if (!b || !spanTextRaw) continue;
        const st = parseClockTimestampSec(b);
        if (st === null) continue;
        // Preserve inter-span whitespace so words don't glue together
        const gapBetween = mainInner.slice(prevEndIdx, sm.index);
        const leadingSpace = /\s/.test(gapBetween) && words.length > 0 && !words[words.length - 1].text.endsWith(' ');
        if (leadingSpace) {
          words[words.length - 1].text += ' ';
        } else if (words.length > 0 && !words[words.length - 1].text.endsWith(' ') && !spanTextRaw.startsWith(' ')) {
          hasSyllableTiming = true;
        }
        hasWordTiming = true;
        words.push({
          startSec: st,
          endSec: e ? parseClockTimestampSec(e) ?? undefined : undefined,
          text: spanTextRaw,
        });
        prevEndIdx = sm.index + sm[0].length;
      }

      const cleanText =
        words.length > 0
          ? words.map((w) => w.text).join('').replace(/\s+/g, ' ').trim()
          : decodeXmlEntities(mainInner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

      if (cleanText) {
        const startSec = pStart ?? words[0]?.startSec ?? null;
        lines.push({
          timeSec: startSec,
          endSec: pEnd,
          text: cleanText,
          words: words.length > 0 ? words : undefined,
          speaker: agentAttr,
          isBackground: pRole === 'x-bg',
          isInstrumental: /^(?:♪|♫|\(instrumental\)|\[instrumental\])$/i.test(cleanText),
          section: block.section,
        });
      }

      if (bgWords.length > 0) {
        const bgText = bgWords.map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim();
        if (bgText) {
          lines.push({
            timeSec: bgWords[0].startSec,
            endSec: bgWords[bgWords.length - 1].endSec ?? pEnd,
            text: bgText,
            words: bgWords.length > 1 ? bgWords : undefined,
            speaker: agentAttr,
            isBackground: true,
            section: block.section,
          });
        }
      }
    }
  }

  lines.sort((a, b) => (a.timeSec ?? 0) - (b.timeSec ?? 0));
  const fullText = lines.map((l) => l.text).join(' ');
  const timing: LyricsTimingPrecision = hasSyllableTiming
    ? 'syllable'
    : hasWordTiming
      ? 'word'
      : lines.some((l) => l.timeSec !== null)
        ? 'line'
        : 'plain';

  return {
    format: 'ttml',
    timing,
    language,
    script: detectScript(fullText),
    isRtl: RTL_CHAR_RE.test(fullText),
    hasDuet: speakers.size > 1,
    hasBackgroundVocals: hasBg || lines.some((l) => l.isBackground),
    attribution: meta?.attribution,
    sourceUrl: meta?.sourceUrl,
    lines,
  };
}

/**
 * Parses QRC (QQ Music syllable format: [startMs,durMs]word(startMs,durMs)...)
 */
export function parseQrcToCanonical(raw: string, meta?: { attribution?: string; sourceUrl?: string }): CanonicalLyricsDocument {
  const lines: CanonicalLyricLine[] = [];
  let hasWord = false;
  for (const rawLine of raw.replace(/\r\n/g, '\n').split('\n')) {
    const m = rawLine.trim().match(/^\[(\d+),(\d+)\](.*)$/);
    if (!m) continue;
    const lineStart = Number(m[1]) / 1000;
    const lineDur = Number(m[2]) / 1000;
    const body = m[3];
    const words: CanonicalLyricWord[] = [];
    const wordRegex = /([^(]+?)\((\d+),(\d+)\)/g;
    let wm: RegExpExecArray | null;
    while ((wm = wordRegex.exec(body)) !== null) {
      const txt = wm[1];
      const ws = Number(wm[2]) / 1000;
      const wd = Number(wm[3]) / 1000;
      if (txt) {
        hasWord = true;
        words.push({ startSec: ws, endSec: ws + wd, text: txt });
      }
    }
    const text = words.length > 0 ? words.map((w) => w.text).join('').trim() : body.trim();
    if (!text) continue;
    lines.push({
      timeSec: lineStart,
      endSec: lineStart + lineDur,
      text,
      words: words.length > 0 ? words : undefined,
    });
  }
  const fullText = lines.map((l) => l.text).join(' ');
  return {
    format: 'qrc',
    timing: hasWord ? 'syllable' : lines.length > 0 ? 'line' : 'plain',
    script: detectScript(fullText),
    isRtl: RTL_CHAR_RE.test(fullText),
    hasDuet: false,
    hasBackgroundVocals: false,
    attribution: meta?.attribution,
    sourceUrl: meta?.sourceUrl,
    lines,
  };
}

/**
 * Parses Standard LRC, Enhanced LRC (<mm:ss.xx>word), and plain lyrics,
 * preserving optional speaker prefixes ({v1}/{v2}), background vocal tags ([bg:]),
 * instrumental markers, and credit metadata tags ([credit:...]).
 */
export function parseLrcToCanonical(
  raw: string,
  meta?: { attribution?: string; sourceUrl?: string }
): CanonicalLyricsDocument {
  if (!raw || !raw.trim()) {
    return {
      format: 'plain',
      timing: 'plain',
      script: 'latin',
      isRtl: false,
      hasDuet: false,
      hasBackgroundVocals: false,
      attribution: meta?.attribution,
      sourceUrl: meta?.sourceUrl,
      lines: [],
    };
  }

  let attribution = meta?.attribution;
  let sourceUrl = meta?.sourceUrl;
  let language: string | undefined;
  let currentSection: string | undefined;
  let hasWord = false;
  let hasSynced = false;
  const speakers = new Set<string>();
  const lines: CanonicalLyricLine[] = [];

  const lineTagRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  const wordTagRe = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>([^<]*)/g;

  for (const rawLine of raw.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Metadata tags
    const metaMatch = trimmed.match(/^\[(ti|ar|al|by|offset|credit|source|lang|section):(.*)\]$/i);
    if (metaMatch) {
      const tag = metaMatch[1].toLowerCase();
      const val = metaMatch[2].trim();
      if (tag === 'credit' && val) attribution = val;
      if (tag === 'source' && val) sourceUrl = val;
      if (tag === 'lang' && val) language = val;
      if (tag === 'section' && val) currentSection = val;
      continue;
    }

    const timestamps: number[] = [];
    let m: RegExpExecArray | null;
    lineTagRe.lastIndex = 0;
    while ((m = lineTagRe.exec(trimmed)) !== null) {
      const mins = Number(m[1]);
      const secs = Number(m[2]);
      const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
      timestamps.push(mins * 60 + secs + frac);
    }

    let body = trimmed.replace(lineTagRe, '').trim();
    let speaker: string | undefined;
    let isBackground = false;

    const speakerPrefix = body.match(/^\{(v\d+|duet|bg)\}\s*/i);
    if (speakerPrefix) {
      const tag = speakerPrefix[1].toLowerCase();
      if (tag === 'bg') {
        isBackground = true;
      } else {
        speaker = tag;
        speakers.add(tag);
      }
      body = body.slice(speakerPrefix[0].length);
    }
    if (/^\[bg\]/i.test(body)) {
      isBackground = true;
      body = body.replace(/^\[bg\]\s*/i, '');
    }

    const words: CanonicalLyricWord[] = [];
    wordTagRe.lastIndex = 0;
    let wm: RegExpExecArray | null;
    while ((wm = wordTagRe.exec(body)) !== null) {
      const mins = Number(wm[1]);
      const secs = Number(wm[2]);
      const frac = wm[3] ? Number(wm[3].padEnd(3, '0')) / 1000 : 0;
      const text = wm[4];
      if (text) {
        hasWord = true;
        words.push({ startSec: mins * 60 + secs + frac, text, isBackground });
      }
    }

    const cleanText = words.length > 0 ? words.map((w) => w.text).join('').trim() : body;
    if (!cleanText) continue;

    const isInstrumental = /^(?:♪|♫|\(instrumental\)|\[instrumental\]|\.\.\.)$/i.test(cleanText);
    if (timestamps.length > 0) {
      hasSynced = true;
      for (const ts of timestamps) {
        lines.push({
          timeSec: ts,
          text: cleanText,
          words: words.length > 0 ? words : undefined,
          speaker,
          isBackground,
          isInstrumental,
          section: currentSection,
        });
      }
    } else {
      lines.push({
        timeSec: null,
        text: cleanText,
        speaker,
        isBackground,
        isInstrumental,
        section: currentSection,
      });
    }
  }

  if (hasSynced) {
    lines.sort((a, b) => (a.timeSec ?? 0) - (b.timeSec ?? 0));
  }

  const fullText = lines.map((l) => l.text).join(' ');
  const format: LyricsFormatKind = hasWord ? 'elrc' : hasSynced ? 'lrc' : 'plain';
  const timing: LyricsTimingPrecision = hasWord ? 'word' : hasSynced ? 'line' : 'plain';

  return {
    format,
    timing,
    language,
    script: detectScript(fullText),
    isRtl: RTL_CHAR_RE.test(fullText),
    hasDuet: speakers.size > 1,
    hasBackgroundVocals: lines.some((l) => l.isBackground),
    attribution,
    sourceUrl,
    lines,
  };
}

export function parseAnyLyricsToCanonical(
  raw: string,
  hintFormat?: LyricsFormatKind,
  meta?: { attribution?: string; sourceUrl?: string }
): CanonicalLyricsDocument {
  const trimmed = (raw || '').trim();
  if (!trimmed) return parseLrcToCanonical('', meta);
  if (hintFormat === 'ttml' || trimmed.startsWith('<tt') || trimmed.includes('<p begin=')) {
    return parseTtmlToCanonical(trimmed, meta);
  }
  if (hintFormat === 'qrc' || /^\[\d+,\d+\]/.test(trimmed)) {
    return parseQrcToCanonical(trimmed, meta);
  }
  return parseLrcToCanonical(trimmed, meta);
}

/**
 * Serializes a CanonicalLyricsDocument to Enhanced LRC without losing word timing,
 * duet speakers, background vocals, or required attribution credits.
 */
export function serializeCanonicalToEnhancedLrc(doc: CanonicalLyricsDocument): string {
  const out: string[] = [];
  if (doc.attribution) out.push(`[credit:${doc.attribution}]`);
  if (doc.sourceUrl) out.push(`[source:${doc.sourceUrl}]`);
  if (doc.language) out.push(`[lang:${doc.language}]`);

  for (const line of doc.lines) {
    const prefix = line.isBackground ? '{bg} ' : line.speaker ? `{${line.speaker}} ` : '';
    if (line.timeSec === null) {
      out.push(`${prefix}${line.text}`);
      continue;
    }
    const lineTag = `[${formatLrcTime(line.timeSec)}]`;
    if (line.words && line.words.length > 0) {
      const wordBody = line.words.map((w) => `<${formatLrcTime(w.startSec)}>${w.text}`).join('');
      out.push(`${lineTag}${prefix}${wordBody}`);
    } else {
      out.push(`${lineTag}${prefix}${line.text}`);
    }
  }

  return out.join('\n');
}

/**
 * Identity-first candidate ranking:
 * 1. Exact ISRC or trusted video/recording ID
 * 2. Verified title + primary artist + featured artists + album/version + duration agreement
 * 3. Timing granularity (syllable > word > line > plain) ONLY among identity-valid matches
 * 4. Completeness + structural quality + provider reliability + user provider order tie-breaker
 */
export function rankLyricsCandidates(
  target: LyricsRankingTarget,
  candidates: LyricsCandidateInput[]
): RankedLyricsCandidate[] {
  const targetTitle = cleanTrackTitleForLyrics(target.title) || target.title.trim();
  const targetIsrc = (target.isrc || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const preferWord = target.preferWordSync !== false;

  const ranked: RankedLyricsCandidate[] = [];

  for (const cand of candidates) {
    const doc = parseAnyLyricsToCanonical(cand.rawContent, cand.format, {
      attribution: cand.attribution,
      sourceUrl: cand.sourceUrl,
    });
    if (doc.lines.length === 0) continue;

    // 1. Identity correctness score (0..1000 — dominates timing precision)
    let identityScore = 0;
    let identityConfidence: 'exact' | 'high' | 'medium' = 'medium';

    const candIsrc = (cand.matchedIsrc || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (targetIsrc.length === 12 && candIsrc === targetIsrc) {
      identityScore += 500;
      identityConfidence = 'exact';
    } else if (target.videoId && cand.matchedVideoId && target.videoId === cand.matchedVideoId) {
      identityScore += 420;
      identityConfidence = 'exact';
    }

    if (cand.matchedTitle || cand.matchedArtist) {
      const metaScore = scoreTitleArtistMatch(
        targetTitle,
        target.artist,
        cand.matchedTitle || targetTitle,
        cand.matchedArtist || target.artist,
        target.durationSec,
        cand.matchedDurationSec
      );
      // Reject clearly wrong songs outright — never let timing rescue a wrong track!
      if (metaScore < 52 && identityConfidence !== 'exact') {
        continue;
      }
      identityScore += metaScore * 3.5;
      if (metaScore >= 85 && identityConfidence !== 'exact') {
        identityConfidence = 'high';
      }
    } else if (identityConfidence !== 'exact') {
      // Exact-query provider (e.g. YouLyPlus exact query without echoed title/artist)
      identityScore += 260;
      if (
        target.durationSec &&
        cand.matchedDurationSec &&
        Math.abs(target.durationSec - cand.matchedDurationSec) <= 6
      ) {
        identityScore += 60;
        identityConfidence = 'high';
      } else if (
        target.durationSec &&
        cand.matchedDurationSec &&
        Math.abs(target.durationSec - cand.matchedDurationSec) > 30
      ) {
        // Duration mismatch on unverified response -> reject
        continue;
      }
    }

    // Album agreement bonus
    if (
      target.album &&
      cand.matchedAlbum &&
      target.album.toLowerCase().trim() === cand.matchedAlbum.toLowerCase().trim()
    ) {
      identityScore += 25;
    }

    // 2. Timing quality bonus (strictly bounded so it never defeats a much stronger identity match)
    let timingBonus = 0;
    if (doc.timing === 'syllable') timingBonus = preferWord ? 78 : 55;
    else if (doc.timing === 'word') timingBonus = preferWord ? 72 : 52;
    else if (doc.timing === 'line') timingBonus = 46;
    else timingBonus = 10;

    if (doc.hasDuet) timingBonus += 4;
    if (doc.hasBackgroundVocals) timingBonus += 4;

    // 3. Structural completeness + provider reliability + user order tie-breaker
    const nonEmptyCount = doc.lines.filter((l) => l.text.trim().length > 1).length;
    if (nonEmptyCount < 3) continue; // Junk / placeholder stub
    const completeness = Math.min(24, nonEmptyCount * 0.6);
    const reliability = Math.max(0, Math.min(10, cand.providerReliability ?? 6));
    const orderTieBreak = Math.max(0, 12 - cand.providerIndex);

    const qualityScore = completeness + reliability + orderTieBreak;
    const totalScore = Math.round(identityScore + timingBonus + qualityScore);

    ranked.push({
      candidate: cand,
      document: doc,
      serializedLrc: serializeCanonicalToEnhancedLrc(doc),
      identityScore: Math.round(identityScore),
      timingBonus,
      qualityScore: Math.round(qualityScore),
      totalScore,
      identityConfidence,
    });
  }

  ranked.sort((a, b) => b.totalScore - a.totalScore);
  return ranked;
}

export interface ActiveLyricState {
  lineIndex: number;
  activeWordIndex: number;
  wordProgress: number; // 0..1 within active word
  effectiveTimeSec: number;
}

/**
 * O(log n) binary search for active lyric line and active word using explicit
 * word `startSec` and `endSec` boundaries (falling back to the next word's `startSec`).
 */
export function findActiveLyricState(
  doc: CanonicalLyricsDocument,
  currentTimeSec: number,
  offsetMs = 0
): ActiveLyricState {
  const effectiveTimeSec = Math.max(0, currentTimeSec + offsetMs / 1000);
  const lines = doc.lines;
  if (lines.length === 0 || doc.timing === 'plain') {
    return { lineIndex: -1, activeWordIndex: -1, wordProgress: 0, effectiveTimeSec };
  }

  // Binary search over timed lines
  let lo = 0;
  let hi = lines.length - 1;
  let lineIndex = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const t = lines[mid].timeSec;
    if (t !== null && t <= effectiveTimeSec) {
      lineIndex = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (lineIndex < 0) {
    return { lineIndex: -1, activeWordIndex: -1, wordProgress: 0, effectiveTimeSec };
  }

  const line = lines[lineIndex];
  const words = line.words;
  if (!words || words.length === 0) {
    return { lineIndex, activeWordIndex: -1, wordProgress: 0, effectiveTimeSec };
  }

  // Binary search within words
  let wLo = 0;
  let wHi = words.length - 1;
  let activeWordIndex = -1;
  while (wLo <= wHi) {
    const mid = (wLo + wHi) >>> 1;
    if (words[mid].startSec <= effectiveTimeSec) {
      activeWordIndex = mid;
      wLo = mid + 1;
    } else {
      wHi = mid - 1;
    }
  }

  let wordProgress = 0;
  if (activeWordIndex >= 0) {
    const w = words[activeWordIndex];
    const nextLineTime =
      lineIndex + 1 < lines.length && lines[lineIndex + 1].timeSec !== null
        ? lines[lineIndex + 1].timeSec!
        : w.startSec + 0.6;
    const nextWordStart =
      activeWordIndex + 1 < words.length ? words[activeWordIndex + 1].startSec : nextLineTime;
    const endSec =
      typeof w.endSec === 'number' && w.endSec > w.startSec
        ? w.endSec
        : Math.max(w.startSec + 0.12, nextWordStart);
    wordProgress = Math.max(0, Math.min(1, (effectiveTimeSec - w.startSec) / (endSec - w.startSec)));
  }

  return { lineIndex, activeWordIndex, wordProgress, effectiveTimeSec };
}

