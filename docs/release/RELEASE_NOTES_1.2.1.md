# Styopify 1.2.1

**Release date:** 2026-12-03

First public release of **Styopify Desktop** (`StylixXD/styopify-desktop`), packaged for Linux (`x64`) and Windows (`x64`).

## Highlights

- **Local-first library & dual-deck DSP:** Lossless/compressed local indexing (`Index in Place` or `Copy to Managed Library`), HTTP Range playback, 10-band Web Audio EQ, convolution reverb, 3-bus crossover, spatial panning, AutoMix, and MixGuard.
- **Discord Rich Presence fixes:** Fixed local Discord IPC `SET_ACTIVITY` payload validation, `Check IPC` handshakes, seek timestamp syncing, reconnect recovery when Discord opens after Styopify, and application icon asset loading.
- **Synced & floating lyrics:** Multi-provider LRC/TTML word-level highlighting with an always-on-top singleton floating lyrics pill.
- **Hardened Electron shell:** Sandboxed renderer with CommonJS preload (`electron/preload.cjs`), navigation lock to loopback origin, per-launch `STYOPIFY_LOCAL_TOKEN`, SSRF allowlisting, and AES-256-GCM encrypted credential storage.
- **Cross-platform packaging:** Linux `.deb`, `.rpm`, `.AppImage`, `.tar.gz` and Windows NSIS `-setup.exe` / portable `.zip`, accompanied by `SHA256SUMS.txt`.

## Verification & Notes

- **Automated tests & checks:** `103 / 103` unit/core tests pass (`npm test`), `tsc --noEmit` passes with zero errors (`npm run lint`), and Vite/esbuild production bundles build cleanly (`npm run build:desktop`).
- **Unsigned packages:** Windows and Linux packages are not code-signed yet; verify `SHA256SUMS.txt` before installing.
- **Windows & RPM:** Cross-built/CI-built artifacts have not yet been smoke-tested directly on physical Windows hardware or Fedora/RHEL RPM hosts.

## License

GNU General Public License v3.0 or later ([LICENSE](https://github.com/StylixXD/styopify-desktop/blob/main/LICENSE), [NOTICE](https://github.com/StylixXD/styopify-desktop/blob/main/NOTICE), [THIRD_PARTY_NOTICES.md](https://github.com/StylixXD/styopify-desktop/blob/main/THIRD_PARTY_NOTICES.md)).
