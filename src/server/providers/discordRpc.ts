import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { DiscordPresenceConfig } from '../../core/types';
import { DEFAULT_DISCORD_CONFIG } from '../../core/types';
import type { StyopifyErrorCode } from '../../core/errorHandling';
import {
  resolveStyopifyDiscordAppId,
  STYOPIFY_DISCORD_LOGO_URL,
} from '../../core/discordAppConfig';

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const CLEAR_GRACE_MS = 5_000;
const RECONNECT_HEARTBEAT_MS = 15_000;
const SET_ACTIVITY_ACK_TIMEOUT_MS = 850;

export interface RenderedDiscordActivity {
  activityType: 'listening' | 'playing';
  activityName: string;
  details: string;
  stateText: string;
  largeImageKey?: string;
  largeImageText?: string;
  smallImageKey?: string;
  smallImageText?: string;
  startTimestampSec?: number;
  endTimestampSec?: number;
  buttons: Array<{ label: string; url: string }>;
}

export interface DiscordIpcStatus {
  available: boolean;
  connected: boolean;
  handshakeVerified: boolean;
  transport: string;
  socketPath: string | null;
  clientIdConfigured: boolean;
  errorCode: StyopifyErrorCode | null;
  lastError: string | null;
  lastUpdatedAt: string | null;
}

export interface DecodedIpcFrame {
  opcode: number;
  payload: Record<string, unknown>;
}

/**
 * Encodes a Discord Local IPC binary frame (4-byte LE opcode + 4-byte LE payload length + UTF-8 JSON).
 */
export function encodeIpcFrame(opcode: number, payload: Record<string, unknown>): Buffer {
  const json = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.alloc(8);
  header.writeInt32LE(opcode, 0);
  header.writeInt32LE(json.length, 4);
  return Buffer.concat([header, json]);
}

/**
 * Decodes one or more complete Discord IPC binary frames from a streaming Buffer,
 * returning decoded frames plus any remaining partial trailing bytes.
 */
export function decodeIpcFrames(buffer: Buffer): { frames: DecodedIpcFrame[]; remainder: Buffer } {
  const frames: DecodedIpcFrame[] = [];
  let offset = 0;

  while (offset + 8 <= buffer.length) {
    const opcode = buffer.readInt32LE(offset);
    const length = buffer.readInt32LE(offset + 4);
    if (length < 0 || length > 1024 * 1024) {
      // Corrupt frame header — discard buffer
      return { frames, remainder: Buffer.alloc(0) };
    }
    if (offset + 8 + length > buffer.length) {
      break;
    }
    const rawJson = buffer.subarray(offset + 8, offset + 8 + length).toString('utf8');
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      frames.push({ opcode, payload: parsed });
    } catch {
      // Ignore malformed JSON frame
    }
    offset += 8 + length;
  }

  return { frames, remainder: buffer.subarray(offset) };
}

function interpolateTemplate(
  template: string,
  vars: { title: string; artist: string; album: string }
): string {
  return (template || '')
    .replace(/\{title\}/gi, vars.title)
    .replace(/\{artist\}/gi, vars.artist)
    .replace(/\{album\}/gi, vars.album)
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isPublicHttpUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return url.trim().length <= 256;
  } catch {
    return false;
  }
}

function clampDiscordField(text: string, fallback = ''): string {
  const clean = text.trim().slice(0, 128);
  if (!clean) {
    if (!fallback) return '';
    return fallback.length >= 2 ? fallback.slice(0, 128) : `${fallback} `;
  }
  return clean.length >= 2 ? clean : `${clean} `;
}

export function renderDiscordActivity(
  input: {
    title: string;
    artist: string;
    album: string;
    artworkUrl?: string;
    durationSec: number;
    positionSec: number;
    isPlaying: boolean;
  },
  rawConfig?: Partial<DiscordPresenceConfig>
): RenderedDiscordActivity {
  const cfg: DiscordPresenceConfig = { ...DEFAULT_DISCORD_CONFIG, ...(rawConfig || {}) };
  const vars = {
    title: input.title || 'Unknown Track',
    artist: input.artist || 'Unknown Artist',
    album: input.album || 'Single',
  };

  const details = cfg.showTrackTitle
    ? clampDiscordField(interpolateTemplate(cfg.detailsTemplate || '{title}', vars), vars.title)
    : '';
  const stateText = cfg.showArtist
    ? clampDiscordField(
        interpolateTemplate(cfg.stateTemplate || 'by {artist}', vars),
        `by ${vars.artist}`
      )
    : '';
  const largeImageText = cfg.showAlbum
    ? clampDiscordField(interpolateTemplate(cfg.largeImageText || '{album}', vars), vars.album)
    : clampDiscordField(cfg.activityName || 'Styopify', 'Styopify');

  let largeImageKey: string | undefined;
  if (cfg.largeImageMode === 'artwork') {
    largeImageKey =
      input.artworkUrl && isPublicHttpUrl(input.artworkUrl)
        ? input.artworkUrl.trim()
        : STYOPIFY_DISCORD_LOGO_URL;
  } else if (cfg.largeImageMode === 'app-logo') {
    largeImageKey = STYOPIFY_DISCORD_LOGO_URL;
  }

  let smallImageKey: string | undefined;
  let smallImageText: string | undefined;
  if (cfg.smallImageMode === 'playback-status') {
    smallImageText = clampDiscordField(
      input.isPlaying ? cfg.smallImageText || 'Playing on Styopify' : 'Paused'
    );
    // Use the verified app icon URL as badge when large artwork is a cover (app has no custom 'play_icon' asset uploaded)
    if (largeImageKey && largeImageKey !== STYOPIFY_DISCORD_LOGO_URL) {
      smallImageKey = STYOPIFY_DISCORD_LOGO_URL;
    }
  } else if (cfg.smallImageMode === 'app-logo') {
    smallImageKey = STYOPIFY_DISCORD_LOGO_URL;
    smallImageText = clampDiscordField(cfg.smallImageText || 'Styopify', 'Styopify');
  }

  let startTimestampSec: number | undefined;
  let endTimestampSec: number | undefined;
  if (cfg.showTimestamps && input.isPlaying && input.durationSec > 0) {
    const nowSec = Math.floor(Date.now() / 1000);
    const pos = Math.max(0, Math.min(input.durationSec, input.positionSec));
    startTimestampSec = Math.max(1, nowSec - Math.floor(pos));
    if (cfg.showRemainingTime) {
      const candidateEnd = startTimestampSec + Math.ceil(input.durationSec);
      if (candidateEnd > startTimestampSec) {
        endTimestampSec = candidateEnd;
      }
    }
  }

  const buttons: Array<{ label: string; url: string }> = [];
  if (cfg.showButtons) {
    if (cfg.button1Label.trim() && isPublicHttpUrl(cfg.button1Url)) {
      buttons.push({ label: cfg.button1Label.trim().slice(0, 32), url: cfg.button1Url.trim() });
    }
    if (cfg.button2Label.trim() && isPublicHttpUrl(cfg.button2Url)) {
      buttons.push({ label: cfg.button2Label.trim().slice(0, 32), url: cfg.button2Url.trim() });
    }
  }

  return {
    activityType: cfg.activityType === 'playing' ? 'playing' : 'listening',
    activityName: (cfg.activityName || 'Styopify').trim().slice(0, 64),
    details: details.slice(0, 128),
    stateText: stateText.slice(0, 128),
    largeImageKey,
    largeImageText: largeImageText.slice(0, 128),
    smallImageKey,
    smallImageText: smallImageText?.slice(0, 128),
    startTimestampSec,
    endTimestampSec,
    buttons,
  };
}

/**
 * Generates ordered local Discord IPC socket/pipe candidate paths across Windows, Linux
 * (standard XDG_RUNTIME_DIR, /run/user/$UID, TMPDIR/TMP/TEMP, /tmp, Flatpak, Snap), and macOS.
 */
export function getDiscordIpcCandidates(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  uid?: number
): string[] {
  if (platform === 'win32') {
    const pipes: string[] = [];
    for (let i = 0; i < 10; i++) {
      pipes.push(`\\\\?\\pipe\\discord-ipc-${i}`);
    }
    return pipes;
  }

  const effectiveUid = typeof uid === 'number' ? uid : process.getuid ? process.getuid() : undefined;
  const runtimeDir = env.XDG_RUNTIME_DIR || (effectiveUid !== undefined ? `/run/user/${effectiveUid}` : '');
  const runUserDirs: string[] = [];
  if (platform === 'linux') {
    try {
      if (fs.existsSync('/run/user')) {
        for (const entry of fs.readdirSync('/run/user', { withFileTypes: true })) {
          if (entry.isDirectory()) {
            const p = path.join('/run/user', entry.name);
            runUserDirs.push(
              p,
              path.join(p, 'app', 'com.discordapp.Discord'),
              path.join(p, 'app', 'com.discordapp.DiscordCanary'),
              path.join(p, 'app', 'com.discordapp.DiscordPTB'),
              path.join(p, 'app', 'dev.vencord.Vesktop'),
              path.join(p, '.flatpak', 'com.discordapp.Discord', 'xdg-run'),
              path.join(p, 'snap.discord'),
              path.join(p, 'snap.discord-canary'),
              path.join(p, 'snap.discord-ptb'),
              path.join(p, 'snap.vesktop')
            );
          }
        }
      }
    } catch {
      // ignore if /run/user is unreadable
    }
  }

  const baseDirs = [
    runtimeDir,
    runtimeDir ? path.join(runtimeDir, 'app', 'com.discordapp.Discord') : '',
    runtimeDir ? path.join(runtimeDir, 'app', 'com.discordapp.DiscordCanary') : '',
    runtimeDir ? path.join(runtimeDir, 'app', 'com.discordapp.DiscordPTB') : '',
    runtimeDir ? path.join(runtimeDir, 'app', 'dev.vencord.Vesktop') : '',
    runtimeDir ? path.join(runtimeDir, '.flatpak', 'com.discordapp.Discord', 'xdg-run') : '',
    runtimeDir ? path.join(runtimeDir, 'snap.discord') : '',
    runtimeDir ? path.join(runtimeDir, 'snap.discord-canary') : '',
    runtimeDir ? path.join(runtimeDir, 'snap.discord-ptb') : '',
    runtimeDir ? path.join(runtimeDir, 'snap.vesktop') : '',
    ...runUserDirs,
    env.TMPDIR || '',
    env.TMP || '',
    env.TEMP || '',
    os.tmpdir(),
    '/tmp',
  ].filter(Boolean);

  const uniqueDirs = Array.from(new Set(baseDirs));
  const candidates: string[] = [];
  for (const dir of uniqueDirs) {
    for (let i = 0; i < 10; i++) {
      candidates.push(path.join(dir, `discord-ipc-${i}`));
    }
  }
  return candidates;
}

export class LocalDiscordRpcClient {
  private socket: net.Socket | null = null;
  private connected = false;
  private handshakeVerified = false;
  private activeClientId = '';
  private socketPath: string | null = null;
  private errorCode: StyopifyErrorCode | null = null;
  private lastError: string | null = null;
  private lastUpdatedAt: string | null = null;
  private readBuffer: Buffer = Buffer.alloc(0);
  private customCandidates?: string[];
  private clearGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setInterval> | null = null;
  private lastDesiredPayload: {
    rendered: RenderedDiscordActivity;
    options: { enabled: boolean; isPlaying: boolean; config?: Partial<DiscordPresenceConfig> };
  } | null = null;
  private reconnecting = false;
  private omitActivityTypeFallback = false;
  private readonly pendingCommands = new Map<
    string,
    { resolve: (result: { ok: boolean; error?: string }) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly clearGraceMs: number;

  constructor(options?: { customCandidates?: string[]; clearGraceMs?: number }) {
    this.customCandidates = options?.customCandidates;
    this.clearGraceMs = options?.clearGraceMs ?? CLEAR_GRACE_MS;
  }

  private getCandidates(): string[] {
    return this.customCandidates || getDiscordIpcCandidates();
  }

  private findExistingUnixSocketPaths(): string[] {
    const candidates = this.getCandidates();
    if (process.platform === 'win32' && !this.customCandidates) {
      return candidates;
    }
    return candidates.filter((p) => {
      try {
        return fs.existsSync(p);
      } catch {
        return false;
      }
    });
  }

  getStatus(): DiscordIpcStatus {
    const existing = this.findExistingUnixSocketPaths();
    const available =
      this.connected ||
      (process.platform === 'win32' && !this.customCandidates ? true : existing.length > 0);
    return {
      available,
      connected: this.connected && this.handshakeVerified,
      handshakeVerified: this.handshakeVerified,
      transport: this.socketPath
        ? process.platform === 'win32' && !this.customCandidates
          ? `Windows Named Pipe (${this.socketPath})`
          : `Unix Socket (${this.socketPath})`
        : available
          ? 'Local Discord IPC socket detected'
          : 'Discord desktop client not detected locally',
      socketPath: this.socketPath,
      clientIdConfigured: Boolean(this.activeClientId || resolveStyopifyDiscordAppId().appId),
      errorCode: this.errorCode,
      lastError: this.lastError,
      lastUpdatedAt: this.lastUpdatedAt,
    };
  }

  private resolveClientId(config?: Partial<DiscordPresenceConfig>): string {
    return resolveStyopifyDiscordAppId(process.env, config?.clientId).appId;
  }

  private cancelPendingClear(): void {
    if (this.clearGraceTimer) {
      clearTimeout(this.clearGraceTimer);
      this.clearGraceTimer = null;
    }
  }

  private scheduleDelayedClear(): void {
    if (this.clearGraceTimer) return;
    if (this.clearGraceMs <= 0) {
      this.clearActivity();
      return;
    }
    this.clearGraceTimer = setTimeout(() => {
      this.clearGraceTimer = null;
      if (this.lastDesiredPayload && !this.lastDesiredPayload.options.isPlaying) {
        this.clearActivity();
      }
    }, this.clearGraceMs);
    if (typeof this.clearGraceTimer.unref === 'function') {
      this.clearGraceTimer.unref();
    }
  }

  private ensureReconnectHeartbeat(): void {
    if (this.reconnectTimer || this.customCandidates) return;
    this.reconnectTimer = setInterval(() => {
      if (this.reconnecting || !this.lastDesiredPayload) return;
      const { rendered, options } = this.lastDesiredPayload;
      const cfg: DiscordPresenceConfig = { ...DEFAULT_DISCORD_CONFIG, ...(options.config || {}) };
      if (!options.enabled || (!options.isPlaying && cfg.clearOnPause)) return;
      if (this.connected && this.handshakeVerified && this.socket) return;
      this.reconnecting = true;
      void this.setActivity(rendered, options).finally(() => {
        this.reconnecting = false;
      });
    }, RECONNECT_HEARTBEAT_MS);
    if (typeof this.reconnectTimer.unref === 'function') {
      this.reconnectTimer.unref();
    }
  }

  private resolvePendingCommand(nonce: unknown, result: { ok: boolean; error?: string }): void {
    if (typeof nonce !== 'string' || !nonce) return;
    const entry = this.pendingCommands.get(nonce);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pendingCommands.delete(nonce);
    entry.resolve(result);
  }

  private rejectAllPendingCommands(error: string): void {
    for (const [nonce, entry] of this.pendingCommands.entries()) {
      clearTimeout(entry.timer);
      this.pendingCommands.delete(nonce);
      entry.resolve({ ok: false, error });
    }
  }

  private closeSocketOnly(): void {
    this.rejectAllPendingCommands('Discord IPC socket closed');
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch {
        // ignore
      }
    }
    this.socket = null;
    this.connected = false;
    this.handshakeVerified = false;
    this.readBuffer = Buffer.alloc(0);
  }

  private stopReconnectHeartbeat(): void {
    if (this.reconnectTimer) {
      clearInterval(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private tryConnectSinglePipe(pipePath: string, clientId: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      const sock = net.createConnection(pipePath);
      this.readBuffer = Buffer.alloc(0);

      const timer = setTimeout(() => {
        sock.destroy();
        this.errorCode = 'DISCORD_RPC_FAILED';
        this.lastError = `Timed out waiting for Discord IPC READY handshake on ${pipePath}`;
        finish(false);
      }, 2800);

      sock.on('connect', () => {
        this.socket = sock;
        this.socketPath = pipePath;
        this.connected = true;
        this.activeClientId = clientId;
        this.errorCode = null;
        this.lastError = null;
        sock.write(encodeIpcFrame(OP_HANDSHAKE, { v: 1, client_id: clientId }));
      });

      sock.on('data', (chunk: Buffer) => {
        this.readBuffer = Buffer.concat([this.readBuffer, chunk]);
        const { frames, remainder } = decodeIpcFrames(this.readBuffer);
        this.readBuffer = remainder;

        for (const frame of frames) {
          if (frame.opcode === OP_PING) {
            try {
              sock.write(encodeIpcFrame(OP_PONG, frame.payload));
            } catch {
              // ignore write error
            }
            continue;
          }

          if (frame.opcode === OP_CLOSE) {
            clearTimeout(timer);
            const code = frame.payload.code ? Number(frame.payload.code) : 0;
            const msg = typeof frame.payload.message === 'string' ? frame.payload.message : 'Discord closed IPC connection';
            this.errorCode = 'DISCORD_RPC_FAILED';
            this.lastError = code ? `Discord IPC closed (${code}): ${msg}` : msg;
            this.connected = false;
            this.handshakeVerified = false;
            sock.destroy();
            finish(false);
            return;
          }

          if (frame.opcode === OP_FRAME) {
            const cmd = String(frame.payload.cmd || '');
            const evt = String(frame.payload.evt || '');
            if (cmd === 'DISPATCH' && evt === 'READY') {
              clearTimeout(timer);
              this.handshakeVerified = true;
              this.errorCode = null;
              this.lastError = null;
              finish(true);
            } else if (evt === 'ERROR') {
              const data = frame.payload.data as { code?: number; message?: string } | undefined;
              const errMsg = data?.message
                ? `Discord RPC error (${data.code || 'unknown'}): ${data.message}`
                : 'Discord rejected the Rich Presence payload.';
              this.errorCode = 'DISCORD_RPC_FAILED';
              this.lastError = errMsg;
              this.resolvePendingCommand(frame.payload.nonce, { ok: false, error: errMsg });
              if (!settled) {
                clearTimeout(timer);
                finish(false);
              }
            } else if (cmd === 'SET_ACTIVITY') {
              this.errorCode = null;
              this.lastError = null;
              this.lastUpdatedAt = new Date().toISOString();
              this.resolvePendingCommand(frame.payload.nonce, { ok: true });
            }
          }
        }
      });

      sock.on('error', (err) => {
        clearTimeout(timer);
        if (this.socket === sock || !this.handshakeVerified) {
          this.connected = false;
          this.handshakeVerified = false;
          if (this.socket === sock) this.socket = null;
          if (!this.handshakeVerified) this.socketPath = null;
        }
        const errno = (err as NodeJS.ErrnoException).code;
        this.errorCode = errno === 'ENOENT' || errno === 'ECONNREFUSED' ? 'DISCORD_NOT_RUNNING' : 'DISCORD_RPC_FAILED';
        this.lastError =
          this.errorCode === 'DISCORD_NOT_RUNNING'
            ? 'Discord desktop client is not running locally.'
            : err.message;
        this.rejectAllPendingCommands(this.lastError);
        finish(false);
      });

      sock.on('close', () => {
        clearTimeout(timer);
        if (this.socket === sock) {
          this.connected = false;
          this.handshakeVerified = false;
          this.socket = null;
          this.socketPath = null;
        }
        this.rejectAllPendingCommands('Discord IPC connection closed');
        finish(false);
      });
    });
  }

  async connect(clientId: string): Promise<boolean> {
    if (!clientId || clientId.length < 16) {
      this.errorCode = 'DISCORD_RPC_FAILED';
      this.lastError =
        'No valid Discord Application Client ID configured. Create an app at discord.com/developers/applications and enter its numeric Application ID in Discord settings.';
      return false;
    }

    if (this.connected && this.handshakeVerified && this.socket && this.activeClientId === clientId) {
      return true;
    }

    this.closeSocketOnly();
    const baseCandidates = this.findExistingUnixSocketPaths();
    const candidates =
      process.platform === 'win32' && !this.customCandidates
        ? [...baseCandidates, ...baseCandidates.map((p) => p.replace(/^\\\\\?\\/, '\\\\.\\'))]
        : baseCandidates;
    if (candidates.length === 0) {
      this.socketPath = null;
      this.errorCode = 'DISCORD_NOT_RUNNING';
      this.lastError =
        'Local Discord desktop client IPC socket not found. Start the Discord desktop app (not browser) and retry.';
      return false;
    }

    for (const candidate of candidates) {
      const ok = await this.tryConnectSinglePipe(candidate, clientId);
      if (ok) return true;
      // If Discord explicitly rejected our Client ID with OP_CLOSE, stop probing other slots
      if (this.lastError && /invalid client id|4000/i.test(this.lastError)) {
        return false;
      }
    }

    return false;
  }

  async probe(config?: Partial<DiscordPresenceConfig>): Promise<DiscordIpcStatus> {
    const clientId = this.resolveClientId(config);
    if (clientId) {
      await this.connect(clientId);
    }
    return this.getStatus();
  }

  private sendCommandWithAck(payload: Record<string, unknown>, nonce: string): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      if (!this.socket || !this.connected || !this.handshakeVerified) {
        resolve({ ok: false, error: 'Discord IPC is not connected.' });
        return;
      }
      const timer = setTimeout(() => {
        this.pendingCommands.delete(nonce);
        // Some third-party bridges (e.g. arRPC) apply SET_ACTIVITY without returning an ack frame
        resolve({ ok: true });
      }, SET_ACTIVITY_ACK_TIMEOUT_MS);
      this.pendingCommands.set(nonce, { resolve, timer });
      try {
        this.socket.write(encodeIpcFrame(OP_FRAME, payload));
      } catch (err) {
        clearTimeout(timer);
        this.pendingCommands.delete(nonce);
        const msg = err instanceof Error ? err.message : 'Failed to write Discord IPC frame';
        resolve({ ok: false, error: msg });
      }
    });
  }

  private buildActivityObject(rendered: RenderedDiscordActivity, includeType: boolean): Record<string, unknown> {
    const assets: Record<string, string> = {};
    if (rendered.largeImageKey) assets.large_image = rendered.largeImageKey;
    if (rendered.largeImageText) assets.large_text = rendered.largeImageText;
    if (rendered.smallImageKey) assets.small_image = rendered.smallImageKey;
    if (rendered.smallImageText) assets.small_text = rendered.smallImageText;

    // Discord Local IPC SET_ACTIVITY derives the display name from client_id and rejects a `name` property
    const activity: Record<string, unknown> = {};
    if (includeType) {
      activity.type = rendered.activityType === 'playing' ? 0 : 2;
    }
    if (rendered.details) activity.details = rendered.details;
    if (rendered.stateText) activity.state = rendered.stateText;
    if (Object.keys(assets).length > 0) activity.assets = assets;
    if (rendered.startTimestampSec) {
      activity.timestamps = {
        start: rendered.startTimestampSec,
        ...(rendered.endTimestampSec && rendered.endTimestampSec > rendered.startTimestampSec
          ? { end: rendered.endTimestampSec }
          : {}),
      };
    }
    if (rendered.buttons.length > 0) {
      activity.buttons = rendered.buttons;
    }
    return activity;
  }

  async setActivity(
    rendered: RenderedDiscordActivity,
    options: { enabled: boolean; isPlaying: boolean; config?: Partial<DiscordPresenceConfig> }
  ): Promise<DiscordIpcStatus> {
    const cfg: DiscordPresenceConfig = { ...DEFAULT_DISCORD_CONFIG, ...(options.config || {}) };
    this.lastDesiredPayload = { rendered, options };

    if (!options.enabled) {
      this.cancelPendingClear();
      this.stopReconnectHeartbeat();
      this.clearActivity();
      this.disconnect();
      return this.getStatus();
    }

    if (!options.isPlaying && cfg.clearOnPause) {
      // LastWave-style 5s grace period so track transitions / EOF dips don't blink presence off
      this.scheduleDelayedClear();
      return this.getStatus();
    }

    this.cancelPendingClear();
    this.ensureReconnectHeartbeat();

    const clientId = this.resolveClientId(cfg);
    if (!clientId) {
      this.activeClientId = '';
      this.errorCode = 'DISCORD_RPC_FAILED';
      this.lastError =
        'This development build does not yet bundle a registered Styopify Discord Application ID (set STYOPIFY_DISCORD_APP_ID at build time).';
      return this.getStatus();
    }

    const ok = await this.connect(clientId);
    if (!ok || !this.socket || !this.handshakeVerified) {
      return this.getStatus();
    }

    const activity = this.buildActivityObject(rendered, !this.omitActivityTypeFallback);
    const nonce = crypto.randomUUID();
    const payload = {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity,
      },
      nonce,
    };

    let ack = await this.sendCommandWithAck(payload, nonce);
    if (!ack.ok && !this.omitActivityTypeFallback && ack.error && /\btype\b/i.test(ack.error)) {
      this.omitActivityTypeFallback = true;
      const fallbackNonce = crypto.randomUUID();
      ack = await this.sendCommandWithAck(
        {
          cmd: 'SET_ACTIVITY',
          args: {
            pid: process.pid,
            activity: this.buildActivityObject(rendered, false),
          },
          nonce: fallbackNonce,
        },
        fallbackNonce
      );
    }

    if (ack.ok) {
      this.lastUpdatedAt = new Date().toISOString();
    } else {
      this.errorCode = 'DISCORD_RPC_FAILED';
      this.lastError = ack.error || 'Discord rejected the Rich Presence update.';
      if (!this.socket || !this.connected) {
        this.closeSocketOnly();
      }
    }

    return this.getStatus();
  }

  clearActivity(): void {
    if (!this.connected || !this.handshakeVerified || !this.socket) return;
    try {
      this.socket.write(
        encodeIpcFrame(OP_FRAME, {
          cmd: 'SET_ACTIVITY',
          args: { pid: process.pid, activity: null },
          nonce: crypto.randomUUID(),
        })
      );
      this.lastUpdatedAt = new Date().toISOString();
    } catch {
      // ignore clear error
    }
  }

  disconnect(): void {
    this.cancelPendingClear();
    this.stopReconnectHeartbeat();
    this.socketPath = null;
    this.closeSocketOnly();
  }
}

export const discordRpcClient = new LocalDiscordRpcClient();
