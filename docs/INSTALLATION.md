# Installation

## Linux

Release artifacts are published on the GitHub Releases page. The Linux build
targets x64 and provides four package formats.

### Debian / Ubuntu (`.deb`)

```bash
sudo apt install ./Styopify-1.2.1-linux-x64.deb
styopify
```

If `apt` refuses the local file, use `sudo dpkg -i` followed by
`sudo apt-get install -f` to resolve dependencies.

### Fedora / RHEL / openSUSE (`.rpm`)

```bash
sudo rpm -i Styopify-1.2.1-linux-x64.rpm
# or, on Fedora:
sudo dnf install ./Styopify-1.2.1-linux-x64.rpm
styopify
```

`.rpm` packages are produced by the GitHub Actions release workflow on tagged releases.

### AppImage

```bash
chmod +x Styopify-1.2.1-linux-x64.AppImage
./Styopify-1.2.1-linux-x64.AppImage
```

If FUSE 2 is unavailable:

```bash
./Styopify-1.2.1-linux-x64.AppImage --appimage-extract-and-run
```

### Portable tarball (`.tar.gz`)

```bash
tar -xzf Styopify-1.2.1-linux-x64.tar.gz
cd Styopify-1.2.1-linux-x64
./styopify
```

The tarball is the least integrated option: desktop menu entries, icons and
system integration are not installed automatically.

### Linux runtime libraries

Electron needs GTK 3, NSS, X11/Wayland compatibility libraries and a working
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

## Windows

The release provides an NSIS installer and a portable ZIP.

### Installer

1. Download `Styopify-1.2.1-win-x64-setup.exe`.
2. Run it. The installer is per-user by default and allows choosing the install
   directory.
3. Launch Styopify from the Start menu or desktop shortcut.

The installer is unsigned. Windows SmartScreen may show a warning. Verify the
SHA-256 checksum against the release's `SHA256SUMS.txt` before running it.

### Portable ZIP

1. Download `Styopify-1.2.1-win-x64.zip`.
2. Extract it to a folder.
3. Run `Styopify.exe`.

The portable build does not install a Start menu entry or file associations.

## Verify downloads

Each release includes `SHA256SUMS.txt`. On Linux:

```bash
sha256sum -c SHA256SUMS.txt
```

On Windows PowerShell:

```powershell
Get-FileHash .\Styopify-1.2.1-win-x64-setup.exe -Algorithm SHA256
```

Compare the output with the release checksum. Do not install an artifact whose
hash does not match.

## First run

1. Launch Styopify.
2. Import music with **Import Folder**, drag and drop, or **Search** to use an
   online catalog.
3. Choose **Index in Place** to keep files where they are, or **Copy to Managed
   Library** to copy them into the app's library.
4. Open **Settings** to choose a theme, library behaviour and integrations.
5. Optional: connect Discord Rich Presence, Last.fm or a music account in
   **Integrations**.

No account is required for local playback or library management.

## Data locations

The packaged app stores data in Electron's `userData` directory:

- Linux: typically `~/.config/Styopify/`
- Windows: typically `%APPDATA%\Styopify\`

The exact path is shown in the app's Settings/About area. Development mode uses
`./data` and `./library-media` unless overridden.

## Uninstall

- **Debian/Ubuntu:** `sudo apt remove styopify`
- **Fedora:** `sudo dnf remove styopify`
- **AppImage/tarball:** delete the AppImage or extracted directory.
- **Windows:** use **Apps & features** or the installer's uninstaller.

Uninstalling may leave the user data directory behind. Remove it manually if you
want to delete the database, settings, tokens and managed library. Back up
anything you want to keep first.

## Build from source

```bash
npm ci
npm run build:desktop
npm run dist:linux   # Linux
npm run dist:win     # Windows
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for requirements and scripts.
