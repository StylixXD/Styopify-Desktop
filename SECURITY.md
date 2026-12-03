# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.2.x | Yes |
| Earlier versions | No |

Security fixes are made on `main` and included in the next release. If you are
using a package built from an older commit, rebuild from the latest `main` or
install the latest release.

## Reporting a vulnerability

Please **do not open a public issue** for a security vulnerability.

Use GitHub's private vulnerability reporting on the repository:

<https://github.com/StylixXD/styopify-desktop/security/advisories/new>

Include:

- A description of the issue and its impact
- Affected version or commit
- Reproduction steps or a proof of concept
- Whether the issue requires local access, a malicious provider response, a
  malicious file, or user interaction
- Any suggested fix or mitigation

You should receive an acknowledgement within a reasonable time. Please allow
time for a fix and coordinated disclosure before publishing details.

## Scope

In scope:

- The Electron main process, preload bridge and renderer isolation
- The local Express server, API authentication and same-origin checks
- Path confinement for local audio, artwork and downloads
- SSRF protections and provider URL validation
- SQLite handling, migrations and backup/restore
- Secret storage and token encryption
- Dependency vulnerabilities that affect the shipped application
- Release workflow and build supply-chain issues

Out of scope:

- Vulnerabilities in third-party streaming, lyrics, metadata or OAuth services
- Content licensing, availability or quality issues
- Attacks that require an already-compromised local account or root access
- Social engineering
- Issues that only affect unsupported development configurations

## Security model

Styopify is a local desktop application, not a public web service.

- The server binds to `127.0.0.1` by default.
- Mutating `/api` requests require a per-launch random token and a same-origin
  request. Sensitive read endpoints (backup, OAuth and YouTube cookie status)
  also require the token.
- The Electron renderer has context isolation enabled, Node integration
  disabled and the Chromium sandbox enabled.
- Provider requests are restricted to HTTP/HTTPS, private and loopback hosts are
  blocked, and hosts must be on an explicit allowlist.
- Local file reads are confined to the configured library and artwork cache.
- Backup export strips secrets.

Known limitations are documented in
[`docs/KNOWN_LIMITATIONS.md`](docs/KNOWN_LIMITATIONS.md). They include the
loopback trust boundary, the absence of OS code signing in the current release
pipeline, and third-party provider behaviour.

## Dependency and secret handling

- Do not commit `.env` files, API keys, OAuth tokens, cookies, database files or
  vault keys.
- Use `.env.example` for documented placeholders only.
- The release workflow runs dependency audit and secret scanning. A clean scan
  is not a guarantee; review dependency changes before release.
- If you believe a secret was committed, rotate it immediately and report the
  exposure privately.

## Disclosure policy

We aim to:

1. Acknowledge the report.
2. Reproduce and assess the issue.
3. Prepare and test a fix.
4. Publish a release and advisory with credit, if the reporter wants credit.

Please do not disclose the issue publicly until a fix is available or we agree on
a disclosure date.
