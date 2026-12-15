<div align="center">
  <img src="assets/logo/styopify-logo.svg" alt="Styopify logo" width="88" height="88" />
  <h1>Styopify</h1>
  <p><strong>Your library. The whole catalog. One player.</strong></p>
  <p>A local-first, open-source desktop music player with studio-grade DSP, word-synced lyrics, and a fast, keyboard-friendly interface.</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-4f7cff.svg" alt="GPL-3.0-or-later" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20x64-1f2430.svg" alt="Linux and Windows x64" />
    <img src="https://img.shields.io/badge/electron-45-47848F.svg" alt="Electron 45" />
    <img src="https://img.shields.io/badge/node-%3E%3D22.5-339933.svg" alt="Node.js >= 22.5" />
    <img src="https://img.shields.io/badge/tests-164%20passing-2ea043.svg" alt="164 tests passing" />
  </p>
</div>

Styopify treats your local files and the online catalog as one continuous listening experience. It indexes your music into SQLite, streams lossless and compressed formats with seek-accurate Range requests, runs a dual-deck Web Audio signal chain, and finds time-synced lyrics without being asked — then upgrades plain text to word-level timing in the background.

- **Repository:** <https://github.com/StylixXD/Styopify-Desktop>
- **License:** [GPL-3.0-or-later](LICENSE) (upstream attribution in [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md))

## Screenshots

| Home | Search |
| --- | --- |
| ![Home](assets/screenshots/home.png) | ![Search](assets/screenshots/search.png) |

| Now Playing | History & Stats |
| --- | --- |
| ![Now Playing](assets/screenshots/now-playing.png) | ![History & Stats](assets/screenshots/history.png) |

| Lyrics Studio | Settings |
| --- | --- |
| ![Lyrics Studio](assets/screenshots/lyrics.png) | ![Settings](assets/screenshots/settings.png) |

| Customization | Integrations |
| --- | --- |
| ![Customization](assets/screenshots/customization.png) | ![Integrations](assets/screenshots/integrations.png) |

## Why Styopify

| | |
| --- | --- |
| **Local-first by design** | Everything — library, history, artwork, lyrics cache, playback state — lives in a local SQLite database. No account is required and no listening data leaves your machine unless you connect a service yourself. |
| **Formats without caveats** | MP3, FLAC, WAV, M4A, AAC, OGG, Opus, AIFF, ALAC, and WebM, streamed with HTTP Range requests so seeking stays instant. |
| **A real signal chain** | 10-band EQ, bass shelf, convolution reverb, 3-bus crossover, stereo/3D/8D panning, preamp, crossfade, AutoMix, and gapless transitions — all in one Audio Lab. |
| **Lyrics that resolve themselves** | Deep multi-provider lookup, word-level highlighting, and silent background upgrades from plain text to timed lyrics. |
| **Built to stay out of the way** | Command palette, keyboard shortcuts, smart shuffle, auto radio, floating lyrics, and a UI that scales from laptop to desktop. |

## Features

- **Local Music Library** — Import files, folders, or drag-and-drop trees using **Index in Place** (watched folders, no copying) or **Copy to Managed Library**. Metadata, embedded artwork, and FTS5 search indexes are stored in `node:sqlite`.
- **Online Catalog & Offline Downloads** — Search YouTube Music (InnerTube), JioSaavn, and Monochrome catalogs; stream through an SSRF-allowlisted proxy with automatic failover; queue downloads with FFmpeg transcoding or direct-save fallback.
- **Audio Lab** — Dual-deck Web Audio DSP with 10-band graphic EQ, analog bass shelf, bypassable convolution reverb, 3-bus stem crossover, stereo/3D/8D spatial panning, preamp gain, crossfade/AutoMix/gapless transitions, MixGuard watchdog, headphone target curves, and output-device routing.
- **Synced & Floating Lyrics** — Multi-provider lookup (LRCLIB, YouLyPlus, Better Lyrics, Unison, LrcRed, KuGou, SimpMusic, NetEase, QQ Music, Deezer, and more), Enhanced LRC/TTML word-level highlighting, RTL detection, romanization, timing offset, and an always-on-top Floating Lyrics window.
- **Automatic Lyric Resolution** — Missing lyrics are fetched as soon as a track starts. Plain results are upgraded to time-synced versions in the background, with backoff retries, offline awareness, and automatic re-arming when the connection returns.
- **Smart Shuffle & Auto Radio** — History- and skip-aware shuffling with artist/album diversity, plus context-matched Auto Radio that never interrupts explicit playlists or Play Next items.
- **Discord Rich Presence & Scrobbling** — Zero-config local Discord IPC presence, plus optional Last.fm and Libre.fm scrobbling.
- **Themes, Layouts & Backups** — Dark, OLED Black, and Light themes; multiple Now Playing layouts; Performance Mode; and secret-free JSON backup export/restore.
- **History & Stats** — Listening trends, top tracks, top artists, and recent activity, computed from your local play history.

## Installation

Prebuilt Linux and Windows packages are published on the [Releases page](https://github.com/StylixXD/Styopify-Desktop/releases):

| Package | Install |
| --- | --- |
| `.deb` | `sudo apt install ./Styopify-1.0.0-linux-x64.deb` |
| `.rpm` | `sudo dnf install ./Styopify-1.0.0-linux-x64.rpm` |
| `.AppImage` | `chmod +x Styopify-1.0.0-linux-x64.AppImage && ./Styopify-1.0.0-linux-x64.AppImage` |
| `.tar.gz` | `tar -xzf Styopify-1.0.0-linux-x64.tar.gz && ./Styopify-1.0.0-linux-x64/styopify` |
| Windows installer | Run `Styopify-1.0.0-win-x64-setup.exe` |
| Windows portable | Extract `Styopify-1.0.0-win-x64.zip` and run `Styopify.exe` |

AppImage builds update in-app. `.deb`, `.rpm`, `.tar.gz`, and Windows installs notify you when a new release is available and link to the download.

See [docs/INSTALLATION.md](docs/INSTALLATION.md) for package-specific instructions and checksum verification.

## Quick Start (Development)

Requires **Node.js 22.5+** (for built-in `node:sqlite`), **npm**, and optionally **FFmpeg** (for download transcoding or regenerating icons).

```bash
git clone https://github.com/StylixXD/Styopify-Desktop.git
cd Styopify-Desktop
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
npm test              # Core unit and integration tests
npm run lint          # Strict TypeScript check (tsc --noEmit)
npm run build:desktop # Build React frontend (dist/) + server bundle (dist-server/server.mjs)
npm run dist:linux    # Build Linux packages into release/
npm run dist:win      # Build Windows installer and portable ZIP into release/
```

Packaging configuration lives in [electron-builder.yml](electron-builder.yml). Generated icons are committed under `build/`; run `npm run icons` (requires `ffmpeg`) if you change `assets/logo/styopify-logo.png`.

## Configuration & Privacy

Copy `.env.example` to `.env` only if you want to override defaults (`STYOPIFY_DATA_DIR`, `STYOPIFY_LIBRARY_DIR`, `STYOPIFY_DISCORD_APP_ID`, `FFMPEG_PATH`, or optional OAuth providers). Core local playback, search, and Discord Rich Presence work with zero configuration.

- No telemetry, analytics, or ads.
- The local Express server binds to `127.0.0.1` with a per-launch random API token (`X-Styopify-Token`), same-origin checks, path confinement, and SSRF allowlisting.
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
