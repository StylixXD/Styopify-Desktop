# Changelog

All notable changes to Styopify Desktop are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] — 2026-12-14

The first release of Styopify Desktop: a local-first music player that treats your own library and the online catalog as one continuous listening experience.

### Highlights

- **Local library, indexed your way.** Import single files, folders, or a drag-and-drop tree using **Index in Place** (watched folders, no copying) or **Copy to Managed Library**. Metadata, embedded artwork, and waveform data are stored in `node:sqlite` with WAL and FTS5 search.
- **Format coverage without compromise.** MP3, FLAC, WAV, M4A, AAC, OGG, Opus, AIFF, ALAC, and WebM stream through HTTP Range requests with seek-accurate playback.
- **Online catalog and offline downloads.** Search YouTube Music (InnerTube), JioSaavn, and Monochrome catalogs, stream through an SSRF-allowlisted proxy with automatic failover, and queue downloads with FFmpeg transcoding or a direct-save fallback.
- **Audio Lab.** Dual-deck Web Audio DSP with a 10-band graphic EQ, analog bass shelf, bypassable convolution reverb, 3-bus stem crossover, stereo/3D/8D spatial panning, preamp gain, crossfade, AutoMix, gapless transitions, MixGuard watchdog, headphone target curves, and output-device routing.
- **Lyrics that keep up.** Multi-provider lookup (LRCLIB, YouLyPlus, Better Lyrics, Unison, LrcRed, KuGou, SimpMusic, NetEase, QQ Music, Deezer, and more), Enhanced LRC/TTML word-level highlighting, RTL detection, romanization, per-track timing offset, and an always-on-top Floating Lyrics pill.
- **Automatic lyric resolution.** Missing lyrics are fetched as soon as a track starts, and plain-text results are automatically upgraded to time-synced lyrics in the background. Lookups retry with backoff, pause while offline, and re-arm when connectivity returns — no repeated **Fetch Lyrics** clicks.
- **Smart Shuffle & Auto Radio.** History- and skip-aware shuffling that respects artist and album diversity, plus context-matched Auto Radio that never interrupts explicit playlists or Play Next items.
- **Discord Rich Presence & scrobbling.** Zero-config local Discord IPC presence, plus optional Last.fm and Libre.fm scrobbling.
- **Themes, layouts, and backups.** Dark, OLED Black, and Light themes; multiple Now Playing layouts; Performance Mode; and secret-free JSON backup export/restore.

### Reliability & polish

- Time-synced lyric upgrades never replace an existing timed result with plain text; the timed version always wins.
- Stream integrity checks validate `Content-Range`, `Content-Length`, and offset alignment before playback and downloads, with bounded retries and clean failover.
- Playback state, queue, shuffle bag, and podcast progress persist across restarts.
- Full strict-null TypeScript check passes with zero errors, and the core test suite covers the audio engine, lyrics ranking, stream integrity, AutoMix planning, updater flows, and Discord IPC behavior.

### Packaging

- Linux `x64`: `.deb`, `.rpm`, `.AppImage`, and `.tar.gz`, published with `SHA256SUMS.txt` and a CycloneDX SBOM.
- AppImage builds update in-app; `.deb`, `.rpm`, and `.tar.gz` installs notify you when a new release is available and link to the download.
