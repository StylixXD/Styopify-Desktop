import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Disc3,
  ExternalLink,
  Music2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Unplug,
} from 'lucide-react';
import { api } from '../api/client';
import { formatDuration } from '../core/queueLogic';
import {
  DEFAULT_DISCORD_CONFIG,
  type DiscordPresenceConfig,
  type RichPresenceState,
  type Track,
} from '../core/types';
import { ToggleSwitch } from './ToggleSwitch';

interface DiscordPresenceStudioProps {
  enabled: boolean;
  config: DiscordPresenceConfig;
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  accentColor: string;
  onToggleEnabled: (enabled: boolean) => Promise<void>;
  onUpdateConfig: (next: DiscordPresenceConfig) => Promise<void>;
}

function renderTemplate(template: string, vars: { title: string; artist: string; album: string }): string {
  return (template || '')
    .replace(/\{title\}/gi, vars.title)
    .replace(/\{artist\}/gi, vars.artist)
    .replace(/\{album\}/gi, vars.album)
    .trim();
}

export function DiscordPresenceStudio({
  enabled,
  config,
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  accentColor,
  onToggleEnabled,
  onUpdateConfig,
}: DiscordPresenceStudioProps) {
  const merged = useMemo<DiscordPresenceConfig>(
    () => ({ ...DEFAULT_DISCORD_CONFIG, ...config }),
    [config]
  );
  const [presenceState, setPresenceState] = useState<RichPresenceState | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const refreshStatus = async (probe = false) => {
    try {
      const state = await api.getPresenceState(probe);
      setPresenceState(state);
      if (probe) {
        setStatusMsg(
          state.ipcConnected
            ? `Connected (${state.ipcTransport || 'Local Discord IPC'}).`
            : state.ipcError || 'Discord desktop client not detected yet.'
        );
      }
    } catch {
      // ignore transient network errors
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
      setStatusMsg('Disconnected from local Discord IPC.');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    void onUpdateConfig({ ...DEFAULT_DISCORD_CONFIG });
    setStatusMsg('Restored default Discord Rich Presence layout.');
  };

  const sampleVars = {
    title: currentTrack?.title || 'Just the Way You Are',
    artist: currentTrack?.artist || 'Bruno Mars',
    album: currentTrack?.album || 'Doo-Wops & Hooligans',
  };

  const previewDetails = merged.showTrackTitle
    ? renderTemplate(merged.detailsTemplate || '{title}', sampleVars) || sampleVars.title
    : '';
  const previewState = merged.showArtist
    ? renderTemplate(merged.stateTemplate || 'by {artist}', sampleVars) || `by ${sampleVars.artist}`
    : '';
  const previewAlbum = merged.showAlbum
    ? renderTemplate(merged.largeImageText || '{album}', sampleVars) || sampleVars.album
    : '';

  const effectiveDur = duration > 0 ? duration : currentTrack?.durationSec || 220;
  const effectivePos = currentTrack ? Math.min(effectiveDur, Math.max(0, currentTime)) : 74;
  const progressPct = effectiveDur > 0 ? Math.min(100, Math.max(0, (effectivePos / effectiveDur) * 100)) : 35;

  return (
    <div className="space-y-5">
      {/* Top Header + Master Toggle + IPC Status */}
      <section className="styopify-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold flex items-center gap-2">
              <Disc3 size={17} style={{ color: accentColor }} />
              Discord Rich Presence
            </h2>
            <p className="text-xs text-[var(--styopify-text-muted)] max-w-2xl">
              Broadcasts your live listening activity directly to your local Discord desktop app over official local IPC — zero Discord user tokens or account scraping.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void refreshStatus(true)}
              className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <RefreshCw size={12} /> Check IPC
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
          label="Enable Discord Rich Presence"
          description="Updates your Discord profile activity automatically when songs start, seek, pause, or change."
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
                  : presenceState?.clientIdConfigured
                    ? 'Waiting for Discord desktop client (auto-reconnects when Discord opens)'
                    : 'Discord Rich Presence awaiting bundled Styopify Application ID'}
            </span>
          </div>
          <span className="font-mono-tabular text-[11px] text-[var(--styopify-text-muted)]">
            {presenceState?.ipcTransport || 'Official local Discord IPC socket'}
          </span>
        </div>

        {presenceState?.ipcError && enabled && !presenceState.ipcConnected && (
          <div
            role="status"
            className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 leading-relaxed"
          >
            {presenceState.ipcError}
          </div>
        )}

        {statusMsg && <div className="text-xs text-emerald-400">{statusMsg}</div>}
      </section>

      {/* Live Discord Profile & Activity Card Preview */}
      <section className="styopify-card p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold">Live Discord Profile Preview</h3>
            <p className="text-[11px] text-[var(--styopify-text-muted)]">
              Updates in real time as you customize fields, timestamps, images, and action buttons below.
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="px-2.5 py-1.5 text-[11px] bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            <RotateCcw size={11} /> Reset Layout
          </button>
        </div>

        <div className="flex justify-center py-2">
          <div className="w-full max-w-[380px] rounded-2xl overflow-hidden border border-[#2b2d31] bg-[#111214] text-[#f2f3f5] shadow-2xl">
            {/* Discord Banner */}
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

            {/* Profile Info + Activity Panel */}
            <div className="pt-9 px-4 pb-4 space-y-3">
              <div>
                <div className="font-display text-base font-bold leading-tight">Styopify Listener</div>
                <div className="text-xs text-[#b5bac1]">styopify.desktop</div>
              </div>

              {/* Activity Box */}
              <div className="rounded-xl bg-[#1e1f22] p-3.5 space-y-3 border border-white/5">
                <div className="flex items-center justify-between text-[10px] font-bold tracking-wider uppercase text-[#b5bac1]">
                  <span>
                    {merged.activityType === 'playing' ? 'Playing' : 'Listening to'}{' '}
                    {merged.activityName || 'Styopify'}
                  </span>
                  <span className="text-[#23a55a]">{enabled ? (isPlaying ? 'Live' : 'Paused') : 'Off'}</span>
                </div>

                <div className="flex items-start gap-3">
                  {merged.largeImageMode !== 'off' && (
                    <div className="relative w-16 h-16 rounded-lg overflow-hidden shrink-0 bg-[#2b2d31] flex items-center justify-center">
                      {merged.largeImageMode === 'artwork' && currentTrack?.artworkUrl ? (
                        <img
                          src={currentTrack.artworkUrl}
                          alt={sampleVars.title}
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
                      {merged.smallImageMode !== 'off' && (
                        <span
                          title={merged.smallImageText}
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
                    {previewDetails && (
                      <div className="text-sm font-bold truncate text-white">{previewDetails}</div>
                    )}
                    {previewState && (
                      <div className="text-xs text-[#dbdee1] truncate">{previewState}</div>
                    )}
                    {previewAlbum && (
                      <div className="text-xs text-[#b5bac1] truncate">{previewAlbum}</div>
                    )}
                  </div>
                </div>

                {/* Progress Bar & Timestamps */}
                {merged.showTimestamps && (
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

                {/* Custom Action Buttons */}
                {merged.showButtons && (merged.button1Label.trim() || merged.button2Label.trim()) && (
                  <div className="space-y-1.5 pt-0.5">
                    {merged.button1Label.trim() && (
                      <div className="w-full py-1.5 px-3 rounded-md bg-[#4e5058] text-xs font-medium text-white text-center flex items-center justify-center gap-1.5">
                        <span className="truncate">{merged.button1Label}</span>
                        <ExternalLink size={11} className="opacity-70 shrink-0" />
                      </div>
                    )}
                    {merged.button2Label.trim() && (
                      <div className="w-full py-1.5 px-3 rounded-md bg-[#4e5058] text-xs font-medium text-white text-center flex items-center justify-center gap-1.5">
                        <span className="truncate">{merged.button2Label}</span>
                        <ExternalLink size={11} className="opacity-70 shrink-0" />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Customization Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="styopify-card p-5 space-y-4">
          <h3 className="font-display text-sm font-bold">Activity Identity &amp; Text Templates</h3>

          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: 'listening', label: 'Listening to' },
                { id: 'playing', label: 'Playing' },
              ] as const
            ).map((opt) => {
              const active = merged.activityType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => update({ activityType: opt.id })}
                  className="py-2 text-xs font-semibold border styopify-transition"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    borderColor: active ? accentColor : 'var(--styopify-border)',
                    backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                    color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text-muted)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rpc-app-name" className="text-xs font-medium">
              Activity Name
            </label>
            <input
              id="rpc-app-name"
              type="text"
              value={merged.activityName}
              onChange={(e) => update({ activityName: e.target.value })}
              placeholder="Styopify"
              className="w-full px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rpc-details" className="text-xs font-medium">
              Details Template <span className="text-[var(--styopify-text-muted)]">({'{title}'}, {'{artist}'}, {'{album}'})</span>
            </label>
            <input
              id="rpc-details"
              type="text"
              value={merged.detailsTemplate}
              onChange={(e) => update({ detailsTemplate: e.target.value })}
              placeholder="{title}"
              className="w-full px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rpc-state" className="text-xs font-medium">
              State Template
            </label>
            <input
              id="rpc-state"
              type="text"
              value={merged.stateTemplate}
              onChange={(e) => update({ stateTemplate: e.target.value })}
              placeholder="by {artist}"
              className="w-full px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rpc-large-text" className="text-xs font-medium">
              Large Image Hover Text
            </label>
            <input
              id="rpc-large-text"
              type="text"
              value={merged.largeImageText}
              onChange={(e) => update({ largeImageText: e.target.value })}
              placeholder="{album}"
              className="w-full px-3 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />
          </div>

          <div className="space-y-2.5 pt-2 border-t border-[var(--styopify-border)]">
            <ToggleSwitch
              id="rpc-show-title"
              size="sm"
              checked={merged.showTrackTitle}
              onChange={(v) => update({ showTrackTitle: v })}
              label="Show Track Title"
            />
            <ToggleSwitch
              id="rpc-show-artist"
              size="sm"
              checked={merged.showArtist}
              onChange={(v) => update({ showArtist: v })}
              label="Show Artist Name"
            />
            <ToggleSwitch
              id="rpc-show-album"
              size="sm"
              checked={merged.showAlbum}
              onChange={(v) => update({ showAlbum: v })}
              label="Show Album Line"
            />
          </div>
        </section>

        <section className="styopify-card p-5 space-y-4">
          <h3 className="font-display text-sm font-bold">Artwork, Timestamps &amp; Buttons</h3>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <div className="text-xs text-[var(--styopify-text-muted)]">Large Image</div>
              <select
                aria-label="Discord large image mode"
                value={merged.largeImageMode}
                onChange={(e) =>
                  update({ largeImageMode: e.target.value as DiscordPresenceConfig['largeImageMode'] })
                }
                className="w-full px-2.5 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <option value="artwork">Album Artwork</option>
                <option value="app-logo">Styopify Logo</option>
                <option value="off">Hidden</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs text-[var(--styopify-text-muted)]">Small Badge</div>
              <select
                aria-label="Discord small badge mode"
                value={merged.smallImageMode}
                onChange={(e) =>
                  update({ smallImageMode: e.target.value as DiscordPresenceConfig['smallImageMode'] })
                }
                className="w-full px-2.5 py-2 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <option value="playback-status">Play / Pause Icon</option>
                <option value="app-logo">Styopify Badge</option>
                <option value="off">Hidden</option>
              </select>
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
              label="Show Custom Profile Buttons"
            />
          </div>

          {merged.showButtons && (
            <div className="space-y-2.5 pt-2 border-t border-[var(--styopify-border)]">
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
                  placeholder="https://..."
                  className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                />
              </div>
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
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
