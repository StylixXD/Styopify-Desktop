import type { AppSettings, Track } from './types';

export interface HeadphoneProfile {
  id: string;
  name: string;
  category: 'Studio Reference' | 'Over-Ear' | 'In-Ear (IEM)' | 'Consumer';
  description: string;
  eqGains: number[]; // 10-band: 32, 64, 125, 250, 500, 1k, 2k, 4k, 8k, 16k Hz
  preampDb: number;
}

/**
 * Curated 10-band headphone compensation presets designed for musical neutrality
 * without clipping (negative preamp applied whenever positive boosts exceed +2 dB).
 */
export const HEADPHONE_PROFILES: HeadphoneProfile[] = [
  {
    id: 'hp-flat-reference',
    name: 'Flat Studio Reference',
    category: 'Studio Reference',
    description: 'Uncolored 0 dB response for calibrated studio monitors and reference headphones.',
    eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    preampDb: 0,
  },
  {
    id: 'hp-harman-over-ear',
    name: 'Harman Over-Ear Target',
    category: 'Over-Ear',
    description: 'Gentle sub-bass lift with clean upper-mid presence and smooth treble extension.',
    eqGains: [3.0, 2.5, 1.0, -0.5, 0, 0.5, 1.5, 2.0, 0.5, -0.5],
    preampDb: -3.0,
  },
  {
    id: 'hp-sennheiser-hd600',
    name: 'Open-Back Reference (HD 600 / 650)',
    category: 'Studio Reference',
    description: 'Restores sub-bass roll-off on open-back dynamics while keeping vocal mids natural.',
    eqGains: [4.5, 3.0, 1.0, -0.5, 0, 0, -0.5, 0.5, 1.0, 1.5],
    preampDb: -4.5,
  },
  {
    id: 'hp-anc-consumer',
    name: 'ANC Over-Ear De-Boom (XM4 / XM5 / QC)',
    category: 'Consumer',
    description: 'Tames bloated mid-bass warmth and restores vocal clarity and air on ANC headphones.',
    eqGains: [-1.0, -2.5, -3.5, -2.0, 0.5, 1.5, 2.5, 2.0, 1.5, 1.0],
    preampDb: -2.5,
  },
  {
    id: 'hp-iem-neutral',
    name: 'Balanced IEM Target',
    category: 'In-Ear (IEM)',
    description: 'Controlled sub-bass authority with pinna-gain smoothing around 2–4 kHz.',
    eqGains: [2.0, 1.5, 0.5, -0.5, 0, 0.5, -1.0, -1.5, 0.5, 1.0],
    preampDb: -2.0,
  },
  {
    id: 'hp-tws-clarity',
    name: 'True Wireless Clarity (AirPods / Buds)',
    category: 'Consumer',
    description: 'Tightens low-end punch and opens upper-treble sparkle for compact earbuds.',
    eqGains: [1.5, 1.0, -0.5, -0.5, 0.5, 1.0, 1.5, 1.5, 2.0, 1.5],
    preampDb: -2.0,
  },
];

export interface AudioPathStage {
  label: string;
  active: boolean;
  detail: string;
}

export interface AudioPathInspection {
  sourceProvider: string;
  codecLabel: string;
  sourceBitrateLabel: string;
  sourceSampleRateHz: number | null;
  outputSampleRateHz: number;
  resampling: boolean;
  resamplingSummary: string;
  outputDeviceLabel: string;
  outputPipelineLabel: string;
  bitPerfectActive: boolean;
  bitPerfectReason: string;
  activeEffects: string[];
  stages: AudioPathStage[];
}

/**
 * Produces an honest, transparent inspection of the live Styopify audio path.
 * Never claims bit-perfect or WASAPI exclusive output when audio flows through
 * Chromium / Electron's shared OS WebAudio mixer.
 */
export function inspectAudioPath(params: {
  track: Track | null;
  audioConfig: AppSettings['audioConfig'];
  contextSampleRateHz: number;
  outputDeviceLabel: string;
  stemsActive: boolean;
  stageEnabled?: boolean;
  monoAudio: boolean;
  crossfadeActive: boolean;
  platformHint?: string;
}): AudioPathInspection {
  const { track, audioConfig, contextSampleRateHz } = params;
  const outputHz = contextSampleRateHz > 0 ? Math.round(contextSampleRateHz) : 48000;
  const sourceHz = track?.sampleRate && track.sampleRate > 0 ? Math.round(track.sampleRate) : null;

  const resampling = sourceHz !== null && sourceHz !== outputHz;
  const resamplingSummary =
    sourceHz === null
      ? `Output running at ${(outputHz / 1000).toFixed(1)} kHz (source sample rate unknown)`
      : resampling
        ? `Resampled: ${(sourceHz / 1000).toFixed(1)} kHz → ${(outputHz / 1000).toFixed(1)} kHz (OS/WebAudio mixer)`
        : `Rate matched: ${(outputHz / 1000).toFixed(1)} kHz (no sample-rate conversion)`;

  const eqHasNonZeroBand = audioConfig.eqEnabled && audioConfig.eqGains.some((g) => Math.abs(g) > 0.05);
  const bassShelfActive = (audioConfig.bassBoost || 0) > 0.05;
  const reverbActive = (audioConfig.reverbMix || 0) > 0.005;
  const spatialActive = audioConfig.spatialMode !== 'off';
  const speedNotUnity = Math.abs((audioConfig.playbackSpeed || 1) - 1) > 0.005;
  const preampActive = Math.abs(audioConfig.preampDb || 0) > 0.05;

  const activeEffects: string[] = [];
  if (eqHasNonZeroBand) activeEffects.push('10-Band EQ');
  if (bassShelfActive) activeEffects.push(`Bass Shelf (+${audioConfig.bassBoost.toFixed(1)} dB)`);
  if (preampActive) activeEffects.push(`Preamp (${audioConfig.preampDb > 0 ? '+' : ''}${audioConfig.preampDb.toFixed(1)} dB)`);
  if (reverbActive) activeEffects.push(`Hall Reverb (${Math.round(audioConfig.reverbMix * 100)}%)`);
  if (params.stageEnabled) activeEffects.push('3D Stage Room');
  if (spatialActive) activeEffects.push(audioConfig.spatialMode === '8d' ? 'Orbit 8D Pan' : 'Stereo Pan');
  if (params.stemsActive) activeEffects.push('3-Band Sound Mixer');
  if (params.monoAudio) activeEffects.push('Mono Downmix');
  if (speedNotUnity) activeEffects.push(`Speed (${audioConfig.playbackSpeed.toFixed(2)}×)`);
  if (params.crossfadeActive) activeEffects.push('Dual-Deck Crossfade');

  // Honest bit-perfect assessment (Chromium WebAudio runs in float32 shared OS mixer)
  let bitPerfectReason =
    'Shared OS audio mixer (WebAudio 32-bit float) — exclusive/bit-perfect bypass is not available in Chromium/Electron WebAudio.';
  if (eqHasNonZeroBand || bassShelfActive) {
    bitPerfectReason = 'Shared WebAudio mixer + EQ/tone processing active.';
  } else if (reverbActive || params.stemsActive || params.stageEnabled) {
    bitPerfectReason = 'Shared WebAudio mixer + DSP spatial/mixer processing active.';
  } else if (resampling) {
    bitPerfectReason = `Shared WebAudio mixer — resampling ${(sourceHz! / 1000).toFixed(1)} kHz to ${(outputHz / 1000).toFixed(1)} kHz.`;
  }

  const sourceProvider = !track
    ? 'No active track'
    : track.sourceType === 'local'
      ? 'Local File System'
      : track.providerId || 'Online Stream';

  const codecLabel = track?.format ? track.format.toUpperCase() : '—';
  const sourceBitrateLabel =
    track?.bitrate && track.bitrate > 0
      ? `${Math.round(track.bitrate / 1000)} kbps`
      : track?.format?.toLowerCase().includes('kbps')
        ? track.format
        : 'Unknown';

  const platform = (params.platformHint || '').toLowerCase();
  const outputPipelineLabel = platform.includes('win')
    ? 'Windows Shared Audio (Chromium WASAPI Shared)'
    : platform.includes('mac')
      ? 'macOS CoreAudio Shared (WebAudio)'
      : 'Linux PipeWire / PulseAudio Shared (WebAudio)';

  const stages: AudioPathStage[] = [
    {
      label: 'Source Decode',
      active: Boolean(track),
      detail: track
        ? `${sourceProvider} · ${codecLabel}${sourceBitrateLabel !== 'Unknown' ? ` · ${sourceBitrateLabel}` : ''}`
        : 'Idle',
    },
    {
      label: 'EQ & Tone',
      active: eqHasNonZeroBand || bassShelfActive || preampActive,
      detail:
        eqHasNonZeroBand || bassShelfActive || preampActive
          ? `10-Band EQ${bassShelfActive ? ` + Bass +${audioConfig.bassBoost.toFixed(1)} dB` : ''} (Preamp ${audioConfig.preampDb >= 0 ? '+' : ''}${audioConfig.preampDb.toFixed(1)} dB)`
          : 'Bypassed (Direct)',
    },
    {
      label: 'Space & Mixer',
      active: reverbActive || params.stemsActive || Boolean(params.stageEnabled) || spatialActive || params.monoAudio,
      detail:
        [
          reverbActive ? 'Hall Reverb' : '',
          params.stageEnabled ? '3D Stage' : '',
          params.stemsActive ? '3-Band Mixer' : '',
          spatialActive ? (audioConfig.spatialMode === '8d' ? 'Orbit 8D' : 'Stereo Pan') : '',
          params.monoAudio ? 'Mono Downmix' : '',
        ]
          .filter(Boolean)
          .join(' + ') || 'Bypassed (Zero-overhead direct route)',
    },
    {
      label: 'OS Audio Output',
      active: true,
      detail: `${params.outputDeviceLabel || 'System Default'} · ${(outputHz / 1000).toFixed(1)} kHz float32`,
    },
  ];

  return {
    sourceProvider,
    codecLabel,
    sourceBitrateLabel,
    sourceSampleRateHz: sourceHz,
    outputSampleRateHz: outputHz,
    resampling,
    resamplingSummary,
    outputDeviceLabel: params.outputDeviceLabel || 'System Default',
    outputPipelineLabel,
    bitPerfectActive: false,
    bitPerfectReason,
    activeEffects,
    stages,
  };
}
