/**
 * Optional, user-triggered Lyrics Auto Sync engine.
 * Computes an energy/onset envelope from decoded audio PCM (bounded to a safe window)
 * and cross-correlates it against the lyric line onset timeline to estimate a global
 * timing offset in milliseconds, with confidence scoring and preview timestamps.
 * Never auto-overwrites saved lyrics — requires explicit user confirmation.
 */

import type { CanonicalLyricLine } from './lyricsEngine';

export interface AutoSyncProposal {
  recommendedOffsetMs: number;
  confidence: number; // 0..100
  analyzedDurationSec: number;
  matchedLines: number;
  reason: string;
  previewLines: Array<{
    text: string;
    beforeSec: number;
    afterSec: number;
  }>;
}

export interface AutoSyncOptions {
  maxOffsetMs?: number; // default +-4000ms
  stepMs?: number; // default 50ms
  frameMs?: number; // default 50ms
}

/**
 * Computes a normalized per-frame vocal/onset energy envelope from mono PCM samples.
 * Applies a simple first-order high-pass emphasis to reduce sub-bass dominance
 * and computes positive spectral-flux-like energy rises (onsets).
 */
export function computeOnsetEnvelope(
  samples: Float32Array,
  sampleRate: number,
  frameMs = 50
): Float32Array {
  const frameSize = Math.max(64, Math.round((sampleRate * frameMs) / 1000));
  const frameCount = Math.floor(samples.length / frameSize);
  if (frameCount <= 0) return new Float32Array(0);

  const energy = new Float32Array(frameCount);
  let prevSample = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * frameSize;
    let sumSq = 0;
    for (let i = 0; i < frameSize; i++) {
      const s = samples[start + i];
      // Pre-emphasis filter highlights vocals/consonants over kick drums
      const hp = s - 0.92 * prevSample;
      prevSample = s;
      sumSq += hp * hp;
    }
    energy[f] = Math.sqrt(sumSq / frameSize);
  }

  // Compute local mean + positive onset flux
  const onset = new Float32Array(frameCount);
  let maxVal = 1e-6;
  for (let f = 0; f < frameCount; f++) {
    const prev = f > 0 ? energy[f - 1] : 0;
    const flux = Math.max(0, energy[f] - prev * 0.72);
    const val = energy[f] * 0.45 + flux * 0.55;
    onset[f] = val;
    if (val > maxVal) maxVal = val;
  }

  for (let f = 0; f < frameCount; f++) {
    onset[f] /= maxVal;
  }
  return onset;
}

/**
 * Estimates the global lyric timing offset (ms) by correlating lyric line start times
 * against the audio onset envelope.
 * Positive offsetMs means lyrics should appear EARLIER (or equivalently effectiveTime = currentTime + offsetMs/1000),
 * matching Styopify's existing `effectiveTime = currentTime + offsetMs / 1000` convention in LyricsView!
 */
export function estimateLyricsOffsetFromEnvelope(
  envelope: Float32Array,
  frameMs: number,
  lines: CanonicalLyricLine[],
  currentOffsetMs = 0,
  options: AutoSyncOptions = {}
): AutoSyncProposal {
  const maxOffsetMs = options.maxOffsetMs ?? 4000;
  const stepMs = options.stepMs ?? 50;
  const syncedLines = lines.filter(
    (l) => l.timeSec !== null && !l.isInstrumental && l.text.trim().length > 1
  );

  const analyzedDurationSec = (envelope.length * frameMs) / 1000;
  if (envelope.length < 20 || syncedLines.length < 3) {
    return {
      recommendedOffsetMs: currentOffsetMs,
      confidence: 0,
      analyzedDurationSec,
      matchedLines: 0,
      reason: 'Not enough timed lyric lines or audio data to estimate sync offset.',
      previewLines: [],
    };
  }

  // Keep lines that fall inside the analyzed audio window
  const usableLines = syncedLines.filter(
    (l) => (l.timeSec as number) >= 0.5 && (l.timeSec as number) <= analyzedDurationSec - 0.5
  );
  if (usableLines.length < 3) {
    return {
      recommendedOffsetMs: currentOffsetMs,
      confidence: 0,
      analyzedDurationSec,
      matchedLines: usableLines.length,
      reason: 'Lyric timestamps fall outside the decoded audio window.',
      previewLines: [],
    };
  }

  const scores: Array<{ offsetMs: number; score: number }> = [];
  let sumScore = 0;
  let bestScore = -Infinity;
  let bestOffsetMs = currentOffsetMs;

  // In LyricsView: effectiveTime = currentTime + offsetMs / 1000
  // A lyric timestamp T aligns with audio at audioTime = T - offsetMs / 1000.
  for (let offsetMs = -maxOffsetMs; offsetMs <= maxOffsetMs; offsetMs += stepMs) {
    let acc = 0;
    let count = 0;
    for (const line of usableLines) {
      const audioTimeSec = (line.timeSec as number) - offsetMs / 1000;
      const frameIdx = Math.round((audioTimeSec * 1000) / frameMs);
      if (frameIdx < 1 || frameIdx >= envelope.length - 1) continue;
      // Score weighted window: onset right at line start + sustained vocal energy just after
      const before = envelope[Math.max(0, frameIdx - 2)];
      const at = envelope[frameIdx];
      const after1 = envelope[Math.min(envelope.length - 1, frameIdx + 1)];
      const after2 = envelope[Math.min(envelope.length - 1, frameIdx + 3)];
      const lineScore = at * 0.45 + after1 * 0.35 + after2 * 0.25 - before * 0.22;
      acc += lineScore;
      count += 1;
    }
    const avg = count > 0 ? acc / count : 0;
    // Mild prior favoring smaller adjustments when scores tie
    const prior = 1 - Math.min(0.06, Math.abs(offsetMs - currentOffsetMs) / 100_000);
    const finalScore = avg * prior;
    scores.push({ offsetMs, score: finalScore });
    sumScore += finalScore;
    if (finalScore > bestScore) {
      bestScore = finalScore;
      bestOffsetMs = offsetMs;
    }
  }

  const mean = sumScore / Math.max(1, scores.length);
  let variance = 0;
  for (const s of scores) {
    const d = s.score - mean;
    variance += d * d;
  }
  const stdDev = Math.sqrt(variance / Math.max(1, scores.length));
  const zScore = stdDev > 1e-6 ? (bestScore - mean) / stdDev : 0;

  // Map z-score (1.0..4.0) to honest 0..95 confidence percentage
  const confidence = Math.round(Math.max(0, Math.min(95, (zScore - 0.6) * 28)));

  const roundedOffset = Math.round(bestOffsetMs / 50) * 50;
  const previewLines = usableLines.slice(0, 4).map((l) => {
    const rawSec = l.timeSec as number;
    return {
      text: l.text,
      beforeSec: Math.max(0, rawSec - currentOffsetMs / 1000),
      afterSec: Math.max(0, rawSec - roundedOffset / 1000),
    };
  });

  const delta = roundedOffset - currentOffsetMs;
  const reason =
    confidence < 25
      ? 'Low confidence — vocal onsets were ambiguous. Review carefully before applying.'
      : Math.abs(delta) < 100
        ? 'Lyrics already appear closely aligned with the audio.'
        : `Detected vocal onset shift of ${delta > 0 ? '+' : ''}${delta} ms across ${usableLines.length} lines.`;

  return {
    recommendedOffsetMs: roundedOffset,
    confidence,
    analyzedDurationSec,
    matchedLines: usableLines.length,
    reason,
    previewLines,
  };
}

/**
 * Browser helper: fetches the first ~1.5 MB / ~90s of a track's audio stream,
 * decodes PCM via OfflineAudioContext / AudioContext, and runs onset alignment.
 */
export async function analyzeAudioUrlForLyricsAutoSync(
  audioUrl: string,
  lines: CanonicalLyricLine[],
  currentOffsetMs = 0
): Promise<AutoSyncProposal> {
  if (!audioUrl || audioUrl.startsWith('yt-embed://')) {
    return {
      recommendedOffsetMs: currentOffsetMs,
      confidence: 0,
      analyzedDurationSec: 0,
      matchedLines: 0,
      reason: 'Auto Sync requires a direct audio stream or local file (unavailable for YouTube embed mode).',
      previewLines: [],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(audioUrl, {
      headers: { Range: 'bytes=0-1572863' }, // bounded ~1.5 MB sample
      signal: controller.signal,
    });
    if (!res.ok && res.status !== 206) {
      throw new Error(`Audio fetch failed (${res.status})`);
    }
    const buf = await res.arrayBuffer();
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      // Mix down up to 90 seconds to mono Float32Array
      const maxSamples = Math.min(decoded.length, Math.floor(decoded.sampleRate * 90));
      const mono = new Float32Array(maxSamples);
      const chCount = Math.min(2, decoded.numberOfChannels);
      for (let c = 0; c < chCount; c++) {
        const ch = decoded.getChannelData(c);
        for (let i = 0; i < maxSamples; i++) {
          mono[i] += ch[i] / chCount;
        }
      }
      const envelope = computeOnsetEnvelope(mono, decoded.sampleRate, 50);
      return estimateLyricsOffsetFromEnvelope(envelope, 50, lines, currentOffsetMs);
    } finally {
      void ctx.close().catch(() => {});
    }
  } finally {
    clearTimeout(timer);
  }
}
