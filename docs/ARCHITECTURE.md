# Architecture

Overview of Styopify Desktop (`1.2.1`).

## Overview

```text
┌────────────────────────────────────────────────────────────────────┐
│ Electron main process (electron/main.mjs)                          │
│  • single-instance lock, window/tray lifecycle                     │
│  • generates a random per-launch API token                         │
│  • starts the bundled Express server on 127.0.0.1:<ephemeral port> │
│  • hosts the native Floating Lyrics BrowserWindow                  │
└───────────────┬────────────────────────────────────────────────────┘
                │ imports dist-server/server.mjs
                ▼
┌────────────────────────────────────────────────────────────────────┐
│ Express server (server.ts + src/server/)                           │
│  • serves the built SPA from dist/                                 │
│  • SQLite via node:sqlite (src/server/db.ts)                       │
│  • library scanner, downloads, stream proxy, lyrics, providers     │
│  • local API token + same-origin checks for mutating routes        │
└───────────────┬────────────────────────────────────────────────────┘
                │ HTTP on loopback
                ▼
┌────────────────────────────────────────────────────────────────────┐
│ Renderer (React 19 SPA in src/)                                    │
│  • App.tsx routes and global player state                          │
│  • src/audio/audioEngine.ts dual-deck Web Audio engine             │
│  • src/api/client.ts fetches /api/* with X-Styopify-Token          │
│  • preload.cjs exposes only the token and floating-lyrics controls │
└────────────────────────────────────────────────────────────────────┘
```

## Process boundaries

### Electron main process

`electron/main.mjs` is the only process with full Node.js and Electron access.

Responsibilities:

- Acquire the single-instance lock and restore the existing window on a second
  launch.
- Generate a 32-byte random token per launch and expose it to the server through
  `STYOPIFY_LOCAL_TOKEN`.
- Set `STYOPIFY_DATA_DIR`, `STYOPIFY_LIBRARY_DIR`, `STYOPIFY_DIST_DIR` and
  `STYOPIFY_DESKTOP_LOCAL=1`, then import `dist-server/server.mjs` and call
  `startServer({ port: 0, host: '127.0.0.1' })`.
- Create the main `BrowserWindow` with `contextIsolation: true`,
  `nodeIntegration: false` and `sandbox: true`.
- Create the optional floating-lyrics window with the same isolation settings.
- Register tray actions, media-key handling, global shortcuts and window
  lifecycle behaviour.
- Clamp the floating window to the active display work area and persist its
  position.
- Open external links in the user's browser; the main window cannot navigate
  away from the bundled local app.
- Close the server and windows cleanly on quit.

The renderer preload is `electron/preload.cjs`. It is CommonJS because Electron's
sandboxed preload environment does not support ESM preload scripts. It exposes
only:

- `apiToken`
- floating-lyrics window controls and event subscriptions
- local file/folder picker calls
- restore/quit actions

It does not expose `ipcRenderer`, `require`, filesystem APIs or arbitrary IPC.

### Local server

`server.ts` owns the Express app and all API routes. It is bundled by esbuild into
`dist-server/server.mjs` for packaging. In development it can load Vite
middleware; in production it serves `dist/` as static files and falls back to
`index.html` for SPA routes.

The server is bound to loopback by default. `STYOPIFY_BIND_HOST` is an explicit
advanced override; binding to a LAN interface is not the supported default.

### Renderer

The renderer is a React 19 single-page application. `src/App.tsx` owns navigation,
the current queue, player state and page transitions. The audio engine is a
singleton in `src/audio/audioEngine.ts`; the YouTube fallback deck is in
`src/audio/youtubeEmbedDeck.ts`.

The renderer never reads the SQLite database directly. It calls the local HTTP
API. The API client attaches `X-Styopify-Token` from the preload bridge.

## Server modules

| Module | Responsibility |
| --- | --- |
| `src/server/db.ts` | Schema creation, migrations, queries, defaults, presets, settings, playback state, OAuth records |
| `src/server/libraryScanner.ts` | File discovery, metadata extraction, import, duplicate detection, folder watchers, path authorisation |
| `src/server/downloadManager.ts` | Download queue, retries, transcoding, library insertion |
| `src/server/ffmpegRuntime.ts` | FFmpeg detection and encoder capability probing |
| `src/server/providers/innertube.ts` | YouTube Music search, browse, home feed and stream resolution |
| `src/server/providers/jiosaavn.ts` | JioSaavn search and trending |
| `src/server/providers/monochrome.ts` | Monochrome catalog and stream handling |
| `src/server/providers/soundcloud.ts` | SoundCloud stream resolution |
| `src/server/providers/lyricsProviders.ts` | Multi-provider lyrics lookup, caching and translation |
| `src/server/providers/accounts.ts` | OAuth account connection, playlist sync and scrobbling |
| `src/server/providers/oauthVault.ts` | AES-256-GCM encryption for stored tokens |
| `src/server/providers/discordRpc.ts` | Local Discord IPC Rich Presence |
| `src/server/providers/healthCheck.ts` | Provider reachability probes |
| `src/server/providers/spotdl.ts` | Optional spotdl/yt-dlp tool integration and stream resolution |
| `src/server/providers/youtubeCookies.ts` | Optional encrypted YouTube cookie storage |

## Data model

The SQLite schema is created and migrated in `src/server/db.ts` using
`schema_migrations`. Tables:

- `tracks` — local and online track records, file paths, hashes, metadata,
  artwork, liked/missing flags and source identity.
- `tracks_fts` — FTS5 index for library search.
- `playlists`, `playlist_tracks` — playlists and ordering.
- `listening_history` — playback events and statistics.
- `audio_presets` — Audio Lab presets.
- `modules` — installed module manifests and granted permissions.
- `settings` — key/value application settings.
- `playback_state` — persisted queue, current track, position and mode.
- `watched_folders` — indexed folders and watch mode.
- `search_history` — recent searches.
- `integrations` — Discord, scrobbling and provider configuration.
- `oauth_tokens` — encrypted access/refresh tokens and cookie payloads.
- `scrobble_queue` — offline-resilient scrobble retries.
- `downloads` — download jobs and progress.
- `track_source_identities` — provider IDs mapped to local tracks.

The database is local to the user. There is no project-operated sync service.

## Local API groups

The server exposes roughly 70 routes under `/api`. The main groups are:

- `/api/bootstrap` — initial state for the SPA.
- `/api/audio/:trackId` — local audio streaming with HTTP Range support.
- `/api/artwork/:filename` — confined artwork cache reads.
- `/api/library/*` — scan, import, import-paths and scan status.
- `/api/tracks/*` — metadata updates, export, online enrichment.
- `/api/playlists/*` — playlist CRUD, URL import, download.
- `/api/search/*`, `/api/discover/*` — unified search, moods and discovery.
- `/api/providers/*` — search, suggestions, stream resolution, cookies and
  health checks.
- `/api/lyrics/*` — fetch, translate and cache management.
- `/api/downloads/*` — queue, retry and delete.
- `/api/presence/*` — Discord/now-playing presence state.
- `/api/oauth/*`, `/api/accounts/*` — account connection and sync.
- `/api/settings`, `/api/backup/*`, `/api/stats` — settings, backup and stats.
- `/api/modules/*` — module manifest management.

Mutating routes require the per-launch token and a same-origin request. Sensitive
read routes (backup, OAuth, YouTube cookie status) also require the token. Local
audio and artwork reads are confined to the library and artwork cache but are not
token-protected because HTML media elements cannot attach custom headers. This is
a documented loopback trust-boundary limitation.

## Playback path

1. The renderer asks the server to resolve a track.
2. Local tracks are served from `/api/audio/:trackId` with Range requests.
3. Online tracks are resolved through `/api/providers/resolve-stream` and streamed
   through `/api/providers/stream-proxy`, with allowlisted hosts, expiry checks
   and fallback sources.
4. If server-side resolution fails, the renderer can use the YouTube IFrame
   fallback deck.
5. The audio engine applies the Audio Lab graph: preamp, EQ, bass shelf, reverb,
   stem crossover, spatial panning, mixer buses and output device selection.
6. Playback state is persisted to SQLite and broadcast to the floating-lyrics
   window and Discord presence.

## Security boundaries

- Renderer → preload: context-isolated, allowlisted bridge only.
- Renderer → server: loopback HTTP with token and same-origin checks for
  mutating requests.
- Server → provider: SSRF allowlist, private/loopback blocking, HTTPS/HTTP only,
  signed-URL expiry validation.
- Server → filesystem: library and artwork path confinement.
- Server → secrets: OAuth tokens and cookies encrypted with AES-256-GCM; backup
  export strips secret-like keys.
- External links: opened in the system browser, not inside the app window.

See [SECURITY.md](../SECURITY.md) and
[KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) for the residual risks.

## Build and packaging

- `npm run build` → Vite builds `dist/`.
- `npm run build:server` → esbuild bundles `server.ts` and `src/server/` into
  `dist-server/server.mjs`; `vite` is external because it is only needed in
  development.
- `npm run build:desktop` → both of the above.
- `electron-builder.yml` packages `dist/`, `dist-server/`, `electron/`,
  `build/icon.png`, `package.json`, `LICENSE` and `THIRD_PARTY_NOTICES.md`.
- Linux targets: `deb`, `rpm`, `AppImage`, `tar.gz`.
- Windows targets: NSIS installer and portable `zip`.

`asar` is disabled because the server is loaded as an ES module from
`dist-server/server.mjs` and the app expects ordinary files on disk. This is a
deliberate packaging choice, not an asar optimisation.

## Development versus production

| Concern | Development (`npm run dev`) | Packaged app |
| --- | --- | --- |
| Server entry | `server.ts` via `tsx` | `dist-server/server.mjs` |
| Frontend | Vite middleware | Static `dist/` |
| Bind | `127.0.0.1:3000` | `127.0.0.1:<ephemeral>` |
| API token | Optional unless set | Generated per launch |
| Data directory | `./data` | Electron `userData` |
| Library directory | `./library-media` | `userData/library` |
| Sandbox | Electron default | Electron default; explicit opt-out env |

## Design constraints

- The app must work without an account for local playback and library use.
- Online providers are unofficial and can change or disappear; they are isolated
  behind provider modules and health checks.
- The app does not bypass DRM or paywalls.
- Pure logic belongs in `src/core/` so it can be tested without Electron or a
  network.
- The local server must not be exposed to the network by default.
