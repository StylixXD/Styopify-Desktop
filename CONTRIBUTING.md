# Contributing to Styopify

Thanks for taking the time to contribute. This document describes the expected
workflow for code, documentation, translation, design and testing changes.

## Before you start

- Read the [Code of Conduct](CODE_OF_CONDUCT.md).
- Check existing issues and pull requests before opening a new one.
- For security vulnerabilities, do **not** open a public issue. Follow
  [SECURITY.md](SECURITY.md).
- Do not include copyrighted media, personal data, API keys, cookies, tokens or
  database files in issues, pull requests or test fixtures.

## Development setup

Requirements:

- Node.js **22.5 or newer** (the server uses the built-in `node:sqlite` module)
- npm
- Optional: FFmpeg for download transcoding and icon regeneration

```bash
npm ci
npm run dev
```

The development server runs at <http://localhost:3000>. In development, Express
serves the API and Vite middleware serves the frontend.

## Branches and commits

- Create a topic branch from `main`, for example `fix/lyrics-offset` or
  `docs/install-notes`.
- Keep commits focused. Write commit messages in the imperative mood, for
  example `Fix lyrics offset reset` rather than `Fixed lyrics offset`.
- Rebase or merge `main` before opening a pull request. Do not force-push shared
  branches.
- Do not commit generated artifacts (`dist/`, `dist-server/`, `release/`), local
  databases, `.env` files, vault keys or library media.

## Quality gates

Run these before opening a pull request:

```bash
npm test
npm run lint
npm run build:desktop
```

- `npm test` runs the `node:test` suite through `tsx`.
- `npm run lint` runs `tsc --noEmit`.
- `npm run build:desktop` builds the frontend and bundled server.

If you change packaging, also run the relevant package command on the target
platform. Windows packages must be built on Windows or by the release workflow;
Linux packages can be built on Linux. Report the exact commands you ran and any
platform you could not test.

## Code style

- TypeScript and React function components; keep new code typed and avoid `any`
  unless there is a documented reason.
- Follow the existing formatting and naming in the surrounding files.
- Keep pure logic in `src/core/` so it can be tested without Electron.
- Put server-only code in `src/server/` and avoid importing Electron APIs there.
- Prefer small, focused modules over large utility files.
- Do not add a dependency for a small helper that can be written clearly in the
  existing codebase.
- Comments should explain non-obvious behaviour or provenance, not restate the
  code. Do not add marketing copy to source comments.

## Tests

- Add or update tests for behaviour changes in `src/core/*.test.ts`.
- Tests must not depend on a live network, a real user library, credentials or a
  display server.
- Use temporary directories for filesystem tests and clean them up.
- Do not weaken an existing test to make a change pass. If a test encodes a
  product decision that is changing, explain why in the pull request.

## Pull requests

A good pull request includes:

- A short description of the problem and the approach.
- The user-visible effect and any migration or compatibility notes.
- The exact commands run and their results.
- Screenshots or recordings for UI changes, captured from a real build.
- Known limitations or follow-up work.

Use the pull request template. Keep the change set reviewable; split unrelated
refactors into separate pull requests.

## Documentation

- Update the README, `docs/` or `CHANGELOG.md` when behaviour, commands,
  configuration or platform support changes.
- Do not claim a platform, feature or test result that was not actually verified.
- Keep screenshots current and free of personal data.

## Licensing

Styopify is licensed under **GPL-3.0-or-later**. By contributing, you agree that
your contribution is licensed under the same terms. Do not contribute code that
cannot be distributed under GPL-3.0-or-later.

If you port code or behaviour from another project, record the source, licence
and the files affected in `THIRD_PARTY_NOTICES.md`. GPL-3.0 upstream attribution
must be preserved.

## Reporting bugs

Use the bug report template and include:

- Styopify version and package type (development, `.deb`, AppImage, Windows
  installer, portable ZIP)
- Operating system and version
- Steps to reproduce
- Expected and actual behaviour
- Relevant log lines with secrets removed
- Whether the issue reproduces with a fresh data directory

Do not attach full databases, cookies or OAuth tokens. Redact file paths and
account identifiers if they are personal.
