# Nextcloud App Store submission

Not applicable yet — this is Phase 8 (PLAN.md §17), gated behind Phases
2–7 (a working, tested, hardened app) and explicit owner approval. Recorded
here now only to track what will be needed, per §8.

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

## Checklist (state at 2026-12-22)

- [x] Valid app metadata. `info.xml` validates against the App Store schema with
      the `touchflows_betteroffice` ID (2026-12-22, exit 0).
      Re-validate before every submission:
      `curl -sf https://apps.nextcloud.com/schema/apps/info.xsd -o /tmp/info.xsd && xmllint --noout --schema /tmp/info.xsd app/appinfo/info.xml`
- [x] App versioning, independent from the relay's (§2.1). `info.xml`,
      `app/package.json` and `CHANGELOG.md` agree, and `app/scripts/package.sh`
      refuses to build when they do not. The repository has no release tag yet.
- [x] Supported Nextcloud version declarations tested, not just declared, for
      the server routes (31–35, repeated 2026-12-22 with the new app ID and
      BetterOffice 0.7.1; `docs/compatibility.md`). The editors were opened in a
      browser on 35 only. Upgrades between versions are not yet tested.
- [x] Release archive: `app/scripts/package.sh` builds it from a commit, without
      source maps or development dependencies, and fails above the store's 30 MiB
      download limit. It is close to that limit, so check it on every BetterOffice
      upgrade.
- [ ] Signing/integrity metadata. Not present: `occ integrity:check-app
      touchflows_betteroffice` (the renamed app ID) has not been run; under the
      old ID, `occ integrity:check-app betteroffice` on the live host
      (2026-12-18) reported "App signature not found".
- [x] Screenshots: three, captured on Nextcloud 35.0.3 with `poc/sample-files/`,
      committed under `docs/store-screenshots/`, hosted in the WordPress media
      library (all three URLs returned 200 on 2026-12-22) and listed as
      `<screenshot>` entries in `info.xml`. Store upload still has to happen at
      submission. Description and feature list
      drafted in `docs/app-store-listing.md`.
- [x] Installation/configuration/upgrade instructions drafted (`docs/installation.md`,
      `docs/configuration.md`, `docs/upgrade-and-rollback.md`). Install steps from the
      store listing are not yet run.
- [x] Compatibility information (declared in `info.xml` and tested in
      `docs/compatibility.md`)
- [x] Licence information (Apache-2.0 — already correct in `info.xml` and
      confirmed valid against the current schema's `<licence>` enum)
- [x] Source repository link (already in `info.xml`'s `<repository>`, pointing
      at `TouchFlows/betteroffice-nextcloud`)
- [x] Support/issue-reporting links (`<bugs>`, already set to the new repo's issues)
- [x] Privacy and security documentation (`docs/privacy.md`, `docs/security.md`),
      checked against the code on 2026-12-22. Open points are listed there; the
      main one is that the relay keeps document content until it is deleted by hand.
- [x] Release notes: `CHANGELOG.md` is included in the archive, where the store
      reads the entry for the released version.
- [ ] Official validation/linting tools run clean for the target Nextcloud
      release. Not run: `occ app:check-code` needs Nextcloud's App Code Checker
      app, which is not installed on the live host.
- [ ] Packaged app installs and upgrades cleanly, with no dev dependencies,
      no secrets, no unsupported private Nextcloud APIs

Do not claim App Store availability until the listing is approved and
publicly accessible (§17 Phase 8, final line).

The relay also needs its own documented installation/upgrade procedure and
public source/releases (already public, via this same repository) before
this phase is "done" — see `relay/README.md`.
