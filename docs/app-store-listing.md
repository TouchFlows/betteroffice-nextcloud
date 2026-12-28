# App Store listing (draft)

Draft text for the Nextcloud App Store listing. The `summary` and `description`
below are the same text as `app/appinfo/info.xml`, which the store reads.
Change them in both places, and re-validate `info.xml` against the schema before
each submission (see [app store submission](app-store-submission.md)).

## Name

TouchFlows BetterOffice

## Summary (128 characters maximum; currently 71)

Edit and collaborate on DOCX, XLSX and PPTX files natively in Nextcloud

## Description

Edit DOCX, XLSX and PPTX files natively in Nextcloud Files, using BetterOffice's
WebAssembly editors.

Documents are opened and saved through your Nextcloud instance, with conflict
detection when a file changed elsewhere.

Live collaboration is optional: it needs our self-hosted collaboration relay,
which you host alongside Nextcloud. Without a relay, files open, edit and save
as usual, and collaboration is unavailable.

Built with BetterOffice. Not affiliated with or endorsed by the BetterOffice project.

## Screenshots

Captured on a local Nextcloud 35.0.3 test instance with the sample files in `poc/sample-files/`:

- `docs/store-screenshots/01-docx-editor.png`: DOCX editor, light toolbar.
- `docs/store-screenshots/02-xlsx-editor.png`: XLSX editor with a chart.
- `docs/store-screenshots/03-pptx-editor.png`: PPTX editor.

Hosted in the WordPress media library, and listed in `info.xml` as `<screenshot>` entries:

- https://www.touchflows.com/wp-content/uploads/2026/12/betteroffice-01-docx-editor.png
- https://www.touchflows.com/wp-content/uploads/2026/12/betteroffice-02-xlsx-editor.png
- https://www.touchflows.com/wp-content/uploads/2026/12/betteroffice-03-pptx-editor.png

If the media library changes, update both this list and `info.xml`.

## Features

Only features covered by tests or by the compatibility runs are listed.

- Edit DOCX, XLSX and PPTX files from Nextcloud Files (the editors open and save in the browser).
- Save with the file's ETag; a save over a file that changed elsewhere is refused with a conflict instead of overwriting it.
- Live collaboration between two or more browsers, through a self-hosted relay.
- Admin settings page for the relay URL and the collaboration secret.

## Requirements

- Nextcloud 31 to 35.
- PHP 8.3 or newer.
- MariaDB for the Nextcloud database (PostgreSQL and SQLite are declared in `info.xml` but not tested).
- For live collaboration: a relay, which runs on Node.js 20, 22 or 24 (the versions its CI tests) and needs MariaDB. See [installation](installation.md).

## Licence

Apache-2.0

## Links

- Source: https://github.com/TouchFlows/betteroffice-nextcloud
- Issues: https://github.com/TouchFlows/betteroffice-nextcloud/issues
- Installation: [docs/installation.md](installation.md)
- Upgrade and rollback: [docs/upgrade-and-rollback.md](upgrade-and-rollback.md)

## Not ready yet

- **Signing:** the app is not signed (see [app store submission](app-store-submission.md)).
- **Store approval:** do not claim the app is available in the store until the listing is approved and public (PLAN.md §17).
