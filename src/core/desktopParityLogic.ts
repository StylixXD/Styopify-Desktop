import type { TransitionMode } from './types';

/**
 * Extracts a YouTube or YouTube Music playlist ID (`list=...`) from any standard URL.
 */
export function parseYouTubePlaylistId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be'
    ) {
      const list = u.searchParams.get('list')?.trim();
      if (list && /^[A-Za-z0-9_-]{8,128}$/.test(list)) {
        return list;
      }
    }
  } catch {
    // Not a URL
  }
  return null;
}

/**
 * Clamps floating overlay/mini-player coordinates safely within the active viewport.
 */
export function clampFloatingPosition(
  x: number,
  y: number,
  boxWidth: number,
  boxHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 12
): { x: number; y: number } {
  const maxX = Math.max(margin, viewportWidth - boxWidth - margin);
  const maxY = Math.max(margin, viewportHeight - boxHeight - margin);
  return {
    x: Math.round(Math.max(margin, Math.min(maxX, x))),
    y: Math.round(Math.max(margin, Math.min(maxY, y))),
  };
}

/**
 * Computes when an automatic song transition (Crossfade / AutoMix / Gapless) should trigger
 * before the current track finishes, matching Mochy Android's smooth track transitions.
 */
export function computeTransitionPlan(
  mode: TransitionMode,
  crossfadeSec: number,
  durationSec: number,
  currentTimeSec: number,
  isSeeking = false
): { shouldTrigger: boolean; effectiveFadeSec: number; remainingSec: number } {
  const safeDur = Number.isFinite(durationSec) ? durationSec : 0;
  const remainingSec = Math.max(0, safeDur - Math.max(0, currentTimeSec));
  // Match planAutoMixTransition (< 60s tracks use natural end / gapless instead of premature overlap trigger)
  if (isSeeking || !Number.isFinite(durationSec) || durationSec < 60) {
    return { shouldTrigger: false, effectiveFadeSec: 0, remainingSec };
  }
  // 'off' and 'gapless' MUST let the active track reach natural playback completion ('ended')
  // without pausing or trimming the ending syllables/beats of a song.
  if (mode === 'off' || mode === 'gapless') {
    return { shouldTrigger: false, effectiveFadeSec: 0, remainingSec };
  }
  // Auto Crossfade, Manual Crossfade, CrossMix (and legacy crossfade / automix aliases)
  const isCrossMix = mode === 'crossmix' || mode === 'automix';
  const isAutoCrossfade = mode === 'auto-crossfade';
  if (!isCrossMix && !isAutoCrossfade && crossfadeSec <= 0) {
    return { shouldTrigger: false, effectiveFadeSec: 0, remainingSec };
  }
  const requested = isCrossMix
    ? Math.max(3.5, Math.min(9, crossfadeSec || 5.5))
    : isAutoCrossfade
      ? Math.max(2, Math.min(6, crossfadeSec || 3.5))
      : Math.max(0.5, Math.min(12, crossfadeSec));
  const maxAllowed = Math.min(requested, Math.max(1.2, durationSec * 0.14));
  return {
    shouldTrigger: remainingSec <= maxAllowed && currentTimeSec > Math.max(3, maxAllowed + 1),
    effectiveFadeSec: Number(maxAllowed.toFixed(2)),
    remainingSec,
  };
}

export interface ParsedExternalTrackEntry {
  title: string;
  artist: string;
  album?: string;
}

/**
 * Parses exported M3U / M3U8, CSV (Spotify/Exportify/Apple Music), JSON, or plain "Artist - Title"
 * tracklists into structured song entries so playlist importers never lose unmatched songs.
 */
export function parseExternalPlaylistText(text: string): ParsedExternalTrackEntry[] {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];

  // 1. JSON array or object containing tracks
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as { tracks?: unknown[] })?.tracks)
          ? (parsed as { tracks: unknown[] }).tracks
          : Array.isArray((parsed as { items?: unknown[] })?.items)
            ? (parsed as { items: unknown[] }).items
            : [];
      const out: ParsedExternalTrackEntry[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const nested = (obj.track && typeof obj.track === 'object' ? obj.track : obj) as Record<string, unknown>;
        const title = String(nested.title || nested.name || nested.trackName || '').trim();
        const artist = Array.isArray(nested.artists)
          ? nested.artists
              .map((a) => (typeof a === 'string' ? a : String((a as { name?: string })?.name || '')))
              .filter(Boolean)
              .join(', ')
          : String(nested.artist || nested.artistName || '').trim();
        if (title) {
          out.push({ title, artist: artist || 'Unknown Artist', album: String(nested.album || '').trim() || undefined });
        }
      }
      if (out.length > 0) return out.slice(0, 500);
    } catch {
      // Fall through to text parsers
    }
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  // 2. M3U / M3U8 with #EXTINF
  if (lines.some((l) => l.startsWith('#EXTM3U') || l.startsWith('#EXTINF:'))) {
    const out: ParsedExternalTrackEntry[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('#EXTINF:')) {
        const comma = line.indexOf(',');
        const label = comma >= 0 ? line.slice(comma + 1).trim() : '';
        if (!label) continue;
        const sep = label.indexOf(' - ');
        if (sep > 0) {
          out.push({ artist: label.slice(0, sep).trim(), title: label.slice(sep + 3).trim() });
        } else {
          out.push({ title: label, artist: 'Unknown Artist' });
        }
      }
    }
    if (out.length > 0) return out.slice(0, 500);
  }

  // 3. CSV with header row (e.g. Exportify: Track Name, Artist Name(s), Album Name)
  const firstLower = lines[0]?.toLowerCase() || '';
  if (firstLower.includes(',') && (firstLower.includes('track') || firstLower.includes('title') || firstLower.includes('artist'))) {
    const splitCsv = (row: string): string[] => {
      const cols: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < row.length; i++) {
        const ch = row[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
          cols.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cols.push(cur.trim());
      return cols;
    };

    const headers = splitCsv(lines[0]).map((h) => h.toLowerCase());
    const titleIdx = headers.findIndex((h) => h.includes('track name') || h === 'title' || h === 'song' || h === 'name');
    const artistIdx = headers.findIndex((h) => h.includes('artist'));
    const albumIdx = headers.findIndex((h) => h.includes('album'));
    if (titleIdx >= 0) {
      const out: ParsedExternalTrackEntry[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = splitCsv(lines[i]);
        const title = (cols[titleIdx] || '').trim();
        const artist = artistIdx >= 0 ? (cols[artistIdx] || '').trim() : '';
        const album = albumIdx >= 0 ? (cols[albumIdx] || '').trim() : '';
        if (title) {
          out.push({ title, artist: artist || 'Unknown Artist', album: album || undefined });
        }
      }
      if (out.length > 0) return out.slice(0, 500);
    }
  }

  // 4. Plain text lines ("Artist - Title" or bare titles)
  const out: ParsedExternalTrackEntry[] = [];
  for (const line of lines) {
    if (line.startsWith('#')) continue;
    const sep = line.indexOf(' - ');
    if (sep > 0) {
      out.push({ artist: line.slice(0, sep).trim(), title: line.slice(sep + 3).trim() });
    } else {
      out.push({ title: line, artist: 'Unknown Artist' });
    }
  }
  return out.slice(0, 500);
}

const CYRILLIC_MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

const ARABIC_MAP: Record<string, string> = {
  ا: 'a', أ: 'a', إ: 'i', آ: 'aa', ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h', خ: 'kh',
  د: 'd', ذ: 'dh', ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z',
  ع: 'a', غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', و: 'w',
  ي: 'y', ى: 'a', ة: 'a', ء: "'",
};

const HIRAGANA_KATAKANA: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o', か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so', た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no', は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo', や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro', わ: 'wa', を: 'o', ん: 'n',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go', ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo', ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ア: 'a', イ: 'i', ウ: 'u', エ: 'e', オ: 'o', カ: 'ka', キ: 'ki', ク: 'ku', ケ: 'ke', コ: 'ko',
  サ: 'sa', シ: 'shi', ス: 'su', セ: 'se', ソ: 'so', タ: 'ta', チ: 'chi', ツ: 'tsu', テ: 'te', ト: 'to',
  ナ: 'na', ニ: 'ni', ヌ: 'nu', ネ: 'ne', ノ: 'no', ハ: 'ha', ヒ: 'hi', フ: 'fu', ヘ: 'he', ホ: 'ho',
  マ: 'ma', ミ: 'mi', ム: 'mu', メ: 'me', モ: 'mo', ヤ: 'ya', ユ: 'yu', ヨ: 'yo',
  ラ: 'ra', リ: 'ri', ル: 'ru', レ: 're', ロ: 'ro', ワ: 'wa', ヲ: 'o', ン: 'n',
};

const HANGUL_L = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const HANGUL_V = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const HANGUL_T = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'l', 'l', 'l', 'l', 'l', 'l', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];

/**
 * Provides lightweight offline romanization for non-Latin lyrics lines (Korean Hangul,
 * Japanese Kana, Cyrillic, and Arabic) when Romanization display is toggled on.
 * Returns null if the line is already predominantly Latin script.
 */
export function romanizeLyricLine(line: string): string | null {
  if (!line || !/[\u0400-\u04FF\u0600-\u06FF\u3040-\u30FF\uAC00-\uD7A3]/.test(line)) {
    return null;
  }
  let out = '';
  for (const ch of line) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const sIndex = code - 0xac00;
      const l = Math.floor(sIndex / 588);
      const v = Math.floor((sIndex % 588) / 28);
      const t = sIndex % 28;
      out += `${HANGUL_L[l]}${HANGUL_V[v]}${HANGUL_T[t]}`;
    } else if (HIRAGANA_KATAKANA[ch]) {
      out += HIRAGANA_KATAKANA[ch];
    } else if (CYRILLIC_MAP[ch.toLowerCase()] !== undefined) {
      const mapped = CYRILLIC_MAP[ch.toLowerCase()];
      out += ch === ch.toUpperCase() && ch !== ch.toLowerCase() ? mapped.toUpperCase() : mapped;
    } else if (ARABIC_MAP[ch] !== undefined) {
      out += ARABIC_MAP[ch];
    } else {
      out += ch;
    }
  }
  const clean = out.replace(/\s+/g, ' ').trim();
  return clean && clean !== line.trim() ? clean : null;
}
