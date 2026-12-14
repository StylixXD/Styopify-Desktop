/**
 * Styopify AutoMix Planner & MixGuard Self-Healing Watchdog.
 *
 * Inspired by LastWave Desktop's MixGuard & DjMixPlanner and Mochy's CrossmixDirector:
 * - Never corrupts the primary listening session if analysis or mixing fails.
 * - Protects consecutive tracks from the same album so gapless album segues stay intact.
 * - Periodically verifies both dual-deck HTMLAudio / WebAudio decks so a standby deck
 *   can never remain audible in the background and a primary deck can never stay stuck muted.
 */

export interface DeckHealthReading {
  volume: number; // 0..1
  playing: boolean;
  playbackRate: number;
  currentTimeSec: number;
}

export interface MixGuardInput {
  mixing: boolean;
  armed: boolean;
  resolving: boolean;
  expectedPrimaryVolume: number; // 0..1
  expectedRate: number;
  primary: DeckHealthReading;
  standby: DeckHealthReading | null;
  mixAgeMs: number;
  maxMixAgeMs?: number;
}

export type MixGuardRepair =
  | 'abort-stuck-mix'
  | 'silence-standby'
  | 'restore-primary-volume'
  | 'restore-primary-rate';

/**
 * Pure watchdog evaluator run at 1 Hz during playback to catch and heal
 * any stuck dual-deck mixer state deterministically.
 */
export function evaluateMixGuard(input: MixGuardInput): MixGuardRepair[] {
  const repairs: MixGuardRepair[] = [];
  const maxAge = input.maxMixAgeMs ?? 45_000;

  if (input.mixing) {
    if (input.mixAgeMs > maxAge) {
      repairs.push('abort-stuck-mix');
    }
    return repairs;
  }

  if (input.resolving) {
    return repairs;
  }

  if (input.standby) {
    const standbyAudible = input.standby.volume > 0.015;
    if (standbyAudible || (!input.armed && input.standby.playing)) {
      repairs.push('silence-standby');
    }
  }

  if (
    input.primary.playing &&
    Math.abs(input.primary.volume - input.expectedPrimaryVolume) > 0.04
  ) {
    repairs.push('restore-primary-volume');
  }

  if (Math.abs(input.primary.playbackRate - input.expectedRate) > 0.015) {
    repairs.push('restore-primary-rate');
  }

  return repairs;
}

export interface AutoMixTrackDescriptor {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec: number;
  bpm?: number | null;
  energy?: number | null; // 0..1
}

export type TransitionCurveKind = 'equal-power' | 's-curve' | 'linear' | 'filter-blend';

export interface AutoMixTransitionPlan {
  strategy: 'automix' | 'crossfade' | 'gapless' | 'cut';
  blendSec: number;
  curve: TransitionCurveKind;
  useFilterSweep: boolean;
  tempoMatchRatio: number; // 1.0 = untouched
  reason: string;
}

/**
 * Plans a safe, musical transition between an outgoing and incoming track.
 * Falls back cleanly to gapless/cut whenever tracks are too short, share an album
 * segue boundary, or have incompatible tempos.
 */
export function planAutoMixTransition(params: {
  outgoing: AutoMixTrackDescriptor;
  incoming: AutoMixTrackDescriptor;
  requestedBlendSec: number;
  mode: 'crossmix' | 'auto-crossfade' | 'manual-crossfade' | 'gapless' | 'off';
  respectAlbumBoundaries?: boolean;
  preferredCurve?: TransitionCurveKind;
}): AutoMixTransitionPlan {
  const { outgoing, incoming, mode } = params;
  const requested = Math.max(0, Math.min(12, params.requestedBlendSec || 0));

  if (mode === 'off') {
    return {
      strategy: 'cut',
      blendSec: 0,
      curve: 'linear',
      useFilterSweep: false,
      tempoMatchRatio: 1,
      reason: 'Transitions disabled',
    };
  }

  if (mode === 'gapless' || requested < 0.5) {
    return {
      strategy: 'gapless',
      blendSec: 0,
      curve: 'linear',
      useFilterSweep: false,
      tempoMatchRatio: 1,
      reason: 'Gapless seamless handoff',
    };
  }

  // Only honor explicit album boundary preservation when caller opts in for CrossMix
  // so Crossfade mode and regular playlists do not get silently converted into abrupt cuts.
  const outAlbum = (outgoing.album || '').trim().toLowerCase();
  const inAlbum = (incoming.album || '').trim().toLowerCase();
  const sameNamedAlbum =
    Boolean(outAlbum) &&
    outAlbum === inAlbum &&
    outAlbum !== 'single' &&
    outAlbum !== 'local library' &&
    outAlbum !== 'downloads' &&
    outAlbum !== 'unknown album' &&
    outAlbum !== 'playlist';

  if (params.respectAlbumBoundaries !== false && sameNamedAlbum && mode === 'crossmix') {
    return {
      strategy: 'gapless',
      blendSec: 0,
      curve: 'linear',
      useFilterSweep: false,
      tempoMatchRatio: 1,
      reason: 'Preserving album boundary (gapless)',
    };
  }

  // Never crossfade very short intros/interludes/skits (< 60s)
  if (
    (outgoing.durationSec > 0 && outgoing.durationSec < 60) ||
    (incoming.durationSec > 0 && incoming.durationSec < 60)
  ) {
    return {
      strategy: 'gapless',
      blendSec: 0,
      curve: 'linear',
      useFilterSweep: false,
      tempoMatchRatio: 1,
      reason: 'Track too short for overlap — using gapless fallback',
    };
  }

  // Cap overlap to 15% of shortest track duration so neither track gets truncated
  const minDur = Math.min(
    outgoing.durationSec > 0 ? outgoing.durationSec : 180,
    incoming.durationSec > 0 ? incoming.durationSec : 180
  );
  const safeBlend = Number(Math.min(requested, Math.max(1.5, minDur * 0.15)).toFixed(1));

  if (mode === 'crossmix') {
    const outBpm = outgoing.bpm && outgoing.bpm > 45 && outgoing.bpm < 220 ? outgoing.bpm : null;
    const inBpm = incoming.bpm && incoming.bpm > 45 && incoming.bpm < 220 ? incoming.bpm : null;

    if (outBpm && inBpm) {
      const ratio = outBpm / inBpm;
      // Allow subtle tempo nudge only within ±6%, reject wildly clashing tempos
      if (ratio >= 0.94 && ratio <= 1.06) {
        return {
          strategy: 'automix',
          blendSec: safeBlend,
          curve: params.preferredCurve || 'filter-blend',
          useFilterSweep: true,
          tempoMatchRatio: Number(ratio.toFixed(3)),
          reason: `Beat-matched CrossMix (${Math.round(outBpm)} → ${Math.round(inBpm)} BPM)`,
        };
      }
      if (ratio < 0.85 || ratio > 1.18) {
        return {
          strategy: 'crossfade',
          blendSec: Number(Math.min(safeBlend, 3.0).toFixed(1)),
          curve: 'equal-power',
          useFilterSweep: false,
          tempoMatchRatio: 1,
          reason: 'Tempos too distant for beat-matching — smooth equal-power fade',
        };
      }
    }

    return {
      strategy: 'automix',
      blendSec: safeBlend,
      curve: params.preferredCurve || 's-curve',
      useFilterSweep: true,
      tempoMatchRatio: 1,
      reason: 'Energy-aware CrossMix blend',
    };
  }

  return {
    strategy: 'crossfade',
    blendSec: safeBlend,
    curve: params.preferredCurve || 'equal-power',
    useFilterSweep: false,
    tempoMatchRatio: 1,
    reason: mode === 'manual-crossfade' ? 'Manual crossfade' : 'Auto equal-power crossfade',
  };
}

/**
 * Evaluates equal-power or S-curve gain envelopes at progress t in [0, 1]
 * so transitions never suffer loudness dips or sudden volume spikes.
 */
export function computeTransitionGains(
  tRaw: number,
  curve: TransitionCurveKind
): { outGain: number; inGain: number } {
  const t = Math.max(0, Math.min(1, tRaw));
  if (curve === 'linear') {
    return { outGain: 1 - t, inGain: t };
  }
  if (curve === 's-curve') {
    const s = t * t * (3 - 2 * t);
    return {
      outGain: Math.cos(s * Math.PI * 0.5),
      inGain: Math.sin(s * Math.PI * 0.5),
    };
  }
  // Equal-power sinusoidal curve (also base envelope for filter-blend)
  return {
    outGain: Math.cos(t * Math.PI * 0.5),
    inGain: Math.sin(t * Math.PI * 0.5),
  };
}
