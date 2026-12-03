/**
 * Styopify Public Discord Rich Presence Application Identity Configuration.
 *
 * Architecture modeled after LastWave Desktop's local IPC approach:
 * - Basic local Discord Rich Presence uses a public Discord Application ID
 *   (NOT a secret — never bundle Client Secrets, bot tokens, or user tokens).
 * - End users never enter a Discord Application ID manually in Settings.
 * - Release maintainers register a dedicated "Styopify" application at
 *   https://discord.com/developers/applications and stamp its numeric
 *   Application ID via STYOPIFY_DISCORD_APP_ID at build/package time (or directly
 *   in BUNDLED_STYOPIFY_DISCORD_APP_ID below).
 * - Never reuse another project's Application ID (e.g. LastWave's ID) and never
 *   fabricate a fake numeric ID (Discord rejects unregistered IDs with OP_CLOSE 4000).
 */

export const BUNDLED_STYOPIFY_DISCORD_APP_ID = '1577913808691662990';

/** Public fallback badge URL (hosted icon for registered Styopify Discord application). */
export const STYOPIFY_DISCORD_LOGO_URL =
  'https://cdn.discordapp.com/app-icons/1577913808691662990/9214a7c9e920e5ec1803f39373b6d14c.png';

/**
 * Validates that a Discord Application ID is a genuine 17–20 digit snowflake string.
 */
export function isValidDiscordApplicationId(value: string | undefined | null): boolean {
  if (!value) return false;
  const digits = value.trim();
  return /^\d{17,20}$/.test(digits);
}

/**
 * Resolves the active Styopify Discord Application ID from:
 * 1. Build/runtime environment variable (`STYOPIFY_DISCORD_APP_ID` or legacy `STYOPIFY_DISCORD_CLIENT_ID`)
 * 2. The bundled public constant (`BUNDLED_STYOPIFY_DISCORD_APP_ID`)
 * 3. Optional internal/test override (not exposed in normal user settings)
 */
export function resolveStyopifyDiscordAppId(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
  overrideId?: string
): { appId: string; source: 'bundled' | 'env' | 'override' | 'unconfigured' } {
  const cleanOverride = (overrideId || '').replace(/[^0-9]/g, '');
  if (isValidDiscordApplicationId(cleanOverride)) {
    return { appId: cleanOverride, source: 'override' };
  }

  const envId = (
    env.STYOPIFY_DISCORD_APP_ID ||
    env.STYOPIFY_DISCORD_CLIENT_ID ||
    ''
  ).replace(/[^0-9]/g, '');
  if (isValidDiscordApplicationId(envId)) {
    return { appId: envId, source: 'env' };
  }

  const bundled = BUNDLED_STYOPIFY_DISCORD_APP_ID.replace(/[^0-9]/g, '');
  if (isValidDiscordApplicationId(bundled)) {
    return { appId: bundled, source: 'bundled' };
  }

  return { appId: '', source: 'unconfigured' };
}
