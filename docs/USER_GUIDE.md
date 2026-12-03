# User Guide

This guide describes the 1.2.1 interface. Some online features depend on
third-party services and may be unavailable.

## First launch

Styopify opens on the **Home** page. From here you can:

- Use **Search Music** or the search box to find online tracks.
- Use **Import Folder** to add local music.
- Drag files or folders onto the window.
- Click **Surprise Me** for a discovery pick.
- Switch between **Editorial**, **Listen Now** and **Hop In** home layouts.

No account is required for local playback.

## Importing local music

### Import files or folders

1. Open **Library → Folders & Files** or use **Import Folder** on Home.
2. Select files or a folder.
3. Choose an import mode:
   - **Index in Place** — the app stores the file path and reads the file where
     it is. Moving or deleting the file makes the track unavailable.
   - **Copy to Managed Library** — the app copies the file into its library
     directory and manages the copy.
4. Wait for the scan to finish. Progress is shown in the library and in the scan
   status.

### Drag and drop

Drop audio files or folders onto the window. The same import mode setting is
used.

### Supported formats

MP3, FLAC, WAV, M4A, AAC, OGG, Opus, AIFF, ALAC and WebM.

### Missing files

If a file is moved or deleted, the library marks the track as missing. Use the
library repair/rescan action to re-index it. If the file is gone permanently,
remove the track from the library.

## Searching

Open **Search** or press <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>K</kbd>.

- Search songs, albums, artists, playlists, videos and lyrics.
- Use the **All / Songs / Videos / Library / Playlists** tabs to filter.
- Use **Mood & Moments** to browse curated categories.
- **Original Studio Priority** prefers original studio recordings over covers,
  remixes and alternate versions when the metadata allows it.
- Paste a supported track or playlist URL to import or play it.
- Use **Bio** on an artist result to fetch a short biography when available.

Search results are provided by third-party catalogs. Availability and metadata
quality vary.

## Playing music

- Click a result or library row to play it.
- Use the player bar for play/pause, previous/next, seek, volume, shuffle,
  repeat, queue and lyrics.
- Open the expanded **Now Playing** view for artwork, queue and controls.
- Use **Add to queue** or **Play next** from a track's context actions.
- Use the **mini player** for a compact always-visible control.
- The app remembers the queue and playback position across restarts.

### Smart Shuffle

Smart Shuffle uses listening history, skips, likes and metadata to order the
queue while keeping the current track and explicit Play Next items intact. It can
be toggled from the player controls.

### Auto Radio

Auto Radio can continue playback with related tracks after a standalone track or
a discovery item finishes. It does not interrupt an explicit playlist or a Play
Next item unless you enable the relevant setting.

### YouTube fallback

If a server-side stream cannot be resolved, the app can use the YouTube IFrame
audio deck. This fallback depends on YouTube being reachable and playable in your
region.

## Queue

Press <kbd>Q</kbd> or use the queue button in the player bar.

- Reorder upcoming tracks where supported.
- Remove items or clear the queue.
- **Play Next** inserts an item immediately after the current track.
- The queue is persisted with playback state.

## Audio Lab

Open **Studio → Audio Lab**.

- **10-band EQ** — adjust frequency bands and preamp gain.
- **Bass shelf** — analog-style low-end boost or cut.
- **Reverb** — bypassable convolution hall reverb.
- **Stem crossover** — three-bus low/mid/high mixer with per-bus levels.
- **Spatial audio** — stereo, 3D and 8D panning modes.
- **Transitions** — crossfade, AutoMix and gapless-style handoff controls.
- **Playback speed** — change speed without changing pitch where supported.
- **Output device** — choose a `setSinkId`-compatible output device.
- **Presets** — save, load and delete custom presets stored in SQLite.

DSP is processed in the renderer with the Web Audio API. Actual output depends on
the OS audio backend and device.

## Lyrics

Open **Studio → Lyrics Studio** or press <kbd>L</kbd>.

- Lyrics are fetched from multiple providers and cached locally.
- Word-level highlighting is shown when the provider supplies enhanced LRC or
  TTML timing.
- Use the timing offset control if lyrics run early or late.
- **Translate** uses an external translation service when available.
- RTL scripts are detected automatically; romanization is available for some
  scripts.
- Use **Clear cache** to force a fresh lookup.

Lyrics can be missing, mistimed or matched to the wrong recording. There is no
guarantee that every track has lyrics.

## Floating lyrics

Press <kbd>F</kbd> or use **Floating Lyrics** in the sidebar/player.

- The floating window stays above other windows.
- Hover to reveal controls; the window can be click-through and docked to a screen
  edge.
- It follows the current track and playback position.
- Position is remembered across launches and clamped to the active display.
- Close the floating window from its controls or toggle it off.

On multi-monitor systems the window is placed on the display nearest its saved
position.

## Downloads

Open **Downloads**.

- Online tracks can be queued for offline download.
- Progress, retry and delete actions are available per job.
- Downloaded files are indexed into the library with metadata and cover art when
  available.
- If FFmpeg is available, the app can transcode to the configured format. Without
  FFmpeg it may use a direct-save fallback.
- Download availability depends on the provider and the track's permissions.

Do not download content you do not have the right to store.

## Library

Open **Library** to browse:

- **Songs** — all local tracks.
- **Albums** — grouped by album metadata.
- **Artists** — grouped by artist metadata.
- **Playlists** — user playlists.
- **Liked Music** — tracks you liked.
- **History & Stats** — listening history and statistics computed from local
  playback events.
- **Folders & Files** — watched/indexed folders, import and scan controls.

Use search and sort/filter controls to narrow large libraries. Track metadata can
be edited from the track actions where supported.

## Playlists

- Create a playlist from the Playlists page.
- Add tracks from library/search results.
- Import a supported playlist URL.
- Download a playlist's tracks where the provider allows it.
- Reorder and remove tracks.

Imported playlists may not match exactly if a provider changes its catalog or
metadata.

## Integrations

Open **System → Integrations**.

- **Discord Rich Presence** — connect to the local Discord client, choose what is
  displayed, and preview the activity. A Discord application ID is optional; the
  app can use a configured public ID.
- **Last.fm / Libre.fm** — configure scrobbling credentials. Failed scrobbles are
  queued and retried.
- **Music accounts** — connect supported providers for playlist/account import.
  These integrations do not bypass DRM.
- **YouTube cookies** — optionally import a Netscape `cookies.txt` for
  age-restricted tracks. Cookies are stored encrypted locally.

Only connect accounts and credentials you own. Review each provider's terms.

## Customization

Open **System → Customization**.

- Choose Dark, OLED Black or Light theme.
- Choose accent colours.
- Choose Now Playing deck layouts.
- Choose Home and Playlist styles.
- Collapse the sidebar to an icon rail.
- Enable Performance Mode to reduce visual effects.

Changes apply immediately and persist across restarts.

## Settings

Open **System → Settings**.

- Search settings by keyword.
- Configure library/import behaviour, playback, lyrics, floating lyrics, Discord,
  downloads, storage and privacy-related options.
- Review the app version, runtime and data directory.
- Export a secret-free backup or restore one.

Backup exports do not include cookies, tokens, API keys or credentials. Keep
backups in a safe place; they still contain library metadata and history.

## Modules

Open **Studio → Modules**.

The module manager stores module manifests, requested permissions and enabled
state. It audits permissions against an allowlist and rejects blocked
capabilities. **It does not execute third-party module code in 1.2.1.** Treat
module installation as metadata management, not as a plugin runtime.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>K</kbd> | Open Search |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> | Desktop & Floating controls |
| <kbd>Space</kbd> | Play/pause |
| <kbd>←</kbd> / <kbd>→</kbd> | Seek back/forward 5 seconds |
| <kbd>N</kbd> | Next track |
| <kbd>P</kbd> | Previous track |
| <kbd>Q</kbd> | Toggle queue |
| <kbd>L</kbd> | Open Lyrics Studio |
| <kbd>F</kbd> | Toggle floating lyrics |
| <kbd>M</kbd> | Toggle mini player |
| <kbd>Esc</kbd> | Close the current overlay/modal |

Shortcuts are ignored while typing in an input, textarea or select.

## Data, privacy and reset

- Data is stored locally. See [PRIVACY.md](../PRIVACY.md).
- To reset the app, close it and remove its data directory. This deletes the
  database, settings, tokens and managed library.
- Back up anything you want to keep before resetting.

## Getting help

See [TROUBLESHOOTING.md](TROUBLESHOOTING.md), [SUPPORT.md](../SUPPORT.md) and
[KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).
