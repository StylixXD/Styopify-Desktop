import {
  DEFAULT_DISCORD_CONFIG,
  type DiscordActivityType,
  type DiscordPresenceConfig,
  type DiscordPresencePreset,
} from './types';
import { STYOPIFY_DISCORD_LOGO_URL } from './discordAppConfig';

export interface DiscordTemplateInput {
  title: string;
  artist: string;
  album: string;
  genre?: string;
  year?: number | null;
  durationSec: number;
  positionSec: number;
  isPlaying: boolean;
  artworkUrl?: string;
  sourceType?: 'local' | 'online';
  providerId?: string;
}

export interface RenderedDiscordActivity {
  activityType: DiscordActivityType;
  activityName: string;
  details: string;
  stateText: string;
  largeImageKey?: string;
  largeImageText?: string;
  smallImageKey?: string;
  smallImageText?: string;
  startTimestampSec?: number;
  endTimestampSec?: number;
  buttons: Array<{ label: string; url: string }>;
}

export const DISCORD_TEMPLATE_VARIABLES = [
  { token: '{title}', label: 'Track Title', example: 'Midnight City' },
  { token: '{artist}', label: 'Artist', example: 'M83' },
  { token: '{album}', label: 'Album', example: "Hurry Up, We're Dreaming" },
  { token: '{genre}', label: 'Genre', example: 'Synthpop' },
  { token: '{year}', label: 'Year', example: '2011' },
  { token: '{duration}', label: 'Length', example: '4:03' },
  { token: '{source}', label: 'Source', example: 'Local Library' },
  { token: '{provider}', label: 'Provider', example: 'YouTube Music' },
] as const;

export const BUILTIN_DISCORD_PRESETS: DiscordPresencePreset[] = [
  {
    id: 'music-rich',
    name: 'Music Rich',
    isBuiltin: true,
    config: {
      ...DEFAULT_DISCORD_CONFIG,
      activePresetId: 'music-rich',
    },
  },
  {
    id: 'minimal-clean',
    name: 'Minimal',
    isBuiltin: true,
    config: {
      activityType: 'listening',
      detailsTemplate: '{title}',
      stateTemplate: '{artist}',
      showTrackTitle: true,
      showArtist: true,
      showAlbum: false,
      largeImageMode: 'artwork',
      smallImageMode: 'off',
      showTimestamps: true,
      showRemainingTime: false,
      showButtons: false,
      privacyMode: false,
      activePresetId: 'minimal-clean',
    },
  },
  {
    id: 'audiophile-detail',
    name: 'Audiophile Info',
    isBuiltin: true,
    config: {
      activityType: 'listening',
      detailsTemplate: '{title} ({duration})',
      stateTemplate: '{artist} · {source}',
      largeImageText: '{album} · {genre} · {year}',
      smallImageText: '{source} playback',
      showTrackTitle: true,
      showArtist: true,
      showAlbum: true,
      largeImageMode: 'artwork',
      smallImageMode: 'playback-status',
      showTimestamps: true,
      showRemainingTime: true,
      showButtons: true,
      privacyMode: false,
      activePresetId: 'audiophile-detail',
    },
  },
  {
    id: 'album-focus',
    name: 'Album Liner',
    isBuiltin: true,
    config: {
      activityType: 'listening',
      detailsTemplate: '{album}',
      stateTemplate: '{title} — {artist}',
      largeImageText: '{genre} ({year})',
      showTrackTitle: true,
      showArtist: true,
      showAlbum: true,
      largeImageMode: 'artwork',
      smallImageMode: 'app-logo',
      showTimestamps: true,
      showRemainingTime: true,
      privacyMode: false,
      activePresetId: 'album-focus',
    },
  },
  {
    id: 'privacy-shield',
    name: 'Privacy Shield',
    isBuiltin: true,
    config: {
      activityType: 'listening',
      privacyMode: true,
      showTimestamps: false,
      showRemainingTime: false,
      largeImageMode: 'app-logo',
      smallImageMode: 'off',
      showButtons: false,
      activePresetId: 'privacy-shield',
    },
  },
];

export const DISCORD_BUTTON_PRESETS = [
  {
    label: 'Styopify Desktop',
    text: 'Listen on Styopify',
    url: 'https://github.com/StylixXD/Styopify-Desktop',
  },
  {
    label: 'YouTube Music Search',
    text: 'Find on YouTube Music',
    url: 'https://music.youtube.com/search?q={query}',
  },
  {
    label: 'Last.fm Search',
    text: 'View on Last.fm',
    url: 'https://www.last.fm/search?q={query}',
  },
] as const;

export function mapDiscordActivityTypeCode(type: DiscordActivityType): number {
  switch (type) {
    case 'playing':
      return 0;
    case 'watching':
      return 3;
    case 'competing':
      return 5;
    case 'listening':
    default:
      return 2;
  }
}

export function isValidDiscordAssetKey(value: string | undefined | null): boolean {
  if (!value) return false;
  return /^[a-z0-9_-]{1,64}$/i.test(value.trim());
}

export function isPublicHttpUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return url.trim().length <= 256;
  } catch {
    return false;
  }
}

function formatDurationShort(sec: number): string {
  const safe = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatProviderName(providerId?: string, sourceType?: 'local' | 'online'): string {
  if (sourceType === 'local') return 'Local Library';
  const raw = (providerId || '').trim().toLowerCase();
  if (!raw || raw === 'catalog' || raw === 'ytmusic') return 'YouTube Music';
  if (raw === 'jiosaavn') return 'JioSaavn';
  if (raw === 'monochrome') return 'Monochrome';
  if (raw === 'soundcloud') return 'SoundCloud';
  if (raw === 'spotify') return 'Spotify';
  return providerId!.trim();
}

function stripLocalFilePaths(text: string): string {
  return text
    .replace(/[A-Za-z]:\\(?:[^\\/:*?"<>|\r\n]+\\)*[^\\/:*?"<>|\r\n]*/g, '[local file]')
    .replace(/(?:\/(?:home|Users|mnt|media|opt|tmp|var|etc)\/[^\s,;]+)/g, '[local file]');
}

export function formatDiscordTemplate(
  template: string,
  input: DiscordTemplateInput,
  hideLocalPaths = true
): string {
  const vars = {
    title: input.title || 'Unknown Track',
    artist: input.artist || 'Unknown Artist',
    album: input.album || 'Single',
    genre: (input.genre || '').trim() || 'Music',
    year: input.year ? String(input.year) : '',
    duration: formatDurationShort(input.durationSec),
    source: input.sourceType === 'online' ? 'Online Stream' : 'Local Library',
    provider: formatProviderName(input.providerId, input.sourceType),
  };

  let out = (template || '')
    .replace(/\{title\}/gi, vars.title)
    .replace(/\{artist\}/gi, vars.artist)
    .replace(/\{album\}/gi, vars.album)
    .replace(/\{genre\}/gi, vars.genre)
    .replace(/\{year\}/gi, vars.year)
    .replace(/\{duration\}/gi, vars.duration)
    .replace(/\{source\}/gi, vars.source)
    .replace(/\{provider\}/gi, vars.provider);

  if (hideLocalPaths) {
    out = stripLocalFilePaths(out);
  }

  return out
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/(?:·|—|-)\s*(?=·|—|-|$)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/^[·—\-:\s]+|[·—\-:\s]+$/g, '');
}

function resolveButtonUrl(rawTemplate: string, input: DiscordTemplateInput): string | null {
  const raw = (rawTemplate || '').trim();
  if (!raw) return null;
  const query = encodeURIComponent(`${input.title || ''} ${input.artist || ''}`.trim());
  const titleEnc = encodeURIComponent(input.title || '');
  const artistEnc = encodeURIComponent(input.artist || '');
  const expanded = raw
    .replace(/\{query\}/gi, query)
    .replace(/\{title\}/gi, titleEnc)
    .replace(/\{artist\}/gi, artistEnc);
  return isPublicHttpUrl(expanded) ? expanded : null;
}

function clampDiscordField(text: string, fallback = ''): string {
  const clean = text.trim().slice(0, 128);
  if (!clean) {
    if (!fallback) return '';
    return fallback.length >= 2 ? fallback.slice(0, 128) : `${fallback} `;
  }
  return clean.length >= 2 ? clean : `${clean} `;
}

export function renderDiscordActivityConfig(
  input: DiscordTemplateInput,
  rawConfig?: Partial<DiscordPresenceConfig>
): RenderedDiscordActivity {
  const cfg: DiscordPresenceConfig = { ...DEFAULT_DISCORD_CONFIG, ...(rawConfig || {}) };
  const validType: DiscordActivityType =
    cfg.activityType === 'playing' ||
    cfg.activityType === 'watching' ||
    cfg.activityType === 'competing'
      ? cfg.activityType
      : 'listening';

  if (cfg.privacyMode) {
    return {
      activityType: validType,
      activityName: (cfg.activityName || 'Styopify').trim().slice(0, 64),
      details: 'Listening to music',
      stateText: 'Private session on Styopify',
      largeImageKey: STYOPIFY_DISCORD_LOGO_URL,
      largeImageText: 'Styopify Desktop',
      smallImageKey: undefined,
      smallImageText: undefined,
      startTimestampSec: undefined,
      endTimestampSec: undefined,
      buttons: [],
    };
  }

  const hidePaths = cfg.hideLocalPaths !== false;
  const titleSafe = hidePaths ? stripLocalFilePaths(input.title || 'Unknown Track') : input.title || 'Unknown Track';
  const artistSafe = hidePaths ? stripLocalFilePaths(input.artist || 'Unknown Artist') : input.artist || 'Unknown Artist';
  const albumSafe = hidePaths ? stripLocalFilePaths(input.album || 'Single') : input.album || 'Single';

  const details = cfg.showTrackTitle
    ? clampDiscordField(formatDiscordTemplate(cfg.detailsTemplate || '{title}', input, hidePaths), titleSafe)
    : '';
  const stateText = cfg.showArtist
    ? clampDiscordField(formatDiscordTemplate(cfg.stateTemplate || 'by {artist}', input, hidePaths), `by ${artistSafe}`)
    : '';
  const largeImageText = cfg.showAlbum
    ? clampDiscordField(formatDiscordTemplate(cfg.largeImageText || '{album}', input, hidePaths), albumSafe)
    : clampDiscordField(cfg.activityName || 'Styopify', 'Styopify');

  let largeImageKey: string | undefined;
  if (cfg.largeImageMode === 'artwork') {
    largeImageKey =
      input.artworkUrl && isPublicHttpUrl(input.artworkUrl)
        ? input.artworkUrl.trim()
        : STYOPIFY_DISCORD_LOGO_URL;
  } else if (cfg.largeImageMode === 'app-logo') {
    largeImageKey = STYOPIFY_DISCORD_LOGO_URL;
  } else if (cfg.largeImageMode === 'asset-key') {
    const key = (cfg.largeImageKeyOrUrl || '').trim();
    largeImageKey = isValidDiscordAssetKey(key) ? key : STYOPIFY_DISCORD_LOGO_URL;
  } else if (cfg.largeImageMode === 'custom-url') {
    const customUrl = (cfg.largeImageKeyOrUrl || '').trim();
    largeImageKey = isPublicHttpUrl(customUrl) ? customUrl : STYOPIFY_DISCORD_LOGO_URL;
  }

  let smallImageKey: string | undefined;
  let smallImageText: string | undefined;
  if (cfg.smallImageMode === 'playback-status') {
    smallImageText = clampDiscordField(
      input.isPlaying
        ? formatDiscordTemplate(cfg.smallImageText || 'Playing on Styopify', input, hidePaths) || 'Playing on Styopify'
        : 'Paused'
    );
    if (largeImageKey && largeImageKey !== STYOPIFY_DISCORD_LOGO_URL) {
      smallImageKey = STYOPIFY_DISCORD_LOGO_URL;
    }
  } else if (cfg.smallImageMode === 'app-logo') {
    smallImageKey = STYOPIFY_DISCORD_LOGO_URL;
    smallImageText = clampDiscordField(
      formatDiscordTemplate(cfg.smallImageText || 'Styopify', input, hidePaths),
      'Styopify'
    );
  } else if (cfg.smallImageMode === 'asset-key') {
    const key = (cfg.smallImageKeyOrUrl || '').trim();
    if (isValidDiscordAssetKey(key)) {
      smallImageKey = key;
      smallImageText = clampDiscordField(
        formatDiscordTemplate(cfg.smallImageText || 'Styopify', input, hidePaths),
        'Styopify'
      );
    }
  } else if (cfg.smallImageMode === 'custom-url') {
    const customUrl = (cfg.smallImageKeyOrUrl || '').trim();
    if (isPublicHttpUrl(customUrl)) {
      smallImageKey = customUrl;
      smallImageText = clampDiscordField(
        formatDiscordTemplate(cfg.smallImageText || 'Styopify', input, hidePaths),
        'Styopify'
      );
    }
  }

  let startTimestampSec: number | undefined;
  let endTimestampSec: number | undefined;
  if (cfg.showTimestamps && input.isPlaying && input.durationSec > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    const pos = Math.max(0, Math.min(input.durationSec, input.positionSec));
    startTimestampSec = Math.max(1, nowSec - Math.floor(pos));
    if (cfg.showRemainingTime) {
      const candidateEnd = startTimestampSec + Math.ceil(input.durationSec);
      if (candidateEnd > startTimestampSec) {
        endTimestampSec = candidateEnd;
      }
    }
  }

  const buttons: Array<{ label: string; url: string }> = [];
  if (cfg.showButtons) {
    const url1 = resolveButtonUrl(cfg.button1Url, input);
    if (cfg.button1Label.trim() && url1) {
      buttons.push({ label: cfg.button1Label.trim().slice(0, 32), url: url1 });
    }
    const url2 = resolveButtonUrl(cfg.button2Url, input);
    if (cfg.button2Label.trim() && url2) {
      buttons.push({ label: cfg.button2Label.trim().slice(0, 32), url: url2 });
    }
  }

  return {
    activityType: validType,
    activityName: (cfg.activityName || 'Styopify').trim().slice(0, 64),
    details: details.slice(0, 128),
    stateText: stateText.slice(0, 128),
    largeImageKey,
    largeImageText: largeImageText.slice(0, 128),
    smallImageKey,
    smallImageText: smallImageText?.slice(0, 128),
    startTimestampSec,
    endTimestampSec,
    buttons,
  };
}
