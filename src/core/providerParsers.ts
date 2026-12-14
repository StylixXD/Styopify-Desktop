import type { DiscoverSection, OnlineTrackItem } from './types';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function getRunsText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const obj = node as Record<string, unknown>;
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((r) => (r && typeof r === 'object' && typeof (r as Record<string, unknown>).text === 'string'
        ? String((r as Record<string, unknown>).text)
        : ''))
      .join('');
  }
  return '';
}

function pickBestThumbnail(thumbContainer: unknown): string {
  if (!thumbContainer || typeof thumbContainer !== 'object') return '';
  const obj = thumbContainer as Record<string, unknown>;
  const list =
    (obj.musicThumbnailRenderer as Record<string, unknown> | undefined)?.thumbnail &&
    ((obj.musicThumbnailRenderer as Record<string, unknown>).thumbnail as Record<string, unknown>)?.thumbnails
      ? (((obj.musicThumbnailRenderer as Record<string, unknown>).thumbnail as Record<string, unknown>)
          .thumbnails as Array<{ url?: string; width?: number }>)
      : Array.isArray(obj.thumbnails)
        ? (obj.thumbnails as Array<{ url?: string; width?: number }>)
        : [];

  if (!Array.isArray(list) || list.length === 0) return '';
  const sorted = [...list].sort((a, b) => Number(b.width || 0) - Number(a.width || 0));
  return String(sorted[0]?.url || '');
}

export function parseDurationTextToSec(text: string): number {
  const clean = text.trim();
  if (!/^\d{1,2}:\d{2}(:\d{2})?$/.test(clean)) return 0;
  const parts = clean.split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return parts[0] * 60 + parts[1];
}

function extractResponsiveItem(
  renderer: Record<string, unknown>,
  inheritedArtist?: string
): OnlineTrackItem | null {
  const flexCols = Array.isArray(renderer.flexColumns)
    ? (renderer.flexColumns as Array<Record<string, unknown>>)
    : [];
  const fixedCols = Array.isArray(renderer.fixedColumns)
    ? (renderer.fixedColumns as Array<Record<string, unknown>>)
    : [];

  const col0Text = getRunsText(
    (flexCols[0]?.musicResponsiveListItemFlexColumnRenderer as Record<string, unknown> | undefined)?.text
  );
  const col1Runs = (
    (flexCols[1]?.musicResponsiveListItemFlexColumnRenderer as Record<string, unknown> | undefined)?.text as
      | { runs?: Array<{ text?: string }> }
      | undefined
  )?.runs;

  const metaParts = (col1Runs || [])
    .map((r) => String(r.text || '').trim())
    .filter((t) => t && !/^[,.\-•·&/+|]+$/.test(t));

  let durationSec = 0;
  for (const fc of fixedCols) {
    const t = getRunsText(
      (fc.musicResponsiveListItemFixedColumnRenderer as Record<string, unknown> | undefined)?.text
    );
    const parsed = parseDurationTextToSec(t);
    if (parsed > 0) durationSec = parsed;
  }
  if (durationSec === 0) {
    for (const part of metaParts) {
      const parsed = parseDurationTextToSec(part);
      if (parsed > 0) durationSec = parsed;
    }
  }

  const playlistItemData = renderer.playlistItemData as { videoId?: string } | undefined;
  const overlayNav = (
    (
      (renderer.overlay as Record<string, unknown> | undefined)?.musicItemThumbnailOverlayRenderer as
        | Record<string, unknown>
        | undefined
    )?.content as Record<string, unknown> | undefined
  )?.musicPlayButtonRenderer as Record<string, unknown> | undefined;
  const navEndpoint =
    (overlayNav?.playNavigationEndpoint as Record<string, unknown> | undefined) ||
    (renderer.navigationEndpoint as Record<string, unknown> | undefined);

  const watchEndpoint = navEndpoint?.watchEndpoint as { videoId?: string } | undefined;
  const browseEndpoint = (renderer.navigationEndpoint as Record<string, unknown> | undefined)
    ?.browseEndpoint as { browseId?: string } | undefined;

  const videoId = playlistItemData?.videoId || watchEndpoint?.videoId;
  const browseId = browseEndpoint?.browseId;

  if (!col0Text || (!videoId && !browseId)) return null;

  const typeHint = (metaParts[0] || '').toLowerCase();
  let kind: OnlineTrackItem['kind'] = 'song';
  if (videoId) {
    kind = typeHint === 'video' ? 'video' : 'song';
  } else if (browseId?.startsWith('UC') || typeHint === 'artist') {
    kind = 'artist';
  } else if (browseId?.startsWith('MPRE') || typeHint === 'album' || typeHint === 'single' || typeHint === 'ep') {
    kind = 'album';
  } else if (browseId?.startsWith('VL') || typeHint === 'playlist') {
    kind = 'playlist';
  }

  const filteredMeta = metaParts.filter(
    (p) =>
      !/^\d{1,2}:\d{2}(:\d{2})?$/.test(p) &&
      !['song', 'video', 'album', 'single', 'ep', 'artist', 'playlist'].includes(p.toLowerCase()) &&
      !/views|plays|subscribers|monthly audience/i.test(p) &&
      !/^[,.\-•·&/+|]+$/.test(p)
  );

  const artist =
    filteredMeta[0] ||
    (kind === 'artist' ? col0Text : inheritedArtist || 'YouTube Music');
  const album = filteredMeta[1] || (kind === 'album' ? col0Text : '');

  return {
    id: videoId ? `ytm:${videoId}` : `ytm:${browseId}`,
    provider: 'ytmusic',
    kind,
    title: decodeHtmlEntities(col0Text),
    artist: decodeHtmlEntities(artist),
    album: decodeHtmlEntities(album),
    durationSec,
    artworkUrl: pickBestThumbnail(renderer.thumbnail),
    videoId,
    browseId,
    streamable: Boolean(videoId),
    qualityLabel: videoId ? 'YouTube Music' : kind.toUpperCase(),
  };
}

function extractTwoRowItem(renderer: Record<string, unknown>): OnlineTrackItem | null {
  const title = getRunsText(renderer.title);
  const subtitle = getRunsText(renderer.subtitle);
  const nav = renderer.navigationEndpoint as Record<string, unknown> | undefined;
  const watchEndpoint = nav?.watchEndpoint as { videoId?: string } | undefined;
  const browseEndpoint = nav?.browseEndpoint as { browseId?: string } | undefined;
  const videoId = watchEndpoint?.videoId;
  const browseId = browseEndpoint?.browseId;

  if (!title || (!videoId && !browseId)) return null;

  const subParts = subtitle
    .split(/[•·]/)
    .map((s) => s.trim())
    .filter(Boolean);

  let kind: OnlineTrackItem['kind'] = 'playlist';
  if (videoId) kind = 'song';
  else if (browseId?.startsWith('UC')) kind = 'artist';
  else if (browseId?.startsWith('MPRE')) kind = 'album';

  const artist =
    subParts.find((p) => !['song', 'album', 'single', 'ep', 'playlist', 'artist'].includes(p.toLowerCase())) ||
    'YouTube Music';

  return {
    id: videoId ? `ytm:${videoId}` : `ytm:${browseId}`,
    provider: 'ytmusic',
    kind,
    title: decodeHtmlEntities(title),
    artist: decodeHtmlEntities(artist),
    album: kind === 'album' ? decodeHtmlEntities(title) : '',
    durationSec: 0,
    artworkUrl: pickBestThumbnail(renderer.thumbnailRenderer),
    videoId,
    browseId,
    streamable: Boolean(videoId),
    qualityLabel: videoId ? 'YouTube Music' : kind.toUpperCase(),
  };
}

function collectNodesByKey(root: unknown, targetKey: string, out: Array<Record<string, unknown>> = []): Array<Record<string, unknown>> {
  if (!root || typeof root !== 'object') return out;
  if (Array.isArray(root)) {
    for (const item of root) collectNodesByKey(item, targetKey, out);
    return out;
  }
  const obj = root as Record<string, unknown>;
  for (const [k, v] of Object.entries(obj)) {
    if (k === targetKey && v && typeof v === 'object') {
      out.push(v as Record<string, unknown>);
    } else if (v && typeof v === 'object') {
      collectNodesByKey(v, targetKey, out);
    }
  }
  return out;
}

export function parseInnerTubeHomeFeed(rawJson: unknown): DiscoverSection[] {
  const sections: DiscoverSection[] = [];
  const carousels = collectNodesByKey(rawJson, 'musicCarouselShelfRenderer');

  carousels.forEach((shelf, idx) => {
    const header = (shelf.header as Record<string, unknown> | undefined)
      ?.musicCarouselShelfBasicHeaderRenderer as Record<string, unknown> | undefined;
    const title = decodeHtmlEntities(getRunsText(header?.title) || `Featured Shelf ${idx + 1}`);
    const subtitle = decodeHtmlEntities(getRunsText(header?.strapline));
    const contents = Array.isArray(shelf.contents) ? (shelf.contents as Array<Record<string, unknown>>) : [];

    const items: OnlineTrackItem[] = [];
    for (const entry of contents) {
      if (entry.musicResponsiveListItemRenderer) {
        const parsed = extractResponsiveItem(entry.musicResponsiveListItemRenderer as Record<string, unknown>);
        if (parsed) items.push(parsed);
      } else if (entry.musicTwoRowItemRenderer) {
        const parsed = extractTwoRowItem(entry.musicTwoRowItemRenderer as Record<string, unknown>);
        if (parsed) items.push(parsed);
      }
    }

    if (items.length > 0) {
      sections.push({
        id: `ytm-shelf-${idx}`,
        title,
        subtitle: subtitle || undefined,
        provider: 'ytmusic',
        items: items.slice(0, 12),
      });
    }
  });

  return sections.slice(0, 8);
}

export function parseInnerTubeSearch(rawJson: unknown): OnlineTrackItem[] {
  const items: OnlineTrackItem[] = [];
  const seen = new Set<string>();

  // First extract top-result card shelves (e.g. searching "Daft Punk") so nested songs inherit the artist name
  const cardShelves = collectNodesByKey(rawJson, 'musicCardShelfRenderer');
  for (const card of cardShelves) {
    const cardTitle = decodeHtmlEntities(getRunsText(card.title));
    const cardSub = decodeHtmlEntities(getRunsText(card.subtitle));
    const inheritedArtist =
      cardTitle && /artist/i.test(cardSub)
        ? cardTitle
        : cardSub
            .split(/[•·]/)
            .map((s) => s.trim())
            .find((p) => p && !['song', 'album', 'video', 'artist', 'playlist'].includes(p.toLowerCase()));

    const nested = collectNodesByKey(card.contents, 'musicResponsiveListItemRenderer');
    for (const node of nested) {
      const item = extractResponsiveItem(node, inheritedArtist);
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        items.push(item);
      }
    }
  }

  const responsiveNodes = collectNodesByKey(rawJson, 'musicResponsiveListItemRenderer');
  for (const node of responsiveNodes) {
    const item = extractResponsiveItem(node);
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      items.push(item);
    }
  }

  return items.slice(0, 30);
}

export function parseInnerTubeSuggestions(rawJson: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const suggestions = collectNodesByKey(rawJson, 'searchSuggestionRenderer');
  for (const s of suggestions) {
    const text = decodeHtmlEntities(getRunsText(s.suggestion));
    if (text && !seen.has(text.toLowerCase())) {
      seen.add(text.toLowerCase());
      out.push(text);
    }
  }
  return out.slice(0, 8);
}

export function parseJioSaavnSearchResults(rawJson: unknown): OnlineTrackItem[] {
  if (!rawJson || typeof rawJson !== 'object') return [];
  const root = rawJson as Record<string, unknown>;
  const results = Array.isArray(root.results)
    ? (root.results as Array<Record<string, unknown>>)
    : Array.isArray((root.songs as Record<string, unknown> | undefined)?.data)
      ? (((root.songs as Record<string, unknown>).data) as Array<Record<string, unknown>>)
      : [];

  const items: OnlineTrackItem[] = [];
  for (const song of results) {
    const id = String(song.id || '').trim();
    const title = decodeHtmlEntities(String(song.title || song.song || ''));
    if (!id || !title) continue;

    const more = (song.more_info as Record<string, unknown> | undefined) || {};
    const artistMap = more.artistMap as
      | {
          primary_artists?: Array<{ name?: string; role?: string }>;
          featured_artists?: Array<{ name?: string; role?: string }>;
          artists?: Array<{ name?: string; role?: string }>;
        }
      | undefined;
    const primaryArtists = Array.isArray(artistMap?.primary_artists)
      ? artistMap.primary_artists.map((a) => decodeHtmlEntities(String(a.name || ''))).filter(Boolean)
      : [];
    const featuredArtists = Array.isArray(artistMap?.featured_artists)
      ? artistMap.featured_artists.map((a) => decodeHtmlEntities(String(a.name || ''))).filter(Boolean)
      : [];
    const roleArtists = Array.isArray(artistMap?.artists)
      ? artistMap.artists
          .filter((a) => {
            const role = String(a.role || '').toLowerCase();
            return !role || role === 'singer' || role === 'music' || role === 'primary_artists';
          })
          .map((a) => decodeHtmlEntities(String(a.name || '')))
          .filter(Boolean)
      : [];
    const combinedArtists = Array.from(
      new Set([...primaryArtists, ...featuredArtists, ...(primaryArtists.length === 0 ? roleArtists : [])])
    );
    const artist =
      combinedArtists.join(', ') ||
      decodeHtmlEntities(String(more.singers || more.music || song.primary_artists || song.subtitle || 'JioSaavn'));
    const album = decodeHtmlEntities(String(more.album || song.album || 'Single'));
    const durationSec = Number(more.duration || song.duration || 0);
    const encryptedMediaUrl = String(more.encrypted_media_url || song.encrypted_media_url || '').trim();
    const rawImg = String(song.image || '').replace(/150x150/g, '500x500');
    const has320 = String(more['320kbps'] || song['320kbps'] || '').toLowerCase() === 'true';

    items.push({
      id: `saavn:${id}`,
      provider: 'jiosaavn',
      kind: 'song',
      title,
      artist,
      album,
      durationSec: Number.isFinite(durationSec) ? durationSec : 0,
      artworkUrl: rawImg,
      streamable: Boolean(encryptedMediaUrl),
      encryptedMediaUrl: encryptedMediaUrl || undefined,
      qualityLabel: has320 ? 'AAC 320 kbps' : 'AAC 160 kbps',
      explicit: String(song.explicit_content || '') === '1',
    });
  }
  return items;
}

function formatLrcTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`;
}

export function parseTtmlTimeToSec(raw: string): number {
  const t = raw.trim();
  if (!t) return 0;
  if (t.endsWith('ms')) return parseFloat(t) / 1000;
  if (t.endsWith('s')) return parseFloat(t);
  const parts = t.split(':').map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  const num = Number(t);
  return Number.isFinite(num) ? num : 0;
}

function decodeHtmlEntitiesPreserveSpace(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\r?\n|\t/g, ' ')
    .replace(/ {2,}/g, ' ');
}

/**
 * Converts TTML timed lyrics (from Better Lyrics / LrcRed) into standard or Enhanced LRC
 * with per-word/syllable `<mm:ss.xx>` timestamps while preserving exact inter-span spacing
 * so multi-syllable words (`<span>e</span><span>nough</span>`) stay joined cleanly.
 */
export function parseTtmlToLrc(ttmlXml: string): { lrc: string; wordSynced: boolean } {
  const lines: string[] = [];
  let hasWordSync = false;

  const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let match: RegExpExecArray | null;
  while ((match = pRegex.exec(ttmlXml)) !== null) {
    const attrs = match[1];
    const inner = match[2];
    const beginMatch = attrs.match(/\bbegin="([^"]+)"/i);
    if (!beginMatch) continue;
    const lineStart = parseTtmlTimeToSec(beginMatch[1]);
    const lineTag = `[${formatLrcTimestamp(lineStart)}]`;

    // Match leaf <span> elements so wrapper spans (e.g. ttm:role="x-bg") do not swallow nested timed syllables
    const spanRegex = /<span\b([^>]*)>((?:(?!<span\b)[\s\S])*?)<\/span>/gi;
    const wordParts: string[] = [];
    let lineHasWordSync = false;
    let lastSpanEnd = -1;
    let sMatch: RegExpExecArray | null;

    while ((sMatch = spanRegex.exec(inner)) !== null) {
      const sBegin = sMatch[1].match(/\bbegin="([^"]+)"/i);
      const rawText = decodeHtmlEntitiesPreserveSpace(sMatch[2].replace(/<[^>]+>/g, ''));
      if (!rawText.trim()) continue;

      if (lastSpanEnd >= 0 && wordParts.length > 0) {
        const rawGap = inner.slice(lastSpanEnd, sMatch.index).replace(/<[^>]+>/g, '');
        const decodedGap = decodeHtmlEntitiesPreserveSpace(rawGap);
        if (decodedGap) {
          const prevPart = wordParts[wordParts.length - 1];
          const isPureSpace = /^\s+$/.test(decodedGap);
          if (isPureSpace) {
            if (!/\s$/.test(prevPart) && !/^\s/.test(rawText)) {
              wordParts[wordParts.length - 1] = `${prevPart} `;
            }
          } else {
            wordParts[wordParts.length - 1] = `${prevPart}${decodedGap}`;
          }
        }
      }

      const tokenText = wordParts.length === 0 ? rawText.replace(/^\s+/, '') : rawText;
      if (sBegin) {
        lineHasWordSync = true;
        hasWordSync = true;
        wordParts.push(`<${formatLrcTimestamp(parseTtmlTimeToSec(sBegin[1]))}>${tokenText}`);
      } else {
        wordParts.push(tokenText);
      }

      lastSpanEnd = sMatch.index + sMatch[0].length;
    }

    if (lastSpanEnd >= 0 && wordParts.length > 0) {
      const tailText = decodeHtmlEntitiesPreserveSpace(inner.slice(lastSpanEnd).replace(/<[^>]+>/g, '')).trimEnd();
      if (tailText.trim()) {
        wordParts[wordParts.length - 1] = `${wordParts[wordParts.length - 1]}${tailText}`;
      }
    }

    if (wordParts.length > 0 && lineHasWordSync) {
      lines.push(`${lineTag}${wordParts.join('').trimEnd()}`);
    } else {
      const plain = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
      if (plain) lines.push(`${lineTag}${plain}`);
    }
  }

  return { lrc: lines.join('\n'), wordSynced: hasWordSync };
}

/**
 * Builds the canonical Audioscrobbler 2.0 signature input string (Last.fm / Libre.fm).
 * Upstream reference: providers/lastfm/src/main/kotlin/com/music/lastfm/Audioscrobbler.kt
 */
export function buildAudioscrobblerSignatureBase(params: Record<string, string>, apiSecret: string): string {
  const keys = Object.keys(params)
    .filter((k) => k !== 'format' && k !== 'callback' && k !== 'api_sig')
    .sort();
  let joined = '';
  for (const k of keys) {
    joined += `${k}${params[k]}`;
  }
  return joined + apiSecret;
}
