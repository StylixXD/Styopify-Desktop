# Privacy Policy

**Effective date:** 2026-12-03
**Applies to:** Styopify Desktop 1.2.x

Styopify is a local-first desktop application. It does not include telemetry,
analytics SDKs, advertising SDKs or crash-reporting services. The project does
not operate a server that receives your listening data.

This document explains what is stored on your device and what network requests
the application can make. It describes the source code in this repository; a
modified build may behave differently.

## Data stored on your device

Depending on which features you use, Styopify may store:

- **Library database:** track metadata, file paths, playlists, liked tracks,
  playback state, settings, listening history and statistics in
  `styopify.sqlite`.
- **Library files:** if you choose **Copy to Managed Library**, copies of
  imported audio files in the configured library directory. If you choose
  **Index in Place**, the original files stay where they are and only their paths
  are stored.
- **Artwork and stream caches:** cached cover art and temporary audio data.
- **OAuth tokens and cookies:** access tokens, refresh tokens and YouTube cookie
  data for integrations you explicitly connect. Tokens and cookies are encrypted
  with AES-256-GCM before being stored in SQLite.
- **Vault key:** a machine-local 32-byte key in `.styopify-vault.key`, created
  with mode `0600` where the operating system supports POSIX permissions. If you
  set `STYOPIFY_SECRET_KEY`, that value is used to derive the key instead.
- **Logs and window state:** startup logs, floating-lyrics position and similar
  local preferences.
- **Backups:** JSON backups you explicitly export. The export strips fields
  whose names match token, secret, password, cookie, API-key, auth, credential,
  session-key or private-key patterns.

In the packaged desktop application these files live under Electron's
`userData` directory. In development mode the defaults are `./data` and
`./library-media`. You can override them with `STYOPIFY_DATA_DIR` and
`STYOPIFY_LIBRARY_DIR`.

You can delete this data by removing the data directory while Styopify is
closed. Uninstalling the application may leave the data directory behind.

## Network requests

Styopify makes network requests only when needed for the features you use. These
can include:

- **Catalog search and discovery:** YouTube Music/InnerTube, JioSaavn,
  Monochrome and SoundCloud endpoints.
- **Streaming and downloads:** provider media hosts, including signed URLs that
  expire.
- **Lyrics:** LRCLIB, Better Lyrics/YouLyPlus, Unison, KuGou, DirectLyrics,
  YouTube Music and other configured lyrics sources.
- **Artwork and metadata:** provider image and metadata hosts, Wikipedia and
  Wikidata for artist information.
- **OAuth and account connections:** Spotify, Discord, Tidal, Apple Music,
  YouTube/Google and other providers you explicitly connect.
- **Scrobbling:** Last.fm and Libre.fm if you configure them.
- **Discord Rich Presence:** a local IPC socket to the Discord desktop client using the bundled public Styopify Application ID (`1577913808691662990`). Presence data is sent only locally to the running Discord desktop client.
- **Fonts:** the interface loads Bricolage Grotesque, JetBrains Mono, Outfit,
  Plus Jakarta Sans and Noto Sans Arabic from Google Fonts. This means a request
  to `fonts.googleapis.com` and `fonts.gstatic.com` occurs when the interface
  loads, even if you do not use an online music feature.
- **Update or release links:** if you open a release or documentation link, your
  browser or the Electron shell contacts GitHub.

These requests are subject to the privacy policies and terms of the respective
providers. Styopify does not control those services and does not receive a copy
of your data from them.

## Cookies and credentials

- YouTube cookie import is optional and intended for age-restricted or
  otherwise restricted tracks. Imported cookies are stored encrypted in the
  local database.
- OAuth tokens are stored encrypted. The encryption key is local to your machine.
- Styopify does not send your cookies or tokens to the project maintainers.
- Do not share your database, vault key or exported cookies with anyone.

## Discord Rich Presence

Discord Rich Presence is optional. When enabled, Styopify sends the current
track title, artist, album, playback position and related state to the local
Discord client. Discord then decides what to display according to your Discord
privacy settings. You can disable Rich Presence in Styopify's settings.

## Scrobbling

Last.fm and Libre.fm scrobbling are optional. When enabled, Styopify sends
listening events to the selected service using the credentials you provide.
Those services have their own privacy policies.

## Children

Styopify is not directed at children. The application does not knowingly collect
personal information from anyone. Third-party services you connect may have
their own age requirements.

## Data sharing

The project does not sell, rent or share your personal data. Data leaves your
device only through the third-party requests described above or through files you
choose to export or share.

## Security

The local server binds to `127.0.0.1` by default and requires a per-launch token
for mutating API requests. See [SECURITY.md](SECURITY.md) for the security model
and reporting process.

No system is perfectly secure. If you believe your data or credentials have been
compromised, rotate the affected credentials, remove the relevant integration,
and follow the security reporting process.

## Changes to this policy

Material changes will be documented in `CHANGELOG.md` and in the release notes.
The effective date at the top of this file will be updated.

## Contact

For privacy questions that are not security vulnerabilities, open a GitHub issue
using the question template. For security issues, follow
[SECURITY.md](SECURITY.md).
