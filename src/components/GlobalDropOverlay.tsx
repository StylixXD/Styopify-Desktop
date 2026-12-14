import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderDown, Loader2, Music2 } from 'lucide-react';
import {
  filterSupportedAudioFiles,
  SUPPORTED_AUDIO_EXTENSIONS,
} from '../core/dropImportLogic';

interface GlobalDropOverlayProps {
  accentColor: string;
  onImportFiles: (files: File[]) => Promise<void>;
  onNotice: (message: string) => void;
}

interface WebkitEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (cb: (file: File) => void, errCb?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: WebkitEntryLike[]) => void, errCb?: (err: unknown) => void) => void;
  };
}

async function readEntryRecursively(entry: WebkitEntryLike, out: File[], depth = 0): Promise<void> {
  if (depth > 8 || out.length >= 250) return;

  if (entry.isFile && entry.file) {
    await new Promise<void>((resolve) => {
      entry.file!(
        (file) => {
          out.push(file);
          resolve();
        },
        () => resolve()
      );
    });
    return;
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const readAllEntries = async (): Promise<WebkitEntryLike[]> => {
      const collected: WebkitEntryLike[] = [];
      while (true) {
        const batch = await new Promise<WebkitEntryLike[]>((resolve) => {
          reader.readEntries(
            (entries) => resolve(entries || []),
            () => resolve([])
          );
        });
        if (!batch.length) break;
        collected.push(...batch);
        if (collected.length >= 400) break;
      }
      return collected;
    };

    const children = await readAllEntries();
    for (const child of children) {
      await readEntryRecursively(child, out, depth + 1);
      if (out.length >= 250) break;
    }
  }
}

async function extractDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = Array.from(dataTransfer.items || []);
  const entries: WebkitEntryLike[] = [];

  for (const item of items) {
    const anyItem = item as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntryLike | null };
    if (typeof anyItem.webkitGetAsEntry === 'function') {
      const entry = anyItem.webkitGetAsEntry();
      if (entry) entries.push(entry);
    }
  }

  if (entries.length > 0) {
    const collected: File[] = [];
    for (const entry of entries) {
      await readEntryRecursively(entry, collected, 0);
    }
    if (collected.length > 0) return collected;
  }

  return Array.from(dataTransfer.files || []);
}

export function GlobalDropOverlay({
  accentColor,
  onImportFiles,
  onNotice,
}: GlobalDropOverlayProps) {
  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importingLabel, setImportingLabel] = useState('');
  const dragDepthRef = useRef(0);

  const hasFiles = (e: DragEvent): boolean => {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes('Files');
  };

  const handleDropFiles = useCallback(
    async (dataTransfer: DataTransfer) => {
      setImporting(true);
      setImportingLabel('Scanning dropped files & folders...');
      try {
        const allFiles = await extractDroppedFiles(dataTransfer);
        const { supported, unsupportedCount } = filterSupportedAudioFiles(allFiles);

        if (supported.length === 0) {
          onNotice(
            unsupportedCount > 0
              ? `No supported audio files found (${unsupportedCount} non-audio files skipped).`
              : 'Drop FLAC, WAV, MP3, OGG, OPUS, M4A, or AAC files or folders to import.'
          );
          return;
        }

        // Upload in safe batches of 20 (matches server multer file limit)
        const batchSize = 20;
        for (let i = 0; i < supported.length; i += batchSize) {
          const slice = supported.slice(i, i + batchSize);
          setImportingLabel(
            `Importing ${Math.min(i + slice.length, supported.length)} of ${supported.length} audio files...`
          );
          await onImportFiles(slice);
        }

        if (unsupportedCount > 0) {
          onNotice(`Skipped ${unsupportedCount} non-audio file(s) from dropped selection.`);
        }
      } finally {
        setImporting(false);
        setImportingLabel('');
      }
    },
    [onImportFiles, onNotice]
  );

  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setDragging(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setDragging(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragging(false);
      if (e.dataTransfer) {
        void handleDropFiles(e.dataTransfer);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleDropFiles]);

  if (!dragging && !importing) return null;

  return (
    <div
      role="dialog"
      aria-label="Global Audio Drag and Drop Import"
      data-testid="global-drop-overlay"
      className="fixed inset-0 z-[70] flex items-center justify-center p-6 bg-black/75 styopify-glass animate-[styopifyPageFade_140ms_ease-out]"
    >
      <div
        className="w-full max-w-lg styopify-card-float p-8 text-center space-y-5 border-2 border-dashed shadow-2xl"
        style={{
          borderColor: accentColor,
          backgroundColor: 'var(--styopify-surface)',
        }}
      >
        <div
          className="w-16 h-16 mx-auto rounded-2xl flex items-center justify-center"
          style={{
            backgroundColor: accentColor,
            color: 'var(--styopify-accent-ink)',
          }}
        >
          {importing ? (
            <Loader2 size={28} className="animate-spin" />
          ) : (
            <FolderDown size={28} />
          )}
        </div>

        <div className="space-y-2">
          <h2 className="font-display text-2xl font-bold tracking-tight">
            {importing ? 'Importing into Styopify Library' : 'Drop Audio Files or Folders'}
          </h2>
          <p className="text-sm text-[var(--styopify-text-muted)] leading-relaxed">
            {importing
              ? importingLabel || 'Scanning tags, artwork, and adding tracks to your library...'
              : 'Release anywhere on the window to recursively scan folders and index tracks immediately.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
          {SUPPORTED_AUDIO_EXTENSIONS.map((ext) => (
            <span
              key={ext}
              className="px-2 py-0.5 text-[11px] font-mono-tabular uppercase bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)] flex items-center gap-1"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <Music2 size={10} /> {ext.slice(1)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
