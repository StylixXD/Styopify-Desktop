# Development Guide

## Requirements

- Node.js **22.5 or newer** (`node:sqlite` is required)
- npm
- Optional: FFmpeg (download transcoding; required for `npm run icons`)
- Linux desktop libraries for Electron testing
- Windows 10+ for Windows packaging and runtime testing

The repository includes `package-lock.json`; use `npm ci` for reproducible
installs.

## Setup

```bash
git clone https://github.com/StylixXD/styopify-desktop.git
cd styopify-desktop
npm ci
npm run dev
```

Open <http://localhost:3000>. In development, Express serves the API and Vite
middleware serves the frontend with hot reload.

If you prefer to run the production-style build locally:

```bash
npm run build:desktop
npm start
```

`npm start` runs `tsx server.ts` with `NODE_ENV=production`. It serves `dist/`
and uses `./data` and `./library-media` unless you override the directories.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Express + Vite development server |
| `npm start` | Production-mode server from TypeScript sources |
| `npm test` | `node:test` suite through `tsx` |
| `npm run lint` | `tsc --noEmit` |
| `npm run build` | Vite frontend build |
| `npm run build:server` | esbuild bundle of `server.ts` |
| `npm run build:desktop` | Frontend + bundled server |
| `npm run icons` | Regenerate icons from `assets/logo/styopify-logo.png` (needs FFmpeg) |
| `npm run dist:linux` | Build Linux packages into `release/` |
| `npm run dist:win` | Build Windows packages into `release/` |
| `npm run dist:all` | Build both platform sets |
| `npm run sbom` | Write `SBOM.cdx.json` |
| `npm run clean` | Remove build output |

## Source layout

```text
electron/main.mjs       Electron main process
electron/preload.cjs    Sandboxed preload bridge
electron/floating-lyrics.html
server.ts               Express routes and provider orchestration
src/api/client.ts       Renderer HTTP client
src/audio/              Web Audio engine and YouTube fallback
src/components/         Shared UI
src/core/               Pure logic, types and tests
src/pages/              Application pages
src/server/             SQLite, scanner, downloads and providers
scripts/                Icon generation
assets/                 Logo and screenshots
docs/                   Project documentation
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the process and data-flow model.

## Environment

Copy `.env.example` to `.env` for optional integrations. Never commit `.env`.

Useful variables for development:

```bash
STYOPIFY_DATA_DIR=./data
STYOPIFY_LIBRARY_DIR=./library-media
STYOPIFY_BIND_HOST=127.0.0.1
STYOPIFY_LOCAL_TOKEN=dev-token
FFMPEG_PATH=/usr/bin/ffmpeg
```

If `STYOPIFY_LOCAL_TOKEN` is unset, the server does not require a token for
mutating requests in development. The packaged Electron app always generates a
random token.

## Resetting local data

Stop the app first, then remove the development data directories:

```bash
rm -rf data library-media
```

For the packaged app, remove the Electron `userData` directory for Styopify.
Back up anything you want to keep; this deletes the database, settings, tokens,
playback state and managed library.

## Debugging

- **Renderer:** open DevTools from the Electron menu or run the app with
  `--remote-debugging-port=9222` and connect a Chrome DevTools client.
- **Main process:** set `ELECTRON_ENABLE_LOGGING=1` and inspect the terminal
  output.
- **Server:** the server logs its loopback URL at startup. Startup errors are also
  written to `startup.log` in the Electron `userData` directory.
- **Database:** use a read-only SQLite client. Do not edit the database while the
  app is running.
- **Floating lyrics:** the window is a separate `BrowserWindow`; it appears in the
  DevTools target list when remote debugging is enabled.

## Adding a provider

1. Add the provider client under `src/server/providers/`.
2. Add any required hosts to `UPSTREAM_PROVIDER_HOSTS` or `MEDIA_STREAM_HOSTS` in
   `src/core/securityLogic.ts`. Do not add wildcard hosts.
3. Validate URLs with `validateSafeExternalUrl` before fetching.
4. Normalise results in `src/core/` so the UI receives a stable shape.
5. Add parser/ranking tests under `src/core/`.
6. Add a health check entry if the provider is user-selectable.
7. Document the provider's limitations and terms in the README or docs.

Do not bypass DRM, paywalls or authentication. Do not add a provider whose terms
prohibit the intended use.

## Changing the logo or icons

1. Replace `assets/logo/styopify-logo.png` with a square master image.
2. Run `npm run icons`.
3. Commit the updated `build/icon.png`, `build/icon.ico`, `build/icons/*.png` and
   `public/favicon.ico`.
4. Update `public/favicon.svg` if the mark changed.

Normal builds do not run the icon generator, so FFmpeg is not required for
`npm run build:desktop`.

## Versioning and releases

1. Update `version` in `package.json`.
2. Add a `CHANGELOG.md` entry.
3. Run `npm test`, `npm run lint`, and `npm run build:desktop`.
4. Build packages for each target platform (`npm run dist:linux`, `npm run dist:win`).
5. Generate `SBOM.cdx.json` and `SHA256SUMS.txt`.
6. Tag the commit `v<version>` and push the tag. The release workflow builds and publishes the GitHub Release.

## Code conventions

- TypeScript, React function components, no `any` without a reason.
- Keep pure logic in `src/core/` and test it there.
- Keep Electron APIs out of `src/server/` and `src/core/`.
- Prefer existing helpers over new dependencies.
- Comments explain non-obvious behaviour or provenance; no marketing copy.
- Follow the formatting of the surrounding file.

## Security rules for contributors

- Never commit secrets, cookies, tokens, databases or personal media.
- Validate every external URL against the allowlist.
- Keep filesystem reads confined to authorised directories.
- Do not weaken token or same-origin checks for convenience.
- Do not add remote code execution, arbitrary shell access or unrestricted
  network access to the module system.
- Report vulnerabilities privately as described in
  [SECURITY.md](../SECURITY.md).
