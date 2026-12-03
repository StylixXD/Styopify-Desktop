import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { parseYouTubeCookiesInput } from '../../core/spotdlLogic';
import type { YouTubeCookiesStatus } from '../../core/types';
import { deleteOAuthRecord, getOAuthRecord, saveOAuthRecord } from './oauthVault';

const PROVIDER_KEY = 'youtube_cookies';
const MAX_COOKIE_INPUT_BYTES = 256 * 1024;

interface StoredCookiePayload {
  cookieHeader: string;
  netscapeText: string;
  sapisid: string | null;
  cookieCount: number;
}

function readStoredPayload(db: DatabaseSync): { payload: StoredCookiePayload; updatedAt: string | null } | null {
  const rec = getOAuthRecord(db, PROVIDER_KEY);
  if (!rec || !rec.accessToken) return null;
  try {
    const parsed = JSON.parse(rec.accessToken) as StoredCookiePayload;
    if (!parsed || typeof parsed.cookieHeader !== 'string' || !parsed.cookieHeader) return null;
    return { payload: parsed, updatedAt: rec.lastSyncedAt };
  } catch {
    return null;
  }
}

export function getYouTubeCookiesStatus(db: DatabaseSync): YouTubeCookiesStatus {
  const stored = readStoredPayload(db);
  if (!stored) {
    return {
      configured: false,
      cookieCount: 0,
      hasSapisid: false,
      updatedAt: null,
    };
  }
  return {
    configured: true,
    cookieCount: stored.payload.cookieCount,
    hasSapisid: Boolean(stored.payload.sapisid),
    updatedAt: stored.updatedAt,
  };
}

export function saveYouTubeCookies(
  db: DatabaseSync,
  rawInput: string
): { ok: boolean; status: YouTubeCookiesStatus; error?: string } {
  if (Buffer.byteLength(rawInput || '', 'utf8') > MAX_COOKIE_INPUT_BYTES) {
    return {
      ok: false,
      status: getYouTubeCookiesStatus(db),
      error: 'Cookie input exceeds maximum allowed size (256 KB).',
    };
  }

  const parsed = parseYouTubeCookiesInput(rawInput);
  if (parsed.cookieCount === 0 || !parsed.cookieHeader) {
    return {
      ok: false,
      status: getYouTubeCookiesStatus(db),
      error:
        'No valid YouTube or Google cookies found. Paste a Netscape cookies.txt export or a Cookie header string (e.g. SAPISID=...; SID=...).',
    };
  }

  const payload: StoredCookiePayload = {
    cookieHeader: parsed.cookieHeader,
    netscapeText: parsed.netscapeText,
    sapisid: parsed.sapisid,
    cookieCount: parsed.cookieCount,
  };

  const now = new Date().toISOString();
  saveOAuthRecord(db, {
    provider: PROVIDER_KEY,
    accessToken: JSON.stringify(payload),
    refreshToken: '',
    expiresAt: null,
    username: `YouTube Cookies (${parsed.cookieCount})`,
    profileUrl: '',
    storefront: '',
    lastSyncedAt: now,
    lastError: null,
  });

  return {
    ok: true,
    status: {
      configured: true,
      cookieCount: parsed.cookieCount,
      hasSapisid: Boolean(parsed.sapisid),
      updatedAt: now,
    },
  };
}

export function clearYouTubeCookies(db: DatabaseSync): YouTubeCookiesStatus {
  deleteOAuthRecord(db, PROVIDER_KEY);
  return {
    configured: false,
    cookieCount: 0,
    hasSapisid: false,
    updatedAt: null,
  };
}

export function buildSapisidHash(sapisid: string, origin: string, timestampSec?: number): string {
  const ts = timestampSec ?? Math.floor(Date.now() / 1000);
  const digest = crypto.createHash('sha1').update(`${ts} ${sapisid} ${origin}`).digest('hex');
  return `SAPISIDHASH ${ts}_${digest}`;
}

export function getYouTubeAuthHeaders(db: DatabaseSync | undefined, origin: string): Record<string, string> {
  if (!db) return {};
  const stored = readStoredPayload(db);
  if (!stored) return {};
  const headers: Record<string, string> = {
    Cookie: stored.payload.cookieHeader,
  };
  if (stored.payload.sapisid) {
    headers.Authorization = buildSapisidHash(stored.payload.sapisid, origin);
    headers['X-Origin'] = origin;
  }
  return headers;
}

/**
 * Safely writes optional encrypted Netscape cookies to a mode-0600 temp file for yt-dlp/spotdl CLI,
 * then unconditionally deletes it immediately after the callback finishes.
 */
export async function withTempYouTubeCookieFile<T>(
  db: DatabaseSync | undefined,
  fn: (cookieFilePath: string | null) => Promise<T>
): Promise<T> {
  if (!db) return fn(null);
  const stored = readStoredPayload(db);
  if (!stored || !stored.payload.netscapeText) {
    return fn(null);
  }
  const tmpFile = path.join(os.tmpdir(), `styopify-yt-cookies-${crypto.randomBytes(12).toString('hex')}.txt`);
  fs.writeFileSync(tmpFile, stored.payload.netscapeText, { encoding: 'utf8', mode: 0o600 });
  try {
    return await fn(tmpFile);
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup errors
    }
  }
}
