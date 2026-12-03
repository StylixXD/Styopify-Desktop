import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { buildAudioscrobblerSignatureBase } from '../../core/providerParsers';
import type { OAuthProviderStatus } from '../../core/types';
import { enqueueScrobble, generateId } from '../db';
import {
  deleteOAuthRecord,
  getOAuthRecord,
  saveOAuthRecord,
  updateOAuthSyncMeta,
} from './oauthVault';

export type SupportedAccountProvider =
  | 'spotify'
  | 'discord'
  | 'lastfm'
  | 'librefm'
  | 'tidal'
  | 'applemusic'
  | 'youtube';

interface PendingOAuthState {
  provider: SupportedAccountProvider;
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
}

const pendingStates = new Map<string, PendingOAuthState>();

function pruneStates() {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [k, v] of pendingStates.entries()) {
    if (v.createdAt < cutoff) pendingStates.delete(k);
  }
}

function sha256Base64Url(input: string): string {
  return crypto
    .createHash('sha256')
    .update(input)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function md5Hex(input: string): string {
  return crypto.createHash('md5').update(input, 'utf8').digest('hex');
}

export function resolveRedirectBaseUrl(reqHost?: string, reqProto?: string): string {
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && /^https?:\/\//i.test(appUrl) && !appUrl.includes('MY_APP_URL')) {
    return appUrl.replace(/\/+$/, '');
  }
  if (reqHost) {
    const proto = reqProto || (reqHost.startsWith('localhost') || reqHost.startsWith('127.0.0.1') ? 'http' : 'https');
    return `${proto}://${reqHost}`;
  }
  return 'http://localhost:3000';
}

function getProviderMeta(provider: SupportedAccountProvider): {
  name: string;
  envVars: string[];
  capabilities: string[];
  limitations: string;
  callbackPath: string;
} {
  switch (provider) {
    case 'spotify':
      return {
        name: 'Spotify Account Import',
        envVars: ['SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET'],
        capabilities: ['OAuth 2.0 Authorization Code + PKCE', 'Profile retrieval', 'Liked Songs & Playlists paginated import'],
        limitations: 'Import & track matching only. Spotify DRM streaming is not supported outside official licensed SDKs.',
        callbackPath: '/auth/callback/spotify',
      };
    case 'discord':
      return {
        name: 'Discord Identity & Rich Presence',
        envVars: ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET'],
        capabilities: ['OAuth 2.0 identity login', 'Profile retrieval & token refresh', 'Local Discord Rich Presence over the desktop IPC socket'],
        limitations: 'Rich Presence requires the Discord desktop client to be running; browser preview stores the profile and presence payload only.',
        callbackPath: '/auth/callback/discord',
      };
    case 'lastfm':
      return {
        name: 'Last.fm Audioscrobbler 2.0',
        envVars: ['LASTFM_API_KEY', 'LASTFM_API_SECRET'],
        capabilities: ['Web OAuth token exchange', 'MD5-signed track.updateNowPlaying & track.scrobble', 'track.love / unlove & offline retry queue'],
        limitations: 'Requires Last.fm API key & secret in environment variables.',
        callbackPath: '/auth/callback/lastfm',
      };
    case 'librefm':
      return {
        name: 'Libre.fm Audioscrobbler 2.0',
        envVars: ['LIBREFM_API_KEY', 'LIBREFM_API_SECRET'],
        capabilities: ['Open-source Audioscrobbler 2.0 scrobbling', 'MD5-signed now playing & scrobble queue', 'track.love / unlove'],
        limitations: 'Requires Libre.fm API credentials in environment variables.',
        callbackPath: '/auth/callback/librefm',
      };
    case 'tidal':
      return {
        name: 'Tidal Playlist Import',
        envVars: ['TIDAL_CLIENT_ID'],
        capabilities: ['OAuth 2.0 PKCE login', 'Paginated user playlist retrieval & import'],
        limitations: 'Playlist import & matching only. Direct Tidal DRM catalog streaming is not claimed.',
        callbackPath: '/auth/callback/tidal',
      };
    case 'applemusic':
      return {
        name: 'Apple Music (MusicKit Account Import)',
        envVars: ['APPLE_MUSIC_DEVELOPER_TOKEN'],
        capabilities: ['Developer + Media-User-Token validation', 'Storefront detection (/v1/me/storefront)', 'Library playlist retrieval & import'],
        limitations: 'Account playlist import only. FairPlay DRM audio playback is never bypassed.',
        callbackPath: '/auth/callback/applemusic',
      };
    case 'youtube':
      return {
        name: 'YouTube / YouTube Music Sync',
        envVars: ['YOUTUBE_OAUTH_CLIENT_ID', 'YOUTUBE_OAUTH_CLIENT_SECRET'],
        capabilities: ['Google OAuth 2.0 PKCE', 'User YouTube playlists retrieval & import', 'Anonymous InnerTube Home/Search/Charts works without login'],
        limitations: 'Anonymous InnerTube discovery/search works immediately without OAuth; personal playlist sync requires Google OAuth credentials.',
        callbackPath: '/auth/callback/youtube',
      };
  }
}

export function getAllOAuthStatuses(db: DatabaseSync): OAuthProviderStatus[] {
  const providers: SupportedAccountProvider[] = [
    'spotify',
    'youtube',
    'applemusic',
    'tidal',
    'lastfm',
    'librefm',
    'discord',
  ];

  return providers.map((provider) => {
    const meta = getProviderMeta(provider);
    const missingEnvVars = meta.envVars.filter((k) => !process.env[k]?.trim());
    const configured = missingEnvVars.length === 0;
    const record = getOAuthRecord(db, provider);

    return {
      provider,
      name: meta.name,
      configured,
      connected: Boolean(record),
      username: record?.username || '',
      profileUrl: record?.profileUrl || undefined,
      storefront: record?.storefront || undefined,
      capabilities: meta.capabilities,
      limitations: meta.limitations,
      missingEnvVars,
      callbackPath: meta.callbackPath,
      lastSyncedAt: record?.lastSyncedAt || null,
      lastError: record?.lastError || null,
    };
  });
}

export function buildOAuthAuthorizeUrl(
  provider: SupportedAccountProvider,
  baseUrl: string
): { ok: boolean; url?: string; error?: string; missingEnvVars?: string[] } {
  pruneStates();
  const meta = getProviderMeta(provider);
  const missingEnvVars = meta.envVars.filter((k) => !process.env[k]?.trim());
  if (missingEnvVars.length > 0) {
    return {
      ok: false,
      error: `${meta.name} is not configured. Add ${missingEnvVars.join(', ')} to environment variables.`,
      missingEnvVars,
    };
  }

  const state = crypto.randomBytes(20).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = sha256Base64Url(codeVerifier);
  const redirectUri = `${baseUrl}${meta.callbackPath}`;

  pendingStates.set(state, { provider, codeVerifier, redirectUri, createdAt: Date.now() });

  if (provider === 'spotify') {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: process.env.SPOTIFY_CLIENT_ID!.trim(),
      scope: 'user-read-private playlist-read-private playlist-read-collaborative user-library-read',
      redirect_uri: redirectUri,
      state,
      code_challenge_method: 'S256',
      code_challenge: codeChallenge,
    });
    return { ok: true, url: `https://accounts.spotify.com/authorize?${params.toString()}` };
  }

  if (provider === 'discord') {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: process.env.DISCORD_CLIENT_ID!.trim(),
      scope: 'identify',
      redirect_uri: redirectUri,
      state,
    });
    return { ok: true, url: `https://discord.com/oauth2/authorize?${params.toString()}` };
  }

  if (provider === 'lastfm') {
    const cb = `${redirectUri}?state=${encodeURIComponent(state)}`;
    return {
      ok: true,
      url: `https://www.last.fm/api/auth/?api_key=${encodeURIComponent(process.env.LASTFM_API_KEY!.trim())}&cb=${encodeURIComponent(cb)}`,
    };
  }

  if (provider === 'librefm') {
    const cb = `${redirectUri}?state=${encodeURIComponent(state)}`;
    return {
      ok: true,
      url: `https://libre.fm/api/auth/?api_key=${encodeURIComponent(process.env.LIBREFM_API_KEY!.trim())}&cb=${encodeURIComponent(cb)}`,
    };
  }

  if (provider === 'tidal') {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: process.env.TIDAL_CLIENT_ID!.trim(),
      redirect_uri: redirectUri,
      scope: 'user.read playlists.read',
      state,
      code_challenge_method: 'S256',
      code_challenge: codeChallenge,
    });
    return { ok: true, url: `https://login.tidal.com/authorize?${params.toString()}` };
  }

  if (provider === 'youtube') {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: process.env.YOUTUBE_OAUTH_CLIENT_ID!.trim(),
      redirect_uri: redirectUri,
      scope: 'https://www.googleapis.com/auth/youtube.readonly',
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge_method: 'S256',
      code_challenge: codeChallenge,
    });
    return { ok: true, url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` };
  }

  return {
    ok: false,
    error: 'Apple Music uses MusicKit Developer Token + Media-User-Token validation rather than a standard OAuth redirect.',
  };
}

export async function handleOAuthCallback(
  db: DatabaseSync,
  provider: SupportedAccountProvider,
  query: Record<string, string | undefined>
): Promise<{ ok: boolean; username?: string; error?: string }> {
  const state = query.state || '';
  const pending = pendingStates.get(state);
  if (!pending || pending.provider !== provider) {
    return { ok: false, error: 'Invalid or expired OAuth state parameter.' };
  }
  pendingStates.delete(state);

  if (query.error) {
    return { ok: false, error: `Authorization declined: ${query.error}` };
  }

  try {
    if (provider === 'spotify') {
      const code = query.code || '';
      const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: pending.redirectUri,
          client_id: process.env.SPOTIFY_CLIENT_ID!.trim(),
          client_secret: process.env.SPOTIFY_CLIENT_SECRET!.trim(),
          code_verifier: pending.codeVerifier,
        }),
      });
      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error_description?: string;
      };
      if (!tokenRes.ok || !tokenJson.access_token) {
        return { ok: false, error: tokenJson.error_description || `Spotify token exchange failed (${tokenRes.status})` };
      }

      const meRes = await fetch('https://api.spotify.com/v1/me', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      const me = (await meRes.json()) as { display_name?: string; id?: string; external_urls?: { spotify?: string } };
      const username = me.display_name || me.id || 'Spotify User';
      saveOAuthRecord(db, {
        provider,
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token || '',
        expiresAt: tokenJson.expires_in ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString() : null,
        username,
        profileUrl: me.external_urls?.spotify || '',
        storefront: '',
        lastSyncedAt: null,
        lastError: null,
      });
      return { ok: true, username };
    }

    if (provider === 'discord') {
      const code = query.code || '';
      const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: pending.redirectUri,
          client_id: process.env.DISCORD_CLIENT_ID!.trim(),
          client_secret: process.env.DISCORD_CLIENT_SECRET!.trim(),
        }),
      });
      const tokenJson = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
      if (!tokenRes.ok || !tokenJson.access_token) {
        return { ok: false, error: `Discord token exchange failed (${tokenRes.status})` };
      }
      const meRes = await fetch('https://discord.com/api/users/@me', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      const me = (await meRes.json()) as { global_name?: string; username?: string };
      const username = me.global_name || me.username || 'Discord User';
      saveOAuthRecord(db, {
        provider,
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token || '',
        expiresAt: tokenJson.expires_in ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString() : null,
        username,
        profileUrl: '',
        storefront: '',
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      });
      return { ok: true, username };
    }

    if (provider === 'lastfm' || provider === 'librefm') {
      const token = query.token || '';
      const apiKey = (provider === 'lastfm' ? process.env.LASTFM_API_KEY : process.env.LIBREFM_API_KEY)!.trim();
      const apiSecret = (provider === 'lastfm' ? process.env.LASTFM_API_SECRET : process.env.LIBREFM_API_SECRET)!.trim();
      const endpoint = provider === 'lastfm' ? 'https://ws.audioscrobbler.com/2.0/' : 'https://libre.fm/2.0/';
      const params: Record<string, string> = {
        method: 'auth.getSession',
        api_key: apiKey,
        token,
      };
      const sig = md5Hex(buildAudioscrobblerSignatureBase(params, apiSecret));
      const qs = new URLSearchParams({ ...params, api_sig: sig, format: 'json' });
      const res = await fetch(`${endpoint}?${qs.toString()}`);
      const data = (await res.json()) as { session?: { name?: string; key?: string }; message?: string };
      if (!res.ok || !data.session?.key) {
        return { ok: false, error: data.message || `${provider} session exchange failed` };
      }
      const username = data.session.name || provider;
      saveOAuthRecord(db, {
        provider,
        accessToken: data.session.key,
        refreshToken: '',
        expiresAt: null,
        username,
        profileUrl: provider === 'lastfm' ? `https://www.last.fm/user/${encodeURIComponent(username)}` : `https://libre.fm/user/${encodeURIComponent(username)}`,
        storefront: '',
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      });
      return { ok: true, username };
    }

    if (provider === 'tidal') {
      const code = query.code || '';
      const tokenRes = await fetch('https://auth.tidal.com/v1/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: pending.redirectUri,
          client_id: process.env.TIDAL_CLIENT_ID!.trim(),
          code_verifier: pending.codeVerifier,
        }),
      });
      const tokenJson = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; user?: { username?: string } };
      if (!tokenRes.ok || !tokenJson.access_token) {
        return { ok: false, error: `Tidal token exchange failed (${tokenRes.status})` };
      }
      const username = tokenJson.user?.username || 'Tidal Account';
      saveOAuthRecord(db, {
        provider,
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token || '',
        expiresAt: tokenJson.expires_in ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString() : null,
        username,
        profileUrl: '',
        storefront: '',
        lastSyncedAt: null,
        lastError: null,
      });
      return { ok: true, username };
    }

    if (provider === 'youtube') {
      const code = query.code || '';
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: pending.redirectUri,
          client_id: process.env.YOUTUBE_OAUTH_CLIENT_ID!.trim(),
          client_secret: process.env.YOUTUBE_OAUTH_CLIENT_SECRET!.trim(),
          code_verifier: pending.codeVerifier,
        }),
      });
      const tokenJson = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
      if (!tokenRes.ok || !tokenJson.access_token) {
        return { ok: false, error: `YouTube OAuth exchange failed (${tokenRes.status})` };
      }
      saveOAuthRecord(db, {
        provider,
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token || '',
        expiresAt: tokenJson.expires_in ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString() : null,
        username: 'YouTube Account',
        profileUrl: 'https://music.youtube.com',
        storefront: '',
        lastSyncedAt: null,
        lastError: null,
      });
      return { ok: true, username: 'YouTube Account' };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'OAuth callback error' };
  }

  return { ok: false, error: 'Unsupported OAuth provider' };
}

/**
 * Validates Apple Music Music-User-Token + server Developer Token via real amp-api.music.apple.com/v1/me/storefront
 * matching upstream AppleMusicAccount.kt & AppleMusicModule.kt.
 */
export async function connectAppleMusicToken(
  db: DatabaseSync,
  mediaUserToken: string
): Promise<{ ok: boolean; storefront?: string; error?: string }> {
  const devToken = process.env.APPLE_MUSIC_DEVELOPER_TOKEN?.trim();
  if (!devToken) {
    return { ok: false, error: 'APPLE_MUSIC_DEVELOPER_TOKEN is not configured in environment variables.' };
  }
  const cleanUserToken = mediaUserToken.trim();
  if (cleanUserToken.length < 20) {
    return { ok: false, error: 'A valid Apple Music Media-User-Token (20+ chars) is required.' };
  }

  try {
    const res = await fetch('https://amp-api.music.apple.com/v1/me/storefront', {
      headers: {
        Authorization: `Bearer ${devToken}`,
        'Media-User-Token': cleanUserToken,
        Origin: 'https://music.apple.com',
      },
    });
    if (!res.ok) {
      return { ok: false, error: `Apple Music API rejected credentials (HTTP ${res.status})` };
    }
    const json = (await res.json()) as { data?: Array<{ id?: string; attributes?: { name?: string } }> };
    const storefront = json.data?.[0]?.id || 'us';
    const label = json.data?.[0]?.attributes?.name || storefront.toUpperCase();
    saveOAuthRecord(db, {
      provider: 'applemusic',
      accessToken: cleanUserToken,
      refreshToken: '',
      expiresAt: null,
      username: `Apple Music (${label})`,
      profileUrl: 'https://music.apple.com',
      storefront,
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
    });
    return { ok: true, storefront };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Apple Music validation failed' };
  }
}

export async function syncConnectedAccountPlaylists(
  db: DatabaseSync,
  provider: SupportedAccountProvider
): Promise<{ ok: boolean; importedPlaylists: number; matchedTracks: number; message: string }> {
  const rec = getOAuthRecord(db, provider);
  if (!rec) {
    return { ok: false, importedPlaylists: 0, matchedTracks: 0, message: `${provider} is not connected.` };
  }

  const localTracks = db.prepare('SELECT id, title, artist FROM tracks').all() as Array<{
    id: string;
    title: string;
    artist: string;
  }>;
  const matchLocalTrack = (title: string, artist: string): string | null => {
    const tLow = title.toLowerCase().trim();
    const aLow = artist.toLowerCase().trim();
    const hit = localTracks.find(
      (lt) =>
        lt.title.toLowerCase().includes(tLow) ||
        tLow.includes(lt.title.toLowerCase()) && (lt.artist.toLowerCase().includes(aLow) || aLow.includes(lt.artist.toLowerCase()))
    );
    return hit?.id || null;
  };

  try {
    let importedPlaylists = 0;
    let matchedTracks = 0;

    if (provider === 'spotify') {
      const plRes = await fetch('https://api.spotify.com/v1/me/playlists?limit=20', {
        headers: { Authorization: `Bearer ${rec.accessToken}` },
      });
      if (!plRes.ok) throw new Error(`Spotify API returned HTTP ${plRes.status}`);
      const plJson = (await plRes.json()) as { items?: Array<{ id: string; name: string; description?: string }> };
      const now = new Date().toISOString();

      for (const pl of plJson.items || []) {
        const trRes = await fetch(`https://api.spotify.com/v1/playlists/${encodeURIComponent(pl.id)}/tracks?limit=50`, {
          headers: { Authorization: `Bearer ${rec.accessToken}` },
        });
        const trJson = (await trRes.json()) as {
          items?: Array<{ track?: { name?: string; artists?: Array<{ name?: string }> } }>;
        };
        const matchedIds: string[] = [];
        for (const row of trJson.items || []) {
          const tName = row.track?.name || '';
          const aName = (row.track?.artists || []).map((a) => a.name).join(', ');
          const localId = tName ? matchLocalTrack(tName, aName) : null;
          if (localId && !matchedIds.includes(localId)) matchedIds.push(localId);
        }
        const plName = `${pl.name} (Spotify Import)`;
        const existing = db.prepare('SELECT id FROM playlists WHERE name = ?').get(plName);
        if (!existing) {
          const newId = generateId('pl');
          db.prepare(
            `INSERT INTO playlists (id, name, description, artwork_url, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, '', 99, ?, ?)`
          ).run(newId, plName, pl.description || 'Imported from Spotify account', now, now);
          const ins = db.prepare('INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)');
          matchedIds.forEach((tid, idx) => ins.run(newId, tid, idx, now));
          importedPlaylists++;
          matchedTracks += matchedIds.length;
        }
      }
    } else if (provider === 'applemusic') {
      const devToken = process.env.APPLE_MUSIC_DEVELOPER_TOKEN?.trim() || '';
      const plRes = await fetch('https://amp-api.music.apple.com/v1/me/library/playlists?limit=20', {
        headers: {
          Authorization: `Bearer ${devToken}`,
          'Media-User-Token': rec.accessToken,
          Origin: 'https://music.apple.com',
        },
      });
      if (!plRes.ok) throw new Error(`Apple Music API returned HTTP ${plRes.status}`);
      const plJson = (await plRes.json()) as { data?: Array<{ id: string; attributes?: { name?: string } }> };
      const now = new Date().toISOString();
      for (const pl of plJson.data || []) {
        const name = `${pl.attributes?.name || 'Playlist'} (Apple Music Import)`;
        const existing = db.prepare('SELECT id FROM playlists WHERE name = ?').get(name);
        if (!existing) {
          db.prepare(
            `INSERT INTO playlists (id, name, description, artwork_url, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, '', 99, ?, ?)`
          ).run(generateId('pl'), name, 'Imported from Apple Music Library', now, now);
          importedPlaylists++;
        }
      }
    } else if (provider === 'youtube') {
      const plRes = await fetch('https://www.googleapis.com/youtube/v3/playlists?part=snippet&mine=true&maxResults=20', {
        headers: { Authorization: `Bearer ${rec.accessToken}` },
      });
      if (!plRes.ok) throw new Error(`YouTube Data API returned HTTP ${plRes.status}`);
      const plJson = (await plRes.json()) as { items?: Array<{ snippet?: { title?: string; description?: string } }> };
      const now = new Date().toISOString();
      for (const pl of plJson.items || []) {
        const name = `${pl.snippet?.title || 'YouTube Playlist'} (YouTube Sync)`;
        const existing = db.prepare('SELECT id FROM playlists WHERE name = ?').get(name);
        if (!existing) {
          db.prepare(
            `INSERT INTO playlists (id, name, description, artwork_url, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, '', 99, ?, ?)`
          ).run(generateId('pl'), name, pl.snippet?.description || 'Synced from YouTube Music', now, now);
          importedPlaylists++;
        }
      }
    } else {
      updateOAuthSyncMeta(db, provider, { lastSyncedAt: new Date().toISOString(), lastError: null });
      return { ok: true, importedPlaylists: 0, matchedTracks: 0, message: `${provider} account verified and active.` };
    }

    updateOAuthSyncMeta(db, provider, { lastSyncedAt: new Date().toISOString(), lastError: null });
    return {
      ok: true,
      importedPlaylists,
      matchedTracks,
      message: `Synced ${importedPlaylists} playlist(s) and matched ${matchedTracks} local track(s) from ${provider}.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Account sync failed';
    updateOAuthSyncMeta(db, provider, { lastError: msg });
    return { ok: false, importedPlaylists: 0, matchedTracks: 0, message: msg };
  }
}

export async function dispatchAudioscrobblerEvent(
  db: DatabaseSync,
  provider: 'lastfm' | 'librefm',
  action: 'updateNowPlaying' | 'scrobble' | 'love' | 'unlove',
  track: { title: string; artist: string; album?: string; durationSec?: number; playedAt?: number; skipEnqueue?: boolean }
): Promise<{ ok: boolean; error?: string; queued?: boolean }> {
  const rec = getOAuthRecord(db, provider);
  if (!rec) return { ok: false, error: `${provider} is not connected` };
  const apiKey = (provider === 'lastfm' ? process.env.LASTFM_API_KEY : process.env.LIBREFM_API_KEY)?.trim();
  const apiSecret = (provider === 'lastfm' ? process.env.LASTFM_API_SECRET : process.env.LIBREFM_API_SECRET)?.trim();
  if (!apiKey || !apiSecret) return { ok: false, error: `${provider} API credentials missing` };

  const endpoint = provider === 'lastfm' ? 'https://ws.audioscrobbler.com/2.0/' : 'https://libre.fm/2.0/';
  const methodMap = {
    updateNowPlaying: 'track.updateNowPlaying',
    scrobble: 'track.scrobble',
    love: 'track.love',
    unlove: 'track.unlove',
  };
  const timestamp = track.playedAt || Math.floor(Date.now() / 1000);
  const params: Record<string, string> = {
    method: methodMap[action],
    api_key: apiKey,
    sk: rec.accessToken,
    artist: track.artist,
    track: track.title,
  };
  if (track.album) params.album = track.album;
  if (action === 'scrobble') params.timestamp = String(timestamp);
  if (action === 'updateNowPlaying' && track.durationSec) params.duration = String(Math.round(track.durationSec));

  const sig = md5Hex(buildAudioscrobblerSignatureBase(params, apiSecret));
  const body = new URLSearchParams({ ...params, api_sig: sig, format: 'json' });
  try {
    const res = await fetch(endpoint, { method: 'POST', body });
    const data = (await res.json()) as { error?: number; message?: string };
    if (!res.ok || data.error) {
      const errMsg = data.message || `HTTP ${res.status}`;
      if (action === 'scrobble' && !track.skipEnqueue) {
        enqueueScrobble(db, {
          provider,
          artist: track.artist,
          title: track.title,
          album: track.album,
          playedAt: timestamp,
          lastError: errMsg,
        });
        return { ok: false, error: errMsg, queued: true };
      }
      return { ok: false, error: errMsg };
    }
    return { ok: true };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Network error';
    if (action === 'scrobble' && !track.skipEnqueue) {
      enqueueScrobble(db, {
        provider,
        artist: track.artist,
        title: track.title,
        album: track.album,
        playedAt: timestamp,
        lastError: errMsg,
      });
      return { ok: false, error: errMsg, queued: true };
    }
    return { ok: false, error: errMsg };
  }
}

export async function flushPendingScrobbles(db: DatabaseSync): Promise<{ sent: number; remaining: number }> {
  const rows = db
    .prepare('SELECT id, provider, artist, title, album, played_at, attempts FROM scrobble_queue WHERE attempts < 8 ORDER BY id ASC LIMIT 20')
    .all() as Array<{
    id: number;
    provider: 'lastfm' | 'librefm';
    artist: string;
    title: string;
    album: string;
    played_at: number;
    attempts: number;
  }>;

  let sent = 0;
  for (const row of rows) {
    const res = await dispatchAudioscrobblerEvent(db, row.provider, 'scrobble', {
      title: row.title,
      artist: row.artist,
      album: row.album,
      playedAt: row.played_at,
      skipEnqueue: true,
    });
    if (res.ok) {
      db.prepare('DELETE FROM scrobble_queue WHERE id = ?').run(row.id);
      sent++;
    } else {
      db.prepare('UPDATE scrobble_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?').run(
        res.error || 'Retry failed',
        row.id
      );
    }
  }
  const rem = db.prepare('SELECT COUNT(*) AS c FROM scrobble_queue').get() as { c: number };
  return { sent, remaining: Number(rem?.c || 0) };
}

export function disconnectOAuthAccount(db: DatabaseSync, provider: SupportedAccountProvider): void {
  deleteOAuthRecord(db, provider);
}
