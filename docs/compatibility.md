# Compatibility

## Nextcloud

Declared in `app/appinfo/info.xml`: `min-version="31"` `max-version="35"`.
35 was the latest stable Nextcloud release when this was written (October
2026); 33–35 were the currently supported majors. `min-version="31"` is the
floor at which the App Store schema accepts an `Apache-2.0` `<licence>`
value — re-check both bounds against the current schema
(`https://apps.nextcloud.com/schema/apps/info.xsd`) before each release, per
PLAN.md §6.1 ("do not copy a fixed compatibility declaration from an earlier
release").

Smoke-tested on 2026-12-18 against the official `nextcloud:31`–`nextcloud:35`
images, each with MariaDB 11.8, the release build of the app (production
Composer dependencies only), and the sample DOCX. For each version:

| Nextcloud | PHP (image) | Install | `app:enable` | Migrations | Read `document/{id}` | Save with current ETag | Save with stale ETag | Error log lines |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 31.0.14 | 8.3.30 | ✓ | ✓ | 4 | 200 | 200 | 409 | 0 |
| 32.0.15 | 8.3.38 | ✓ | ✓ | 4 | 200 | 200 | 409 | 0 |
| 33.0.12 | 8.4.29 | ✓ | ✓ | 4 | 200 | 200 | 409 | 0 |
| 34.0.7 | 8.5.14 | ✓ | ✓ | 4 | 200 | 200 | 409 | 0 |
| 35.0.3 | 8.5.13 | ✓ | ✓ | 4 | 200 | 200 | 409 | 0 |

The 35 row was run by hand; 31–34 used the same steps as a script. This is a
smoke test of the server routes, not an editor test: it does not open the
editors in a browser, collaborate, or upgrade from one Nextcloud version to
another. The app's CI matrix runs PHP 8.3 and 8.4; the 8.5 rows are the image
default, not something CI covers.

Repeated on 2026-12-22 on the same five versions, with the
`touchflows_betteroffice` app ID and BetterOffice 0.7.1, for a DOCX, an XLSX and
a PPTX each: enable, 4 migrations, read 200, save 200, stale save 409, editor
page 200, no error log lines. On 35.0.3 the three editors were also opened in
Chromium: they rendered, and every bundled font loaded.

Upgrade from 0.3.0 to 0.3.1, tested 2026-12-28 on Nextcloud 31.0.14, 32.0.15 and
33.0.12 (the same images as above, MariaDB 11.8). Each run installed the 0.3.0
tree that ran on the live host (`app-0.3.0.tgz`, sha256 checked), read and saved
a DOCX, then swapped in the 0.3.1 release archive (sha256 checked) using the
steps in `docs/upgrade-and-rollback.md`, without `occ upgrade`, and restarted the
container in place of a PHP-FPM reload.

| Nextcloud | Before 0.3.1: read / save / stale save | After 0.3.1: `needsDbUpgrade` | Migrations | After: read / save / stale save | Error log lines |
| --- | --- | --- | --- | --- | --- |
| 31.0.14 | 200 / 200 / 409 | false | 4 | 200 / 200 / 409 | 0 |
| 32.0.15 | 200 / 200 / 409 | false | 4 | 200 / 200 / 409 | 0 |
| 33.0.12 | 200 / 200 / 409 | false | 4 | 200 / 200 / 409 | 0 |

This covers the server routes only. The editors were not opened in a browser on
these versions, and the relay was not part of the test.

Install steps from `docs/installation.md` (section 1 and section 4.2), tested
2026-12-28 on Nextcloud 35.0.3 (`nextcloud:35`, MariaDB 11.8, PHP 8.5 image): the
0.3.1 release archive was unpacked into `apps/` and enabled with `occ app:enable`
(maintenance false, needsDbUpgrade false). A DOCX, an XLSX and a PPTX were then
opened in the editor in headless Chromium. Each loaded (`document` route 200), and
after an edit Ctrl+S sent a `PUT` that returned 200. The Nextcloud log had no error
or warning lines. The first-run welcome app was disabled on this throwaway instance,
since its dialog covered the editor. Not covered: the relay (section 2 and 3), and
two-browser collaboration (section 4.3).

On the live host (Nextcloud 34.0.3, PHP 8.4) 0.3.2 was installed on 2026-12-30,
and a DOCX, an XLSX and a PPTX were opened in the editor in a browser on
cloud.touchflows.com. Each loaded its sample file and reached collaboration
status `connected` and `synced`, with no failed BetterOffice requests.

Production runs Nextcloud 34.0.3 on PHP 8.4. The 34 image runs PHP 8.5, so
the live PHP version was not the one tested for 34.

## PHP

`>=8.3` (`app/composer.json`), matching Nextcloud 35's minimum. The CI
matrix tests PHP 8.3 and 8.4: Nextcloud 31 and 32 support 8.1–8.4, only
Nextcloud 33+ adds 8.5, so 8.3 and 8.4 are the versions every supported
Nextcloud (31–35) runs. The matrix follows Nextcloud's requirements until
Nextcloud changes them — revisit this floor alongside the Nextcloud version
bound.

## Database

| | App (`app/`) | Relay (`relay/`) |
| --- | --- | --- |
| MySQL/MariaDB | ✓ (via Nextcloud's own DB abstraction) | ✓ MariaDB only — the reference/required target |
| PostgreSQL | ✓ | ✗ (§5.2: "PostgreSQL support may be considered later... not a requirement for the initial release") |
| SQLite | ✓ | ✗ |

## Browsers

Not yet measured. BetterOffice's editors are WASM-based and need a modern
evergreen browser; Phase 0's proof ran against Chromium only (via
Playwright). Desktop + mobile browser testing is explicit scope for later
phases (PLAN.md §11, §15).

## BetterOffice packages

Pinned exactly in `app/package.json` and `relay/package.json`:

| Package | App | Relay |
| --- | --- | --- |
| `@betteroffice/docx` | 0.7.1 | 0.7.1 |
| `@betteroffice/docx-react` | 0.7.1 | — |
| `@betteroffice/xlsx` | 0.7.1 | 0.7.1 |
| `@betteroffice/xlsx-react` | 0.7.1 | — |
| `@betteroffice/pptx` | 0.7.1 | 0.7.1 |
| `@betteroffice/pptx-react` | 0.7.1 | — |
| `@betteroffice/fonts` | 0.6.0 | — |

The app and relay pins were moved to 0.7.1 together on 2026-12-22. Keep the
relay's `docx`, `xlsx` and `pptx` pins equal to the app's: the relay
serialises the room's CRDT state with the same engine, and a newer app state
on an older relay engine fails to save (pptx 0.7.1 state on relay 0.5.1 fails
with `invalid deck state: unsupported deck schema version`).

`@betteroffice/fonts` 0.6.0 split the Latin and RTL faces into
`@betteroffice/fonts-latin` 0.6.0 (installed as its dependency) and now serves
compressed `*.ttf-<hash>.zst` faces that decode with a wasm decoder.
Nextcloud does not serve `.zst` files (its rewrite rules answer 404), so
`app/vite.config.ts` emits these faces as `*.zst.ttf`, and the build fails if any
emitted file has an extension Nextcloud does not serve.
Re-verify, don't assume, before bumping.

## Production

The live host (vps2365) runs Nextcloud 34.0.3 (`occ status`, 2026-12-18), which
is inside the declared range but was not one of the versions tested in Phase 1.
On 2026-12-30 the DOCX, XLSX and PPTX editors were opened in a browser on the
live host with 0.3.2. PHP-FPM is `php8.4`. Relay runs on Node 22
(`/opt/node-22/bin/node`).
