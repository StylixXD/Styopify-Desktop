import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  CheckCircle2,
  Disc3,
  ExternalLink,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Trash2,
  Unplug,
} from 'lucide-react';
import { api } from '../api/client';
import { formatDuration } from '../core/queueLogic';
import { isValidDiscordApplicationId } from '../core/discordAppConfig';
import {
  BUILTIN_DISCORD_PRESETS,
  DISCORD_BUTTON_PRESETS,
  DISCORD_TEMPLATE_VARIABLES,
  isPublicHttpUrl,
  isValidDiscordAssetKey,
  renderDiscordActivityConfig,
} from '../core/discordPresets';
import {
  DEFAULT_DISCORD_CONFIG,
  type DiscordActivityType,
  type DiscordPresenceConfig,
  type DiscordPresencePreset,
  type RichPresenceState,
  type Track,
} from '../core/types';
import { ToggleSwitch } from './ToggleSwitch';

interface DiscordPresenceStudioProps {
  enabled: boolean;
  config: DiscordPresenceConfig;
  customPresets?: DiscordPresencePreset[];
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  accentColor: string;
  onToggleEnabled: (enabled: boolean) => Promise<void>;
  onUpdateConfig: (next: DiscordPresenceConfig) => Promise<void>;
  onSaveCustomPresets?: (next: DiscordPresencePreset[]) => Promise<void>;
}

const ACTIVITY_TYPE_LABELS: Record<DiscordActivityType, string> = {
  listening: 'Listening to',
  playing: 'Playing',
  watching: 'Watching',
  competing: 'Competing in',
};

export function DiscordPresenceStudio({
  enabled,
  config,
  customPresets = [],
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  accentColor,
  onToggleEnabled,
  onUpdateConfig,
  onSaveCustomPresets,
}: DiscordPresenceStudioProps) {
  const merged = useMemo<DiscordPresenceConfig>(
    () => ({ ...DEFAULT_DISCORD_CONFIG, ...config }),
    [config]
  );
  const [presenceState, setPresenceState] = useState<RichPresenceState | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [focusedField, setFocusedField] = useState<'detailsTemplate' | 'stateTemplate' | 'largeImageText' | 'smallImageText'>('detailsTemplate');
  const [newPresetName, setNewPresetName] = useState('');

  const refreshStatus = async (probe = false) => {
    try {
      const state = await api.getPresenceState(probe);
      setPresenceState(state);
      if (probe && state.ipcConnected) {
        setStatusMsg('Connected to Discord desktop client.');
      }
    } catch {
      setStatusMsg('Could not check Discord connection.');
    }
  };

  useEffect(() => {
    void refreshStatus(true);
  }, [enabled]);

  const update = (patch: Partial<DiscordPresenceConfig>) => {
    void onUpdateConfig({ ...merged, ...patch });
  };

  const handleDisconnect = async () => {
    setBusy(true);
    try {
      const res = await api.disconnectPresence();
      setPresenceState(res);
      await onToggleEnabled(false);
      setStatusMsg('Disconnected from Discord.');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    void onUpdateConfig({ ...DEFAULT_DISCORD_CONFIG });
    setStatusMsg('Restored default Music Rich layout.');
  };

  const handleApplyPreset = (preset: DiscordPresencePreset) => {
    const nextConfig: DiscordPresenceConfig = {
      ...DEFAULT_DISCORD_CONFIG,
      ...preset.config,
      clientId: merged.clientId,
      updateIntervalSec: merged.updateIntervalSec,
      activePresetId: preset.id,
    };
    void onUpdateConfig(nextConfig);
    setStatusMsg(`Applied "${preset.name}" preset.`);
  };

  const handleSaveCustomPreset = () => {
    const cleanName = newPresetName.trim();
    if (!cleanName || !onSaveCustomPresets) return;
    const id = `custom-${Date.now()}`;
    const preset: DiscordPresencePreset = {
      id,
      name: cleanName.slice(0, 32),
      isBuiltin: false,
      config: { ...merged, activePresetId: id },
    };
    void onSaveCustomPresets([...customPresets, preset]);
    update({ activePresetId: id });
    setNewPresetName('');
    setStatusMsg(`Saved preset "${preset.name}".`);
  };

  const handleDeleteCustomPreset = (id: string) => {
    if (!onSaveCustomPresets) return;
    void onSaveCustomPresets(customPresets.filter((p) => p.id !== id));
    if (merged.activePresetId === id) {
      update({ activePresetId: 'music-rich' });
    }
  };

  const insertVariable = (token: string) => {
    const current = String(merged[focusedField] || '');
    const spacer = current && !current.endsWith(' ') ? ' ' : '';
    update({ [focusedField]: `${current}${spacer}${token}`, activePresetId: 'custom' });
  };

  const effectiveDur = duration > 0 ? duration : currentTrack?.durationSec || 220;
  const effectivePos = currentTrack ? Math.min(effectiveDur, Math.max(0, currentTime)) : 74;
  const progressPct = effectiveDur > 0 ? Math.min(100, Math.max(0, (effectivePos / effectiveDur) * 100)) : 35;

  const renderedPreview = useMemo(
    () =>
      renderDiscordActivityConfig(
        {
          title: currentTrack?.title || 'Just the Way You Are',
          artist: currentTrack?.artist || 'Bruno Mars',
          album: currentTrack?.album || 'Doo-Wops & Hooligans',
          genre: currentTrack?.genre || 'Pop',
          year: currentTrack?.year ?? 2010,
          durationSec: effectiveDur,
          positionSec: effectivePos,
          isPlaying,
          artworkUrl: currentTrack?.artworkUrl || '',
          sourceType: currentTrack?.sourceType || 'local',
          providerId: currentTrack?.providerId || '',
        },
        merged
      ),
    [currentTrack, effectiveDur, effectivePos, isPlaying, merged]
  );

  const clientIdInvalid = Boolean(merged.clientId.trim()) && !isValidDiscordApplicationId(merged.clientId);
  const largeCustomInvalid =
    (merged.largeImageMode === 'custom-url' &&
      Boolean(merged.largeImageKeyOrUrl?.trim()) &&
      !isPublicHttpUrl(merged.largeImageKeyOrUrl || '')) ||
    (merged.largeImageMode === 'asset-key' &&
      Boolean(merged.largeImageKeyOrUrl?.trim()) &&
      !isValidDiscordAssetKey(merged.largeImageKeyOrUrl));
  const smallCustomInvalid =
    (merged.smallImageMode === 'custom-url' &&
      Boolean(merged.smallImageKeyOrUrl?.trim()) &&
      !isPublicHttpUrl(merged.smallImageKeyOrUrl || '')) ||
    (merged.smallImageMode === 'asset-key' &&
      Boolean(merged.smallImageKeyOrUrl?.trim()) &&
      !isValidDiscordAssetKey(merged.smallImageKeyOrUrl));

  const button1UrlValid =
    !merged.button1Url.trim() ||
    isPublicHttpUrl(
      merged.button1Url.replace(/\{(?:query|title|artist)\}/gi, 'Styopify')
    );
  const button2UrlValid =
    !merged.button2Url.trim() ||
    isPublicHttpUrl(
      merged.button2Url.replace(/\{(?:query|title|artist)\}/gi, 'Styopify')
    );

  const allPresets = [...BUILTIN_DISCORD_PRESETS, ...customPresets];

  return (
    <div className="space-y-5">
      {/* Connection Header & Master Switch */}
      <section className="styopify-card-float p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold flex items-center gap-2">
              <Disc3 size={17} style={{ color: accentColor }} />
              Discord Rich Presence Studio
            </h2>
            <p className="text-xs text-[var(--styopify-text-muted)] max-w-2xl">
              Share live listening activity directly over Discord’s local desktop IPC without user tokens or third-party relays.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void refreshStatus(true)}
              className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <RefreshCw size={12} /> Check Connection
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDisconnect()}
              className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] text-[var(--styopify-text-muted)] hover:text-red-400 flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <Unplug size={12} /> Disconnect
            </button>
          </div>
        </div>

        <ToggleSwitch
          id="discord-rpc-master-toggle"
          checked={enabled}
          onChange={(val) => void onToggleEnabled(val)}
          label="Share listening activity on Discord"
          description="Updates your Discord profile when songs start, pause, resume, or seek."
        />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--styopify-border)] text-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2
              size={14}
              className={presenceState?.ipcConnected ? 'text-emerald-400' : 'text-[var(--styopify-text-muted)]'}
            />
            <span className="font-medium">
              {presenceState?.ipcConnected
                ? 'Connected to Discord desktop client'
                : !enabled
                  ? 'Rich Presence is off'
                  : !presenceState
                    ? 'Checking Discord IPC socket...'
                    : presenceState.clientIdConfigured
                      ? 'Open the Discord desktop app to connect automatically'
                      : 'No valid Discord Application ID active'}
            </span>
          </div>
          {presenceState?.ipcTransport && (
            <span className="text-[11px] text-[var(--styopify-text-muted)]">{presenceState.ipcTransport}</span>
          )}
        </div>

        {presenceState?.ipcError && (
          <div className="text-xs text-[var(--styopify-text-muted)] bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] px-3 py-2 rounded">
            {presenceState.ipcError}
          </div>
        )}
        {statusMsg && <p role="status" className="text-xs text-[var(--styopify-text-muted)]">{statusMsg}</p>}
      </section>

      {/* Preset Bar & Live Profile Preview */}
      <section className="styopify-card-float p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold">Presets &amp; Live Profile Preview</h3>
            <p className="text-[11px] text-[var(--styopify-text-muted)]">
              Pick a preset or customize templates below. Note: Discord displays “Styopify” as the app name unless you set your own Discord Client ID under Advanced.
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="px-2.5 py-1.5 text-[11px] bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <RotateCcw size={11} /> Reset Default
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allPresets.map((preset) => {
            const active = merged.activePresetId === preset.id;
            return (
              <div key={preset.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => handleApplyPreset(preset)}
                  className="px-3 py-1.5 text-xs font-medium border flex items-center gap-1.5 styopify-transition"
                  style={{
                    borderRadius: preset.isBuiltin ? 'var(--styopify-radius-sm)' : 'var(--styopify-radius-sm) 0 0 var(--styopify-radius-sm)',
                    borderColor: active ? accentColor : 'var(--styopify-border)',
                    backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                    color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text)',
                  }}
                >
                  <Bookmark size={11} />
                  {preset.name}
                </button>
                {!preset.isBuiltin && onSaveCustomPresets && (
                  <button
                    type="button"
                    aria-label={`Delete preset ${preset.name}`}
                    onClick={() => handleDeleteCustomPreset(preset.id)}
                    className="px-2 py-1.5 text-xs border border-l-0 border-[var(--styopify-border)] bg-[var(--styopify-surface-elevated)] text-[var(--styopify-text-muted)] hover:text-red-400"
                    style={{ borderRadius: '0 var(--styopify-radius-sm) var(--styopify-radius-sm) 0' }}
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
            );
          })}

          {onSaveCustomPresets && (
            <div className="inline-flex items-center gap-1.5 ml-auto">
              <input
                type="text"
                aria-label="New custom preset name"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                placeholder="Save layout as..."
                className="px-2.5 py-1.5 text-xs w-36 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              />
              <button
                type="button"
                disabled={!newPresetName.trim()}
                onClick={handleSaveCustomPreset}
                className="px-2.5 py-1.5 text-xs font-semibold border border-[var(--styopify-border)] bg-[var(--styopify-surface-elevated)] disabled:opacity-45 flex items-center gap-1"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <Plus size={12} /> Save
              </button>
            </div>
          )}
        </div>

        {/* Live Discord Activity Card Preview */}
        <div className="flex justify-center py-2">
          <div className="w-full max-w-[392px] rounded-2xl overflow-hidden border border-[#2b2d31] bg-[#111214] text-[#f2f3f5] shadow-2xl">
            <div
              className="h-16 relative"
              style={{
                background: `linear-gradient(135deg, ${accentColor}99 0%, #5865f2aa 100%)`,
              }}
            >
              <div className="absolute -bottom-7 left-4 w-16 h-16 rounded-full border-4 border-[#111214] bg-[#2b2d31] flex items-center justify-center shadow-md">
                <span className="font-display text-lg font-bold text-white">S</span>
                <span
                  className="absolute bottom-0 right-0 w-4 h-4 rounded-full border-[3px] border-[#111214]"
                  style={{ backgroundColor: enabled ? '#23a55a' : '#80848e' }}
                />
              </div>
            </div>

            <div className="pt-9 px-4 pb-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-display text-base font-bold leading-tight">Styopify Listener</div>
                  <div className="text-xs text-[#b5bac1]">Discord desktop IPC preview</div>
                </div>
                {merged.privacyMode && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#2b2d31] text-[10px] text-[#dbdee1]">
                    <Shield size={10} /> Privacy On
                  </span>
                )}
              </div>

              <div className="rounded-xl bg-[#1e1f22] p-3.5 space-y-3 border border-white/5">
                <div className="flex items-center justify-between text-[10px] font-bold tracking-wider uppercase text-[#b5bac1]">
                  <span>
                    {ACTIVITY_TYPE_LABELS[renderedPreview.activityType]}{' '}
                    {merged.clientId.trim() && isValidDiscordApplicationId(merged.clientId)
                      ? renderedPreview.activityName || 'Custom App'
                      : 'Styopify'}
                  </span>
                  <span className="text-[#23a55a]">{enabled ? (isPlaying ? 'Live' : 'Paused') : 'Off'}</span>
                </div>

                <div className="flex items-start gap-3">
                  {merged.largeImageMode !== 'off' && (
                    <div
                      title={renderedPreview.largeImageText}
                      className="relative w-16 h-16 rounded-lg overflow-hidden shrink-0 bg-[#2b2d31] flex items-center justify-center"
                    >
                      {merged.largeImageMode === 'artwork' && !merged.privacyMode && currentTrack?.artworkUrl ? (
                        <img
                          src={currentTrack.artworkUrl}
                          alt={currentTrack.title}
                          className="w-full h-full object-cover"
                        />
                      ) : merged.largeImageMode === 'custom-url' &&
                        !merged.privacyMode &&
                        renderedPreview.largeImageKey &&
                        isPublicHttpUrl(renderedPreview.largeImageKey) ? (
                        <img
                          src={renderedPreview.largeImageKey}
                          alt={renderedPreview.largeImageText || 'Custom Presence'}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div
                          className="w-full h-full flex items-center justify-center"
                          style={{
                            background: `linear-gradient(135deg, ${accentColor} 0%, #5865f2 100%)`,
                            color: 'var(--styopify-accent-ink)',
                          }}
                        >
                          <Music2 size={24} />
                        </div>
                      )}
                      {merged.smallImageMode !== 'off' && !merged.privacyMode && (
                        <span
                          title={renderedPreview.smallImageText}
                          className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#1e1f22] border-2 border-[#1e1f22] flex items-center justify-center"
                        >
                          <span
                            className="w-5 h-5 rounded-full flex items-center justify-center"
                            style={{ backgroundColor: accentColor, color: 'var(--styopify-accent-ink)' }}
                          >
                            {merged.smallImageMode === 'playback-status' ? (
                              isPlaying ? (
                                <Play size={9} fill="currentColor" className="ml-0.5" />
                              ) : (
                                <Pause size={9} fill="currentColor" />
                              )
                            ) : (
                              <Disc3 size={10} />
                            )}
                          </span>
                        </span>
                      )}
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-0.5">
                    {renderedPreview.details && (
                      <div className="text-sm font-bold truncate text-white">{renderedPreview.details}</div>
                    )}
                    {renderedPreview.stateText && (
                      <div className="text-xs text-[#dbdee1] truncate">{renderedPreview.stateText}</div>
                    )}
                    {renderedPreview.largeImageText && merged.showAlbum && !merged.privacyMode && (
                      <div className="text-xs text-[#b5bac1] truncate">{renderedPreview.largeImageText}</div>
                    )}
                  </div>
                </div>

                {merged.showTimestamps && !merged.privacyMode && (
                  <div className="space-y-1">
                    <div className="h-1 rounded-full bg-[#383a40] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${progressPct}%`, backgroundColor: '#ffffff' }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono-tabular text-[#b5bac1]">
                      <span>{formatDuration(effectivePos)}</span>
                      <span>
                        {merged.showRemainingTime
                          ? `-${formatDuration(Math.max(0, effectiveDur - effectivePos))}`
                          : formatDuration(effectiveDur)}
                      </span>
                    </div>
                  </div>
                )}

                {renderedPreview.buttons.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    {renderedPreview.buttons.map((btn, idx) => (
                      <div
                        key={idx}
                        title={btn.url}
                        className="w-full py-1.5 px-3 rounded-md bg-[#4e5058] text-xs font-medium text-white text-center flex items-center justify-center gap-1.5"
                      >
                        <span className="truncate">{btn.label}</span>
                        <ExternalLink size={11} className="opacity-70 shrink-0" />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Editors Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left: Activity Type, Templates & Privacy */}
        <section className="styopify-card-float p-5 space-y-4">
          <h3 className="font-display text-sm font-bold">Activity Style &amp; Text Format</h3>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(Object.keys(ACTIVITY_TYPE_LABELS) as DiscordActivityType[]).map((typeKey) => {
              const active = merged.activityType === typeKey;
              return (
                <button
                  key={typeKey}
                  type="button"
                  onClick={() => update({ activityType: typeKey, activePresetId: 'custom' })}
                  className="py-2 px-2 text-xs font-semibold border styopify-transition"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    borderColor: active ? accentColor : 'var(--styopify-border)',
                    backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                    color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                  }}
                >
                  {ACTIVITY_TYPE_LABELS[typeKey]}
                </button>
              );
            })}
          </div>

          {/* Template variable insert bar */}
          <div className="space-y-1.5">
            <div className="text-[11px] text-[var(--styopify-text-muted)]">
              Click a field, then click a token to insert:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DISCORD_TEMPLATE_VARIABLES.map((v) => (
                <button
                  key={v.token}
                  type="button"
                  onClick={() => insertVariable(v.token)}
                  title={`${v.label} (e.g. ${v.example})`}
                  className="px-2 py-1 text-[11px] font-mono-tabular bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] hover:border-white/30"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  {v.token}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rpc-details" className="text-xs font-medium">
              Primary Line (Details)
            </label>
            <input
              id="rpc-details"
              type="text"
              value={merged.detailsTemplate}
              onFocus={() => setFocusedField('detailsTemplate')}
              onChange={(e) => update({ detailsTemplate: e.target.value, activePresetId: 'custom' })}
              placeholder="{title}"
              className="w-full px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rpc-state" className="text-xs font-medium">
              Secondary Line (State)
            </label>
            <input
              id="rpc-state"
              type="text"
              value={merged.stateTemplate}
              onFocus={() => setFocusedField('stateTemplate')}
              onChange={(e) => update({ stateTemplate: e.target.value, activePresetId: 'custom' })}
              placeholder="by {artist}"
              className="w-full px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label htmlFor="rpc-large-text" className="text-xs font-medium">
                Cover Hover Text
              </label>
              <input
                id="rpc-large-text"
                type="text"
                value={merged.largeImageText}
                onFocus={() => setFocusedField('largeImageText')}
                onChange={(e) => update({ largeImageText: e.target.value, activePresetId: 'custom' })}
                placeholder="{album}"
                className="w-full px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="rpc-small-text" className="text-xs font-medium">
                Badge Hover Text
              </label>
              <input
                id="rpc-small-text"
                type="text"
                value={merged.smallImageText}
                onFocus={() => setFocusedField('smallImageText')}
                onChange={(e) => update({ smallImageText: e.target.value, activePresetId: 'custom' })}
                placeholder="Playing on Styopify"
                className="w-full px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              />
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-[var(--styopify-border)]">
            <ToggleSwitch
              id="rpc-privacy-mode"
              size="sm"
              checked={Boolean(merged.privacyMode)}
              onChange={(v) => update({ privacyMode: v, activePresetId: 'custom' })}
              label="Privacy Mode (Hide Track Details)"
              description="Displays a private Styopify listening badge without exposing song titles or timestamps."
            />
            <ToggleSwitch
              id="rpc-hide-paths"
              size="sm"
              checked={merged.hideLocalPaths !== false}
              onChange={(v) => update({ hideLocalPaths: v })}
              label="Redact Local File Paths"
              description="Prevents directory paths inside untagged audio files from appearing in Discord."
            />
            <ToggleSwitch
              id="rpc-show-title"
              size="sm"
              checked={merged.showTrackTitle}
              onChange={(v) => update({ showTrackTitle: v })}
              label="Show Primary Line"
            />
            <ToggleSwitch
              id="rpc-show-artist"
              size="sm"
              checked={merged.showArtist}
              onChange={(v) => update({ showArtist: v })}
              label="Show Secondary Line"
            />
            <ToggleSwitch
              id="rpc-show-album"
              size="sm"
              checked={merged.showAlbum}
              onChange={(v) => update({ showAlbum: v })}
              label="Show Album Metadata Line"
            />
          </div>
        </section>

        {/* Right: Artwork, Timestamps, Action Buttons & Advanced */}
        <section className="styopify-card-float p-5 space-y-4">
          <h3 className="font-display text-sm font-bold">Images, Timestamps &amp; Buttons</h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs text-[var(--styopify-text-muted)]">Large Image</label>
              <select
                aria-label="Discord large image mode"
                value={merged.largeImageMode}
                onChange={(e) =>
                  update({ largeImageMode: e.target.value as DiscordPresenceConfig['largeImageMode'], activePresetId: 'custom' })
                }
                className="w-full px-2.5 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <option value="artwork">Album Artwork</option>
                <option value="app-logo">Styopify Logo</option>
                <option value="asset-key">Custom Asset Key</option>
                <option value="custom-url">Public HTTPS Image URL</option>
                <option value="off">Hidden</option>
              </select>
              {(merged.largeImageMode === 'asset-key' || merged.largeImageMode === 'custom-url') && (
                <div>
                  <input
                    type="text"
                    aria-label="Large image key or URL"
                    value={merged.largeImageKeyOrUrl || ''}
                    onChange={(e) => update({ largeImageKeyOrUrl: e.target.value })}
                    placeholder={merged.largeImageMode === 'asset-key' ? 'e.g. vinyl_art' : 'https://...'}
                    className="w-full px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  />
                  {largeCustomInvalid && (
                    <p className="text-[11px] text-amber-300 mt-1">
                      Enter a valid {merged.largeImageMode === 'asset-key' ? 'Discord asset key (letters, numbers, _, -)' : 'public HTTPS/HTTP URL'}.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-[var(--styopify-text-muted)]">Small Badge</label>
              <select
                aria-label="Discord small badge mode"
                value={merged.smallImageMode}
                onChange={(e) =>
                  update({ smallImageMode: e.target.value as DiscordPresenceConfig['smallImageMode'], activePresetId: 'custom' })
                }
                className="w-full px-2.5 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <option value="playback-status">Play / Pause Status</option>
                <option value="app-logo">Styopify Badge</option>
                <option value="asset-key">Custom Asset Key</option>
                <option value="custom-url">Public HTTPS Icon URL</option>
                <option value="off">Hidden</option>
              </select>
              {(merged.smallImageMode === 'asset-key' || merged.smallImageMode === 'custom-url') && (
                <div>
                  <input
                    type="text"
                    aria-label="Small badge key or URL"
                    value={merged.smallImageKeyOrUrl || ''}
                    onChange={(e) => update({ smallImageKeyOrUrl: e.target.value })}
                    placeholder={merged.smallImageMode === 'asset-key' ? 'e.g. badge_play' : 'https://...'}
                    className="w-full px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  />
                  {smallCustomInvalid && (
                    <p className="text-[11px] text-amber-300 mt-1">
                      Enter a valid {merged.smallImageMode === 'asset-key' ? 'asset key' : 'public HTTPS/HTTP URL'}.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2.5">
            <ToggleSwitch
              id="rpc-timestamps"
              size="sm"
              checked={merged.showTimestamps}
              onChange={(v) => update({ showTimestamps: v })}
              label="Show Live Progress Bar & Timestamps"
            />
            <ToggleSwitch
              id="rpc-remaining"
              size="sm"
              checked={merged.showRemainingTime}
              onChange={(v) => update({ showRemainingTime: v })}
              label="Show Remaining Time Countdown"
            />
            <ToggleSwitch
              id="rpc-clear-pause"
              size="sm"
              checked={merged.clearOnPause}
              onChange={(v) => update({ clearOnPause: v })}
              label="Clear Presence When Paused"
            />
            <ToggleSwitch
              id="rpc-buttons"
              size="sm"
              checked={merged.showButtons}
              onChange={(v) => update({ showButtons: v })}
              label="Show Profile Action Buttons"
            />
          </div>

          {merged.showButtons && (
            <div className="space-y-2.5 pt-2 border-t border-[var(--styopify-border)]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[var(--styopify-text-muted)]">Quick links:</span>
                {DISCORD_BUTTON_PRESETS.map((bp) => (
                  <button
                    key={bp.label}
                    type="button"
                    onClick={() => update({ button1Label: bp.text, button1Url: bp.url })}
                    className="px-2 py-0.5 text-[11px] bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                    style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                  >
                    {bp.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  aria-label="Button 1 label"
                  value={merged.button1Label}
                  onChange={(e) => update({ button1Label: e.target.value })}
                  placeholder="Button 1 label"
                  className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                />
                <input
                  type="url"
                  aria-label="Button 1 URL"
                  value={merged.button1Url}
                  onChange={(e) => update({ button1Url: e.target.value })}
                  placeholder="https://... (supports {query})"
                  className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                />
              </div>
              {!button1UrlValid && (
                <p className="text-[11px] text-amber-300">Button 1 requires a public HTTPS/HTTP link.</p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  aria-label="Button 2 label"
                  value={merged.button2Label}
                  onChange={(e) => update({ button2Label: e.target.value })}
                  placeholder="Button 2 label (optional)"
                  className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                />
                <input
                  type="url"
                  aria-label="Button 2 URL"
                  value={merged.button2Url}
                  onChange={(e) => update({ button2Url: e.target.value })}
                  placeholder="https://..."
                  className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                />
              </div>
              {!button2UrlValid && (
                <p className="text-[11px] text-amber-300">Button 2 requires a public HTTPS/HTTP link.</p>
              )}
            </div>
          )}

          {/* Advanced IPC Options */}
          <details className="pt-2 border-t border-[var(--styopify-border)] text-xs">
            <summary className="cursor-pointer font-semibold text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]">
              Advanced IPC &amp; Custom Application ID
            </summary>
            <div className="pt-3 space-y-3">
              <div className="space-y-1">
                <label htmlFor="rpc-throttle" className="text-[11px] text-[var(--styopify-text-muted)]">
                  Position / Seek Cooldown ({merged.updateIntervalSec}s)
                </label>
                <select
                  id="rpc-throttle"
                  value={merged.updateIntervalSec}
                  onChange={(e) => update({ updateIntervalSec: Number(e.target.value) || 15 })}
                  className="w-full px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  <option value={5}>5 seconds (responsive scrubbing)</option>
                  <option value={15}>15 seconds (Recommended Discord rate)</option>
                  <option value={30}>30 seconds (low IPC traffic)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="rpc-client-id" className="text-[11px] text-[var(--styopify-text-muted)]">
                  Custom Discord Application Client ID (optional — leave blank for official Styopify app)
                </label>
                <input
                  id="rpc-client-id"
                  type="text"
                  value={merged.clientId}
                  onChange={(e) => update({ clientId: e.target.value.replace(/[^0-9]/g, '') })}
                  placeholder="Uses bundled Styopify Application ID"
                  className="w-full px-2.5 py-1.5 text-xs font-mono-tabular bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                />
                {clientIdInvalid && (
                  <p className="text-[11px] text-amber-300">
                    Must be a valid 17–20 digit numeric Application ID (currently falling back to official Styopify ID).
                  </p>
                )}
              </div>
            </div>
          </details>
        </section>
      </div>
    </div>
  );
}
