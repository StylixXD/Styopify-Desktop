import type { OnlineTrackItem, StreamBitrateOption } from './types';

export interface ParsedSpotifyTarget {
  type: 'track' | 'album' | 'playlist';
  id: string;
  embedUrl: string;
  canonicalUrl: string;
}

export interface ParsedYouTubeCookie {
  domain: string;
  includeSubdomains: boolean;
  path: string;
  secure: boolean;
  expires: number;
  name: string;
  value: string;
}

export interface ParsedYouTubeCookiesResult {
  cookies: ParsedYouTubeCookie[];
  cookieHeader: string;
  netscapeText: string;
  sapisid: string | null;
  cookieCount: number;
}

const ALLOWED_COOKIE_DOMAINS = [
  'youtube.com',
  '.youtube.com',
  'music.youtube.com',
  'www.youtube.com',
  'google.com',
  '.google.com',
];

export function normalizeStreamBitrate(value: unknown): StreamBitrateOption {
  if (value === 246 || value === '246' || value === '246k') return 246;
  if (value === 'original' || value === 'auto') return 'original';
  return 320;
}

export function parseSpotifyUrl(input: string): ParsedSpotifyTarget | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Support spotify:track:<id>, spotify:album:<id>, spotify:playlist:<id>
  const uriMatch = trimmed.match(/^spotify:(track|album|playlist):([a-zA-Z0-9]{10,32})$/);
  if (uriMatch) {
    const [, type, id] = uriMatch as [string, 'track' | 'album' | 'playlist', string];
    return {
      type,
      id,
      embedUrl: `https://open.spotify.com/embed/${type}/${id}`,
      canonicalUrl: `https://open.spotify.com/${type}/${id}`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== 'open.spotify.com' && host !== 'play.spotify.com') return null;

  // Strip optional locale segment like /intl-en/ or /embed/
  const segments = parsed.pathname
    .split('/')
    .filter(Boolean)
    .filter((s) => !s.startsWith('intl-') && s !== 'embed');

  if (segments.length < 2) return null;
  const [type, rawId] = segments;
  if (type !== 'track' && type !== 'album' && type !== 'playlist') return null;
  if (!/^[a-zA-Z0-9]{10,32}$/.test(rawId)) return null;

  return {
    type,
    id: rawId,
    embedUrl: `https://open.spotify.com/embed/${type}/${rawId}`,
    canonicalUrl: `https://open.spotify.com/${type}/${rawId}`,
  };
}

export function parseYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
    return /^[a-zA-Z0-9_-]{6,20}$/.test(id) ? id : null;
  }

  if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'music.youtube.com' || host === 'm.youtube.com') {
    const v = parsed.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) return v;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if ((parts[0] === 'embed' || parts[0] === 'shorts') && parts[1] && /^[a-zA-Z0-9_-]{6,20}$/.test(parts[1])) {
      return parts[1];
    }
  }

  return null;
}

export function parseSpotifyEmbedNextData(
  nextData: Record<string, unknown>,
  targetType: 'track' | 'album' | 'playlist'
): {
  collectionTitle: string;
  collectionSubtitle: string;
  artworkUrl: string;
  items: OnlineTrackItem[];
} {
  const props = nextData.props as Record<string, unknown> | undefined;
  const pageProps = props?.pageProps as Record<string, unknown> | undefined;
  const state = pageProps?.state as Record<string, unknown> | undefined;
  const data = state?.data as Record<string, unknown> | undefined;
  const entity = data?.entity as Record<string, unknown> | undefined;

  if (!entity) {
    return { collectionTitle: '', collectionSubtitle: '', artworkUrl: '', items: [] };
  }

  const readBestImage = (visualIdentity: unknown, coverArt: unknown): string => {
    const vImg = (visualIdentity as { image?: Array<{ url?: string }> } | undefined)?.image;
    if (Array.isArray(vImg) && vImg.length > 0) {
      return String(vImg[0]?.url || '');
    }
    const cSrc = (coverArt as { sources?: Array<{ url?: string }> } | undefined)?.sources;
    if (Array.isArray(cSrc) && cSrc.length > 0) {
      return String(cSrc[0]?.url || '');
    }
    return '';
  };

  const artworkUrl = readBestImage(entity.visualIdentity, entity.coverArt);
  const collectionTitle = String(entity.name || entity.title || '');
  const subtitle = String(entity.subtitle || '');

  if (targetType === 'track') {
    const artistsArr = Array.isArray(entity.artists)
      ? (entity.artists as Array<{ name?: string }>).map((a) => a.name || '').filter(Boolean)
      : [];
    const artistStr = artistsArr.join(', ') || subtitle || 'Unknown Artist';
    const uri = String(entity.uri || '');
    const id = String(entity.id || uri.split(':').pop() || 'track');
    const durationMs = Number(entity.duration || 0);
    const albumName =
      String((entity.albumOfTrack as { name?: string } | undefined)?.name || '') || collectionTitle;

    return {
      collectionTitle,
      collectionSubtitle: artistStr,
      artworkUrl,
      items: [
        {
          id: `spotdl-sp-${id}`,
          provider: 'spotdl',
          kind: 'song',
          title: collectionTitle || 'Spotify Track',
          artist: artistStr,
          album: albumName,
          durationSec: durationMs > 0 ? Math.round(durationMs / 1000) : 0,
          artworkUrl,
          spotifyUri: uri || `spotify:track:${id}`,
          streamable: true,
          qualityLabel: 'SpotDL · 320 / 246 kbps',
          explicit: Boolean(entity.isExplicit),
        },
      ],
    };
  }

  const rawList = Array.isArray(entity.trackList) ? (entity.trackList as Array<Record<string, unknown>>) : [];
  const items: OnlineTrackItem[] = rawList
    .map((entry, idx) => {
      const title = String(entry.title || entry.name || '').trim();
      const artist = String(entry.subtitle || '').replace(/\u00A0/g, ' ').trim() || subtitle || 'Unknown Artist';
      const uri = String(entry.uri || '');
      const trackId = uri.split(':').pop() || String(entry.uid || idx);
      const durationMs = Number(entry.duration || 0);
      if (!title) return null;
      const entryCover = readBestImage(entry.visualIdentity, entry.coverArt);
      return {
        id: `spotdl-sp-${trackId}`,
        provider: 'spotdl' as const,
        kind: 'song' as const,
        title,
        artist,
        album: targetType === 'album' ? collectionTitle : collectionTitle || 'Imported Playlist',
        durationSec: durationMs > 0 ? Math.round(durationMs / 1000) : 0,
        // Never stamp a playlist mosaic cover onto individual songs — only keep real album/track art
        artworkUrl: entryCover || (targetType === 'album' ? artworkUrl : ''),
        spotifyUri: uri || undefined,
        streamable: true,
        qualityLabel: '320 kbps',
        explicit: Boolean(entry.isExplicit),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    collectionTitle,
    collectionSubtitle: subtitle || `${items.length} tracks`,
    artworkUrl,
    items,
  };
}

function isAllowedCookieDomain(domain: string): boolean {
  const norm = domain.trim().toLowerCase();
  if (!norm) return false;
  return ALLOWED_COOKIE_DOMAINS.some(
    (allowed) => norm === allowed || norm.endsWith('.youtube.com') || norm.endsWith('.google.com')
  );
}

function sanitizeCookieToken(input: string): string {
  return input.replace(/[\r\n\t;]/g, '').trim();
}

/**
 * Parses optional YouTube cookies from either:
 * 1) Netscape cookies.txt format (7 tab-separated columns, supporting #HttpOnly_ prefix)
 * 2) Raw browser Cookie header string ("SAPISID=...; SID=...; ...")
 * Strips CRLF/header-injection characters and restricts Netscape entries strictly to YouTube/Google domains.
 */
export function parseYouTubeCookiesInput(rawInput: string): ParsedYouTubeCookiesResult {
  const cleaned = rawInput.trim();
  if (!cleaned) {
    return { cookies: [], cookieHeader: '', netscapeText: '', sapisid: null, cookieCount: 0 };
  }

  const lines = cleaned.split(/\r?\n/);
  const cookiesByName = new Map<string, ParsedYouTubeCookie>();

  const looksLikeNetscape = lines.some((line) => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith('# Netscape') || trimmed.startsWith('# HTTP Cookie')) return true;
    const withoutHttpOnly = trimmed.startsWith('#HttpOnly_') ? trimmed.slice('#HttpOnly_'.length) : trimmed;
    return !withoutHttpOnly.startsWith('#') && withoutHttpOnly.split('\t').length >= 7;
  });

  if (looksLikeNetscape) {
    for (const rawLine of lines) {
      let line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('#HttpOnly_')) {
        line = line.slice('#HttpOnly_'.length);
      } else if (line.startsWith('#')) {
        continue;
      }
      const cols = line.split('\t');
      if (cols.length < 7) continue;
      const [domain, subFlag, cookiePath, secureFlag, expiresStr, rawName, ...valueRest] = cols;
      if (!isAllowedCookieDomain(domain)) continue;
      const name = sanitizeCookieToken(rawName);
      const value = valueRest.join('\t').replace(/[\r\n]/g, '').trim();
      if (!name || !value) continue;

      cookiesByName.set(name, {
        domain: domain.trim(),
        includeSubdomains: subFlag.trim().toUpperCase() === 'TRUE',
        path: cookiePath.trim() || '/',
        secure: secureFlag.trim().toUpperCase() === 'TRUE',
        expires: Number.isFinite(Number(expiresStr)) ? Math.max(0, Math.floor(Number(expiresStr))) : 0,
        name,
        value,
      });
    }
  } else {
    // Raw Cookie header format: "NAME1=VAL1; NAME2=VAL2" (may optionally begin with "Cookie:")
    const headerStr = cleaned.replace(/^cookie\s*:\s*/i, '').replace(/[\r\n]+/g, '; ');
    for (const part of headerStr.split(';')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = sanitizeCookieToken(part.slice(0, eqIdx));
      const value = part.slice(eqIdx + 1).replace(/[\r\n]/g, '').trim();
      if (!name || !value) continue;
      cookiesByName.set(name, {
        domain: '.youtube.com',
        includeSubdomains: true,
        path: '/',
        secure: true,
        expires: Math.floor(Date.now() / 1000) + 365 * 24 * 3600,
        name,
        value,
      });
    }
  }

  const cookies = Array.from(cookiesByName.values());
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');

  const netscapeLines = [
    '# Netscape HTTP Cookie File',
    '# Generated by Styopify Optional YouTube Cookie Vault',
    ...cookies.map((c) =>
      [
        c.domain,
        c.includeSubdomains ? 'TRUE' : 'FALSE',
        c.path,
        c.secure ? 'TRUE' : 'FALSE',
        String(c.expires),
        c.name,
        c.value,
      ].join('\t')
    ),
  ];

  const sapisidCookie =
    cookiesByName.get('SAPISID') ||
    cookiesByName.get('__Secure-3PAPISID') ||
    cookiesByName.get('__Secure-1PAPISID') ||
    null;

  return {
    cookies,
    cookieHeader,
    netscapeText: cookies.length > 0 ? netscapeLines.join('\n') + '\n' : '',
    sapisid: sapisidCookie ? sapisidCookie.value : null,
    cookieCount: cookies.length,
  };
}

export function scoreTitleArtistMatch(
  targetTitle: string,
  targetArtist: string,
  candidateTitle: string,
  candidateArtist: string,
  expectedDurationSec?: number,
  candidateDurationSec?: number
): number {
  const stripDiacritics = (s: string) =>
    s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  const cleanCore = (s: string) =>
    stripDiacritics(s)
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(
        /\s*[\(\[][^)\]]*(?:official|video|audio|lyric|lyrical|remaster(?:ed)?|radio\s*edit|explicit|deluxe|bonus|hd|4k|full\s*song|from\s+["']?[^)\]]*|feat\.?[^)\]]*|ft\.?[^)\]]*)[\)\]]/gi,
        ' '
      )
      .replace(/\s*(?:feat\.?|ft\.?|featuring)\s+.*$/i, ' ')
      .replace(/\s*-\s*(?:from\s+.*|remaster(?:ed)?.*|radio\s*edit.*|single\s*version.*)$/i, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const rawNorm = (s: string) =>
    stripDiacritics(s)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const tTitle = cleanCore(targetTitle);
  const cTitle = cleanCore(candidateTitle);
  const tTitleRaw = rawNorm(targetTitle);
  const cTitleRaw = rawNorm(candidateTitle);
  const tArtistRaw = rawNorm(targetArtist);
  const cArtistRaw = rawNorm(candidateArtist);

  const ignoredArtist =
    !tArtistRaw ||
    tArtistRaw === 'unknown artist' ||
    tArtistRaw === 'various artists' ||
    tArtistRaw === 'youtube music';

  let titleScore = 0;
  if (tTitle && cTitle) {
    const tTokens = tTitle.split(' ').filter(Boolean);
    const cTokens = cTitle.split(' ').filter(Boolean);
    const tSet = new Set(tTokens);
    const cSet = new Set(cTokens);
    let overlap = 0;
    for (const w of tSet) {
      if (cSet.has(w)) overlap++;
    }
    const recall = tSet.size > 0 ? overlap / tSet.size : 0;
    const precision = cSet.size > 0 ? overlap / cSet.size : 0;

    if (cTitle === tTitle) {
      titleScore = 60;
    } else if (recall === 1 && precision >= 0.6) {
      titleScore = 52;
    } else if (recall >= 0.75 && precision >= 0.5) {
      titleScore = Math.round(35 + recall * 15);
    } else if (tTokens.length >= 2 && recall >= 0.5 && precision >= 0.4) {
      titleScore = Math.round(recall * 34);
    } else if (tTokens.length === 1 && tTokens[0].length >= 4 && cSet.has(tTokens[0])) {
      titleScore = precision >= 0.5 ? 45 : 22;
    }
  }

  let artistScore = 0;
  if (!ignoredArtist && cArtistRaw) {
    const primaryArtists = stripDiacritics(targetArtist)
      .toLowerCase()
      .split(/,|&|\b(?:feat\.?|ft\.?|featuring|x)\b|\//i)
      .map((a) => a.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim())
      .filter((a) => a.length >= 2);
    const firstArtist = primaryArtists[0] || tArtistRaw;

    if (cArtistRaw === tArtistRaw || primaryArtists.some((a) => cArtistRaw === a)) {
      artistScore = 40;
    } else if (
      primaryArtists.some(
        (pa) =>
          pa.length >= 3 &&
          (cArtistRaw.includes(pa) ||
            (cArtistRaw.length >= Math.max(4, Math.ceil(pa.length * 0.6)) &&
              pa.includes(cArtistRaw)) ||
            cTitleRaw.includes(pa))
      )
    ) {
      // Reward exact co-credited artist/composer matches without allowing short substring collisions
      artistScore =
        firstArtist.length >= 3 &&
        (cArtistRaw.includes(firstArtist) ||
          (cArtistRaw.length >= Math.max(4, Math.ceil(firstArtist.length * 0.6)) &&
            firstArtist.includes(cArtistRaw)) ||
          cTitleRaw.includes(firstArtist))
          ? 36
          : 30;
    } else {
      const candidateArtists = cArtistRaw
        .split(/,|&|\b(?:feat\.?|ft\.?|featuring|x)\b|\//i)
        .map((a) => a.trim())
        .filter((a) => a.length >= 3);
      const exactTokenCoMatch = primaryArtists.some((pa) =>
        candidateArtists.some((ca) => ca === pa)
      );
      if (exactTokenCoMatch) {
        artistScore = 34;
      } else {
        const aTokens = firstArtist.split(' ').filter((w) => w.length > 2);
        const cArtistWords = new Set(`${cArtistRaw} ${cTitleRaw}`.split(' ').filter(Boolean));
        const hits = aTokens.filter((w) => cArtistWords.has(w)).length;
        if (aTokens.length > 0 && hits > 0) {
          artistScore = Math.round((hits / aTokens.length) * 30);
        } else {
          // Strong penalty when a known artist completely mismatches so same-titled songs never play the wrong artist
          artistScore = -36;
        }
      }
    }
  }

  // Penalize unwanted alternate versions in candidate title (cover, acoustic, live, karaoke, slowed, remix, loop, etc.)
  const UNWANTED_TITLE_MODIFIERS = [
    'remix',
    'cover',
    'karaoke',
    'instrumental',
    'slowed',
    'reverb',
    'nightcore',
    'lofi',
    'lo fi',
    'mashup',
    'mash up',
    'ringtone',
    '8d',
    'sped up',
    'tribute',
    'parody',
    'acoustic',
    'unplugged',
    'live',
    'acapella',
    'a capella',
    'bass boosted',
    'bootleg',
    'loop',
    '1 hour',
    '10 hours',
    'chipmunk',
    'dj mix',
    'megamix',
    'medley',
    'type beat',
    'hardstyle',
    'phonk',
    'rework',
    'piano',
    'guitar',
    'violin',
    'orchestra',
    'harp',
    'sax',
    'saxophone',
    'flute',
    '8 bit',
    'music box',
    'lullaby',
    'originally performed by',
    'originally perfomed by',
    'made famous by',
  ];
  let penalty = 0;
  for (const mod of UNWANTED_TITLE_MODIFIERS) {
    const modRegex = new RegExp(`\\b${mod.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (modRegex.test(cTitleRaw) && !modRegex.test(tTitleRaw)) {
      penalty += 38;
    }
  }

  // Penalize known tribute / karaoke / cover / lullaby / study-beats artist names unless explicitly requested
  const UNWANTED_ARTIST_KEYWORDS = [
    'tribute',
    'karaoke',
    'covers',
    'cover band',
    'lullaby',
    'piano dreamers',
    'study time',
    'calming',
    'relaxing beats',
    'instrumental',
    'ringtone',
    'music box',
    '8d audio',
    'oneill brothers',
    'vitamin string quartet',
  ];
  for (const kw of UNWANTED_ARTIST_KEYWORDS) {
    const kwRegex = new RegExp(`\\b${kw.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (kwRegex.test(cArtistRaw) && !kwRegex.test(tArtistRaw)) {
      penalty += 48;
      break;
    }
  }

  // Duration proximity signal (strongly rejects 10-minute loops, mixes, short clips, or wrong recordings)
  let durationDeltaScore = 0;
  if (
    expectedDurationSec &&
    candidateDurationSec &&
    expectedDurationSec > 20 &&
    candidateDurationSec > 20
  ) {
    const diff = Math.abs(expectedDurationSec - candidateDurationSec);
    if (diff <= 12) {
      durationDeltaScore = 8;
    } else if (
      diff > 90 ||
      candidateDurationSec > expectedDurationSec * 1.45 ||
      candidateDurationSec < expectedDurationSec * 0.65
    ) {
      durationDeltaScore = -60;
    } else if (diff > 35) {
      durationDeltaScore = -28;
    }
  }

  return Math.max(0, titleScore + artistScore + durationDeltaScore - penalty);
}
