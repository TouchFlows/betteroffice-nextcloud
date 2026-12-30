# Security

This document says what the relay and the app do today for PLAN.md §13, what is
still open, and where each claim is enforced. It is not a claim that the relay or
app is safe to expose beyond what is listed under "Still open". For how to report
a vulnerability, see [SECURITY.md](../SECURITY.md). For what data is stored where,
see [privacy.md](privacy.md).

Checked against the code on 2026-12-27 (`main`).

## Relay (`relay/`)

Built and enforced in `relay/src/wsServer.ts`, `relay/src/token.ts` and `relay/src/config.ts`:

- **Origin.** The WebSocket upgrade and the HTTP routes accept exactly one origin,
  `BETTEROFFICE_RELAY_ALLOWED_ORIGIN`, and no wildcard. Any other origin is
  dropped at the upgrade. Origin is a browser-supplied header, so it limits
  which pages can reach the relay; it does not authenticate anyone.
- **Signed, short-lived tokens.** Every connection and every HTTP request needs a
  collaboration token: HS256 HMAC over the header and payload, compared in
  constant time (`timingSafeEqual`), with `exp`, `roomId` and `role` checked. Tokens
  are issued by the app (`app/lib/Service/RoomService.php`) and expire after five
  minutes.
- **Room-level authorisation.** The token's `roomId` must equal the room in the
  URL, or the upgrade is dropped.
- **Read-only enforcement.** A read-only token cannot send edit frames. The relay
  closes that socket with 1008 and does not apply the frame.
- **Replay of expired tokens.** A token past `exp` is refused. This covers expired
  tokens only (see "Still open").
- **Room-ID enumeration.** Room IDs are HMAC-SHA256 of the instance, file, format
  and epoch, keyed with the collaboration secret (`RoomService::computeRoomId`).
  They cannot be guessed or reused across installations.
- **Frame size and rate.** A frame over 16 MiB is closed with 1009. Each socket
  has a token bucket (`BETTEROFFICE_RELAY_FRAMES_PER_SECOND`, default 100, with
  burst `BETTEROFFICE_RELAY_FRAME_BURST`, default 300); past it the socket is closed
  with 1008.
- **Connections and participants.** Open connections per user are capped
  (`BETTEROFFICE_RELAY_MAX_CONNECTIONS_PER_USER`, default 10; excess gets HTTP 429).
  Participants per room are capped at connect (`BETTEROFFICE_RELAY_MAX_PARTICIPANTS`,
  default 50).
- **Presence identity.** The name shown to other editors comes from the signed
  token, never from the client.
- **Save coordination.** A save needs a save lease with a fencing token. The lease
  is a conditional database update, so two relay instances cannot both hold it,
  and expiry is read from the database clock (`relay/src/saveLease.ts`). A stale
  fence is rejected.
- **SQL.** Every query passes values as parameters (`?`).
- **Logging.** Rejected connections are logged with the room ID and the reason
  (`malformed`, `bad-signature`, `expired`); tokens are not logged.
- **Shutdown.** On SIGTERM the relay stops accepting connections and closes open
  sockets before exiting (`relay/src/server.ts`).

## App (`app/`)

- **File access.** `FileAccessService` resolves a file ID only through the
  requesting user's own folder (`getUserFolder($userId)->getById($fileId)`). A file
  ID the user cannot reach finds nothing.
- **Permissions on every request.** `DocumentController` rechecks
  `isReadable()` and `isUpdateable()` on each request. Nothing is cached across
  requests, so a revoked permission stops further writes.
- **ETag on save.** A save needs a matching `If-Match` ETag. A stale ETag refuses
  the write and does not overwrite. The conflict is kept as a conflict copy
  (`ConflictService`, `betteroffice_conflicts`), and the user decides what to do
  with it (`ConflictController`).
- **Audit logging.** Each save and each kept conflict copy is dispatched as a
  Nextcloud `CriticalActionPerformedEvent` naming the acting user, file, room and
  ETags (`RelaySaveService::audit()`). Entries reach a file only when Nextcloud's
  admin audit log is enabled.
- **Collaboration secret.** Generated on first use and stored in Nextcloud's app
  config (`SharedSecretService`). It is shared with the relay out of band and never
  sent to the browser.
- **Editor CSP.** The editor page sets its own Content-Security-Policy
  (`EditorContentSecurityPolicy`), which allows the relay origin in `connect-src`.
- **Fonts.** The editor loads its font faces from the app's own bundle
  (`app/src/editor/fonts.ts`). The workers do not, see "Still open".

## Dependencies

- `npm audit --omit=dev` fails the build in `app-ci.yml`, `relay-ci.yml` and
  `poc-ci.yml` on any production advisory. The dev-inclusive audit only warns.
- Dependabot is configured (`.github/dependabot.yml`). Its findings are reviewed,
  not assumed to be clear.
- Accepted build-only findings: the `@nextcloud/vite-config` dev chain still
  carries low-severity advisories (`elliptic` through `vite-plugin-node-polyfills`).
  npm reports no fix, and the chain is not shipped.
- Accepted production finding, pinned: `@nextcloud/files` pulls in `webdav`, which
  depends on `minimatch` (GHSA-g3hv-75wg-m249, ReDoS; and GHSA-p9q2-3w37-w9wr,
  compile-time CPU DoS in 11.0.0–11.0.24). `webdav` only accepts `^9.0.9`, and
  that range is still in the advisories. `app/package.json` overrides it to
  11.0.31, which is outside the advisories, so `npm audit --omit=dev` is clean.
  Re-check this whenever `@nextcloud/files` or `webdav` changes.

## Still open

- **Connection-attempt rate limits.** Nothing limits how often one user or one
  address can try to connect. The per-user connection cap bounds open sockets, not
  attempts.
- **Replay of unexpired tokens.** Each token carries a `jti`, but the relay does not
  record used IDs. A token that is captured can be replayed until it expires, up to
  five minutes later.
- **Save race window (PLAN §9.3).** The ETag check and the write are not atomic:
  `DocumentService::save()` calls `File::putContent()`, which takes its own lock.
  A concurrent write between the check and the write can be overwritten. The save
  lease decides which relay may write but does not close this window. Closing it
  needs an exclusive storage lock, verified against a live Nextcloud instance first.
- **Worker font CDN.** The xlsx and pptx session workers bundle the
  `@betteroffice/fonts` loader, which fetches a missing font pack from
  `cdn.jsdelivr.net` by default. The app never calls `configureFontCdn`, so the main
  thread has the same fallback. Only `@betteroffice/fonts-latin` is installed.
  Decision (2026-12-28): the fallback stays. The other packs cannot be bundled, since
  the intl and CJK packs do not fit the store's 30 MiB archive limit. Turning the
  fallback off would make non-Latin text fail to load. Whether a session triggers a
  download is confirmed for CJK text (tested 2026-12-28, see `docs/privacy.md`), and the
  e2e test `xlsx: CJK text fetches its missing font pack` pins it.
- **Transport.** HTTPS and WSS are a deployment concern (HAProxy in front of both
  services). The live Nextcloud host is served over HTTPS. The relay's WSS endpoint
  has not been re-verified for this document.
- **Relay data is not pruned.** Document content is kept in the relay database
  (`room_updates`, `room_checkpoints`, `room_bases`) with no retention job, and it
  survives an app removal. See [privacy.md](privacy.md).
- **Monitoring.** No runtime alerting exists for rejected-token or rate-limit spikes.
