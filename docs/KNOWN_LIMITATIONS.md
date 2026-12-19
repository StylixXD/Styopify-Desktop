# Known Limitations

Current platform, security, and feature constraints in Styopify 1.0.0:

## Platform and packaging

- **Linux and Windows x64 only.** This release ships `.deb`, `.rpm`, `.AppImage`, and `.tar.gz` packages for x64 Linux, plus NSIS installer and portable `.zip` packages for x64 Windows. ARM64 and macOS builds are not part of this release.
- **RPM runtime testing pending.** The `.deb` and `.AppImage` builds are smoke-tested on Ubuntu-family systems; the CI-built `.rpm` package has not yet been runtime-verified on a physical Fedora/RHEL host.
- **No code signing.** Some Linux package managers and desktop environments may warn about unsigned artifacts. Verify `SHA256SUMS.txt` before installing.
- **AppImage may need FUSE.** On systems without FUSE 2, run the AppImage with
  `--appimage-extract-and-run` or use the `.deb`, `.rpm` or `.tar.gz` package.
- **Builds are not bit-for-bit reproducible.** Dependency versions are locked,
  but Electron, electron-builder and packaging tools download platform binaries
  whose exact outputs can vary.

## Security

- **Loopback trust boundary.** The server binds to `127.0.0.1`, but any local
  process that can reach the ephemeral port can read local audio and artwork
  through the non-token-protected read endpoints. Mutating requests and sensitive
  reads require the per-launch token.
- **No Content-Security-Policy header.** The renderer uses inline styles,
  external Google Fonts and provider media, so a restrictive CSP needs a
  compatibility pass. Context isolation, sandboxing and Node integration being
  disabled reduce the impact of renderer compromise, but CSP is still missing.
- **Unsigned packages.** There is no Authenticode, GPG or distribution
  repository signing in the current pipeline.
- **Dev-toolchain advisories.** `npm audit` reports moderate/high advisories in
  transitive `electron-builder` dependencies. They affect packaging tools, not
  the shipped runtime. Production dependencies report zero known
  vulnerabilities at the time of the audit.
- **No historical secret scan.** The repository was initialized from a cleaned
  working tree with no Git history. A current-tree scan was performed, but
  deleted history cannot be audited.
- **User-supplied cookies and tokens.** YouTube cookies, OAuth tokens and
  scrobbling credentials are stored locally and encrypted, but a compromised
  local account can still access the application's data directory.

## Features and behaviour

- **Module execution is not implemented.** The Modules page stores manifests and
  audits requested permissions, but third-party module code is not executed. The
  UI states this explicitly.
- **Online providers are unofficial.** YouTube Music/InnerTube, JioSaavn,
  Monochrome, SoundCloud, lyrics sources and artwork hosts can change, rate-limit
  or block requests without notice. Some tracks may not resolve.
- **No DRM bypass.** Spotify, Apple Music, Tidal and similar integrations are for
  account/playlist import or metadata only. The app does not decrypt or bypass
  DRM-protected streams.
- **Lyrics are best-effort.** A track may have no lyrics, incorrect timing,
  missing word-level data or a provider mismatch. Translation depends on an
  external service.
- **Download quality depends on the source and FFmpeg.** Without FFmpeg, the app
  falls back to direct save when possible. Transcoding may fail for some sources.
- **Discord Rich Presence requires a running Discord desktop client.** The local
  IPC socket must be available; Flatpak/Snap paths are probed but not guaranteed.
- **OAuth provider coverage is uneven.** Provider APIs and scopes change. Only
  the providers exercised in testing should be assumed to work.
- **Audio output depends on the OS and device.** `setSinkId` support varies by
  Electron/OS audio backend. Bluetooth and exotic devices may behave differently.
- **No mobile or web build.** This repository targets the Electron desktop app.
- **Limited in-app auto-updates.** AppImage builds support in-app updates via `electron-updater`. `.deb`, `.rpm`, `.tar.gz`, and unsigned Windows installs notify you when a new release is available and link to the GitHub Releases download page.
- **No telemetry or crash reporting.** Bugs must be reported with logs.

## Testing

- **Unit tests focus on `src/core/`.** Automated tests cover pure logic (parsers, queue/playback state machines, security guards, settings migrations, lyrics matching, local DB deduplication, and local Discord IPC socket tests), rather than full Electron UI E2E or physical audio output assertions.

## Data and migration

- **Legacy compatibility is retained, not renamed.** `Mochy-Desktop` data
  directories, `MOCHY_*` environment variables and `.mochy-vault.key` are still
  read so existing users do not lose data. New data uses Styopify names.
- **No rollback path for migrations.** Database migrations are forward-only. Back
  up the data directory before installing a new major version.
- **Deleting the data directory deletes the library database, settings, tokens
  and playback state.** Media copied into the managed library is also removed if
  it lives under that directory.
- **No cloud sync.** Data is local to one machine.
