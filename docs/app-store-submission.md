# Nextcloud App Store submission

Not applicable yet — this is Phase 8 (PLAN.md §17), gated behind Phases
2–7 (a working, tested, hardened app) and explicit owner approval. Recorded
here now only to track what will be needed, per §8:

The app ID is `betteroffice-nextcloud` (renamed on branch
`rename/app-id-betteroffice-nextcloud`; the store ID, namespace, route and
asset paths follow it). The display name in the store stays **BetterOffice**.
Re-run the metadata validation and the integrity check below with the new ID
before submitting.

## Checklist (state at 2026-12-22)

- [x] Valid app metadata (`app/appinfo/info.xml` validates against the App Store
      schema, 2026-12-18: `xmllint --noout --schema <(curl -s https://apps.nextcloud.com/schema/apps/info.xsd) app/appinfo/info.xml`
      exited 0). Re-validate before every submission, and again for the
      `betteroffice-nextcloud` app ID rename.
- [ ] Correct app versioning (independent from the relay's — §2.1)
- [x] Supported Nextcloud version declarations tested, not just declared, for
      the server routes (31–35, smoke test 2026-12-18; `docs/compatibility.md`).
      Editors in a browser and upgrades between versions are not yet tested.
- [ ] App Store-compatible release archive, built reproducibly, with
      `vendor/` and `js/` bundled (neither is committed to this repo — see
      `.gitignore` — both must exist in the release artifact)
- [ ] Signing/integrity metadata. Not present: `occ integrity:check-app
      betteroffice-nextcloud` (the renamed app ID) has not been run; under the
      old ID, `occ integrity:check-app betteroffice` on the live host
      (2026-12-18) reported "App signature not found".
- [x] Screenshots: three, captured on Nextcloud 35.0.3 with `poc/sample-files/`,
      committed under `docs/store-screenshots/`, hosted in the WordPress media
      library and listed as `<screenshot>` entries in `info.xml`. Store
      upload still has to happen at submission. Description and feature list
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
- [ ] Privacy and security documentation (`docs/security.md` still says most of
      §13 is unbuilt, and several items there are required, not yet implemented)
- [ ] Release notes (`docs/release-notes.md` does not exist yet)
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
