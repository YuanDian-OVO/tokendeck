# Security policy

TokenDeck is a local-first Windows desktop tool for storing API keys. Version 0.1.0 is an initial open-source release and has not been independently audited.

## Report a vulnerability

Do not open a public issue with a real API key, token, vault file, or screenshot containing a secret. Use GitHub's private vulnerability reporting (Security → Report a vulnerability) on the repository once it is public. Include the affected version, a minimal reproduction, and a sanitized impact description.

## Security model in one page

- Provider API keys and the local gateway bearer token are encrypted at rest using Electron `safeStorage` on Windows (DPAPI), bound to the current Windows user. The vault is `vault.json` under Electron's `userData` directory (`%APPDATA%` for an installed app; `.tmp/electron-profile` for `npm start` in this repo's development launcher).
- Labels, Base URLs, model IDs, timestamps, health-check outcomes and quota snapshots are stored as plaintext metadata.
- The local gateway binds only `127.0.0.1` and requires the generated bearer token on `/v1/models` and `/v1/chat/completions`. `/health` is unauthenticated and contains no secrets.
- The renderer has Node integration disabled, context isolation enabled, sandbox enabled, and reaches main-process capabilities only through the fixed preload bridge. The BrowserWindow refuses navigation and opens external links through the system browser.
- TokenDeck has no user accounts, telemetry, cloud sync, or remote configuration. Network requests happen only when you trigger a health check, balance query, gateway forwarding, or open an external directory link.

## Out of scope

- A process already running as the same Windows user, malware, a compromised desktop session, memory scraping, or clipboard observers. DPAPI protects a copied vault file on another account/machine, not secrets exposed to a compromised logged-in user.
- Public-internet hardening of the local gateway. It is deliberately not designed to be exposed through port forwarding, reverse proxies, or binding to a LAN interface.
- Provider account security, billing disputes, free-tier accuracy and data handling by third-party providers. Check each provider's official terms and endpoints.
- Screenshots and demo data: the repository's `docs/screenshots` use synthetic values only.

## Hardening tips

Use a dedicated Windows account for your API work when practical, keep Windows and Electron patched, verify you are running code you reviewed, and rotate any provider key that may have been exposed. Prefer the smallest-scope/limit key available from each provider.
