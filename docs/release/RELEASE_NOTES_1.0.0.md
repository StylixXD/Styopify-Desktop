# Styopify 1.0.0

**Release date:** 2026-12-14

Styopify is a local-first desktop music player that brings your own library and the online catalog together — with studio-grade DSP, word-synced lyrics, and a fast, keyboard-friendly interface.

This is the first public release, packaged for **Linux x64** and **Windows x64**.

## Highlights

### Your library, your rules
Import single files, folders, or an entire drag-and-drop tree. **Index in Place** watches folders without copying anything; **Copy to Managed Library** keeps everything self-contained. Metadata, embedded artwork, and search indexes live in a local SQLite database. MP3, FLAC, WAV, M4A, AAC, OGG, Opus, AIFF, ALAC, and WebM all stream with seek-accurate HTTP Range playback.

### Audio Lab
A dual-deck Web Audio engine with a 10-band graphic EQ, analog bass shelf, bypassable convolution reverb, 3-bus stem crossover, stereo/3D/8D spatial panning, preamp gain, crossfade, AutoMix, gapless transitions, and a MixGuard watchdog. Headphone target curves and output-device routing let you tune the sound to the gear you actually use.

### Lyrics that stay in sync
Styopify queries a deep provider lineup — LRCLIB, YouLyPlus, Better Lyrics, Unison, LrcRed, KuGou, SimpMusic, NetEase, QQ Music, Deezer, and more — and ranks results by timing quality and metadata identity. Enhanced LRC/TTML gives per-word highlighting, with RTL detection, romanization, and per-track offset control.

**Lyrics now resolve themselves.** When a track starts without lyrics, Styopify fetches them automatically. If only plain text is available, it keeps looking for a time-synced version in the background and upgrades silently when one appears. Lookups retry with backoff, pause offline, and resume when the connection returns.

### Online catalog and downloads
Search YouTube Music (InnerTube), JioSaavn, and Monochrome catalogs, stream through an SSRF-allowlisted proxy with automatic failover, and queue downloads with FFmpeg transcoding or a direct-save fallback.

### Everything else
- History & Stats with listening trends, top tracks, and top artists.
- Smart Shuffle and Auto Radio that respect artist/album diversity and never hijack explicit queues.
- Zero-config Discord Rich Presence over local IPC, plus optional Last.fm and Libre.fm scrobbling.
- Dark, OLED Black, and Light themes; multiple Now Playing layouts; Performance Mode; JSON backup export/restore.
- A separate always-on-top Floating Lyrics window.

## Packages

| Package | Best for | Updates |
| --- | --- | --- |
| `Styopify-1.0.0-linux-x64.AppImage` | Any modern x64 distro | In-app update |
| `Styopify-1.0.0-linux-x64.deb` | Debian, Ubuntu, Mint, Pop!_OS | Notify + download link |
| `Styopify-1.0.0-linux-x64.rpm` | Fedora, RHEL, openSUSE | Notify + download link |
| `Styopify-1.0.0-linux-x64.tar.gz` | Portable / manual install | Notify + download link |
| `Styopify-1.0.0-win-x64-setup.exe` | Windows 10/11 x64 installer | Notify + download link |
| `Styopify-1.0.0-win-x64.zip` | Portable Windows build | Notify + download link |

Verify downloads against `SHA256SUMS.txt`. A CycloneDX SBOM (`SBOM.cdx.json`) is included with the release assets.

## Verification

- `164 / 164` core tests pass.
- `tsc --noEmit` passes with zero errors under `strictNullChecks`.
- Vite and esbuild production bundles build cleanly.
- Linux and Windows packages are built from the same verified bundle.

## Notes

- Packages are not code-signed yet. Verify `SHA256SUMS.txt` before installing. Windows may show a SmartScreen warning until signing is added.
- Online features depend on third-party providers and your network; availability can vary.
- Styopify does not host, sell, or license music. You are responsible for complying with the terms of service of any provider you use.

## License

GNU General Public License v3.0 or later — see [LICENSE](https://github.com/StylixXD/styopify-desktop/blob/main/LICENSE), [NOTICE](https://github.com/StylixXD/styopify-desktop/blob/main/NOTICE), and [THIRD_PARTY_NOTICES.md](https://github.com/StylixXD/styopify-desktop/blob/main/THIRD_PARTY_NOTICES.md).
