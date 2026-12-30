# Nextcloud App Store submission

This is Phase 8 (PLAN.md §17). Version 0.3.2 was submitted and is
[listed in the App Store](https://apps.nextcloud.com/apps/touchflows_betteroffice) since
2026-12-30; 0.3.1 was the first listing, since 2026-12-29. This page records the
state at submission and what is still open; use it as the checklist for the next
release.

## App ID and name

The app ID is `touchflows_betteroffice` (2026-12-22). It was `betteroffice`, then
`betteroffice-nextcloud`. The App Store schema does not allow a hyphen in an app
ID. The plain `betteroffice` was not used because upstream's Apache-2.0 licence
(section 6) grants no right to its product name, and upstream has its own
Nextcloud integration over WOPI.

The display name is **TouchFlows BetterOffice**, and the description
says the app is not affiliated with BetterOffice. The store does not allow
"Nextcloud" in an app name.

The signing certificate is issued for the exact app ID, so do not change the ID
after requesting one.

## Checklist (state at 2026-12-30)

- [x] Valid app metadata. `info.xml` validates against the App Store schema with
      the `touchflows_betteroffice` ID (2026-12-22, exit 0).
      Re-validate before every submission:
      `curl -sf https://apps.nextcloud.com/schema/apps/info.xsd -o /tmp/info.xsd && xmllint --noout --schema /tmp/info.xsd app/appinfo/info.xml`
- [x] App versioning, independent from the relay's (§2.1). `info.xml`,
      `app/package.json` and `CHANGELOG.md` agree, and `app/scripts/package.sh`
      refuses to build when they do not. The tag `v0.3.2` marks the release,
      which is published on GitHub with the signed archive and its signature.
- [x] Supported Nextcloud version declarations tested, not just declared, for
      the server routes (31–35, repeated 2026-12-22 with the new app ID and
      BetterOffice 0.7.1; `docs/compatibility.md`). The editors were opened in a
      browser on 35, and on the live 34.0.3 host after the 0.3.2 upgrade (see
      below and `docs/compatibility.md`). The 0.3.0 → 0.3.1 upgrade was tested on
      31–33 (server routes only, 2026-12-28). Upgrades from other versions are not
      tested.
- [x] Release archive: `app/scripts/package.sh` builds it from a commit, without
      source maps or development dependencies, and fails above the store's 30 MiB
      download limit. It is close to that limit, so check it on every BetterOffice
      upgrade: the signed `v0.3.2` archive on the GitHub release is 31,060,904 of
      31,457,280 bytes, SHA-256
      `851a9c8e66cfa3cec41e2c7652eba6c12ba0b34bdaed6e52469fa308e73bec9b`.
      The release also has the 684-byte detached archive signature,
      `touchflows_betteroffice-0.3.2.tar.gz.sig`. `app/scripts/package.sh v0.3.2`
      builds the tagged release. The tag itself predates signing, so run the
      script from `main`.
- [x] Signing/integrity metadata. Nextcloud issued the certificate for
      `touchflows_betteroffice` on 2026-12-29 (valid until 2037-04-05).
      `app/scripts/package.sh` signs the app with `occ integrity:sign-app`, checks
      the result, and fails without the key and its certificate. It also writes
      `<archive>.sig`, the archive signature the store asks for at submission.
      0.3.1 on the live host was signed separately on 2026-12-29. On 2026-12-30
      0.3.2 was installed on the live host from the signed release archive, and
      `occ integrity:check-app -v touchflows_betteroffice` printed "No errors
      found". Without `-v` a pass prints nothing, and an unsigned app also exits 0.
- [x] Screenshots: three, captured on Nextcloud 35.0.3 with `poc/sample-files/`,
      committed under `docs/store-screenshots/`, hosted in the WordPress media
      library (all three URLs returned 200 on 2026-12-22) and listed as
      `<screenshot>` entries in `info.xml`, which the store reads.
      Description and feature list
      drafted in `docs/app-store-listing.md`.
- [x] Installation/configuration/upgrade instructions drafted (`docs/installation.md`,
      `docs/configuration.md`, `docs/upgrade-and-rollback.md`). Install steps 1 and
      4.2 (install, enable, open and save DOCX, XLSX and PPTX in the editor) were run
      on Nextcloud 35.0.3 on Docker on 2026-12-28 (`docs/compatibility.md`). Relay
      steps (2 and 3) and two-browser collaboration (4.3) were not run.
- [x] Compatibility information (declared in `info.xml` and tested in
      `docs/compatibility.md`)
- [x] Licence information (Apache-2.0 — already correct in `info.xml` and
      confirmed valid against the current schema's `<licence>` enum)
- [x] Source repository link (already in `info.xml`'s `<repository>`, pointing
      at `TouchFlows/betteroffice-nextcloud`)
- [x] Support/issue-reporting links (`<bugs>`, already set to the new repo's issues)
- [x] Privacy and security documentation. `docs/security.md` was reviewed against
      the code on 2026-12-27 and rewritten: signed tokens, Origin, read-only
      enforcement, room-ID keying, the save lease and conflict copies are built,
      and the open items are listed there. `docs/privacy.md` inventories what is
      stored (Nextcloud tables, relay tables, logs), who can see it, and retention.
      Open items remain in both files: connection-attempt rate limits, unexpired
      token replay, the §9.3 save race, the worker CDN URL, and relay data never
      pruned.
- [x] Release notes: `CHANGELOG.md` is included in the archive, where the store
      reads the entry for the released version.
- [x] Official validation/linting tools run clean for the target Nextcloud
      release. `occ app:check-code` is not an installable app: it was a built-in
      command, retired in Nextcloud 23 in favour of static analysis (Nextcloud's
      23 upgrade guide), and it is not defined on the live host (Nextcloud 34.0.3,
      checked 2026-12-24). Static analysis is now Psalm 6.5 (`app/psalm.xml`,
      `composer psalm`, the `php` job in `app-ci.yml`), passing on PHP 8.3 and
      8.4 locally under `act` (2026-12-24). Green on GitHub: app-ci run 51966366987 on
      `a50b65e` (`main`, 2026-12-26), including the `php` job on 8.3 and 8.4.
- [x] Packaged app installs and upgrades cleanly, with no dev dependencies,
      no secrets, no unsupported private Nextcloud APIs. Clean install is covered
      for 31–35 on Docker (`docs/compatibility.md`, 2026-12-18 and 2026-12-22:
      install, enable, migrations, server routes; the editors were opened in a
      browser on 35 in that test). Upgrade 0.3.0 → 0.3.1 was run on the live host
      (vps2365, Nextcloud 34.0.3) on 2026-12-24: app disabled, folder swapped,
      PHP-FPM reloaded, enabled. Afterwards: `occ status` maintenance false and
      needsDbUpgrade false; `oc_migrations` lists the four migrations; the app
      secret matches the relay's `.env`; relay `/ready` returned 200. The editor
      page was not opened after the upgrade. The app was offline for a few
      minutes during the swap. Clean reinstall on the live host was run on
      2026-12-27: the 0.3.1 release archive (sha256 checked) was installed into an
      empty folder after the old folder was moved aside and kept. Afterwards the app
      reports 0.3.1, enabled, with `maintenance` false and `needsDbUpgrade` false.
      The editor page was not opened after the reinstall, and the relay's `/ready`
      was not re-checked. Upgrade from 0.3.0 to 0.3.1 on Nextcloud 31, 32 and 33 passed
      on 2026-12-28 (server routes only; `docs/compatibility.md`). Upgrade 0.3.1 →
      0.3.2 was run on the live host on 2026-12-30: app disabled, old folder moved
      aside and backed up, signed release archive (SHA-256 checked) installed,
      PHP-FPM reloaded, app enabled. Afterwards `occ app:list` and `info.xml` report
      0.3.2; `occ status` reports installed true, `maintenance` false and
      `needsDbUpgrade` false; `oc_migrations` lists the four migrations;
      `occ integrity:check-app -v` printed "No errors found"; the app secret matches
      the relay's `.env`; relay `/ready` returned 200 (local and public). The DOCX,
      XLSX and PPTX editors were opened in a browser on cloud.touchflows.com: all
      three loaded their sample files and reached collaboration status `connected`
      and `synced`, with no failed BetterOffice requests.

The live host was upgraded from 0.3.1 to 0.3.2 on 2026-12-30 using the signed
release archive (SHA-256 checked): app disabled, the old folder moved aside and
backed up, PHP-FPM reloaded, app enabled. The live checks above passed, and the
DOCX, XLSX and PPTX editors loaded in the browser. The temporary test files were
deleted afterward. Nextcloud's first-run dialog was dismissed; no BetterOffice
request failed.

The listing is public (checked 2026-12-30: version 0.3.2, Nextcloud 31 to 35).
0.3.2 on the App Store serves the same signed archive as the GitHub release
(31,060,904 bytes, SHA-256
`851a9c8e66cfa3cec41e2c7652eba6c12ba0b34bdaed6e52469fa308e73bec9b`).

Installed from the store on 2026-12-30 on a throwaway Nextcloud 35.0.3
(`nextcloud:35` image, MariaDB 11.8):
`occ app:install touchflows_betteroffice` installed and enabled 0.3.2 (exit 0),
`occ app:list` and `info.xml` both report 0.3.2, the four migrations are in
`oc_migrations`, and `occ integrity:check-app -v touchflows_betteroffice` printed
"No errors found". The image's pre-built store index still listed only 0.3.1, so
that first install got 0.3.1; after removing the cached
`appdata_*/appstore/apps.json`, the next install fetched the current index and
installed 0.3.2. The editors were not opened in this test.

The relay also needs its own documented installation/upgrade procedure and
public source/releases (already public, via this same repository) before
this phase is "done" — see `relay/README.md`.
