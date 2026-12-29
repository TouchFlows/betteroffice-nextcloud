# Upgrade and rollback

Covers the Nextcloud app and the collaboration relay on one host. Deploys are
manual: copy the built files to the host over SSH, as described below. There is
no pipeline that does this for you (see PLAN.md §14).

## Before any upgrade

1. Back up the relay database and the app's database tables (see
   `docs/backup-and-recovery.md`).
2. Keep a copy of the files being replaced. The steps below write a tarball of
   the current files before overwriting them.

## Migrating from an old app ID

The app ID was `betteroffice`, then briefly `betteroffice-nextcloud`, and is now
`touchflows_betteroffice`. This applies only if one of the old IDs is installed.
New installs do not need it. The commands use `betteroffice`; if you installed
`betteroffice-nextcloud`, use that as the old ID instead.

The rename changes the app's identity everywhere Nextcloud keys on it, but
not the database tables (still named `betteroffice_*`). Three things have to
move by hand, and the relay needs its app URL changed.

1. App folder. Back up and remove the old folder, then install the new one:

   ```bash
   sudo tar czf /tmp/betteroffice-old.tgz -C /var/www/nextcloud/apps betteroffice
   sudo rm -rf /var/www/nextcloud/apps/betteroffice
   # unpack the new release into /var/www/nextcloud/apps/touchflows_betteroffice
   sudo chown -R nextcloud:www-data /var/www/nextcloud/apps/touchflows_betteroffice
   ```

2. App config. Values stored under the old app ID (`relay_url`,
   `collaboration_secret`) are not carried over automatically. Read them from
   the old ID and write them to the new one; the collaboration secret must
   be copied verbatim, because regenerating it disconnects every open
   editor:

   ```bash
   RELAY_URL=$(sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:get betteroffice relay_url)
   SECRET=$(sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:get betteroffice collaboration_secret)
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:set touchflows_betteroffice relay_url --value="$RELAY_URL"
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:set touchflows_betteroffice collaboration_secret --value="$SECRET" --lazy --sensitive
   ```

   `--lazy` is required for the secret. The app only looks for a lazy value, so
   without the flag it generates a new secret on first use, and the relay then
   rejects every connection ("Live collaboration is unavailable").

   Then remove the stale entries:

   ```bash
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:delete betteroffice relay_url
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:delete betteroffice collaboration_secret
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:delete betteroffice enabled
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:delete betteroffice installed_version
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:delete betteroffice types
   ```

3. Migration records. Nextcloud records applied app migrations in
   `oc_migrations` keyed by app name. Without this step the new app re-runs
   every migration; they are written to be idempotent, but the records should
   still be moved so the history stays accurate:

   ```sql
   UPDATE oc_migrations SET app = 'touchflows_betteroffice' WHERE app = 'betteroffice';
   ```

   `oc_migrations` has a primary key on `(app, version)`. Run this only if no
   `touchflows_betteroffice` rows exist yet; otherwise the update collides with
   the existing primary key. Adjust the `oc_` prefix to match your Nextcloud
   database prefix.

After these steps, enable the new app and confirm `occ status` reports
`needsDbUpgrade: false`:

```bash
sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ app:enable touchflows_betteroffice
sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ status
```

Open a document once, then check that the app still has the relay's secret. This
prints only whether they match:

```bash
APP_SECRET=$(sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:get touchflows_betteroffice collaboration_secret)
RELAY_SECRET=$(sudo sed -n 's/^BETTEROFFICE_RELAY_SHARED_SECRET=//p' /opt/betteroffice-relay/.env)
[ "$APP_SECRET" = "$RELAY_SECRET" ] && echo match || echo DIFFERENT
```

For about 15 seconds after `app:enable`, some requests to the app may still
return 404. Wait before testing it, and only investigate a 404 that persists.

These steps were run on 2026-12-22 in a disposable Nextcloud 34.0.7 container,
from the 0.3.0 app with the ID `betteroffice`: the relay URL and the existing
collaboration session were kept. The secret was only checked before first use,
which missed that the app then replaced it; the `--lazy` form above was tested
separately and is kept. They have not been run on the live
host, and the relay step below was not part of that run.

If the relay's `.env` sets `BETTEROFFICE_RELAY_APP_URL`, change the app ID at the
end of it, for example to
`https://cloud.example.com/index.php/apps/touchflows_betteroffice`, then restart
the relay (`sudo systemctl restart betteroffice-relay`). With the old ID, the
relay cannot reach the app and its saves fail. The relay's database, its other
environment variables and its systemd unit do not change.

## Relay: upgrade

The relay runs `dist/server.js` under systemd (`betteroffice-relay`), from
`/opt/betteroffice-relay`.

1. Build from the tagged commit: `npm run build` in `relay/`.
2. Compare the new `dist/` with the host's `dist/` by checksum, so you know
   exactly which files change.
3. Back up the files that change to a tarball on the host.
4. Install the new files, owned by `betteroffice-relay`.
5. Check syntax: `node --check dist/<file>.js`.
6. Restart: `sudo systemctl restart betteroffice-relay`.
7. Confirm: `systemctl is-active betteroffice-relay` prints `active`, and
   `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/ready` returns `200`.

Do not copy `.env` (owned by `betteroffice-relay`, mode 600). It stays on the host.

## Relay: database migrations

Migrations are numbered SQL files in `relay/migrations/`. `npm run migrate`
applies the pending ones, and `npm run migrate -- down` rolls back only the
most recent one, if it has a `.down.sql` file (see `relay/migrations/README.md`).

`npm run migrate` runs through `tsx`, a dev dependency that the host does not install. The build also emits `dist/migrate.js`, which runs with plain Node and is deployed with `dist/`. On the host, run it with the service's environment, never by printing `.env`:

```
sudo -u betteroffice-relay sh -c 'set -a; . /opt/betteroffice-relay/.env; set +a; cd /opt/betteroffice-relay && /opt/node-22/bin/node dist/migrate.js'
```

`dist/migrate.js` with no argument applies pending migrations; `down` rolls back the latest. On 2026-12-18 the host's `dist/migrate.js` was checksum-identical to the local build, and `schema_migrations` listed 0001–0003. Not yet run on the host.

Tested on the relay test database (2026-12-18), with `tsx` and with the compiled `dist/migrate.js` under Node v26 (the host runs Node 22; not yet tested there):
- `npm run migrate` applied `0001`–`0003`; `down` removed `room_bases` (exit 0); re-running `up` re-applied it (exit 0).
- `node dist/migrate.js` with nothing pending exited 0; `down` and `up` with the compiled script exited 0, and `room_bases` was back after `up`.

## Relay: rollback

1. Stop the service: `sudo systemctl stop betteroffice-relay`.
2. Restore the backed-up files from the tarball, for the files that changed.
3. Start the service and run the `/ready` check above.
4. If the upgrade included a migration, roll it back only if it has a
   `.down.sql` and the migration's own header comment says that is safe. Otherwise
   restore the pre-migration database backup.

## App: upgrade

The app is files under `/var/www/nextcloud/apps/touchflows_betteroffice` (owned by
`nextcloud:www-data`). Copy these runtime folders: `appinfo/`, `assets/`, `css/`, `dist/`, `img/`, `js/`, `lib/`, `templates/`, and `vendor/` (built with `composer install --no-dev`).
Leaving one out breaks the app, not the server routes: without `templates/` the editor page returns 500 (`template file not found: template:editor`); without `dist/` the XLSX and PPTX editors fail to open (their WASM engines 404); without `assets/` the DOCX worker 404s.

Do not run `occ upgrade` for this. It also installs every pending App Store update
for the other apps, and Nextcloud is unavailable to everyone until it finishes.
Disabling the app, replacing its files and enabling it again upgrades only this
app and runs its migrations. The settings, the secret and the session data are
kept (tested on Nextcloud 34.0.3, 0.3.0 to 0.3.1, 2026-12-22). The editors are
unavailable in between, so ask people to save first.

`occ` runs as the `nextcloud` user. A sudo rule for that user does not exist, but
`setpriv` under root works:

```
sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ status
```

1. Build the archive: `app/scripts/package.sh` writes `app/build/touchflows_betteroffice-<version>.tar.gz` from the committed code and signs it. This needs Docker, and the signing key with its certificate next to it (`~/.config/nextcloud/signing/touchflows_betteroffice.key` and `.crt`, or `SIGNING_KEY` and `SIGNING_CERT`). Copy the archive to the host, never the key.
2. Unpack it in a new folder on the host and syntax-check its PHP files with `php8.4 -l`.
3. Back up the installed app folder as a tarball on the host.
4. `occ app:disable touchflows_betteroffice`
5. Move the installed folder out of `apps/`, and put the new one in its place with `nextcloud:www-data` ownership. Replace the folder, do not copy over it: old files would stay behind.
6. Reload PHP-FPM: `sudo systemctl reload php8.4-fpm`.
7. `occ app:enable touchflows_betteroffice`
8. Check that `occ status` reports `needsDbUpgrade: false`, that `occ integrity:check-app -v touchflows_betteroffice` prints `No errors found`, and open a document.

On 2026-12-18 `occ status` reported `needsDbUpgrade: false`, and `oc_migrations` listed all four app migrations.

The app's JavaScript and CSS are served with a six-month cache lifetime. After a
front-end change, a browser may keep the old bundle until its site data is
cleared. On 2026-12-17 a forced reload and then clearing the site's data did
not change what the browser showed after a bundle deploy. The served URL's
version parameter was not confirmed to change on release, so check it before
relying on a reload.

## App: rollback

Nextcloud migrations are forward-only: there is no `down` for app migrations
(see `app/lib/Migration/README.md`). A bad schema change is fixed by a new
forward migration.

For code, restore the tarball from the upgrade's backup step, then run
`php8.4 -l` and reload PHP-FPM. If the reverted code uses a schema the old
code does not, the rollback is not complete.

## Not yet verified

- A full rollback drill on the live host, covering both the relay and the app.
- The relay's migration path on the host: `dist/migrate.js` has not been run there.
