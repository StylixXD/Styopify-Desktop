import type { Track } from './types';

interface PendingLike {
  confirmed: Track;
  desired: boolean;
  done: Promise<Track>;
}

/** Serializes changes per track while keeping the displayed heart responsive. */
export class TrackLikeController {
  private pending = new Map<string, PendingLike>();

  constructor(
    private save: (track: Track) => Promise<Track>,
    private onChange: (track: Track) => void,
  ) {}

  toggle(track: Track): Promise<Track> {
    const existing = this.pending.get(track.id);
    if (existing) {
      existing.desired = !existing.desired;
      this.onChange({ ...existing.confirmed, liked: existing.desired });
      return existing.done;
    }

    const state: PendingLike = {
      confirmed: track,
      desired: !track.liked,
      done: Promise.resolve(track),
    };
    this.pending.set(track.id, state);
    this.onChange({ ...track, liked: state.desired });
    state.done = Promise.resolve().then(async () => {
      try {
        while (state.confirmed.liked !== state.desired) {
          state.confirmed = await this.save({ ...state.confirmed, liked: state.desired });
          this.onChange({ ...state.confirmed, liked: state.desired });
        }
        return state.confirmed;
      } catch (error) {
        this.onChange(state.confirmed);
        throw error;
      } finally {
        this.pending.delete(track.id);
      }
    });
    return state.done;
  }
}
