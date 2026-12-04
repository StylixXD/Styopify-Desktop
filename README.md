<div align="center">
  <img src="assets/logo/styopify-logo.svg" alt="Styopify logo" width="84" height="84" />
  <h1>Styopify</h1>
  <p>A local-first, open-source desktop music player for Linux and Windows.</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue.svg" alt="GPL-3.0-or-later" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows-lightgrey.svg" alt="Linux and Windows" />
    <img src="https://img.shields.io/badge/electron-45-47848F.svg" alt="Electron 45" />
    <img src="https://img.shields.io/badge/node-%3E%3D22.5-339933.svg" alt="Node.js >= 22.5" />
  </p>
</div>

Styopify pairs a SQLite-backed local audio library with online catalog search, a dual-deck Web Audio DSP engine, word-synced lyrics, an always-on-top floating lyrics window, and zero-config Discord Rich Presence.

- **Repository:** <https://github.com/StylixXD/styopify-desktop>
- **License:** [GPL-3.0-or-later](LICENSE) (with upstream attribution in [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md))

## Screenshots

| Home | Search |
| --- | --- |
| ![Home](assets/screenshots/home.png) | ![Search](assets/screenshots/search.png) |

| Now Playing | Audio Lab |
| --- | --- |
| ![Now Playing](assets/screenshots/now-playing.png) | ![Audio Lab](assets/screenshots/audio-lab.png) |

| Lyrics Studio | Settings |
| --- | --- |
| ![Lyrics Studio](assets/screenshots/lyrics.png) | ![Settings](assets/screenshots/settings.png) |

| Customization | Integrations |
| --- | --- |
| ![Customization](assets/screenshots/customization.png) | ![Integrations](assets/screenshots/integrations.png) |

## Features

- **Local Music Library:** Import single tracks, folders, or drag-and-drop directories in either **Index in Place** (watched folders without copying files) or **Copy to Managed Library** mode. Streams MP3, FLAC, WAV, M4A, AAC, OGG, Opus, AIFF, ALAC, and WebM via HTTP Range requests with metadata and embedded cover extraction (`music-metadata`) stored in `node:sqlite`.
- **Online Catalog & Offline Downloads:** Search YouTube Music (InnerTube), JioSaavn, and Monochrome catalogs; stream via an SSRF-allowlisted proxy with automatic failover; queue downloads with FFmpeg transcoding or direct-save fallback.
- **Smart Shuffle & Auto Radio:** History- and skip-aware Smart Shuffle alongside optional Auto Radio that matches artist/genre context without interrupting explicit playlists or Play Next items.
- **Audio Lab (Dual-Deck Web Audio DSP):** 10-band graphic EQ, analog bass shelf, bypassable convolution reverb, 3-bus stem crossover, stereo/3D/8D spatial panning, preamp gain, crossfade/AutoMix/gapless transitions, MixGuard watchdog, headphone target curves, and output device routing (`setSinkId`).
- **Synced & Floating Lyrics:** Multi-provider lookup (LRCLIB, YouLyPlus, KuGou, DirectLyrics, Unison, YouTube Music), Enhanced LRC/TTML word-level highlighting, RTL detection, romanization, timing offset, and a singleton always-on-top Floating Lyrics pill.
- **Discord Rich Presence & Scrobbling:** Works out of the box over local Discord IPC (no manual bot token or application ID setup needed), plus optional Last.fm and Libre.fm scrobbling.
- **Themes, Layouts & Backups:** Dark, OLED Black, and Light themes; 9 Now Playing styles; Performance Mode; and secret-free JSON backup export/restore.

## Installation

Prebuilt packages are published on the [Releases page](https://github.com/StylixXD/styopify-desktop/releases):

- **Linux (`x64`):** `.deb`, `.rpm`, `.AppImage`, and `.tar.gz`
- **Windows (`x64`):** NSIS installer (`-setup.exe`) and portable `.zip`

See [docs/INSTALLATION.md](docs/INSTALLATION.md) for package-specific instructions and checksum verification.

> Windows packages are unsigned, so Windows SmartScreen may show a prompt on first run. Verify the SHA-256 checksum in `SHA256SUMS.txt` before installing.

## Quick Start (Development)

Requires **Node.js 22.5+** (for built-in `node:sqlite`), **npm**, and optionally **FFmpeg** (for download transcoding or regenerating icons).

```bash
git clone https://github.com/StylixXD/styopify-desktop.git
cd styopify-desktop
npm ci
npm run dev
```

Open <http://localhost:3000>. To run the production bundle locally:

```bash
npm run build:desktop
npm start
```

## Build & Package

```bash
npm test              # Run unit and core integration tests
npm run lint          # TypeScript type check (tsc --noEmit)
npm run build:desktop # Build React frontend (dist/) + server bundle (dist-server/server.mjs)
npm run dist:linux    # Build Linux packages into release/
npm run dist:win      # Build Windows packages into release/
```

Packaging configuration lives in [electron-builder.yml](electron-builder.yml). Generated icons are committed under `build/`; run `npm run icons` (requires `ffmpeg`) if you change `assets/logo/styopify-logo.png`.

## Configuration & Privacy

Copy `.env.example` to `.env` only if you want to override defaults (`STYOPIFY_DATA_DIR`, `STYOPIFY_LIBRARY_DIR`, `STYOPIFY_DISCORD_APP_ID`, `FFMPEG_PATH`, or optional OAuth providers). Core local playback, search, and Discord Rich Presence work with zero configuration.

- No telemetry, analytics, or ads.
- Local Express server binds to `127.0.0.1` with a per-launch random API token (`X-Styopify-Token`), same-origin checks, path confinement, and SSRF allowlisting.
- Stored OAuth tokens and optional YouTube cookies are AES-256-GCM encrypted using a local vault key.

See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md) for details.

## Documentation

- [User Guide](docs/USER_GUIDE.md)
- [Installation](docs/INSTALLATION.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Development Guide](docs/DEVELOPMENT.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Known Limitations](docs/KNOWN_LIMITATIONS.md)
- [Changelog](CHANGELOG.md)

## Contributing & Support

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). For usage help or bug reports, see [SUPPORT.md](SUPPORT.md).

## Disclaimer

Styopify is a media player and local library tool; it does not host, sell, or license music, and does not bypass DRM. You are responsible for complying with the terms of service of any third-party provider you use.
