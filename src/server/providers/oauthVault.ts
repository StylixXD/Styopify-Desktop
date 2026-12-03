import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from '../db';

let cachedPersistentKey: Buffer | null = null;

/**
 * Resolves a stable 32-byte AES-256-GCM encryption key:
 * 1) Explicit STYOPIFY_SECRET_KEY (or legacy MOCHY_SECRET_KEY) environment variable
 * 2) Persistent machine-local 0600 keyfile under DATA_DIR, safely migrating from
 *    legacy `.mochy-vault.key` to `.styopify-vault.key` without losing saved tokens.
 */
function getEncryptionKey(): Buffer {
  const envKey = process.env.STYOPIFY_SECRET_KEY?.trim() || process.env.MOCHY_SECRET_KEY?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  if (cachedPersistentKey) return cachedPersistentKey;

  const keyFile = path.join(DATA_DIR, '.styopify-vault.key');
  const legacyKeyFile = path.join(DATA_DIR, '.mochy-vault.key');
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(keyFile) && fs.existsSync(legacyKeyFile)) {
      const legacyHex = fs.readFileSync(legacyKeyFile, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(legacyHex)) {
        fs.writeFileSync(keyFile, legacyHex, { mode: 0o600 });
        try {
          fs.chmodSync(keyFile, 0o600);
        } catch {
          // Windows does not enforce POSIX chmod modes
        }
        cachedPersistentKey = Buffer.from(legacyHex, 'hex');
        return cachedPersistentKey;
      }
    }
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedPersistentKey = Buffer.from(hex, 'hex');
        return cachedPersistentKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
    try {
      fs.chmodSync(keyFile, 0o600);
    } catch {
      // Windows does not enforce POSIX chmod modes
    }
    cachedPersistentKey = generated;
    return cachedPersistentKey;
  } catch {
    cachedPersistentKey = crypto.randomBytes(32);
    return cachedPersistentKey;
  }
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string): string | null {
  try {
    const parts = payload.split(':');
    const [ivHex, tagHex, dataHex] = parts[0] === 'v1' ? parts.slice(1) : parts;
    if (!ivHex || !tagHex || !dataHex) return null;
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}

export interface StoredOAuthRecord {
  provider: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: string | null;
  username: string;
  profileUrl: string;
  storefront: string;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export function saveOAuthRecord(db: DatabaseSync, rec: StoredOAuthRecord): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO oauth_tokens (
       provider, access_token_enc, refresh_token_enc, expires_at,
       username, profile_url, storefront, last_synced_at, last_error, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider) DO UPDATE SET
       access_token_enc = excluded.access_token_enc,
       refresh_token_enc = excluded.refresh_token_enc,
       expires_at = excluded.expires_at,
       username = excluded.username,
       profile_url = excluded.profile_url,
       storefront = excluded.storefront,
       last_synced_at = excluded.last_synced_at,
       last_error = excluded.last_error,
       updated_at = excluded.updated_at`
  ).run(
    rec.provider,
    encryptSecret(rec.accessToken),
    rec.refreshToken ? encryptSecret(rec.refreshToken) : '',
    rec.expiresAt,
    rec.username,
    rec.profileUrl,
    rec.storefront,
    rec.lastSyncedAt,
    rec.lastError,
    now
  );
}

export function getOAuthRecord(db: DatabaseSync, provider: string): StoredOAuthRecord | null {
  const row = db.prepare('SELECT * FROM oauth_tokens WHERE provider = ?').get(provider) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  const accessToken = decryptSecret(String(row.access_token_enc || ''));
  if (!accessToken) return null;
  const refreshEnc = String(row.refresh_token_enc || '');
  const refreshToken = refreshEnc ? decryptSecret(refreshEnc) || '' : '';

  return {
    provider: String(row.provider),
    accessToken,
    refreshToken,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    username: String(row.username || ''),
    profileUrl: String(row.profile_url || ''),
    storefront: String(row.storefront || ''),
    lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
  };
}

export function updateOAuthSyncMeta(
  db: DatabaseSync,
  provider: string,
  meta: { lastSyncedAt?: string | null; lastError?: string | null }
): void {
  db.prepare(
    `UPDATE oauth_tokens SET last_synced_at = COALESCE(?, last_synced_at), last_error = ?, updated_at = ? WHERE provider = ?`
  ).run(meta.lastSyncedAt ?? null, meta.lastError ?? null, new Date().toISOString(), provider);
}

export function deleteOAuthRecord(db: DatabaseSync, provider: string): void {
  db.prepare('DELETE FROM oauth_tokens WHERE provider = ?').run(provider);
}
