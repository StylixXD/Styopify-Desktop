import { Download, Loader2, Play } from 'lucide-react';
import { api } from '../api/client';
import { streamPrefetcher } from '../core/prefetchController';
import type { OnlineTrackItem } from '../core/types';
import { formatDuration } from '../core/queueLogic';
import { TrackArtwork } from './TrackArtwork';

interface DiscoveryCardProps {
  item: OnlineTrackItem;
  variant: 'row' | 'tile';
  accentColor: string;
  active: boolean;
  resolving: boolean;
  downloading: boolean;
  onPlay: () => void;
  onDownload: () => void;
}

export function DiscoveryCard({ item, variant, accentColor, active, resolving, downloading, onPlay, onDownload }: DiscoveryCardProps) {
  const triggerHoverPrefetch = () => {
    if (!item.streamable) return;
    streamPrefetcher.scheduleHover(
      {
        id: item.id,
        provider: item.provider,
        title: item.title,
        artist: item.artist,
        durationSec: item.durationSec || undefined,
        videoId: item.videoId,
        encryptedMediaUrl: item.encryptedMediaUrl,
      },
      (payload) => api.prefetchOnlineStream(payload)
    );
  };

  return (
    <article
      className={`discovery-card discovery-card--${variant}`}
      data-active={active || undefined}
      onMouseEnter={triggerHoverPrefetch}
      onFocus={triggerHoverPrefetch}
      onMouseLeave={() => streamPrefetcher.cancelHover(item)}
    >
      <button type="button" className="discovery-card__play" onClick={onPlay}
        disabled={resolving} aria-label={`Play ${item.title} by ${item.artist}`} aria-busy={resolving}>
        <span className="discovery-card__art">
          <TrackArtwork src={item.artworkUrl} alt="" accent={accentColor} className="w-full h-full" iconSize={32} />
          <span className="discovery-card__play-icon" aria-hidden="true">
            {resolving ? <Loader2 size={20} className="animate-spin" /> : <Play size={20} fill="currentColor" />}
          </span>
        </span>
        <span className="discovery-card__copy">
          <span className="discovery-card__title" title={item.title}>{item.title}</span>
          <span className="discovery-card__artist" title={item.artist}>{item.artist}</span>
          {variant === 'row' && item.durationSec > 0 && <span className="discovery-card__duration">{formatDuration(item.durationSec)}</span>}
        </span>
      </button>
      {item.streamable && <button type="button" className="discovery-card__download" onClick={onDownload}
        disabled={downloading} aria-label={`Download ${item.title}`} title="Download">
        {downloading ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
      </button>}
    </article>
  );
}
