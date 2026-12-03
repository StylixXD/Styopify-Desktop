# Troubleshooting

## The app does not start on Linux

### Chromium sandbox / user-namespace error

Ubuntu 24.04 and some hardened distributions block unprivileged user namespaces.
The app may exit with a sandbox error.

Try the explicit opt-out:

```bash
STYOPIFY_DISABLE_SANDBOX=1 styopify
```

For an AppImage:

```bash
STYOPIFY_DISABLE_SANDBOX=1 ./Styopify-1.2.1-linux-x64.AppImage
```

This disables Chromium's sandbox. Prefer fixing the distribution policy if you
can. See [SECURITY.md](../SECURITY.md).

### AppImage will not run

If FUSE 2 is missing:

```bash
./Styopify-1.2.1-linux-x64.AppImage --appimage-extract-and-run
```

Or install the `.deb`, `.rpm` or use the `.tar.gz`.

### Missing shared libraries

Run the binary from a terminal to see the missing library name. On Debian/Ubuntu:

```bash
sudo apt install libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1
```

Package names vary by distribution.

## The window is blank or the app shows a connection error

The Electron shell starts a local server on an ephemeral loopback port. If the
server fails to start, the window cannot load.

1. Close the app.
2. Inspect `startup.log` in the Electron `userData` directory:
   - Linux: typically `~/.config/Styopify/startup.log`
   - Windows: typically `%APPDATA%\Styopify\startup.log`
3. Check for a port conflict, a missing `dist-server/server.mjs`, or a database
   permission error.
4. Rebuild from source with `npm run build:desktop` if you are running a
   development build.

The packaged app expects `dist/` and `dist-server/` to be present next to the
Electron resources. A partially copied portable ZIP can cause this.

## No audio

- Check the OS output device and volume.
- Check the output device selected in **Audio Lab**.
- Try disabling DSP/EQ and spatial audio.
- If a local track plays but an online track does not, the provider stream may
  have expired or be unavailable. Try another result.
- If YouTube fallback is blocked in your region or by your network, server-side
  streams may still work, or vice versa.
- Bluetooth devices and unusual sample rates can expose OS/Electron audio backend
  issues. Try the built-in output first.

## Online search returns no results

- Confirm the machine has network access.
- Some providers rate-limit or block requests. Wait and retry.
- Provider APIs change without notice. Check the repository issues for known
  outages.
- Try a different query or the **Mood & Moments** browse pages.
- Health information is available in the Integrations/provider status area where
  exposed.

Styopify does not proxy search through a project-operated server. Requests go
directly from your machine to the provider.

## Downloads fail or stay queued

- Check free disk space and write permissions for the library directory.
- Check whether FFmpeg is installed. Some downloads need transcoding; without it
  the app may use a direct-save fallback or fail.
- Set `FFMPEG_PATH` if FFmpeg is installed in a non-standard location.
- Retry the job from the Downloads page.
- Provider URLs expire. A job that sat queued for a long time may need a retry.
- Some tracks are not downloadable because of provider restrictions. The app does
  not bypass DRM.

## Lyrics are missing or out of sync

- Try **Clear cache** in Lyrics Studio and fetch again.
- Use the timing offset control to correct a constant offset.
- Word-level highlighting depends on the provider supplying enhanced LRC or TTML.
- Some tracks have no lyrics in any configured provider.
- Provider matches can be wrong for covers, live versions and remixes. The
  recording matcher prefers original studio recordings where metadata allows, but
  it is not perfect.

## Floating lyrics do not appear

- Press <kbd>F</kbd> or use the Floating Lyrics control.
- Check that the window is not positioned off-screen. The app clamps the saved
  position to the active display, but a disconnected monitor can confuse window
  managers.
- On Linux, some compositors handle always-on-top and click-through differently.
  Try toggling the window off and on.
- The floating window is a separate BrowserWindow. If it is open but blank, check
  the Electron logs.

## Discord Rich Presence does not connect

- Make sure the Discord desktop client (not browser) is running.
- The app uses a bundled public Discord Application ID (`1577913808691662990`) over local IPC — no bot token or manual client ID setup is required.
- On Linux, Styopify probes `XDG_RUNTIME_DIR`, `/run/user/$UID`, `TMPDIR`, Flatpak (`com.discordapp.Discord`, `dev.vencord.Vesktop`), and Snap (`snap.discord`, `snap.vesktop`) IPC paths.
- On Windows, Styopify probes `discord-ipc-0..9` named pipes (`\\?\pipe\` and `\\.\pipe\`).
- Open **Integrations** (or **Settings → Discord**) and click **Check IPC** to verify the live handshake status and view any error details.

## Scrobbling does not work

- Confirm the API key/secret and account connection in Integrations.
- Check the scrobble queue for pending or failed events.
- Last.fm/Libre.fm may reject events that are too short or malformed.
- Network failures are retried, but a persistent auth failure needs reconnecting.

## The library shows missing tracks

- The file was moved, renamed or deleted after indexing.
- Use the rescan/repair action in **Folders & Files**.
- If the file is gone, remove the track.
- If you used **Index in Place**, keep the original files at their indexed paths.
- If you used **Copy to Managed Library**, check that the managed library
  directory was not deleted or moved.

## The database is locked or corrupt

1. Close Styopify completely.
2. Back up the data directory.
3. Check that no other process is using `styopify.sqlite`.
4. Restore a backup if you have one.
5. As a last resort, remove the data directory and re-import your music. This
   deletes settings, history, playlists and tokens.

Do not edit the SQLite database while the app is running.

## Settings or old data did not migrate

Styopify reads legacy `Mochy-Desktop` data directories, `MOCHY_*` environment
variables and `.mochy-vault.key` for compatibility. If data is not found:

- Confirm the old data directory still exists.
- Check the app's reported data directory in Settings.
- Do not run old and new builds against the same database at the same time.
- Back up the old data directory before experimenting.

## Windows SmartScreen warning

The 1.2.1 Windows packages are unsigned, so Windows SmartScreen may show a warning on first launch. Verify the SHA-256 checksum from `SHA256SUMS.txt` before running the installer. See [INSTALLATION.md](INSTALLATION.md).

## The app uses too much CPU or memory

- Enable **Performance Mode**.
- Disable reverb, spatial audio and visual effects you do not need.
- Very large libraries and long queues use more memory.
- A stuck visualizer or animation can keep the renderer busy; try switching pages
  or restarting.
- Report reproducible high-CPU cases with the track, DSP settings and OS.

## Reporting a bug

Include:

- Styopify version and package type
- OS and version
- Steps to reproduce
- Expected and actual behaviour
- Relevant log lines with secrets removed
- Whether a fresh data directory reproduces the issue

Do not attach databases, cookies or OAuth tokens. See
[SUPPORT.md](../SUPPORT.md).
