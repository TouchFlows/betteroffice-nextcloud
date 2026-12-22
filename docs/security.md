# Security

Reviewed against the code on 2026-12-22. This lists what is enforced and what is
not. It is not an independent audit. See [SECURITY.md](../SECURITY.md) at the
repo root for how to report a vulnerability, and [privacy](privacy.md) for what
is stored.

## Enforced

- **Authentication and permissions.** Nextcloud signs the user in. The app checks
  that user's access to the file before it issues a collaboration token.
- **Signed, short-lived tokens.** Tokens are HMAC-SHA256 signed, valid for five
  minutes and bound to one room. The relay checks signature, expiry and room
  before it admits a connection.
- **Read-only access.** The relay closes a read-only connection that sends an
  edit. This does not depend on the editor's interface.
- **Origin.** The WebSocket endpoint accepts only the configured origin. The
  relay's HTTP endpoints refuse a different origin, and always need a token or a
  signature.
- **Relay requests to the app.** They have no Nextcloud session, so they are
  authorised by a signed, expiring request token, and writes also by a signed
  save lease. The app checks the named user's access again on each one.
- **Overwrites.** A save must match the file's current ETag. A stale save is
  refused, and the relay's version is kept as a separate copy.
- **Limits.** Files are limited to 50 MiB and frames to 16 MiB. Frame rate,
  participants per room and connections per user are capped
  ([configuration](configuration.md)).
- **Room IDs** are keyed hashes, so they cannot be derived from a file ID.
- **Administration.** Only administrators can change the relay URL or the secret.
  Nextcloud stores the secret as a sensitive value.
- **Audit log.** Each relay save and each kept conflict copy is reported to
  Nextcloud's audit log, when it is enabled.
- **Dependencies.** CI fails on a known vulnerability in a shipped dependency.

## Not enforced

- **Revoked access during a session.** Tokens are checked when a connection
  opens. Someone who loses access to a file keeps receiving edits until they
  disconnect. Saves are still refused for a user without write access.
- **Token reuse.** A token can be used more than once until it expires. The relay
  does not record token IDs.
- **Connection attempts** are not rate limited per address. Do this in the proxy.
- **Retention.** The relay keeps document content until an administrator deletes
  it ([privacy](privacy.md)).

## Required from the operator

- Serve Nextcloud and the relay over HTTPS and WSS.
- Give the relay its own database account, and keep its `.env` at mode `600`.
- Treat the collaboration secret like a password. Anyone who has it can sign
  requests as any user. If it leaks, regenerate it on the settings page and
  update the relay.

## Known accepted gaps (Phase 0 finding, tracked here so they aren't lost)

- `@nextcloud/vite-config`'s own transitive dev-dependency tree still
  carries `npm audit` findings, but the surface is now one chain and seven
  low-severity entries: `@nextcloud/vite-config` →
  `vite-plugin-node-polyfills` → `node-stdlib-browser` → `crypto-browserify`
  → `browserify-sign`/`create-ecdh` → `elliptic`. All of it is build-only
  tooling that is never shipped to users, and `npm audit --omit=dev` is
  clean for `app/`, `relay/` and `poc/`. npm reports no available fix, and
  there is no longer a downgrade to trade for one: the older findings
  (picomatch, minimatch) came in through `vite-plugin-dts`, which Vite 8's
  `@nextcloud/vite-config` 3 dropped — the remaining `minimatch` in the lock
  is the pinned override the bullet below describes. Re-check on every
  dependency bump; do not silently suppress the audit in CI.
- `@nextcloud/files`' `webdav` dependency pulls in a vulnerable `minimatch`
  (GHSA-g3hv-75wg-m249, ReDoS) as a *production* dependency, not a dev-tooling
  one. `webdav` asks for `^9.0.9`, and 9.0.9 — the newest 9.x — is still
  inside the advisory's affected range: the fix landed only in 11.0.1, so no
  9.x release clears it. That chain is now the *only* consumer of `minimatch`
  in the lockfile; the `vite-plugin-dts` ones went with Vite 8. It is pinned
  to 11.0.10 via `app/package.json`'s `overrides`, not left open, and that pin
  is what keeps `npm audit --omit=dev` clean. The two-major jump is safe
  because `webdav` makes exactly one call, `minimatch(path, glob,
  { matchBase: true })`, and 11.x still exports `minimatch` and still honours
  `matchBase`. No bump can retire the pin either: `@nextcloud/files` 4.1.1
  and `webdav` 5.11.0 are the newest published versions of both, and `webdav`
  still declares `^9.0.9`. Re-check whenever either one is bumped.

Both gaps above are enforced, not just recorded. `npm audit --omit=dev` runs
on every workflow, in a step that fails its job instead of warning:
"Dependency audit (shipped bundle only — fails the build)" in
`.github/workflows/app-ci.yml` and `.github/workflows/poc-ci.yml`, and
"Dependency audit (shipped service only — fails the build)" in
`.github/workflows/relay-ci.yml`. `poc-ci.yml` needs its own copy because it
is path-filtered to `poc/**`, which neither of the other two workflows ever
sees. Each of the three is followed by a dev-inclusive `npm audit` that warns
only — that is where the low findings above surface, so a warning annotation
next to a green step is the expected shape, not a broken check.

## File access boundary

The app must never grant file access beyond what Nextcloud's own
permission/share model already allows (PLAN.md §6.3). Implemented as of
Phase 2: `FileAccessService` resolves a file ID only through the requesting
user's own folder (`getUserFolder($userId)->getById($fileId)`), so changing
the file ID in a request to one the user has no share/ownership access to
simply finds nothing — it was never a path to someone else's file in the
first place, not an access check bolted on afterward. `DocumentController`
rechecks `isReadable()`/`isUpdateable()` on every single request (nothing is
cached across requests), satisfying "recheck permissions before every save"
and "permission revocation must invalidate further writes" by construction.
Save additionally requires a matching ETag (`If-Match` header) — a stale one
refuses the write (§9.3) rather than overwriting.

## The relay's trust boundary

The relay is an exposed public service by design (§13) and must never need
direct access to Nextcloud's document storage or database (§5.2, §4.C). It
receives a document's content to start a room and to save it, the edits, and the
user's ID, display name and avatar URL — never file paths, user credentials, or
Nextcloud's own database connection. Saves go through the app's own endpoints.
