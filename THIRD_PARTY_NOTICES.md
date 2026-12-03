# Third-Party Notices

Styopify Desktop is licensed under **GPL-3.0-or-later**. See [`LICENSE`](LICENSE)
and [`NOTICE`](NOTICE).

This file records the upstream project attribution and the direct third-party
components used by the application. It is not an exhaustive list of transitive
dependencies; the exact resolved dependency graph is recorded in
[`package-lock.json`](package-lock.json), and a CycloneDX SBOM is generated for
each release with `npm run sbom`.

## Upstream project attribution

### Mochy Music

- Project: **Mochy Music** (Mochy Android)
- Source: <https://github.com/realidkroo/Mochy-Music>
- Licence: **GNU General Public License v3.0** (GPL-3.0)
- Relationship: Styopify is an independent desktop adaptation. It is not
  affiliated with or endorsed by the Mochy Music authors.

Specific preserved attribution:

- `src/core/pillLook.ts` is a direct TypeScript port of Mochy Android's
  `floating/PillLook.kt` (mochy-8.5.2). The port retains the upstream comments
  and behaviour notes.
- `src/core/desktopParityLogic.ts` and `src/core/mixGuard.ts` document that their
  transition and crossfade behaviour was informed by Mochy Android.
- `src/server/providers/lyricsProviders.ts` identifies the Unison lyrics source
  as community-contributed content from the Mochy upstream ecosystem.
- Legacy data-directory and environment-variable compatibility is retained for
  users migrating from earlier Mochy-branded builds. This compatibility does not
  change the project's independent identity or licensing.

If you redistribute Styopify or a modified version, you must preserve the GPL-3.0
source-availability and notice obligations for the Mochy-derived portions.

## Runtime and build dependencies

The following direct dependencies are used. Version ranges are declared in
[`package.json`](package.json); resolved versions are pinned in
`package-lock.json`.

| Component | Licence | Copyright / project |
| --- | --- | --- |
| Electron | MIT | Electron contributors, <https://github.com/electron/electron> |
| Chromium (bundled with Electron) | BSD-style and other licences | The Chromium Authors, <https://www.chromium.org/> |
| Node.js (bundled with Electron) | MIT | Node.js contributors, <https://nodejs.org/> |
| React / React DOM | MIT | Meta Platforms, Inc. and affiliates, <https://react.dev/> |
| Express | MIT | TJ Holowaychuk, StrongLoop, IBM and contributors, <https://expressjs.com/> |
| multer | MIT | Multer contributors, <https://github.com/expressjs/multer> |
| music-metadata | MIT | Borewit and contributors, <https://github.com/Borewit/music-metadata> |
| lucide-react | ISC | Lucide contributors, <https://lucide.dev/> |
| Tailwind CSS | MIT | Tailwind Labs, Inc., <https://tailwindcss.com/> |
| Vite | MIT | Vite contributors, <https://vite.dev/> |
| @vitejs/plugin-react | MIT | Vite contributors, <https://github.com/vitejs/vite-plugin-react> |
| @tailwindcss/vite | MIT | Tailwind Labs, Inc., <https://tailwindcss.com/> |
| esbuild | MIT | Evan Wallace and contributors, <https://esbuild.github.io/> |
| tsx | MIT | esbuild-kit contributors, <https://github.com/privatenumber/tsx> |
| TypeScript | Apache-2.0 | Microsoft Corporation, <https://www.typescriptlang.org/> |
| electron-builder | MIT | electron-builder contributors, <https://www.electron.build/> |

### Fonts

The interface loads the following font families from Google Fonts:

- Bricolage Grotesque
- JetBrains Mono
- Outfit
- Plus Jakarta Sans
- Noto Sans Arabic

These families are distributed by their respective authors under the **SIL Open
Font License 1.1**. See the Google Fonts specimen pages for the authoritative
licence and copyright statements.

### Optional external tools

- **FFmpeg** is detected at runtime when available and is used for optional
  transcoding and media probing. FFmpeg is not bundled with Styopify. Its licence
  depends on the build you install (LGPL-2.1-or-later or GPL-2.0-or-later); check
  your distribution's FFmpeg package for details.

## Online services and content

Styopify can contact third-party catalog, lyrics, artwork, metadata, OAuth and
scrobbling services. Those services and the content they return remain the
property of their respective owners and are subject to their own terms and
privacy policies. Styopify does not grant any licence to third-party music,
artwork, lyrics, metadata or account data. You are responsible for complying
with the terms of any service you connect and with the copyright laws that apply
to content you stream, download or store.

## License texts

The full GPL-3.0 text is in [`LICENSE`](LICENSE). Licence texts for installed
npm packages are available in `node_modules/<package>/LICENSE` after running
`npm ci`. Electron distributions also include Chromium's licence notices in
`LICENSES.chromium.html` alongside the Electron binary.
