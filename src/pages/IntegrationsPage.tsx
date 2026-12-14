import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cookie,
  ExternalLink,
  Radio,
  RefreshCw,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import {
  DEFAULT_DISCORD_CONFIG,
  type DiscordPresenceConfig,
  type DiscordPresencePreset,
  type OAuthProviderStatus,
  type ScrobbleQueueStats,
  type SpotdlRuntimeStatus,
  type StreamBitrateOption,
  type Track,
} from '../core/types';
import { DiscordPresenceStudio } from '../components/DiscordPresenceStudio';

interface IntegrationsPageProps {
  streamBitrateKbps: StreamBitrateOption;
  discordPresenceEnabled: boolean;
  discordConfig?: DiscordPresenceConfig;
  discordCustomPresets?: DiscordPresencePreset[];
  currentTrack: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  accentColor: string;
  onChangeStreamBitrate: (next: StreamBitrateOption) => Promise<void>;
  onToggleDiscordPresence: (enabled: boolean) => Promise<void>;
  onUpdateDiscordConfig: (next: DiscordPresenceConfig) => Promise<void>;
  onSaveDiscordCustomPresets?: (next: DiscordPresencePreset[]) => Promise<void>;
  onOpenPlaylists: () => void;
  onOpenBackup: () => void;
}

export function IntegrationsPage({
  streamBitrateKbps,
  discordPresenceEnabled,
  discordConfig = DEFAULT_DISCORD_CONFIG,
  discordCustomPresets = [],
  currentTrack,
  isPlaying,
  currentTime,
  duration,
  accentColor,
  onChangeStreamBitrate,
  onToggleDiscordPresence,
  onUpdateDiscordConfig,
  onSaveDiscordCustomPresets,
  onOpenPlaylists,
  onOpenBackup,
}: IntegrationsPageProps) {
  const [spotdlStatus, setSpotdlStatus] = useState<SpotdlRuntimeStatus | null>(null);
  const [cookieTextInput, setCookieTextInput] = useState('');
  const [cookieBusy, setCookieBusy] = useState(false);
  const [scrapeTestResult, setScrapeTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const cookieFileRef = useRef<HTMLInputElement | null>(null);

  const [scrobbleAccounts, setScrobbleAccounts] = useState<OAuthProviderStatus[]>([]);
  const [scrobbleQueue, setScrobbleQueue] = useState<ScrobbleQueueStats>({
    pendingCount: 0,
    lastError: null,
  });
  const [lastFlushSent, setLastFlushSent] = useState(0);
  const [busyScrobble, setBusyScrobble] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const refreshState = useCallback(async () => {
    try {
      const [spStatus, oauthRes, queueRes] = await Promise.all([
        api.getSpotdlStatus(),
        api.getOAuthStatuses(),
        api.getScrobbleQueue(),
      ]);
      setSpotdlStatus(spStatus);
      setScrobbleAccounts(
        oauthRes.accounts.filter((a) => a.provider === 'lastfm' || a.provider === 'librefm')
      );
      setScrobbleQueue(queueRes);
    } catch {
      // ignore transient network errors on initial load
    }
  }, []);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const payload = event.data as {
        type?: string;
        provider?: string;
        username?: string;
        error?: string;
      } | null;
      if (!payload?.type) return;
      if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        setNotice({
          kind: 'ok',
          text: `Connected ${payload.provider}${payload.username ? ` as ${payload.username}` : ''}.`,
        });
        void refreshState();
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        setNotice({
          kind: 'error',
          text: payload.error || `Authorization failed for ${payload.provider}.`,
        });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [refreshState]);

  const handleSaveCookies = async () => {
    if (!cookieTextInput.trim()) return;
    setCookieBusy(true);
    setNotice(null);
    setScrapeTestResult(null);
    try {
      const res = await api.saveYouTubeCookies(cookieTextInput);
      setSpotdlStatus((prev) => (prev ? { ...prev, youtubeCookies: res.status } : prev));
      setCookieTextInput('');
      setNotice({
        kind: 'ok',
        text: `Saved ${res.status.cookieCount} cookies encrypted locally. Run Test Connection to verify session.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to save cookies.',
      });
    } finally {
      setCookieBusy(false);
    }
  };

  const handleClearCookies = async () => {
    setCookieBusy(true);
    try {
      const res = await api.clearYouTubeCookies();
      setSpotdlStatus((prev) => (prev ? { ...prev, youtubeCookies: res.status } : prev));
      setScrapeTestResult(null);
      setNotice({ kind: 'ok', text: 'Optional cookies cleared from encrypted vault.' });
    } finally {
      setCookieBusy(false);
    }
  };

  const handleTestCookies = async () => {
    setCookieBusy(true);
    setScrapeTestResult(null);
    try {
      const res = await api.testYouTubeCookies();
      setScrapeTestResult({ ok: res.ok, text: res.reason });
    } catch (err) {
      setScrapeTestResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setCookieBusy(false);
    }
  };

  const handleConnectScrobbler = async (provider: 'lastfm' | 'librefm') => {
    setBusyScrobble(provider);
    setNotice(null);
    try {
      const res = await api.getOAuthUrl(provider);
      const popup = window.open(res.url, `styopify_oauth_${provider}`, 'width=560,height=680');
      if (!popup) {
        setNotice({ kind: 'error', text: 'Popup blocked by browser. Allow popups to authorize.' });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : `Unable to authorize ${provider}.`,
      });
    } finally {
      setBusyScrobble(null);
    }
  };

  const handleDisconnectScrobbler = async (provider: 'lastfm' | 'librefm') => {
    setBusyScrobble(provider);
    try {
      await api.disconnectOAuthAccount(provider);
      await refreshState();
      setNotice({ kind: 'ok', text: `Disconnected ${provider}.` });
    } finally {
      setBusyScrobble(null);
    }
  };

  const handleFlushScrobbles = async () => {
    setBusyScrobble('flush');
    try {
      const res = await api.flushScrobbleQueue();
      setLastFlushSent((prev) => prev + res.sent);
      setScrobbleQueue((prev) => ({ ...prev, pendingCount: res.remaining }));
      setNotice({
        kind: 'ok',
        text: `Scrobble queue flushed: ${res.sent} sent, ${res.remaining} pending.`,
      });
    } finally {
      setBusyScrobble(null);
    }
  };

  return (
    <div className="space-y-6 pb-10 max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Integrations</h1>
          <p className="text-xs text-[var(--styopify-text-muted)] mt-1 max-w-2xl">
            Discord Rich Presence, playback quality, and scrobbling.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenPlaylists}
            className="px-3 py-1.5 text-xs hover:bg-[var(--styopify-surface-elevated)]"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            Playlist Importer
          </button>
          <button
            type="button"
            onClick={onOpenBackup}
            className="px-3 py-1.5 text-xs hover:bg-[var(--styopify-surface-elevated)]"
            style={{ borderRadius: 'var(--styopify-radius-sm)' }}
          >
            Backup &amp; Restore
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className={`styopify-card px-4 py-3 text-xs ${
            notice.kind === 'ok' ? 'text-emerald-400' : 'text-red-400'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Discord Rich Presence Studio */}
      <DiscordPresenceStudio
        enabled={discordPresenceEnabled}
        config={discordConfig}
        customPresets={discordCustomPresets}
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        accentColor={accentColor}
        onToggleEnabled={onToggleDiscordPresence}
        onUpdateConfig={onUpdateDiscordConfig}
        onSaveCustomPresets={onSaveDiscordCustomPresets}
      />

      {/* Audio Quality + Scrobbling Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Card 1: Audio Quality & Optional Cookies */}
        <section className="styopify-card p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold flex items-center gap-2">
                <Radio size={16} style={{ color: accentColor }} />
                Audio Quality &amp; Optional Cookies
              </h2>
              <p className="text-xs text-[var(--styopify-text-muted)] mt-0.5">
                Default streaming &amp; download quality. Session cookies are strictly optional.
              </p>
            </div>
            <span className="font-mono-tabular text-[11px] text-emerald-400 shrink-0">
              {spotdlStatus?.tools.ffmpeg ? 'FFmpeg Ready' : 'Standard'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 320, label: '320 kbps Best' },
                { id: 246, label: '246 kbps Balanced' },
                { id: 'original', label: 'Original Source' },
              ] as const
            ).map((opt) => {
              const active = streamBitrateKbps === opt.id;
              return (
                <button
                  key={String(opt.id)}
                  type="button"
                  onClick={() => void onChangeStreamBitrate(opt.id)}
                  className="px-3.5 py-2 text-xs font-semibold border styopify-transition"
                  style={{
                    borderRadius: 'var(--styopify-radius-sm)',
                    borderColor: active ? accentColor : 'var(--styopify-border)',
                    backgroundColor: active ? accentColor : 'var(--styopify-surface-elevated)',
                    color: active ? 'var(--styopify-accent-ink)' : 'var(--styopify-text)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-[var(--styopify-border)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-medium flex items-center gap-1.5">
                <Cookie size={14} style={{ color: accentColor }} />
                Optional Session Cookies
                <span className="text-[var(--styopify-text-muted)] font-normal">
                  {spotdlStatus?.youtubeCookies.configured
                    ? `(${spotdlStatus.youtubeCookies.cookieCount} encrypted)`
                    : '(Not set)'}
                </span>
              </div>
              <input
                ref={cookieFileRef}
                type="file"
                accept=".txt,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void file.text().then((t) => setCookieTextInput(t));
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => cookieFileRef.current?.click()}
                className="px-2.5 py-1 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <Upload size={11} /> Load .txt
              </button>
            </div>

            <textarea
              rows={2}
              aria-label="Optional cookies.txt content"
              placeholder="Optional: paste Netscape cookies.txt only for age-restricted tracks..."
              value={cookieTextInput}
              onChange={(e) => setCookieTextInput(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono-tabular bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] resize-none"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={cookieBusy || !cookieTextInput.trim()}
                onClick={() => void handleSaveCookies()}
                className="px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                style={{
                  borderRadius: 'var(--styopify-radius-sm)',
                  backgroundColor: accentColor,
                  color: 'var(--styopify-accent-ink)',
                }}
              >
                Save Encrypted
              </button>
              <button
                type="button"
                disabled={cookieBusy}
                onClick={() => void handleTestCookies()}
                className="px-3 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)]"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                Test Connection
              </button>
              {spotdlStatus?.youtubeCookies.configured && (
                <button
                  type="button"
                  disabled={cookieBusy}
                  onClick={() => void handleClearCookies()}
                  className="px-2.5 py-1.5 text-xs text-red-400 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1 ml-auto"
                  style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                >
                  <Trash2 size={12} /> Clear
                </button>
              )}
            </div>

            {scrapeTestResult && (
              <div className={`text-xs ${scrapeTestResult.ok ? 'text-emerald-400' : 'text-amber-400'}`}>
                {scrapeTestResult.text}
              </div>
            )}
          </div>
        </section>

        {/* Card 2: Scrobbling (Last.fm / Libre.fm) + Durable Retry Queue */}
        <section className="styopify-card p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold">Scrobbling (Last.fm / Libre.fm)</h2>
              <p className="text-xs text-[var(--styopify-text-muted)] mt-0.5">
                Keep your listening history in sync. Pending plays are sent when you reconnect.
              </p>
            </div>
            <button
              type="button"
              disabled={busyScrobble === 'flush' || scrobbleQueue.pendingCount === 0}
              onClick={() => void handleFlushScrobbles()}
              className="px-2.5 py-1.5 text-xs bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center gap-1.5 disabled:opacity-40"
              style={{ borderRadius: 'var(--styopify-radius-sm)' }}
            >
              <RefreshCw size={11} className={busyScrobble === 'flush' ? 'animate-spin' : ''} />
              Flush ({scrobbleQueue.pendingCount})
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="p-2.5 bg-[var(--styopify-surface-elevated)] rounded-[var(--styopify-radius-sm)]">
              <div className="font-mono-tabular font-semibold">{scrobbleQueue.pendingCount}</div>
              <div className="text-[10px] text-[var(--styopify-text-muted)]">Pending</div>
            </div>
            <div className="p-2.5 bg-[var(--styopify-surface-elevated)] rounded-[var(--styopify-radius-sm)]">
              <div className="font-mono-tabular font-semibold text-emerald-400">{lastFlushSent}</div>
              <div className="text-[10px] text-[var(--styopify-text-muted)]">Sent</div>
            </div>
            <div className="p-2.5 bg-[var(--styopify-surface-elevated)] rounded-[var(--styopify-radius-sm)]">
              <div className="font-mono-tabular font-semibold truncate">
                {scrobbleQueue.lastError ? 'Retry' : 'OK'}
              </div>
              <div className="text-[10px] text-[var(--styopify-text-muted)]">Status</div>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            {scrobbleAccounts.map((acc) => (
              <div
                key={acc.provider}
                className="p-3 bg-[var(--styopify-surface-elevated)] border border-[var(--styopify-border)] flex items-center justify-between gap-3"
                style={{ borderRadius: 'var(--styopify-radius-sm)' }}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold">{acc.name}</div>
                  <div className="text-[11px] text-[var(--styopify-text-muted)] truncate">
                    {acc.connected
                      ? `Connected as ${acc.username}`
                      : acc.configured
                        ? 'Ready to authorize'
                        : `Set ${acc.missingEnvVars.join(', ')} in .env to enable`}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {acc.connected ? (
                    <>
                      {acc.profileUrl && (
                        <a
                          href={acc.profileUrl}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Open ${acc.name} profile`}
                          className="p-1.5 text-[var(--styopify-text-muted)] hover:text-[var(--styopify-text)]"
                        >
                          <ExternalLink size={13} />
                        </a>
                      )}
                      <button
                        type="button"
                        disabled={busyScrobble === acc.provider}
                        onClick={() => void handleDisconnectScrobbler(acc.provider as 'lastfm' | 'librefm')}
                        className="px-2.5 py-1 text-xs border border-[var(--styopify-border)] bg-[var(--styopify-surface)] flex items-center gap-1"
                        style={{ borderRadius: 'var(--styopify-radius-sm)' }}
                      >
                        <Unlink size={11} /> Disconnect
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={busyScrobble === acc.provider || !acc.configured}
                      onClick={() => void handleConnectScrobbler(acc.provider as 'lastfm' | 'librefm')}
                      className="px-3 py-1 text-xs font-semibold disabled:opacity-40"
                      style={{
                        borderRadius: 'var(--styopify-radius-sm)',
                        backgroundColor: accentColor,
                        color: 'var(--styopify-accent-ink)',
                      }}
                    >
                      Connect
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
