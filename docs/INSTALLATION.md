# Installation

## Windows (x64)

Download `Styopify-1.0.0-win-x64-setup.exe` from the [GitHub Releases page](https://github.com/StylixXD/Styopify-Desktop/releases) and run it. The installer lets you choose the install directory and creates Start Menu and desktop shortcuts.

For a portable install, extract `Styopify-1.0.0-win-x64.zip` and run `Styopify.exe`. The Windows build is not code-signed yet, so SmartScreen may ask you to confirm the publisher before the first launch.

## Linux (x64)

Release artifacts are published on the [GitHub Releases page](https://github.com/StylixXD/Styopify-Desktop/releases). Four Linux package formats are provided.

### Debian / Ubuntu (`.deb`)

```bash
sudo apt install ./Styopify-1.0.0-linux-x64.deb
styopify
```

If `apt` refuses the local file, use `sudo dpkg -i` followed by
`sudo apt-get install -f` to resolve dependencies.

### Fedora / RHEL / openSUSE (`.rpm`)

```bash
sudo rpm -i Styopify-1.0.0-linux-x64.rpm
# or, on Fedora:
sudo dnf install ./Styopify-1.0.0-linux-x64.rpm
styopify
```

### AppImage

```bash
chmod +x Styopify-1.0.0-linux-x64.AppImage
./Styopify-1.0.0-linux-x64.AppImage
```

If FUSE 2 is unavailable:

```bash
./Styopify-1.0.0-linux-x64.AppImage --appimage-extract-and-run
```

AppImage builds update in-app through the built-in updater.

### Portable tarball (`.tar.gz`)

```bash
tar -xzf Styopify-1.0.0-linux-x64.tar.gz
cd Styopify-1.0.0-linux-x64
./styopify
```

The tarball is the least integrated option: desktop menu entries, icons, and
system integration are not installed automatically.

### Linux runtime libraries

Electron needs GTK 3, NSS, X11/Wayland compatibility libraries, and a working
audio stack (PulseAudio or PipeWire). The `.deb` and `.rpm` declare their
dependencies. On minimal distributions, install the equivalents of:

```text
libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1
```

Package names vary by distribution.

### Linux sandbox note

Chromium's sandbox is enabled by default. On distributions that block
unprivileged user namespaces (for example Ubuntu 24.04 with the default AppArmor
policy), the app may fail to start. You can opt out explicitly:

```bash
STYOPIFY_DISABLE_SANDBOX=1 styopify
```

This disables Chromium's sandbox and reduces isolation. Prefer fixing the
distribution's user-namespace policy if you can.

## Updates

- **AppImage:** Styopify checks for new releases in the background and updates
  in place when you approve the restart.
- **`.deb`, `.rpm`, `.tar.gz`:** Styopify notifies you when a newer release is
  available and links to the download. Use your package manager or replace the
  tarball to upgrade.

Automatic update checks can be disabled in **Settings → Updates**.

## Verify downloads

Each release includes `SHA256SUMS.txt`. From the directory containing the
downloaded packages:

```bash
sha256sum -c SHA256SUMS.txt
```

Compare the output with the release checksum. Do not install an artifact whose
hash does not match.

## First run

1. Launch Styopify.
2. Import music with **Import Folder**, drag and drop, or use **Search** for the
   online catalog.
3. Choose **Index in Place** to keep files where they are, or **Copy to Managed
   Library** to copy them into the app's library.
4. Open **Settings** to choose a theme, library behaviour, and integrations.
5. Optional: connect Discord Rich Presence, Last.fm, Libre.fm, or a music account
   in **Integrations**.

No account is required for local playback or library management. Lyrics begin
resolving automatically the first time a track plays.

## Data locations

The packaged app stores data in Electron's `userData` directory:

- **Linux:** typically `~/.config/styopify/`
- **Windows:** `%APPDATA%\styopify`

The exact path is shown in the app's Settings/About area. Development mode uses
`./data` and `./library-media` unless overridden with `STYOPIFY_DATA_DIR` and
`STYOPIFY_LIBRARY_DIR`.

## Uninstall

- **Debian/Ubuntu:** `sudo apt remove styopify`
- **Fedora:** `sudo dnf remove styopify`
- **AppImage/tarball:** delete the AppImage or extracted directory.
- **Windows:** uninstall from **Settings → Apps**, or delete the extracted portable folder.

Uninstalling may leave the user data directory behind. Remove it manually if you
want to delete the database, settings, tokens, and managed library. Back up
anything you want to keep first.

## Build from source

```bash
npm ci
npm run build:desktop
npm run dist:linux
npm run dist:win
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for requirements and scripts.
