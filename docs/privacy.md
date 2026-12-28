# Privacy

What BetterOffice stores, where, who can see it, and how long it stays. This
describes the code on `main` as of 2026-12-27. It is not legal advice, and the
operator of an installation decides its own retention and any notices to users.
For the security controls, see [security.md](security.md).

## Summary

- Documents are edited in the browser. While a document is open, its changes
  pass through the collaboration relay and are stored in the relay's own
  database.
- The Nextcloud file stays the authoritative copy. Saves go through Nextcloud,
  which checks the user's permissions and the file's ETag.
- Nothing is sent to a third party by the app. The app has no analytics or
  tracking. The outbound fetch found so far is a font download; see "Open items".
- Stored document content is not deleted automatically. Rooms, their updates and
  checkpoints stay in the relay database until an operator deletes them, and
  removing the app does not drop its tables.

## What is stored, and where

### Nextcloud database (app tables)

| Table | What it holds | Notes |
|---|---|---|
| `oc_betteroffice_sessions` | Instance ID, file ID, format, room ID, ETags, status, save fence, epoch, timestamps | No user IDs. The room ID is a keyed HMAC, not the file path. |
| `oc_betteroffice_sessions.seed` | A copy of the spreadsheet file, as a session base | Only for spreadsheet sessions. Cleared once the room empties after a save. Holds document content. |
| `oc_betteroffice_conflicts` | Session ID, original and external ETags, conflict file ID, status | The conflict copy itself is a normal Nextcloud file in the user's folder. |
| `oc_appconfig` (key `collaboration_secret`) | The secret the app and relay share for signing tokens | Stored unencrypted in Nextcloud's app config. Never sent to browsers. |
| `oc_migrations` | Which of the app's migrations ran | |

### Nextcloud audit log

Each save and each kept conflict copy is recorded as a Nextcloud critical-action
event with the acting user, the file, the room and the ETags. These entries are
written only when Nextcloud's admin audit log is enabled. They stay until the
operator's audit log retention removes them.

### Relay database (separate from Nextcloud)

| Table | What it holds | Notes |
|---|---|---|
| `rooms` | Room ID, status, created and last-activity times | |
| `room_updates` | Ordered collaborative edit updates (document content, as CRDT bytes) | Replaced by the checkpoint below, so it stays small. |
| `room_checkpoints` | The compacted document state for each room | Document content. |
| `room_bases` | For spreadsheets, the file bytes a room was built from | Document content. Removed only with its room. |
| `room_save_leases` | Save lease holder, fence and expiry | Operational. |

The relay's database is separate from Nextcloud's. The relay has no access to
Nextcloud storage or its database. It gets document content only through the
collaboration updates and the seed, which the app sends to it.

### Logs

- The relay logs rejected connections with the room ID and the reason
  (`malformed`, `bad-signature`, `expired`). It does not log tokens or document
  content.
- The app writes to Nextcloud's own log.

## Who can see what

- **Editors in a room** see the document content, and each other's display names
  and presence. Display names come from the user's Nextcloud account through a
  signed token. Nextcloud user IDs are not sent to other editors.
- **Read-only participants** receive the document but cannot send edits.
- **Nextcloud administrators** can read the audit log entries, if it is enabled,
  and can read the `oc_betteroffice_*` tables and the app config.
- **Operators of the relay** can read the relay database, which holds the document
  content.

## Retention

- **Relay rooms are kept until deleted.** Nothing prunes `rooms`, `room_checkpoints`,
  `room_bases` or old `room_updates` beyond the checkpoint compaction. An operator
  who wants a retention period must delete rows by hand or add a job.
- **Spreadsheet seeds** are cleared after the room empties following a save. Other
  session rows are kept.
- **Removing the app does not delete its data.** The app has no uninstall step, so
  `oc_betteroffice_*` tables and the relay database are left in place after
  `occ app:remove`. Delete them explicitly if that is the intent.
- **Backups.** Database backups of Nextcloud and of the relay contain this content
  for as long as the backups are kept.

## Third parties

- A search of the app and relay source found no analytics or error-reporting
  service.
- The app loads its font faces from its own bundle.
- The relay and the app are operated by the installation's owner. Nothing is sent
  to TouchFlows or to Nextcloud GmbH by the software itself.

## Open items

- Font downloads from jsDelivr. The `@betteroffice/fonts` loader, bundled in the
  xlsx and pptx session workers, fetches a font pack from `cdn.jsdelivr.net` when
  that pack is not installed, unless `configureFontCdn({ baseUrl: false })` is
  called. The app never calls `configureFontCdn`: it only calls
  `configureDefaultFonts` on the main thread (`app/src/editor/fonts.ts`), so the
  main thread and the workers both keep the default. Only `@betteroffice/fonts-latin`
  is installed; the other packs come from the CDN when a document needs them.
  Tested 2026-12-28: a spreadsheet with Japanese, Chinese and Korean text fetches
  `fonts-cjk@0.6.0/assets/NotoSansJP-Regular.otf.zst` from jsDelivr, so the viewer's
  IP address reaches jsDelivr for such documents. Documents with Latin text only did
  not fetch (`showcase.xlsx`, `showcase-remote-font.xlsx`, both pptx samples).
  The e2e test `xlsx: CJK text fetches its missing font pack` pins this.
  Decision (2026-12-28): the fallback stays. The packs are not bundled, because
  `@betteroffice/fonts-intl` (2.2 MB compressed) and `@betteroffice/fonts-cjk`
  (57.5 MB) would not fit the store's 30 MiB archive limit, which the 0.3.1
  archive already nearly reaches (31,038,112 of 31,457,280 bytes).
- No retention period is enforced for relay data (see "Retention").
- Presence (display names and cursor positions) is relayed to the room. A search
  of `relay/src/presence.ts` found no database writes, but this was not traced
  end to end.
