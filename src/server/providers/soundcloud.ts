import {
  MEDIA_STREAM_HOSTS,
  UPSTREAM_PROVIDER_HOSTS,
  validateSafeExternalUrl,
} from '../../core/securityLogic';
import { scoreTitleArtistMatch } from '../../core/spotdlLogic';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

interface CachedClientId {
  id: string;
  fetchedAt: number;
}

let cachedClientId: CachedClientId | null = null;

async function getSoundCloudClientId(): Promise<string | null> {
  const now = Date.now();
  if (cachedClientId && now - cachedClientId.fetchedAt < 6 * 60 * 60 * 1000) {
    return cachedClientId.id;
  }

  const homeUrl = 'https://soundcloud.com/';
  const homeCheck = validateSafeExternalUrl(homeUrl, UPSTREAM_PROVIDER_HOSTS);
  if (!homeCheck.ok) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(homeUrl, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const html = await res.text();
    const scriptUrls = [...html.matchAll(/src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)]
      .map((m) => m[1])
      .filter((sUrl) => validateSafeExternalUrl(sUrl, UPSTREAM_PROVIDER_HOSTS).ok)
      .slice(-3)
      .reverse();
    if (scriptUrls.length === 0) return null;

    const match = await Promise.any(
      scriptUrls.map(async (sUrl) => {
        const jsRes = await fetch(sUrl, {
          signal: AbortSignal.timeout(2600),
          headers: { 'User-Agent': USER_AGENT },
        });
        if (!jsRes.ok) throw new Error(`HTTP ${jsRes.status}`);
        const js = await jsRes.text();
        const found = js.match(/client_id\s*:\s*"([a-zA-Z0-9]{20,40})"/);
        if (!found?.[1]) throw new Error('No client_id in bundle');
        return found[1];
      })
    ).catch(() => null);

    if (match) {
      cachedClientId = { id: match, fetchedAt: now };
      return match;
    }
    return null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

interface SoundCloudTrack {
  id?: number;
  title?: string;
  duration?: number;
  full_duration?: number;
  policy?: string;
  user?: { username?: string };
  publisher_metadata?: { artist?: string };
  media?: {
    transcodings?: Array<{
      url?: string;
      format?: { protocol?: string; mime_type?: string };
    }>;
  };
}

export async function findBestSoundCloudStream(
  title: string,
  artist: string,
  expectedDurationSec?: number
): Promise<{
  ok: boolean;
  streamUrl?: string;
  mimeType?: string;
  isHls?: boolean;
  qualityLabel?: string;
  score?: number;
}> {
  const cleanTitle = title.trim();
  const cleanArtist = artist.trim();
  if (!cleanTitle) return { ok: false };

  const clientId = await getSoundCloudClientId();
  if (!clientId) return { ok: false };

  const isKnownArtist =
    Boolean(cleanArtist) && !/^unknown artist|various artists|youtube music$/i.test(cleanArtist);
  const primaryArtist = isKnownArtist
    ? cleanArtist.replace(/\s*(?:feat\.?|ft\.?|&|,).*/i, '').trim()
    : '';
  const simplifiedTitle = cleanTitle
    .replace(
      /\s*[\(\[][^)\]]*(?:official|video|audio|lyric|lyrical|remaster(?:ed)?|radio\s*edit|explicit|deluxe|bonus|from\s+|feat\.?|ft\.?)[^)\]]*[\)\]]/gi,
      ''
    )
    .replace(/\s*[-–—]\s*(?:from\s+.*|spider-man.*|remaster(?:ed)?.*|radio\s*edit.*|single\s*version.*)$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const queries = Array.from(
    new Set(
      [
        [simplifiedTitle || cleanTitle, primaryArtist].filter(Boolean).join(' '),
        [cleanTitle, primaryArtist].filter(Boolean).join(' '),
      ].filter((q) => q.length >= 2)
    )
  );

  const candidates: Array<{ track: SoundCloudTrack; score: number }> = [];
  const seenTrackIds = new Set<number>();
  const MODIFIER_GUARD =
    /\b(?:remix|cover|karaoke|instrumental|slowed|reverb|nightcore|lofi|lo\s*fi|mashup|ringtone|8d|sped\s*up|tribute|parody|acoustic|unplugged|live|acapella|a\s*capella|bass\s*boosted|bootleg|loop|1\s*hour|10\s*hours|chipmunk|dj\s*mix|megamix|medley|type\s*beat|hardstyle|phonk|piano|guitar|violin|orchestra|lullaby)\b/i;

  try {
    for (const query of queries) {
      const searchUrl = `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(clientId)}&limit=12`;
      const check = validateSafeExternalUrl(searchUrl, UPSTREAM_PROVIDER_HOSTS);
      if (!check.ok) continue;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      try {
        const res = await fetch(searchUrl, {
          signal: controller.signal,
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        });
        clearTimeout(timer);
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) cachedClientId = null;
          continue;
        }

        const data = (await res.json()) as { collection?: SoundCloudTrack[] };

        for (const t of data.collection || []) {
          if (t.id && seenTrackIds.has(t.id)) continue;
          if (t.id) seenTrackIds.add(t.id);

          // Strictly reject 30s Go+ previews (SNIP) and very short clips
          if (t.policy === 'SNIP') continue;
          const durSec = Math.round(Number(t.duration || 0) / 1000);
          const fullDurSec = Math.round(Number(t.full_duration || t.duration || 0) / 1000);
          if (durSec < 45 || (fullDurSec > 0 && durSec < fullDurSec * 0.7)) continue;

          // Hard-reject wildly mismatched durations (10-minute loops, DJ mixes, short snippets)
          if (
            expectedDurationSec &&
            expectedDurationSec > 20 &&
            Math.abs(durSec - expectedDurationSec) > Math.max(45, expectedDurationSec * 0.45)
          ) {
            continue;
          }

          const transcodings = t.media?.transcodings || [];
          if (transcodings.length === 0) continue;

          const candTitle = String(t.title || '').trim();
          if (!candTitle) continue;

          // Never allow unwanted alternate versions (acoustic/live/remix/cover/loop) unless target explicitly asks for them
          const rawModMatch = candTitle.match(MODIFIER_GUARD);
          if (rawModMatch && !new RegExp(`\\b${rawModMatch[0].replace(/\s+/g, '\\s+')}\\b`, 'i').test(cleanTitle)) {
            continue;
          }

          // SoundCloud uploaders often format titles as "Artist - Song Title"
          let parsedTitle = candTitle;
          let parsedArtist = String(t.publisher_metadata?.artist || t.user?.username || '').trim();
          const dashParts = candTitle.split(/\s+[-–—]\s+/);
          if (dashParts.length === 2 && !MODIFIER_GUARD.test(dashParts[0]) && !MODIFIER_GUARD.test(dashParts[1])) {
            const scoreAsIs = scoreTitleArtistMatch(
              simplifiedTitle || cleanTitle,
              isKnownArtist ? cleanArtist : '',
              candTitle,
              parsedArtist,
              expectedDurationSec,
              durSec
            );
            const scoreLeftArtist = scoreTitleArtistMatch(
              simplifiedTitle || cleanTitle,
              isKnownArtist ? cleanArtist : '',
              dashParts[1],
              dashParts[0],
              expectedDurationSec,
              durSec
            );
            const scoreRightArtist = scoreTitleArtistMatch(
              simplifiedTitle || cleanTitle,
              isKnownArtist ? cleanArtist : '',
              dashParts[0],
              dashParts[1],
              expectedDurationSec,
              durSec
            );
            if (scoreLeftArtist >= scoreAsIs && scoreLeftArtist >= scoreRightArtist) {
              parsedArtist = dashParts[0];
              parsedTitle = dashParts[1];
            } else if (scoreRightArtist > scoreAsIs) {
              parsedTitle = dashParts[0];
              parsedArtist = dashParts[1];
            }
          }

          const score = Math.max(
            scoreTitleArtistMatch(
              cleanTitle,
              isKnownArtist ? cleanArtist : '',
              parsedTitle,
              parsedArtist,
              expectedDurationSec,
              durSec
            ),
            scoreTitleArtistMatch(
              simplifiedTitle || cleanTitle,
              isKnownArtist ? cleanArtist : '',
              parsedTitle,
              parsedArtist,
              expectedDurationSec,
              durSec
            )
          );
          candidates.push({ track: t, score });
        }

        if (candidates.some((c) => c.score >= 88)) break;
      } catch {
        clearTimeout(timer);
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const minScore = isKnownArtist ? 70 : 60;

    for (const cand of candidates.slice(0, 3)) {
      if (cand.score < minScore) break;
      const transcodings = cand.track.media?.transcodings || [];
      // Prefer progressive direct MP3/MP4, then HLS AAC/MP3 (excluding raw mpegurl if aac/mp3 exists)
      const ordered = [
        ...transcodings.filter((x) => x.format?.protocol === 'progressive'),
        ...transcodings.filter(
          (x) =>
            x.format?.protocol === 'hls' &&
            (x.format?.mime_type?.includes('audio/mp4') || x.format?.mime_type?.includes('audio/mpeg'))
        ),
      ];

      for (const tc of ordered) {
        if (!tc.url) continue;
        const tcUrl = `${tc.url}${tc.url.includes('?') ? '&' : '?'}client_id=${encodeURIComponent(clientId)}`;
        const tcCheck = validateSafeExternalUrl(tcUrl, UPSTREAM_PROVIDER_HOSTS);
        if (!tcCheck.ok) continue;
        try {
          const r = await fetch(tcUrl, {
            signal: AbortSignal.timeout(5000),
            headers: { 'User-Agent': USER_AGENT },
          });
          if (!r.ok) continue;
          const json = (await r.json()) as { url?: string };
          if (!json.url) continue;
          const mediaCheck = validateSafeExternalUrl(json.url, MEDIA_STREAM_HOSTS);
          if (!mediaCheck.ok) continue;
          const isHls = tc.format?.protocol === 'hls' || json.url.includes('.m3u8');
          const mimeType = tc.format?.mime_type?.includes('audio/mpeg') ? 'audio/mpeg' : 'audio/mp4';
          return {
            ok: true,
            streamUrl: json.url,
            mimeType,
            isHls,
            qualityLabel: isHls ? '256 kbps' : '160 kbps',
            score: cand.score,
          };
        } catch {
          // try next transcoding
        }
      }
    }

    return { ok: false };
  } catch {
    return { ok: false };
  }
}
