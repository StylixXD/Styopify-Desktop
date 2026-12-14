export const SUPPORTED_AUDIO_EXTENSIONS = [
  '.flac',
  '.wav',
  '.mp3',
  '.ogg',
  '.opus',
  '.m4a',
  '.aac',
  '.webm',
  '.aiff',
  '.aif',
  '.alac',
] as const;

export function isSupportedAudioFilename(filename: string): boolean {
  const lower = filename.trim().toLowerCase();
  return SUPPORTED_AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function filterSupportedAudioFiles<T extends { name: string }>(files: Iterable<T>): {
  supported: T[];
  unsupportedCount: number;
} {
  const supported: T[] = [];
  let unsupportedCount = 0;
  for (const file of files) {
    if (isSupportedAudioFilename(file.name)) {
      supported.push(file);
    } else {
      unsupportedCount++;
    }
  }
  return { supported, unsupportedCount };
}
