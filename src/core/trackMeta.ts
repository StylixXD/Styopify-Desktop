import type { Track } from './types';

const GENERIC_FORMATS = new Set([
  '',
  'audio',
  'stream',
  'streaming',
  'streaming audio',
  'audio stream',
  'unavailable',
  'unknown',
  'youtube audio',
  'podcast stream',
  'offline episode',
]);

function prettyCodec(format: string): string {
  const raw = format.trim();
  if (!raw) return '';
  const upper = raw.toUpperCase();
  if (GENERIC_FORMATS.has(raw.toLowerCase())) return '';
  // Provider labels that already carry numbers (e.g. "320 kbps AAC") are kept
  // verbatim so we never overwrite a stated bitrate with a guess.
  if (/\d/.test(raw) && /\d+\s*kbps|\d+(?:\.\d+)?\s*kHz/i.test(raw)) {
    return raw.replace(/\s+/g, ' ').trim();
  }
  // Bare codec tokens ("flac", "mp3", "AAC") read best fully uppercased.
  if (/^[a-z0-9/._-]{2,10}$/i.test(raw)) {
    if (/^audio\/(mp4|aac|mpeg|ogg|webm)$/i.test(raw)) {
      return raw.split('/')[1].toUpperCase();
    }
    return upper;
  }
  return raw.replace(/\s+/g, ' ').trim();
}

/**
 * Single source of truth for the technical descriptor shown to listeners.
 *
 * - Local files: real codec + sample rate + bitrate/bit depth when known.
 * - Online streams: the source's own label, only when it names a real codec or
 *   bitrate. Generic labels ("Stream", "AUDIO") are hidden instead of faked.
 * - Returns null when nothing trustworthy is known.
 */
export function describeTrackAudio(track: Track | null | undefined): string | null {
  if (!track) return null;

  const parts: string[] = [];
  const seen = new Set<string>();
  const push = (value: string | null | undefined) => {
    if (!value) return;
    const clean = value.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    // Avoid repeating a bitrate/sample rate already embedded in the codec label.
    if (/\d+\s*kbps/i.test(clean) && parts.some((p) => /\d+\s*kbps/i.test(p))) return;
    if (/\d+(\.\d+)?\s*kHz/i.test(clean) && parts.some((p) => /\d+(\.\d+)?\s*kHz/i.test(p))) return;
    seen.add(key);
    parts.push(clean);
  };

  if (track.sourceType === 'local') {
    const codec = prettyCodec(track.format);
    push(codec);
    if (track.sampleRate > 0) push(`${(track.sampleRate / 1000).toFixed(track.sampleRate % 1000 === 0 ? 0 : 1)} kHz`);
    if (track.bitrate > 0) push(`${Math.round(track.bitrate / 1000)} kbps`);
  } else {
    const label = prettyCodec(track.format);
    // Only surface online labels that actually describe the codec/bitrate.
    if (label && /(kbps|kHz|\bAAC\b|\bOpus\b|\bFLAC\b|\bMP3\b|\bWAV\b|\bM4A\b|\bOGG\b)/i.test(label)) {
      push(label);
    }
    if (track.sampleRate > 0 && parts.length > 0) {
      push(`${(track.sampleRate / 1000).toFixed(track.sampleRate % 1000 === 0 ? 0 : 1)} kHz`);
    }
    if (track.bitrate > 0 && parts.length > 0) {
      push(`${Math.round(track.bitrate / 1000)} kbps`);
    }
  }

  return parts.length > 0 ? parts.join(' · ') : null;
}

export function describeTrackAudioSource(track: Track | null | undefined): string {
  if (!track) return 'No track loaded';
  if (track.sourceType === 'local') {
    return 'Codec, sample rate and bitrate are read from the local file metadata.';
  }
  return 'Codec and bitrate are reported by the streaming source, not measured locally.';
}
