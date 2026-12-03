# Changelog

All notable changes to Styopify Desktop are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.1] - 2026-12-03

### Added

- Windows NSIS installer (`-setup.exe`), portable `.zip`, Linux `.deb`, `.rpm`, `.AppImage`, and `.tar.gz` packaging targets with CycloneDX SBOM and `SHA256SUMS.txt` release artifacts.
- CI, security audit, and tag-driven GitHub release workflows under `.github/workflows/`.
- Expanded user guide, installation, architecture, development, and troubleshooting documentation under `docs/`.

### Fixed

- **Discord Rich Presence:** Fixed local IPC `SET_ACTIVITY` payloads (removed the invalid `name` property rejected by Discord's IPC validator, awaited `SET_ACTIVITY` error/ack responses with `type` fallback, fixed reconnect timer cancellation when Discord starts after Styopify, replaced the broken fallback icon URL with the live application CDN icon, added seek timestamp syncing, and wired **Check IPC** to probe live handshakes).
- **Electron renderer isolation:** Enabled Chromium renderer sandboxing by default with a CommonJS preload bridge (`electron/preload.cjs`), `will-navigate` confinement, and an explicit `STYOPIFY_DISABLE_SANDBOX=1` opt-out for Linux hosts without unprivileged user namespaces.
- **Legacy migration:** Preserved seamless migration from older `Mochy-Desktop` data directories, `mochy-desktop.sqlite`, `.mochy-vault.key`, `mochyy` home layout, and `mochy-warm` preset IDs while unifying internal styling and UI branding to Styopify.
- **Icon generation:** Switched `scripts/generate-icons.mjs` to FFmpeg so multi-resolution PNG/ICO assets build cleanly without ImageMagick.

### Security

- Bound the local Express server explicitly to `127.0.0.1` by default (opt-in override via `STYOPIFY_BIND_HOST`).
- Kept per-session random `STYOPIFY_LOCAL_TOKEN` checks on mutating API routes and sensitive read endpoints, SSRF allowlisting on provider streams, and AES-256-GCM encryption on stored tokens/cookies.

## [1.2.0] - 2026-12-03

Initial desktop adaptation featuring local audio library indexing/streaming, dual-deck Web Audio DSP Audio Lab, synced & floating lyrics, online catalog search/downloads, Smart Shuffle, Auto Radio, and SQLite persistence.
