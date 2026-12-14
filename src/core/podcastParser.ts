export interface ParsedPodcastEpisode {
  guid: string;
  title: string;
  descriptionText: string;
  publishedAtIso: string;
  publishedAtMs: number;
  durationSec: number;
  audioUrl: string;
  mimeType: string;
  fileSizeBytes: number;
  artworkUrl: string;
  episodeNumber: number | null;
  seasonNumber: number | null;
  explicit: boolean;
}

export interface ParsedPodcastFeed {
  feedUrl: string;
  title: string;
  author: string;
  descriptionText: string;
  artworkUrl: string;
  websiteUrl: string;
  language: string;
  categories: string[];
  explicit: boolean;
  episodes: ParsedPodcastEpisode[];
}

export function decodeXmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function sanitizeFeedText(raw: string, maxLen = 2400): string {
  if (!raw) return '';
  const decoded = decodeXmlEntities(raw);
  const stripped = decoded
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return stripped.length > maxLen ? `${stripped.slice(0, maxLen - 1).trim()}…` : stripped;
}

export function parsePodcastDurationSec(raw: string): number {
  const s = (raw || '').trim();
  if (!s) return 0;
  if (/^\d+(\.\d+)?$/.test(s)) {
    return Math.max(0, Math.round(Number(s)));
  }
  const parts = s.split(':').map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) {
    return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  if (parts.length === 2) {
    return Math.round(parts[0] * 60 + parts[1]);
  }
  return 0;
}

function parseAttributes(attrText: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    out[m[1].toLowerCase()] = decodeXmlEntities((m[2] ?? m[3] ?? '').trim());
  }
  return out;
}

function extractFirstTagText(block: string, tagNames: string[]): string {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const m = block.match(re);
    if (m && m[1]) {
      const cleaned = decodeXmlEntities(m[1]).trim();
      if (cleaned) return cleaned;
    }
  }
  return '';
}

function extractTagAttr(block: string, tagName: string, attrName: string): string {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<${escaped}\\s+([^>]*?)/?>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    const attrs = parseAttributes(m[1] || '');
    const val = attrs[attrName.toLowerCase()];
    if (val) return val;
  }
  return '';
}

function isAudioOrPodcastEnclosure(url: string, mime: string): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (/^audio\//i.test(mime)) return true;
  if (/\.(mp3|m4a|aac|ogg|opus|wav|flac|mp4|m4b)(?:$|\?)/i.test(parsed.pathname)) return true;
  if (!mime && /audio|podcast|stream|media|episode|enclosure/i.test(url)) return true;
  return false;
}

function extractBestArtworkUrl(block: string): string {
  const itunesImg = extractTagAttr(block, 'itunes:image', 'href');
  if (itunesImg && /^https?:\/\//i.test(itunesImg)) return itunesImg;
  const mediaThumb = extractTagAttr(block, 'media:thumbnail', 'url');
  if (mediaThumb && /^https?:\/\//i.test(mediaThumb)) return mediaThumb;
  const imageBlock = block.match(/<image(?:\s[^>]*)?>([\s\S]*?)<\/image>/i)?.[1] || '';
  const imageUrlTag = extractFirstTagText(imageBlock, ['url']);
  if (imageUrlTag && /^https?:\/\//i.test(imageUrlTag)) return imageUrlTag;
  const rawImgTag = extractFirstTagText(block, ['itunes:image', 'logo', 'icon']);
  if (rawImgTag && /^https?:\/\//i.test(rawImgTag)) return rawImgTag;
  return '';
}

function normalizePublishedDate(raw: string): { iso: string; ms: number } {
  if (!raw) return { iso: new Date(0).toISOString(), ms: 0 };
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return { iso: new Date(0).toISOString(), ms: 0 };
  return { iso: new Date(ms).toISOString(), ms };
}

function parseExplicitFlag(val: string): boolean {
  const v = (val || '').trim().toLowerCase();
  return v === 'yes' || v === 'true' || v === 'explicit';
}

export function validateSafeFeedXmlSecurity(xml: string): void {
  if (!xml || !xml.trim()) {
    throw new Error('Podcast feed response was empty.');
  }
  // Reject DOCTYPE / ENTITY definitions to block XXE & Billion Laughs XML expansion attacks
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(xml)) {
    throw new Error('Rejected podcast XML containing unsafe DOCTYPE or ENTITY declarations.');
  }
}

export function parsePodcastFeedXml(xml: string, feedUrl: string): ParsedPodcastFeed {
  validateSafeFeedXmlSecurity(xml);

  const isAtom = /<feed[\s>]/i.test(xml) && !/<channel[\s>]/i.test(xml);

  if (isAtom) {
    const feedMatch = xml.match(/<feed(?:\s[^>]*)?>([\s\S]*)<\/feed>/i);
    const body = feedMatch ? feedMatch[1] : xml;
    const headerSlice = body.split(/<entry[\s>]/i)[0] || body;

    const title = sanitizeFeedText(extractFirstTagText(headerSlice, ['title']), 240) || 'Untitled Podcast';
    const authorBlock = headerSlice.match(/<author(?:\s[^>]*)?>([\s\S]*?)<\/author>/i)?.[1] || headerSlice;
    const author =
      sanitizeFeedText(extractFirstTagText(headerSlice, ['itunes:author']) || extractFirstTagText(authorBlock, ['name']), 180) ||
      'Unknown Host';
    const descriptionText = sanitizeFeedText(
      extractFirstTagText(headerSlice, ['subtitle', 'itunes:summary', 'summary']),
      2400
    );
    const artworkUrl = extractBestArtworkUrl(headerSlice);
    const websiteUrl = extractTagAttr(headerSlice, 'link', 'href');
    const explicit = parseExplicitFlag(extractFirstTagText(headerSlice, ['itunes:explicit']));

    const entryMatches = [...body.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)];
    const seenGuid = new Set<string>();
    const episodes: ParsedPodcastEpisode[] = [];

    for (const match of entryMatches) {
      const entry = match[1] || '';
      let audioUrl = '';
      let mimeType = '';
      let fileSizeBytes = 0;

      for (const linkMatch of entry.matchAll(/<link\s+([^>]*?)\/?>/gi)) {
        const attrs = parseAttributes(linkMatch[1] || '');
        if ((attrs.rel || '').toLowerCase() === 'enclosure' || isAudioOrPodcastEnclosure(attrs.href || '', attrs.type || '')) {
          audioUrl = attrs.href || '';
          mimeType = attrs.type || '';
          fileSizeBytes = Number.parseInt(attrs.length || '0', 10) || 0;
          break;
        }
      }
      if (!audioUrl) continue;

      const rawTitle = sanitizeFeedText(extractFirstTagText(entry, ['title']), 320) || 'Untitled Episode';
      const rawGuid = extractFirstTagText(entry, ['id', 'guid']) || audioUrl;
      if (seenGuid.has(rawGuid)) continue;
      seenGuid.add(rawGuid);

      const pub = normalizePublishedDate(extractFirstTagText(entry, ['published', 'updated']));
      const epNumRaw = Number.parseInt(extractFirstTagText(entry, ['itunes:episode']), 10);
      const seasonNumRaw = Number.parseInt(extractFirstTagText(entry, ['itunes:season']), 10);

      episodes.push({
        guid: rawGuid,
        title: rawTitle,
        descriptionText: sanitizeFeedText(
          extractFirstTagText(entry, ['content', 'summary', 'itunes:summary']),
          2400
        ),
        publishedAtIso: pub.iso,
        publishedAtMs: pub.ms,
        durationSec: parsePodcastDurationSec(extractFirstTagText(entry, ['itunes:duration'])),
        audioUrl,
        mimeType: mimeType || 'audio/mpeg',
        fileSizeBytes,
        artworkUrl: extractBestArtworkUrl(entry) || artworkUrl,
        episodeNumber: Number.isFinite(epNumRaw) && epNumRaw > 0 ? epNumRaw : null,
        seasonNumber: Number.isFinite(seasonNumRaw) && seasonNumRaw > 0 ? seasonNumRaw : null,
        explicit: parseExplicitFlag(extractFirstTagText(entry, ['itunes:explicit'])) || explicit,
      });
    }

    episodes.sort((a, b) => b.publishedAtMs - a.publishedAtMs);
    return {
      feedUrl,
      title,
      author,
      descriptionText,
      artworkUrl,
      websiteUrl,
      language: extractFirstTagText(headerSlice, ['language']) || 'en',
      categories: [],
      explicit,
      episodes,
    };
  }

  // Standard RSS 2.0
  const channelMatch = xml.match(/<channel(?:\s[^>]*)?>([\s\S]*)<\/channel>/i);
  if (!channelMatch) {
    throw new Error('Document is not a valid RSS 2.0 or Atom podcast feed.');
  }
  const channelBody = channelMatch[1];
  const headerSlice = channelBody.split(/<item[\s>]/i)[0] || channelBody;

  const title = sanitizeFeedText(extractFirstTagText(headerSlice, ['title']), 240) || 'Untitled Podcast';
  const author =
    sanitizeFeedText(
      extractFirstTagText(headerSlice, ['itunes:author', 'managingEditor', 'dc:creator', 'author']),
      180
    ) || 'Unknown Host';
  const descriptionText = sanitizeFeedText(
    extractFirstTagText(headerSlice, ['description', 'itunes:summary', 'itunes:subtitle']),
    2400
  );
  const artworkUrl = extractBestArtworkUrl(headerSlice);
  const websiteUrl = sanitizeFeedText(extractFirstTagText(headerSlice, ['link']), 500);
  const language = sanitizeFeedText(extractFirstTagText(headerSlice, ['language']), 24) || 'en';
  const explicit = parseExplicitFlag(extractFirstTagText(headerSlice, ['itunes:explicit']));

  const catMatches = [...headerSlice.matchAll(/<itunes:category\s+([^>]*?)\/?>/gi)];
  const categories = [...new Set(
    catMatches
      .map((m) => parseAttributes(m[1] || '').text || '')
      .map((s) => s.trim())
      .filter(Boolean)
  )];

  const itemMatches = [...channelBody.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)];
  const seenGuid = new Set<string>();
  const episodes: ParsedPodcastEpisode[] = [];

  for (const match of itemMatches) {
    const item = match[1] || '';
    let audioUrl = '';
    let mimeType = '';
    let fileSizeBytes = 0;

    for (const encMatch of item.matchAll(/<enclosure\s+([^>]*?)\/?>/gi)) {
      const attrs = parseAttributes(encMatch[1] || '');
      if (isAudioOrPodcastEnclosure(attrs.url || '', attrs.type || '')) {
        audioUrl = attrs.url || '';
        mimeType = attrs.type || '';
        fileSizeBytes = Number.parseInt(attrs.length || '0', 10) || 0;
        break;
      }
    }
    if (!audioUrl) {
      for (const mediaMatch of item.matchAll(/<media:content\s+([^>]*?)\/?>/gi)) {
        const attrs = parseAttributes(mediaMatch[1] || '');
        if (isAudioOrPodcastEnclosure(attrs.url || '', attrs.type || '')) {
          audioUrl = attrs.url || '';
          mimeType = attrs.type || '';
          fileSizeBytes = Number.parseInt(attrs.filesize || '0', 10) || 0;
          break;
        }
      }
    }
    if (!audioUrl) continue;

    const epTitle = sanitizeFeedText(extractFirstTagText(item, ['title', 'itunes:title']), 320) || 'Untitled Episode';
    const rawGuid = sanitizeFeedText(extractFirstTagText(item, ['guid']), 500) || audioUrl;
    if (seenGuid.has(rawGuid)) continue;
    seenGuid.add(rawGuid);

    const pub = normalizePublishedDate(extractFirstTagText(item, ['pubDate', 'dc:date', 'published']));
    const durSec = parsePodcastDurationSec(extractFirstTagText(item, ['itunes:duration', 'duration']));
    const epNumRaw = Number.parseInt(extractFirstTagText(item, ['itunes:episode']), 10);
    const seasonNumRaw = Number.parseInt(extractFirstTagText(item, ['itunes:season']), 10);

    episodes.push({
      guid: rawGuid,
      title: epTitle,
      descriptionText: sanitizeFeedText(
        extractFirstTagText(item, ['content:encoded', 'description', 'itunes:summary', 'itunes:subtitle']),
        2400
      ),
      publishedAtIso: pub.iso,
      publishedAtMs: pub.ms,
      durationSec: durSec,
      audioUrl,
      mimeType: mimeType || 'audio/mpeg',
      fileSizeBytes,
      artworkUrl: extractBestArtworkUrl(item) || artworkUrl,
      episodeNumber: Number.isFinite(epNumRaw) && epNumRaw > 0 ? epNumRaw : null,
      seasonNumber: Number.isFinite(seasonNumRaw) && seasonNumRaw > 0 ? seasonNumRaw : null,
      explicit: parseExplicitFlag(extractFirstTagText(item, ['itunes:explicit'])) || explicit,
    });
  }

  episodes.sort((a, b) => b.publishedAtMs - a.publishedAtMs);

  return {
    feedUrl,
    title,
    author,
    descriptionText,
    artworkUrl,
    websiteUrl,
    language,
    categories,
    explicit,
    episodes,
  };
}
