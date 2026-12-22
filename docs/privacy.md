# Privacy

What TouchFlows BetterOffice processes, where it stores it, and for how long.
Checked against the code on 2026-12-22. This describes the software. Whoever
runs the Nextcloud server and the relay is responsible for the data in them.

## No third parties

Documents are opened in the browser, by editors served from your own Nextcloud
server. The app sends no document, telemetry or usage data to TouchFlows, to the
BetterOffice project or to any other service. Fonts are bundled, and the test
suite checks that the editors contact no Google or Bunny font host.

## Without a relay

The file stays in Nextcloud's own storage. The app reads and writes it as the
signed-in user, and stores nothing else.

## With a relay

Live collaboration sends document content to the relay, which the administrator
hosts.

| Stored where | What | How long |
| --- | --- | --- |
| Relay database: `room_updates`, `room_checkpoints`, `room_bases` | The document's content and the edits made to it | **Until an administrator deletes it.** Deleting the file in Nextcloud does not remove it |
| Relay memory | User ID, display name, avatar URL and role of each connected editor | While connected |
| Relay log | Room IDs, errors and refused requests | As configured for the service's log |
| Nextcloud database: `betteroffice_sessions` | File ID, room ID, ETags, times, and the document's initial content for the room | Until an administrator deletes it |
| Nextcloud database: `betteroffice_conflicts` | File ID of a recovered copy, ETags, status and time | Until an administrator deletes it |
| Nextcloud Files | A recovered copy, when a file changed outside the editor | Until the conflict is resolved or a user deletes the copy |
| Nextcloud audit log, when it is enabled | User ID, file ID, room ID and ETags of each relay save | As configured in Nextcloud |

People in the same document see each other's display name, avatar and role.

The collaboration token carries the user ID, display name, avatar URL and file
ID. It is valid for five minutes and is part of the relay URL, so a proxy in
front of the relay may write it to its access log.

## Deleting data

There is no automatic clean-up yet. To remove one document's collaboration data,
close every editor that has it open, find the room ID in the Nextcloud database,
then delete the room from both databases. Edits that were not saved to the file
are lost.

```sql
-- Nextcloud database (adjust the oc_ prefix)
SELECT room_id FROM oc_betteroffice_sessions WHERE file_id = <file id>;
DELETE FROM oc_betteroffice_sessions WHERE file_id = <file id>;

-- Relay database; updates, checkpoints and bases are deleted with the room
DELETE FROM rooms WHERE room_id = '<room id>';
```

Database backups keep their own copies.
