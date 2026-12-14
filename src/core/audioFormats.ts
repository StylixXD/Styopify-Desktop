/**
 * Centralized audio format definitions shared across the library scanner,
 * Express audio streamer, Electron file pickers, and drag-and-drop UI.
 */

export const SUPPORTED_AUDIO_EXTENSIONS_NO_DOT = [
  'mp3',
  'flac',
  'wav',
  'm4a',
  'aac',
  'ogg',
  'opus',
  'aiff',
  'aif',
  'alac',
  'webm',
] as const;

export const SUPPORTED_AUDIO_EXTENSIONS = new Set<string>(
  SUPPORTED_AUDIO_EXTENSIONS_NO_DOT.map((ext) => `.${ext}`)
);

export const AUDIO_MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.alac': 'audio/mp4',
  '.webm': 'audio/webm',
};

export const AUDIO_ACCEPT_ATTR = SUPPORTED_AUDIO_EXTENSIONS_NO_DOT.map((ext) => `.${ext}`).join(',');
export const FILE_PICKER_ACCEPT = AUDIO_ACCEPT_ATTR;

export function normalizeAudioExtension(fileNameOrPath: string): string {
  const clean = (fileNameOrPath || '').split('?')[0].trim();
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return '';
  return clean.slice(dot).toLowerCase();
}

export function isSupportedAudioFile(fileNameOrPath: string): boolean {
  return SUPPORTED_AUDIO_EXTENSIONS.has(normalizeAudioExtension(fileNameOrPath));
}

export function getAudioMimeType(fileNameOrPath: string): string {
  const ext = normalizeAudioExtension(fileNameOrPath);
  return AUDIO_MIME_BY_EXT[ext] || 'application/octet-stream';
}

export function formatAudioQualityBadge(track: {
  format?: string;
  bitrate?: number;
  sampleRate?: number;
  sourceType?: 'local' | 'online';
}): string {
  const parts: string[] = [];
  const fmt = (track.format || '').trim();
  if (fmt && fmt.toLowerCase() !== 'unknown') {
    parts.push(fmt);
  }
  if (track.bitrate && track.bitrate > 0 && !/\bkbps\b/i.test(fmt)) {
    parts.push(`${Math.round(track.bitrate / 1000)} kbps`);
  }
  if (track.sampleRate && track.sampleRate > 0 && !/\bkhz\b/i.test(fmt)) {
    parts.push(`${(track.sampleRate / 1000).toFixed(1)} kHz`);
  }
  if (parts.length === 0) {
    return track.sourceType === 'online' ? 'Online Stream' : 'Local Audio';
  }
  return parts.join(' · ');
}
