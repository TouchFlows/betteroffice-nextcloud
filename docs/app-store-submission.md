# Nextcloud App Store submission

Not applicable yet — this is Phase 8 (PLAN.md §17), gated behind Phases
2–7 (a working, tested, hardened app) and explicit owner approval. Recorded
here now only to track what will be needed, per §8.

## Blocker: the app ID is not valid for the store

The app ID was renamed from `betteroffice` to `betteroffice-nextcloud`
(`517ca4a`, on `main`). The App Store schema does not allow a hyphen in an app
ID: `<id>` must match `[a-z]+[a-z0-9_]*[a-z0-9]+`, and a navigation `<route>`
may contain only letters, digits and underscores between its dots.
`info.xml` therefore fails validation. The previous ID, `betteroffice`, passes.

Choose a valid ID (`betteroffice`, or an underscore form such as
`betteroffice_nextcloud`) before doing any other ID-dependent step: signing,
the integrity check, the release archive and the install tests all use it.
The display name in the store stays **BetterOffice**.

## Checklist (state at 2026-12-22)

- [ ] Valid app metadata. Fails since the app ID rename (2026-12-22, exit 3):
      the schema rejects `<id>` (app and navigation entry) and `<route>`, see
      the blocker above. It last passed on 2026-12-18, with the old ID.
      Re-validate before every submission:
      `curl -sf https://apps.nextcloud.com/schema/apps/info.xsd -o /tmp/info.xsd && xmllint --noout --schema /tmp/info.xsd app/appinfo/info.xml`
- [ ] Correct app versioning (independent from the relay's — §2.1). `info.xml` and
      `CHANGELOG.md` say 0.3.0, but `app/package.json` still says 0.1.0, and
      the repository has no release tag.
- [x] Supported Nextcloud version declarations tested, not just declared, for
      the server routes (31–35, smoke test 2026-12-18; `docs/compatibility.md`).
      Editors in a browser and upgrades between versions are not yet tested.
      The smoke test predates the app ID rename and the BetterOffice 0.7.1
      upgrade, so repeat it on the release build.
- [ ] App Store-compatible release archive, built reproducibly, with
      `vendor/` and `js/` bundled (neither is committed to this repo — see
      `.gitignore` — both must exist in the release artifact). `assets/` and the
      generated files in `css/` are ignored too, and must also be included.
      No packaging script or release workflow exists yet.
- [ ] Signing/integrity metadata. Not present: `occ integrity:check-app
      betteroffice-nextcloud` (the renamed app ID) has not been run; under the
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
- [ ] Privacy and security documentation (`docs/security.md` still says most of
      §13 is unbuilt. It is out of date: it lists signed collaboration tokens,
      Origin validation and read-only enforcement as missing, while
      `CHANGELOG.md` records them as built. Review it against the code, then
      close what is really open. There is no privacy documentation.)
- [ ] Release notes for the store. `CHANGELOG.md` has a 0.3.0 entry, but it sits
      at the repository root, outside `app/`, and covers the app, the relay and
      the repository together.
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
