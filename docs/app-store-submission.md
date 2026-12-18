# Nextcloud App Store submission

Not applicable yet — this is Phase 8 (PLAN.md §17), gated behind Phases
2–7 (a working, tested, hardened app) and explicit owner approval. Recorded
here now only to track what will be needed, per §8:

## Checklist (none of this is done)

- [x] Valid app metadata (`app/appinfo/info.xml` validates against the App Store
      schema, 2026-12-18: `xmllint --noout --schema <(curl -s https://apps.nextcloud.com/schema/apps/info.xsd) app/appinfo/info.xml`
      exited 0). Re-validate before every submission.
- [ ] Correct app versioning (independent from the relay's — §2.1)
- [x] Supported Nextcloud version declarations tested, not just declared, for
      the server routes (31–35, smoke test 2026-12-18; `docs/compatibility.md`).
      Editors in a browser and upgrades between versions are not yet tested.
- [ ] App Store-compatible release archive, built reproducibly, with
      `vendor/` and `js/` bundled (neither is committed to this repo — see
      `.gitignore` — both must exist in the release artifact)
- [ ] Signing/integrity metadata. Not present: `occ integrity:check-app betteroffice`
      on the live host (2026-12-18) reports "App signature not found".
- [ ] Screenshots (none yet). Description and feature list drafted in `docs/app-store-listing.md`.
- [x] Installation/configuration/upgrade instructions drafted (`docs/installation.md`,
      `docs/configuration.md`, `docs/upgrade-and-rollback.md`). Install steps from the
      store listing are not yet run.
- [ ] Compatibility information
- [ ] Licence information (Apache-2.0 — already correct in `info.xml` and
      confirmed valid against the current schema's `<licence>` enum)
- [ ] Source repository link (already in `info.xml`'s `<repository>`)
- [ ] Support/issue-reporting links (`<bugs>`, already set)
- [ ] Privacy and security documentation (`docs/security.md`, once it
      reflects a real deployment rather than "most of this is unbuilt")
- [ ] Release notes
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
