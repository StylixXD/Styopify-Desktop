export interface LyricWord {
  timeSec: number;
  endSec: number;
  text: string;
}

export interface LyricLine {
  timeSec: number | null;
  text: string;
  words: LyricWord[];
  isRtl: boolean;
}

export interface ParsedLyrics {
  mode: 'word-synced' | 'line-synced' | 'unsynced' | 'empty';
  isRtl: boolean;
  lines: LyricLine[];
  metadata: Record<string, string>;
}

const RTL_CHAR_REGEX = /[\u0591-\u07FF\u200F\u202B\u202E\uFB1D-\uFDFD\uFE70-\uFEFC]/;
const LINE_TAG_REGEX = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const WORD_TAG_REGEX = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>([^<]*)/g;
const META_TAG_REGEX = /^\[([a-zA-Z]+):(.*)\]$/;

export function detectRtlText(text: string): boolean {
  return RTL_CHAR_REGEX.test(text);
}

function parseTimestamp(minStr: string, secStr: string, fracStr?: string): number {
  const mins = Number(minStr);
  const secs = Number(secStr);
  let frac = 0;
  if (fracStr) {
    if (fracStr.length === 1) frac = Number(fracStr) / 10;
    else if (fracStr.length === 2) frac = Number(fracStr) / 100;
    else frac = Number(fracStr.slice(0, 3)) / 1000;
  }
  return mins * 60 + secs + frac;
}

export function formatLrcTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  const whole = Math.floor(rem);
  const hundredths = Math.floor((rem - whole) * 100);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function parseLrcLyrics(raw: string): ParsedLyrics {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { mode: 'empty', isRtl: false, lines: [], metadata: {} };
  }

  const rawLines = trimmed.split(/\r?\n/);
  const metadata: Record<string, string> = {};
  const timedLines: LyricLine[] = [];
  const plainLines: LyricLine[] = [];
  let hasWordTags = false;

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Check line timestamps
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    LINE_TAG_REGEX.lastIndex = 0;
    while ((match = LINE_TAG_REGEX.exec(line)) !== null) {
      timestamps.push(parseTimestamp(match[1], match[2], match[3]));
    }

    if (timestamps.length === 0) {
      const metaMatch = line.match(META_TAG_REGEX);
      if (metaMatch && !/^\d+$/.test(metaMatch[1])) {
        metadata[metaMatch[1].toLowerCase()] = metaMatch[2].trim();
        continue;
      }
      plainLines.push({
        timeSec: null,
        text: line,
        words: [],
        isRtl: detectRtlText(line),
      });
      continue;
    }

    const content = line.replace(LINE_TAG_REGEX, '').trim();
    if (!content) continue;

    // Check enhanced word-by-word timestamps <mm:ss.xx>
    const words: LyricWord[] = [];
    WORD_TAG_REGEX.lastIndex = 0;
    let wMatch: RegExpExecArray | null;
    while ((wMatch = WORD_TAG_REGEX.exec(content)) !== null) {
      const wordText = wMatch[4];
      if (wordText.length > 0) {
        words.push({
          timeSec: parseTimestamp(wMatch[1], wMatch[2], wMatch[3]),
          endSec: 0,
          text: wordText,
        });
      }
    }

    if (words.length > 0) {
      hasWordTags = true;
      for (let i = 0; i < words.length; i++) {
        words[i].endSec = i < words.length - 1 ? words[i + 1].timeSec : words[i].timeSec + 0.85;
      }
      const cleanText = words.map((w) => w.text).join('').trim();
      for (const ts of timestamps) {
        timedLines.push({
          timeSec: ts,
          text: cleanText,
          words,
          isRtl: detectRtlText(cleanText),
        });
      }
    } else {
      for (const ts of timestamps) {
        timedLines.push({
          timeSec: ts,
          text: content,
          words: [],
          isRtl: detectRtlText(content),
        });
      }
    }
  }

  if (timedLines.length > 0) {
    timedLines.sort((a, b) => (a.timeSec ?? 0) - (b.timeSec ?? 0));
    // Refine last word endSec to next line start when available
    for (let i = 0; i < timedLines.length - 1; i++) {
      const line = timedLines[i];
      const nextTime = timedLines[i + 1].timeSec;
      if (line.words.length > 0 && nextTime !== null) {
        const lastWord = line.words[line.words.length - 1];
        if (nextTime > lastWord.timeSec) {
          lastWord.endSec = Math.min(nextTime, lastWord.timeSec + 1.8);
        }
      }
    }
    const rtlCount = timedLines.filter((l) => l.isRtl).length;
    return {
      mode: hasWordTags ? 'word-synced' : 'line-synced',
      isRtl: rtlCount > timedLines.length / 2,
      lines: timedLines,
      metadata,
    };
  }

  const rtlCount = plainLines.filter((l) => l.isRtl).length;
  return {
    mode: plainLines.length > 0 ? 'unsynced' : 'empty',
    isRtl: rtlCount > plainLines.length / 2,
    lines: plainLines,
    metadata,
  };
}

export function getActiveLyricPosition(
  parsed: ParsedLyrics,
  playbackSec: number,
  offsetMs: number = 0
): { lineIndex: number; wordIndex: number; wordProgress: number } {
  if (parsed.mode === 'empty' || parsed.mode === 'unsynced') {
    return { lineIndex: -1, wordIndex: -1, wordProgress: 0 };
  }

  const adjustedSec = playbackSec + offsetMs / 1000;
  let activeLine = -1;

  for (let i = 0; i < parsed.lines.length; i++) {
    const t = parsed.lines[i].timeSec;
    if (t !== null && adjustedSec >= t) {
      activeLine = i;
    } else if (t !== null && adjustedSec < t) {
      break;
    }
  }

  if (activeLine === -1) {
    return { lineIndex: -1, wordIndex: -1, wordProgress: 0 };
  }

  const line = parsed.lines[activeLine];
  if (line.words.length === 0) {
    return { lineIndex: activeLine, wordIndex: -1, wordProgress: 1 };
  }

  let activeWord = -1;
  let wordProgress = 0;
  for (let i = 0; i < line.words.length; i++) {
    const w = line.words[i];
    if (adjustedSec >= w.timeSec) {
      activeWord = i;
      const span = Math.max(0.12, w.endSec - w.timeSec);
      wordProgress = Math.max(0, Math.min(1, (adjustedSec - w.timeSec) / span));
    } else {
      break;
    }
  }

  return { lineIndex: activeLine, wordIndex: activeWord, wordProgress };
}

export function exportLyricsToLrc(parsed: ParsedLyrics, title?: string, artist?: string): string {
  const out: string[] = [];
  if (title) out.push(`[ti:${title}]`);
  if (artist) out.push(`[ar:${artist}]`);
  for (const [k, v] of Object.entries(parsed.metadata)) {
    if (k !== 'ti' && k !== 'ar') out.push(`[${k}:${v}]`);
  }
  for (const line of parsed.lines) {
    if (line.timeSec === null) {
      out.push(line.text);
    } else if (line.words.length > 0) {
      const wordsStr = line.words
        .map((w) => `<${formatLrcTimestamp(w.timeSec)}>${w.text}`)
        .join('');
      out.push(`[${formatLrcTimestamp(line.timeSec)}]${wordsStr}`);
    } else {
      out.push(`[${formatLrcTimestamp(line.timeSec)}]${line.text}`);
    }
  }
  return out.join('\n');
}
