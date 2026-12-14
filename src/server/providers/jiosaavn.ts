import { parseJioSaavnSearchResults } from '../../core/providerParsers';
import { UPSTREAM_PROVIDER_HOSTS, validateSafeExternalUrl } from '../../core/securityLogic';
import type { DiscoverSection, OnlineTrackItem } from '../../core/types';

const JIOSAAVN_API = 'https://www.jiosaavn.com/api.php';
const JIOSAAVN_MEDIA_KEY = '38346591';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

// Pure-TypeScript standard DES-ECB block decryptor (matches upstream JioSaavnModule.kt DES/ECB/PKCS5Padding
// without relying on OpenSSL 3 legacy provider flags in Node 22).
const IP = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
];
const FP = [
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25,
];
const E = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9, 8, 9, 10, 11,
  12, 13, 12, 13, 14, 15, 16, 17, 16, 17, 18, 19, 20, 21, 20, 21,
  22, 23, 24, 25, 24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
];
const P = [
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
  2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25,
];
const PC1 = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4,
];
const PC2 = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4,
  26, 8, 16, 7, 27, 20, 13, 2, 41, 52, 31, 37, 47, 55, 30, 40,
  51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32,
];
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const SBOX = [
  [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
  [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
  [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
  [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
  [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
  [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
  [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
  [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11],
];

function bytesToBits(buf: Uint8Array): number[] {
  const bits: number[] = [];
  for (let i = 0; i < buf.length; i++) {
    for (let b = 7; b >= 0; b--) bits.push((buf[i] >> b) & 1);
  }
  return bits;
}

function bitsToBytes(bits: number[]): Uint8Array {
  const out = new Uint8Array(bits.length / 8);
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    out[i] = v;
  }
  return out;
}

function permute(bits: number[], table: number[]): number[] {
  return table.map((pos) => bits[pos - 1]);
}

function leftShift(bits: number[], n: number): number[] {
  return bits.slice(n).concat(bits.slice(0, n));
}

function generateSubkeys(keyStr: string): number[][] {
  const keyBits = bytesToBits(Buffer.from(keyStr.slice(0, 8), 'utf8'));
  const perm = permute(keyBits, PC1);
  let c = perm.slice(0, 28);
  let d = perm.slice(28, 56);
  const subkeys: number[][] = [];
  for (let r = 0; r < 16; r++) {
    c = leftShift(c, SHIFTS[r]);
    d = leftShift(d, SHIFTS[r]);
    subkeys.push(permute(c.concat(d), PC2));
  }
  return subkeys;
}

const SAAVN_SUBKEYS_REV = generateSubkeys(JIOSAAVN_MEDIA_KEY).reverse();

function desDecryptBlock(block: Uint8Array): Uint8Array {
  const ip = permute(bytesToBits(block), IP);
  let L = ip.slice(0, 32);
  let R = ip.slice(32, 64);

  for (let round = 0; round < 16; round++) {
    const exp = permute(R, E);
    const k = SAAVN_SUBKEYS_REV[round];
    const xored = exp.map((bit, i) => bit ^ k[i]);
    const sOut: number[] = [];
    for (let s = 0; s < 8; s++) {
      const chunk = xored.slice(s * 6, s * 6 + 6);
      const row = (chunk[0] << 1) | chunk[5];
      const col = (chunk[1] << 3) | (chunk[2] << 2) | (chunk[3] << 1) | chunk[4];
      const val = SBOX[s][row * 16 + col];
      sOut.push((val >> 3) & 1, (val >> 2) & 1, (val >> 1) & 1, val & 1);
    }
    const pOut = permute(sOut, P);
    const nextR = L.map((bit, i) => bit ^ pOut[i]);
    L = R;
    R = nextR;
  }

  return bitsToBytes(permute(R.concat(L), FP));
}

export function decryptJioSaavnMediaUrl(encryptedBase64: string, preferredBitrate: 320 | 160 | 96 = 320): string | null {
  try {
    const cipherBuf = Buffer.from(encryptedBase64.trim(), 'base64');
    if (cipherBuf.length === 0 || cipherBuf.length % 8 !== 0) return null;
    const out = Buffer.alloc(cipherBuf.length);
    for (let offset = 0; offset < cipherBuf.length; offset += 8) {
      const dec = desDecryptBlock(cipherBuf.subarray(offset, offset + 8));
      out.set(dec, offset);
    }
    const pad = out[out.length - 1];
    const unpadded = pad > 0 && pad <= 8 ? out.subarray(0, out.length - pad) : out;
    let url = unpadded.toString('utf8').trim();
    if (!url.startsWith('http://') && !url.startsWith('https://')) return null;
    url = url.replace(/^http:\/\//i, 'https://');
    if (preferredBitrate) {
      url = url.replace(/_(12|48|96|160|320)\.(mp4|m4a|aac|mp3)(?=[?#]|$)/i, `_${preferredBitrate}.$2`);
    }
    return url;
  } catch {
    return null;
  }
}

async function fetchJioSaavnJson(params: Record<string, string>): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  const qs = new URLSearchParams({
    _format: 'json',
    _marker: '0',
    api_version: '4',
    cc: 'in',
    ctx: 'web6dot0',
    ...params,
  });
  const url = `${JIOSAAVN_API}?${qs.toString()}`;
  const check = validateSafeExternalUrl(url, UPSTREAM_PROVIDER_HOSTS);
  if (!check.ok) return { ok: false, status: 403, data: null, error: check.reason };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        Cookie: 'explicit_content=1',
      },
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, status: res.status, data: null, error: `JioSaavn returned HTTP ${res.status}` };
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, status: 0, data: null, error: err instanceof Error ? err.message : 'JioSaavn request failed' };
  }
}

export async function searchJioSaavn(query: string, limit = 16): Promise<{ items: OnlineTrackItem[]; error?: string }> {
  const res = await fetchJioSaavnJson({
    __call: 'search.getResults',
    p: '1',
    n: String(limit),
    q: query.trim(),
  });
  if (!res.ok) return { items: [], error: res.error };
  return { items: parseJioSaavnSearchResults(res.data) };
}

export async function fetchJioSaavnTrending(): Promise<{ section: DiscoverSection | null; error?: string }> {
  const res = await fetchJioSaavnJson({
    __call: 'content.getTrending',
    entity_type: 'song',
    entity_language: 'english',
  });
  if (!res.ok || !Array.isArray(res.data)) {
    // Fallback to chart search
    const fallback = await searchJioSaavn('top hits', 10);
    if (fallback.items.length === 0) return { section: null, error: res.error || fallback.error };
    return {
      section: {
        id: 'jiosaavn-trending',
        title: 'JioSaavn AAC 320 kbps Picks',
        subtitle: 'Direct lossless-free AAC catalog · No account needed',
        provider: 'jiosaavn',
        items: fallback.items,
      },
    };
  }
  const items = parseJioSaavnSearchResults({ results: res.data });
  if (items.length === 0) return { section: null };
  return {
    section: {
      id: 'jiosaavn-trending',
      title: 'Trending on JioSaavn',
      subtitle: 'Direct AAC streams up to 320 kbps',
      provider: 'jiosaavn',
      items: items.slice(0, 10),
    },
  };
}

export async function fetchJioSaavnCatalogSections(
  tab: 'home' | 'explore' | 'charts'
): Promise<DiscoverSection[]> {
  if (tab === 'home') {
    const [trend, bollywood] = await Promise.all([
      fetchJioSaavnTrending(),
      searchJioSaavn('Bollywood top hits', 10),
    ]);
    const out: DiscoverSection[] = [];
    if (trend.section) {
      out.push({
        ...trend.section,
        title: 'Trending Worldwide',
        subtitle: 'Popular right now',
      });
    }
    if (bollywood.items.length > 0) {
      out.push({
        id: 'jiosaavn-popular-mix',
        title: 'Popular Favorites',
        subtitle: 'Instant 320 kbps studio picks',
        provider: 'jiosaavn',
        items: bollywood.items.slice(0, 10),
      });
    }
    return out;
  }

  const queries =
    tab === 'charts'
      ? [
          { id: 'charts-global', title: 'Global Top Hits', subtitle: 'Most played tracks worldwide', q: 'Top Global Hits 2025' },
          { id: 'charts-hindi', title: 'Top Hindi Charts', subtitle: 'Trending Bollywood hits', q: 'Hindi Top 50' },
        ]
      : [
          { id: 'explore-moods', title: 'New Releases & Vibes', subtitle: 'Fresh studio tracks ready to stream', q: 'New Releases Hits' },
          { id: 'explore-chill', title: 'Late Night Chill', subtitle: 'Ambient, acoustic & lo-fi essentials', q: 'Chill Hits Acoustic' },
        ];

  const settled = await Promise.all(queries.map((cfg) => searchJioSaavn(cfg.q, 10).catch(() => ({ items: [] }))));
  const out: DiscoverSection[] = [];
  settled.forEach((res, idx) => {
    if (res.items.length > 0) {
      out.push({
        id: queries[idx].id,
        title: queries[idx].title,
        subtitle: queries[idx].subtitle,
        provider: 'jiosaavn',
        items: res.items.slice(0, 10),
      });
    }
  });
  return out;
}
