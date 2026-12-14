import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AudioWaveform,
  Cpu,
  Disc3,
  Headphones,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Speaker,
  Trash2,
} from 'lucide-react';
import {
  audioEngine,
  DEFAULT_MIXER_CONFIG,
  type AudioMeterSnapshot,
  type AudioMixerConfig,
  type MixerBusState,
  type StageSourcesConfig,
} from '../audio/audioEngine';
import {
  HEADPHONE_PROFILES,
  inspectAudioPath,
  type HeadphoneProfile,
} from '../core/audioPathInspector';
import {
  DEFAULT_AUDIO_CONFIG,
  EQ_FREQUENCIES,
  type AppSettings,
  type AudioPreset,
  type SpatialMode,
  type Track,
  type TransitionMode,
} from '../core/types';
import {
  EqResponseCanvas,
  SoundMixerVerticalMeters,
  StageRoomCanvas,
  TransitionStudio,
} from '../components/AudioLabVisuals';
import { SpectrumCanvas } from '../components/SpectrumCanvas';
import { ToggleSwitch } from '../components/ToggleSwitch';

const DEVICE_PROFILES_STORAGE_KEY = 'styopify_device_audio_profiles_v1';

interface SavedDeviceAudioProfile {
  deviceId: string;
  deviceLabel: string;
  audioConfig: AppSettings['audioConfig'];
  savedAt: string;
}

function loadDeviceProfiles(): Record<string, SavedDeviceAudioProfile> {
  try {
    const raw = localStorage.getItem(DEVICE_PROFILES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, SavedDeviceAudioProfile>) : {};
  } catch {
    return {};
  }
}

function saveDeviceProfiles(profiles: Record<string, SavedDeviceAudioProfile>) {
  try {
    localStorage.setItem(DEVICE_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // ignore quota errors
  }
}

interface AudioLabPageProps {
  currentTrack?: Track | null;
  crossfading?: boolean;
  audioConfig: AppSettings['audioConfig'];
  transitionMode: TransitionMode;
  transportFadeEnabled: boolean;
  monoAudio: boolean;
  stageEnabled: boolean;
  stageSources: StageSourcesConfig;
  activePresetId: string;
  presets: AudioPreset[];
  isPlaying: boolean;
  accentColor: string;
  performanceMode: boolean;
  preferredOutputDeviceId: string;
  onUpdateAudioConfig: (next: AppSettings['audioConfig'], activePresetId?: string) => void;
  onChangeTransitionMode: (mode: TransitionMode) => void;
  onToggleTransportFade: (enabled: boolean) => void;
  onToggleMonoAudio: (enabled: boolean) => void;
  onToggleStageEnabled: (enabled: boolean) => void;
  onChangeStageSources: (next: StageSourcesConfig) => void;
  onCreatePreset: (name: string, config: AppSettings['audioConfig']) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
  onSelectOutputDevice: (deviceId: string) => Promise<string>;
}

const FREQ_LABELS = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

const IDLE_METER: AudioMeterSnapshot = {
  rmsDb: -60,
  peakDb: -60,
  lufs: -60,
  clipping: false,
  leftLevel: 0,
  rightLevel: 0,
  busLevels: { vocals: 0, bass: 0, instruments: 0, master: 0 },
};

type AudioLabSection = 'all' | 'equalizer' | 'effects' | 'transitions' | 'mixer';

export function AudioLabPage({
  currentTrack = null,
  crossfading = false,
  audioConfig,
  transitionMode,
  transportFadeEnabled,
  monoAudio,
  stageEnabled,
  stageSources,
  activePresetId,
  presets,
  isPlaying,
  accentColor,
  performanceMode,
  preferredOutputDeviceId,
  onUpdateAudioConfig,
  onChangeTransitionMode,
  onToggleTransportFade,
  onToggleMonoAudio,
  onToggleStageEnabled,
  onChangeStageSources,
  onCreatePreset,
  onDeletePreset,
  onSelectOutputDevice,
}: AudioLabPageProps) {
  const [section, setSection] = useState<AudioLabSection>('equalizer');
  const [monitorOpen, setMonitorOpen] = useState(true);
  const [presetName, setPresetName] = useState('');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceMsg, setDeviceMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [meter, setMeter] = useState<AudioMeterSnapshot>(IDLE_METER);
  const [mixer, setMixer] = useState<AudioMixerConfig>(() => audioEngine.getMixerConfig());
  const [deviceProfiles, setDeviceProfiles] = useState<Record<string, SavedDeviceAudioProfile>>(() =>
    loadDeviceProfiles()
  );

  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((list) => {
        setDevices(list.filter((d) => d.kind === 'audiooutput'));
      })
      .catch(() => {
        setDevices([]);
      });
  }, []);

  useEffect(() => {
    if (!isPlaying || (!monitorOpen && section !== 'mixer' && section !== 'all')) {
      setMeter(IDLE_METER);
      return;
    }
    const intervalMs = performanceMode ? 500 : 120;
    const timer = setInterval(() => {
      if (document.hidden) return;
      setMeter(audioEngine.getPeakLevelDb());
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isPlaying, performanceMode, monitorOpen, section]);

  const updateMixer = (next: AudioMixerConfig) => {
    setMixer(next);
    audioEngine.applyMixerConfig(next);
  };

  const updateMixerBus = (
    bus: 'vocals' | 'bass' | 'instruments',
    patch: Partial<MixerBusState>
  ) => {
    updateMixer({
      ...mixer,
      enabled: true,
      [bus]: { ...mixer[bus], ...patch },
    });
  };

  const updateBand = (index: number, db: number) => {
    const nextGains = [...audioConfig.eqGains];
    nextGains[index] = db;
    onUpdateAudioConfig({ ...audioConfig, eqGains: nextGains }, 'custom');
  };

  const applyPreset = (preset: AudioPreset) => {
    const { id, name: _n, isBuiltin: _b, ...cfg } = preset;
    onUpdateAudioConfig(cfg, id);
    setStatusMsg(`Loaded preset "${preset.name}" into live DSP pipeline.`);
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) return;
    await onCreatePreset(presetName.trim(), audioConfig);
    setPresetName('');
    setStatusMsg('Saved custom Audio Lab preset.');
  };

  const handleReset = () => {
    onUpdateAudioConfig({ ...DEFAULT_AUDIO_CONFIG }, 'flat');
    updateMixer({ ...DEFAULT_MIXER_CONFIG });
    onToggleMonoAudio(false);
    onToggleStageEnabled(false);
    setStatusMsg('Reset DSP chain, 3D Stage, Mono downmix, and multi-bus mixer to Reference Flat.');
  };

  const activeDeviceLabel = useMemo(() => {
    if (!preferredOutputDeviceId || preferredOutputDeviceId === 'default') return 'System Default';
    const match = devices.find((d) => d.deviceId === preferredOutputDeviceId);
    return match?.label || 'Selected Audio Output';
  }, [devices, preferredOutputDeviceId]);

  const audioPath = useMemo(
    () =>
      inspectAudioPath({
        track: currentTrack,
        audioConfig,
        contextSampleRateHz: audioEngine.getContextSampleRate(),
        outputDeviceLabel: activeDeviceLabel,
        stemsActive: mixer.enabled,
        stageEnabled,
        monoAudio,
        crossfadeActive: crossfading,
        platformHint: typeof navigator !== 'undefined' ? `${navigator.platform} ${navigator.userAgent}` : 'linux',
      }),
    [currentTrack, audioConfig, activeDeviceLabel, mixer.enabled, stageEnabled, monoAudio, crossfading]
  );

  const mixGuardStats = audioEngine.getMixGuardStats();

  const applyHeadphoneProfile = (hp: HeadphoneProfile) => {
    onUpdateAudioConfig(
      {
        ...audioConfig,
        eqEnabled: true,
        eqGains: [...hp.eqGains],
        preampDb: hp.preampDb,
      },
      hp.id
    );
    setStatusMsg(
      `Applied "${hp.name}" headphone compensation (${hp.preampDb.toFixed(1)} dB anti-clipping preamp).`
    );
  };

  const handleSaveCurrentDeviceProfile = () => {
    const key = preferredOutputDeviceId || 'default';
    const next = {
      ...deviceProfiles,
      [key]: {
        deviceId: key,
        deviceLabel: activeDeviceLabel,
        audioConfig: { ...audioConfig, eqGains: [...audioConfig.eqGains] },
        savedAt: new Date().toISOString(),
      },
    };
    setDeviceProfiles(next);
    saveDeviceProfiles(next);
    setStatusMsg(`Saved DSP profile for output device "${activeDeviceLabel}".`);
  };

  const handleDeviceChange = async (deviceId: string) => {
    const msg = await onSelectOutputDevice(deviceId);
    setDeviceMsg(msg);
    const saved = deviceProfiles[deviceId || 'default'];
    if (saved) {
      onUpdateAudioConfig({ ...saved.audioConfig, eqGains: [...saved.audioConfig.eqGains] }, 'custom');
      setStatusMsg(`Auto-loaded saved DSP profile for "${saved.deviceLabel}".`);
    }
  };

  const rmsPct = Math.max(0, Math.min(100, ((meter.rmsDb + 60) / 60) * 100));
  const peakPct = Math.max(0, Math.min(100, ((meter.peakDb + 60) / 60) * 100));

  const uniquePresets = useMemo(() => {
    const seen = new Set<string>();
    const out: AudioPreset[] = [];
    for (const p of presets) {
      const k = p.name.trim().toLowerCase();
      if (!seen.has(k) || activePresetId === p.id) {
        if (!seen.has(k)) {
          seen.add(k);
          out.push(p);
        }
      }
    }
    return out;
  }, [presets, activePresetId]);

  const showSection = (target: Exclude<AudioLabSection, 'all'>) =>
    section === 'all' || section === target;

  return (
    <div className="space-y-6 pb-10 max-w-6xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Audio Lab</h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1">
            Make it sound like you. Shape the tone, space, and flow of your music.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="px-3.5 py-2 rounded-xl flex items-center gap-3">
            <span className="text-xs font-medium">Equalizer</span>
            <ToggleSwitch
              id="toggle-dsp-eq"
              size="sm"
              checked={audioConfig.eqEnabled}
              onChange={(val) => onUpdateAudioConfig({ ...audioConfig, eqEnabled: val })}
              ariaLabel="Enable DSP Equalizer"
            />
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="px-3.5 py-2 text-xs font-medium hover:bg-[var(--styopify-surface-elevated)] flex items-center gap-1.5"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <RotateCcw size={13} /> Reset sound
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-2.5 rounded-xl text-xs text-[var(--styopify-text-muted)]">
          {statusMsg}
        </div>
      )}

      {/* Status cards */}
      <div className="studio-sections" role="group" aria-label="Audio controls">
        {(
          [
            {
              id: 'equalizer',
              title: 'Equalizer',
              status: audioConfig.eqEnabled ? '10-Band Active' : 'Bypassed',
              icon: Sliders,
            },
            {
              id: 'effects',
              title: '3D Stage & FX',
              status: stageEnabled ? 'Stage Active' : monoAudio ? 'Mono Downmix' : audioConfig.spatialMode.toUpperCase(),
              icon: Headphones,
            },
            {
              id: 'transitions',
              title: 'Transitions',
              status:
                transitionMode === 'off'
                  ? 'Direct Cut'
                  : transitionMode === 'crossmix'
                    ? `CrossMix · ${audioConfig.crossfadeSec}s`
                    : `${transitionMode} · ${audioConfig.crossfadeSec}s`,
              icon: AudioWaveform,
            },
            {
              id: 'mixer',
              title: 'Sound Mixer',
              status: mixer.enabled ? '3-Bus Live' : 'Stereo Direct',
              icon: Activity,
            },
          ] as const
        ).map((card) => {
          const Icon = card.icon;
          const active = section === card.id;
          return (
            <button
              key={card.id}
              type="button"
              aria-pressed={active}
              onClick={() => setSection(card.id)}
              className="p-4 text-left bg-[var(--styopify-surface)] border transition-colors flex flex-col justify-between gap-3"
              style={{
                borderRadius: 'var(--styopify-radius)',
                borderColor: active ? accentColor : 'var(--styopify-border)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="w-9 h-9 rounded-full bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center justify-center">
                  <Icon size={16} style={{ color: active ? accentColor : 'var(--styopify-text)' }} />
                </span>
                {active && (
                  <span className="text-[10px] font-mono-tabular font-semibold" style={{ color: accentColor }}>
                    Focused
                  </span>
                )}
              </div>
              <div>
                <div className="font-display text-sm font-bold">{card.title}</div>
                <div className="text-[11px] font-mono-tabular text-[var(--styopify-text-muted)] capitalize truncate mt-0.5">
                  {card.status}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      <div className="space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--styopify-text-muted)]">
            Live Post-DSP Output Analyzer &amp; Signal Monitor
          </div>
          <button
            type="button"
            onClick={() => setMonitorOpen((v) => !v)}
            aria-expanded={monitorOpen}
            className="text-[11px] font-medium px-2.5 py-1 rounded-md border border-[var(--styopify-border)] bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
          >
            {monitorOpen ? 'Minimize Monitor' : 'Expand Monitor'}
          </button>
        </div>
        {monitorOpen && <div className="space-y-5">
      {/* Live Output Spectrum + Peak / RMS dB Meter (Always flat when paused) */}
      <section className="p-5 space-y-4" style={{ borderRadius: 'var(--styopify-radius)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold">Live output</span>
          <span className="font-mono-tabular text-[var(--styopify-text-muted)]">
            {isPlaying
              ? `RMS ${meter.rmsDb.toFixed(1)} dB · Peak ${meter.peakDb.toFixed(1)} dB · ${meter.lufs.toFixed(1)} LUFS${
                  meter.clipping ? ' · CLIP' : ''
                }`
              : 'Idle — Spectrum stays flat until real audio plays'}
          </span>
        </div>

        <div className="p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-xl">
          <SpectrumCanvas
            isPlaying={isPlaying}
            accentColor={accentColor}
            bars={48}
            height={72}
            disabled={performanceMode}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-mono-tabular text-[var(--styopify-text-muted)]">
              <span>RMS Level</span>
              <span>{meter.rmsDb.toFixed(1)} dB</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-100"
                style={{ width: `${rmsPct}%`, backgroundColor: accentColor }}
              />
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-mono-tabular text-[var(--styopify-text-muted)]">
              <span>Peak Headroom</span>
              <span className={meter.clipping ? 'text-red-400 font-semibold' : ''}>
                {meter.peakDb.toFixed(1)} dB
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-100"
                style={{
                  width: `${peakPct}%`,
                  backgroundColor: meter.clipping ? '#ef4444' : accentColor,
                }}
              />
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-mono-tabular text-[var(--styopify-text-muted)]">
              <span>Loudness (EBU R128 approx)</span>
              <span>{meter.lufs.toFixed(1)} LUFS</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-100"
                style={{
                  width: `${Math.max(0, Math.min(100, ((meter.lufs + 60) / 60) * 100))}%`,
                  backgroundColor: '#10b981',
                }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* HONEST AUDIO PATH INSPECTOR + MIXGUARD DIAGNOSTICS */}
      <section
        aria-label="Audio Path Inspector"
        className="p-5 space-y-4"
        style={{ borderRadius: 'var(--styopify-radius)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold flex items-center gap-2">
              <Cpu size={14} style={{ color: accentColor }} />
              Audio Path Inspector
            </h2>
            <p className="text-[11px] text-[var(--styopify-text-muted)] mt-0.5">
              Live signal path readout — transparent sample-rate, DSP, and OS shared-mixer reporting.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 text-[11px] font-mono-tabular bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-lg text-[var(--styopify-text-muted)] flex items-center gap-1.5">
              <ShieldCheck size={12} className="text-emerald-400" />
              MixGuard: {mixGuardStats.repairsApplied === 0 ? 'Healthy' : `${mixGuardStats.repairsApplied} auto-repaired`}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {audioPath.stages.map((stage, idx) => (
            <div
              key={stage.label}
              className="p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-1"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-[var(--styopify-text-muted)]">
                  {idx + 1}. {stage.label}
                </span>
                <span
                  className={`w-2 h-2 rounded-full ${
                    stage.active ? 'bg-emerald-400' : 'bg-white/20'
                  }`}
                />
              </div>
              <div className="text-xs font-medium leading-snug">{stage.detail}</div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 text-[11px]">
          <div className="p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-lg space-y-0.5">
            <div className="text-[10px] uppercase tracking-wider text-[var(--styopify-text-muted)]">
              Sample Rate &amp; Resampling
            </div>
            <div className="font-mono-tabular font-medium">{audioPath.resamplingSummary}</div>
          </div>
          <div className="p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-lg space-y-0.5">
            <div className="text-[10px] uppercase tracking-wider text-[var(--styopify-text-muted)]">
              Output Pipeline
            </div>
            <div className="font-medium">{audioPath.outputPipelineLabel}</div>
          </div>
          <div className="p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] rounded-lg space-y-0.5">
            <div className="text-[10px] uppercase tracking-wider text-[var(--styopify-text-muted)]">
              Bit-Perfect Status
            </div>
            <div className="text-[var(--styopify-text-muted)] leading-snug">{audioPath.bitPerfectReason}</div>
          </div>
        </div>
      </section>

        </div>}
      </div>

      {/* SECTION 1: INTERACTIVE 10-BAND EQ CURVE + PRESETS */}
      {showSection('equalizer') && (
        <section className="p-5 space-y-5" style={{ borderRadius: 'var(--styopify-radius)' }}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-bold">Equalizer</h2>
              <p className="text-[11px] text-[var(--styopify-text-muted)]">
                Fine-tune ten frequency bands, or start with a preset.
              </p>
            </div>
            <form onSubmit={handleSavePreset} className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Save preset name..."
                aria-label="Custom preset name"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                className="px-3 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-white/15 w-44"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              />
              <button
                type="submit"
                disabled={!presetName.trim()}
                className="px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
                style={{
                  borderRadius: 'var(--styopify-radius-sm)',
                  backgroundColor: accentColor,
                  color: 'var(--styopify-accent-ink)',
                }}
              >
                <Save size={13} /> Save Preset
              </button>
            </form>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {uniquePresets.map((preset) => {
              const active = activePresetId === preset.id;
              return (
                <div
                  key={preset.id}
                  className="flex items-center bg-[var(--styopify-surface-elevated)] border overflow-hidden"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    borderColor: active ? accentColor : 'var(--styopify-border)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="px-3 py-1.5 text-xs font-medium whitespace-nowrap"
                    style={active ? { color: accentColor } : undefined}
                  >
                    {preset.name}
                  </button>
                  {!preset.isBuiltin && (
                    <button
                      type="button"
                      onClick={() => void onDeletePreset(preset.id)}
                      aria-label={`Delete preset ${preset.name}`}
                      className="px-2 py-1.5 text-[var(--styopify-text-muted)] hover:text-red-400 border-l border-[var(--styopify-border)]"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <EqResponseCanvas
            eqGains={audioConfig.eqGains}
            eqEnabled={audioConfig.eqEnabled}
            accentColor={accentColor}
            onChangeBand={updateBand}
          />

          <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 pt-1">
            {EQ_FREQUENCIES.map((freq, idx) => {
              const val = audioConfig.eqGains[idx] ?? 0;
              return (
                <div key={freq} className="flex flex-col items-center gap-2">
                  <span className="font-mono-tabular text-[11px] text-[var(--styopify-text-muted)]">
                    {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}
                  </span>
                  <div className="h-28 flex items-center justify-center">
                    <input
                      type="range"
                      aria-label={`Equalizer ${FREQ_LABELS[idx]} Hz band`}
                      min={-12}
                      max={12}
                      step={0.5}
                      value={val}
                      disabled={!audioConfig.eqEnabled}
                      onChange={(e) => updateBand(idx, Number(e.target.value))}
                      className="styopify-slider w-24 -rotate-90"
                    />
                  </div>
                  <span className="font-mono-tabular text-[11px] font-medium">{FREQ_LABELS[idx]}</span>
                </div>
              );
            })}
          </div>

          {/* Headphone Compensation Profiles + Per-Device Profile Persistence */}
          <div className="pt-4 border-t border-[var(--styopify-border)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold flex items-center gap-1.5">
                  <Headphones size={13} style={{ color: accentColor }} />
                  Headphone Compensation Profiles &amp; Per-Device Memory
                </h3>
                <p className="text-[11px] text-[var(--styopify-text-muted)]">
                  One-click target curves with anti-clipping preamp headroom. Save your tuning per output device.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveCurrentDeviceProfile}
                className="px-3 py-1.5 text-[11px] font-medium bg-[var(--styopify-surface-elevated)] border border-white/15 hover:bg-white/10 flex items-center gap-1.5"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <Save size={12} />
                Save for {activeDeviceLabel}
                {deviceProfiles[preferredOutputDeviceId || 'default'] ? ' (Saved)' : ''}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {HEADPHONE_PROFILES.map((hp) => {
                const isSelected = activePresetId === hp.id;
                return (
                  <button
                    key={hp.id}
                    type="button"
                    onClick={() => applyHeadphoneProfile(hp)}
                    className="p-3 text-left bg-[var(--styopify-surface-elevated)] border transition-colors hover:bg-white/5 space-y-1"
                    style={{
                      borderRadius: 'var(--styopify-radius-sm)',
                      borderColor: isSelected ? accentColor : 'rgba(255,255,255,0.1)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">{hp.name}</span>
                      <span className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)] shrink-0">
                        {hp.preampDb.toFixed(1)} dB
                      </span>
                    </div>
                    <p className="text-[10px] text-[var(--styopify-text-muted)] line-clamp-2 leading-relaxed">
                      {hp.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* SECTION 2: 3D STAGE ROOM + MONO AUDIO + HONEST SURROUND CAPABILITY */}
      {showSection('effects') && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="p-5 space-y-4" style={{ borderRadius: 'var(--styopify-radius)' }}>
            <StageRoomCanvas
              enabled={stageEnabled}
              sources={stageSources}
              accentColor={accentColor}
              onToggleEnabled={onToggleStageEnabled}
              onChangeSources={onChangeStageSources}
            />
          </section>

          <div className="space-y-4">
            {/* Mono Audio Downmix Card (Matching Screenshot #1) */}
            <section className="p-4 flex items-center justify-between gap-3" style={{ borderRadius: 'var(--styopify-radius)' }}>
              <div className="flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-white/90 text-black flex items-center justify-center shrink-0">
                  <Disc3 size={15} />
                </span>
                <div>
                  <div className="text-sm font-semibold">Mono audio</div>
                  <div className="text-[11px] text-[var(--styopify-text-muted)]">
                    Sums left and right channels into a single mono output via Web Audio channel mixing.
                  </div>
                </div>
              </div>
              <ToggleSwitch
                id="mono-audio-toggle"
                size="sm"
                checked={monoAudio}
                onChange={onToggleMonoAudio}
                ariaLabel="Enable Mono Audio"
              />
            </section>

            {/* Stereo/Orbit Panning, Reverb, Bass Shelf, Preamp, Speed */}
            <section className="p-5 space-y-4" style={{ borderRadius: 'var(--styopify-radius)' }}>
              <h3 className="font-display text-sm font-bold">Spatial Pan, Acoustics &amp; Speed</h3>
              <div className="grid grid-cols-3 gap-2">
                {(['off', '3d', '8d'] as SpatialMode[]).map((mode) => {
                  const active = audioConfig.spatialMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onUpdateAudioConfig({ ...audioConfig, spatialMode: mode }, 'custom')}
                      className="py-1.5 text-xs font-semibold border transition-colors"
                      style={{
                        borderRadius: 'var(--styopify-radius-sm)',
                        borderColor: active ? accentColor : 'var(--styopify-border)',
                        backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                        color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                      }}
                    >
                      {mode === 'off' ? 'Center Off' : mode === '3d' ? 'Stereo Pan' : 'Orbit 8D'}
                    </button>
                  );
                })}
              </div>

              {audioConfig.spatialMode === '3d' && (
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="spatial-azimuth">Stereo Pan Balance</label>
                    <span className="font-mono-tabular">{Math.round(audioConfig.spatialAzimuth * 100)}%</span>
                  </div>
                  <input
                    id="spatial-azimuth"
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    value={audioConfig.spatialAzimuth}
                    onChange={(e) =>
                      onUpdateAudioConfig({ ...audioConfig, spatialAzimuth: Number(e.target.value) }, 'custom')
                    }
                    className="styopify-slider w-full"
                  />
                </div>
              )}

              {audioConfig.spatialMode === '8d' && (
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="spatial-speed">Orbit Auto-Pan Speed</label>
                    <span className="font-mono-tabular">{audioConfig.spatialSpeed.toFixed(2)} Hz</span>
                  </div>
                  <input
                    id="spatial-speed"
                    type="range"
                    min={0.05}
                    max={0.5}
                    step={0.01}
                    value={audioConfig.spatialSpeed}
                    onChange={(e) =>
                      onUpdateAudioConfig({ ...audioConfig, spatialSpeed: Number(e.target.value) }, 'custom')
                    }
                    className="styopify-slider w-full"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="reverb-mix">Hall Reverb</label>
                    <span className="font-mono-tabular">{Math.round(audioConfig.reverbMix * 100)}%</span>
                  </div>
                  <input
                    id="reverb-mix"
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={audioConfig.reverbMix}
                    onChange={(e) =>
                      onUpdateAudioConfig({ ...audioConfig, reverbMix: Number(e.target.value) }, 'custom')
                    }
                    className="styopify-slider w-full"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="bass-boost">Bass Shelf (90 Hz)</label>
                    <span className="font-mono-tabular">+{audioConfig.bassBoost.toFixed(1)} dB</span>
                  </div>
                  <input
                    id="bass-boost"
                    type="range"
                    min={0}
                    max={12}
                    step={0.5}
                    value={audioConfig.bassBoost}
                    onChange={(e) =>
                      onUpdateAudioConfig({ ...audioConfig, bassBoost: Number(e.target.value) }, 'custom')
                    }
                    className="styopify-slider w-full"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="preamp-db">Preamp Gain</label>
                    <span className="font-mono-tabular">
                      {audioConfig.preampDb > 0 ? `+${audioConfig.preampDb.toFixed(1)}` : audioConfig.preampDb.toFixed(1)} dB
                    </span>
                  </div>
                  <input
                    id="preamp-db"
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={audioConfig.preampDb}
                    onChange={(e) =>
                      onUpdateAudioConfig({ ...audioConfig, preampDb: Number(e.target.value) }, 'custom')
                    }
                    className="styopify-slider w-full"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="playback-speed">Playback Speed</label>
                    <span className="font-mono-tabular">{audioConfig.playbackSpeed.toFixed(2)}x</span>
                  </div>
                  <input
                    id="playback-speed"
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={audioConfig.playbackSpeed}
                    onChange={(e) =>
                      onUpdateAudioConfig({ ...audioConfig, playbackSpeed: Number(e.target.value) }, 'custom')
                    }
                    className="styopify-slider w-full"
                  />
                </div>
              </div>
            </section>

            {/* Honest Surround / Spatial Hardware Capability Readout (Matching Screenshot #1) */}
            <section className="p-4 space-y-2.5" style={{ borderRadius: 'var(--styopify-radius)' }}>
              <div className="text-sm font-semibold">Spatial &amp; Surround Hardware Status</div>
              <p className="text-[11px] text-[var(--styopify-text-muted)] leading-relaxed">
                Desktop Chromium/Electron outputs stereo Web Audio DSP (3D Stage Room, Stereo/Orbit Pan, Reverb, Mono Downmix). Proprietary Dolby Atmos bitstream passthrough is not decoded natively inside the browser engine.
              </p>
              <div className="grid grid-cols-2 gap-3 pt-1 text-[11px] font-mono-tabular">
                <div>
                  <div className="text-[10px] uppercase text-[var(--styopify-text-muted)]">Desktop 3D DSP</div>
                  <div className="font-semibold text-emerald-400">Available</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[var(--styopify-text-muted)]">Dolby Atmos Decoder</div>
                  <div className="font-semibold text-[var(--styopify-text-muted)]">Not available on Web Audio</div>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* SECTION 3: TRANSITIONS STUDIO */}
      {showSection('transitions') && (
        <section className="space-y-3">
          <div>
            <h2 className="font-display text-sm font-bold">Music Transitions Studio</h2>
            <p className="text-[11px] text-[var(--styopify-text-muted)]">
              Choose how tracks blend across the dual-deck engine, plus smooth anti-pop transport fading.
            </p>
          </div>
          <TransitionStudio
            transitionMode={transitionMode}
            crossfadeSec={audioConfig.crossfadeSec}
            transportFadeEnabled={transportFadeEnabled}
            accentColor={accentColor}
            onChangeTransitionMode={onChangeTransitionMode}
            onChangeCrossfadeSec={(sec) =>
              onUpdateAudioConfig({ ...audioConfig, crossfadeSec: sec }, 'custom')
            }
            onToggleTransportFade={onToggleTransportFade}
          />
        </section>
      )}

      {/* SECTION 4: SOUND MIXER (TWIN VERTICAL STEREO METERS + 4-BUS CROSSOVER + OUTPUT DEVICE) */}
      {showSection('mixer') && (
        <section className="p-5 space-y-4" style={{ borderRadius: 'var(--styopify-radius)' }}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-bold flex items-center gap-2">
                <Sliders size={14} style={{ color: accentColor }} />
                Sound Mixer (3-Band Live Crossover + Stereo Output Tubes)
              </h2>
              <p className="text-[11px] text-[var(--styopify-text-muted)] mt-0.5">
                Real-time Bass, Vocals, Instruments, and Master buses with Gain, Stereo Pan, Mute, Solo, and live channel meters.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <ToggleSwitch
                id="toggle-multibus-mixer"
                size="sm"
                checked={mixer.enabled}
                onChange={(enabled) => updateMixer({ ...mixer, enabled })}
                label={mixer.enabled ? 'Mixer Active' : 'Bypass'}
              />
              <button
                type="button"
                onClick={() => updateMixer({ ...DEFAULT_MIXER_CONFIG, enabled: mixer.enabled })}
                className="px-2.5 py-1 text-[11px] bg-[var(--styopify-surface-elevated)] border border-white/15"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                Reset Buses
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <SoundMixerVerticalMeters
              leftLevel={meter.leftLevel}
              rightLevel={meter.rightLevel}
              isPlaying={isPlaying}
              accentColor={accentColor}
            />

            {(
              [
                { key: 'bass', label: 'Bass Bus', range: '≤ 220 Hz', level: meter.busLevels.bass },
                { key: 'vocals', label: 'Vocals Bus', range: '250 Hz – 3.8 kHz', level: meter.busLevels.vocals },
                { key: 'instruments', label: 'Instruments', range: '≥ 3.2 kHz', level: meter.busLevels.instruments },
              ] as const
            ).map((ch) => {
              const bus = mixer[ch.key];
              return (
                <div
                  key={ch.key}
                  className="p-3.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-3"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold">{ch.label}</div>
                      <div className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                        {ch.range}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => updateMixerBus(ch.key, { muted: !bus.muted })}
                        className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${
                          bus.muted
                            ? 'bg-red-500/20 border-red-400 text-red-300'
                            : 'bg-[var(--styopify-surface)] border-[var(--styopify-border)] text-[var(--styopify-text-muted)]'
                        }`}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        onClick={() => updateMixerBus(ch.key, { solo: !bus.solo })}
                        className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${
                          bus.solo
                            ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                            : 'bg-[var(--styopify-surface)] border-[var(--styopify-border)] text-[var(--styopify-text-muted)]'
                        }`}
                      >
                        S
                      </button>
                    </div>
                  </div>

                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-100"
                      style={{
                        width: `${Math.round(Math.min(1, ch.level) * 100)}%`,
                        backgroundColor: bus.muted ? '#71717a' : accentColor,
                      }}
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                      <span>Gain</span>
                      <span>{Math.round(bus.gain * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      aria-label={`${ch.label} gain`}
                      min={0}
                      max={1.6}
                      step={0.05}
                      value={bus.gain}
                      onChange={(e) => updateMixerBus(ch.key, { gain: Number(e.target.value) })}
                      className="styopify-slider w-full"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                      <span>Pan</span>
                      <span>
                        {bus.pan === 0
                          ? 'Center'
                          : bus.pan < 0
                            ? `L ${Math.round(Math.abs(bus.pan) * 100)}%`
                            : `R ${Math.round(bus.pan * 100)}%`}
                      </span>
                    </div>
                    <input
                      type="range"
                      aria-label={`${ch.label} stereo pan`}
                      min={-1}
                      max={1}
                      step={0.05}
                      value={bus.pan}
                      onChange={(e) => updateMixerBus(ch.key, { pan: Number(e.target.value) })}
                      className="styopify-slider w-full"
                    />
                  </div>
                </div>
              );
            })}

            {/* Master Bus + Output Device */}
            <div
              className="p-3.5 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] space-y-3"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <div>
                <div className="text-xs font-semibold">Master Bus</div>
                <div className="text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                  Limiter + Output
                </div>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-100"
                  style={{
                    width: `${Math.round(Math.min(1, meter.busLevels.master) * 100)}%`,
                    backgroundColor: meter.clipping ? '#ef4444' : '#10b981',
                  }}
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] font-mono-tabular text-[var(--styopify-text-muted)]">
                  <span>Trim</span>
                  <span>{Math.round(mixer.masterGain * 100)}%</span>
                </div>
                <input
                  type="range"
                  aria-label="Master bus trim"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={mixer.masterGain}
                  onChange={(e) =>
                    updateMixer({ ...mixer, enabled: true, masterGain: Number(e.target.value) })
                  }
                  className="styopify-slider w-full"
                />
              </div>
              <div className="space-y-1 pt-1 border-t border-[var(--styopify-border)]">
                <label htmlFor="output-device-select" className="text-[10px] text-[var(--styopify-text-muted)] flex items-center gap-1">
                  <Speaker size={11} style={{ color: accentColor }} /> Output Device
                </label>
                <select
                  id="output-device-select"
                  value={preferredOutputDeviceId}
                  onChange={(e) => void handleDeviceChange(e.target.value)}
                  className="w-full px-2 py-1 text-[11px] bg-[var(--styopify-surface)] border border-white/15 rounded"
                >
                  <option value="default">System Default</option>
                  {devices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Audio Output ${idx + 1}`}
                    </option>
                  ))}
                </select>
                {deviceMsg && <p className="text-[10px] text-[var(--styopify-text-muted)]">{deviceMsg}</p>}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
