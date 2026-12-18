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

No declared Nextcloud version has been installed and tested yet (Phase 1).
Testing each declared version is required before Phase 6/8 (App Store
submission).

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
| `@betteroffice/docx` | 0.6.1 | 0.6.1 |
| `@betteroffice/docx-react` | 0.6.1 | — |
| `@betteroffice/xlsx` | 0.6.1 | 0.6.1 |
| `@betteroffice/xlsx-react` | 0.6.1 | — |
| `@betteroffice/pptx` | 0.5.1 | 0.5.1 |
| `@betteroffice/pptx-react` | 0.5.1 | — |
| `@betteroffice/fonts` | 0.4.2 | — |

The relay's docx pin moved from 0.5.1 to 0.6.1 in PR #104. Re-verify, don't
assume, before bumping.

## Production

The live host (vps2365) runs Nextcloud 34.0.3 (`occ status`, 2026-12-18), which
is inside the declared range but was not one of the versions tested in Phase 1.
PHP-FPM is `php8.4`. Relay runs on Node 22 (`/opt/node-22/bin/node`).
