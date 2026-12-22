# Upgrade and rollback

Covers the Nextcloud app and the collaboration relay on one host. Deploys are
manual: copy the built files to the host over SSH, as described below. There is
no pipeline that does this for you (see PLAN.md §14).

## Before any upgrade

1. Back up the relay database and the app's database tables (see
   `docs/backup-and-recovery.md`).
2. Keep a copy of the files being replaced. The steps below write a tarball of
   the current files before overwriting them.

## Migrating from the old app ID (`betteroffice`)

This applies only if you installed a version before the app ID was renamed
from `betteroffice` to `betteroffice-nextcloud`. New installs do not need it.

The rename changes the app's identity everywhere Nextcloud keys on it, but
not the database tables (still named `betteroffice_*`) or the relay. Three
things have to move by hand.

1. App folder. Back up and remove the old folder, then install the new one:

   ```bash
   sudo tar czf /tmp/betteroffice-old.tgz -C /var/www/nextcloud/apps betteroffice
   sudo rm -rf /var/www/nextcloud/apps/betteroffice
   # unpack the new release into /var/www/nextcloud/apps/betteroffice-nextcloud
   sudo chown -R nextcloud:www-data /var/www/nextcloud/apps/betteroffice-nextcloud
   ```

2. App config. Values stored under the old app ID (`relay_url`,
   `collaboration_secret`) are not carried over automatically. Read them from
   the old ID and write them to the new one; the collaboration secret must
   be copied verbatim, because regenerating it disconnects every open
   editor:

   ```bash
   RELAY_URL=$(sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:get betteroffice relay_url)
   SECRET=$(sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:get betteroffice collaboration_secret)
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:set betteroffice-nextcloud relay_url --value="$RELAY_URL"
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:set betteroffice-nextcloud collaboration_secret --value="$SECRET"
   ```

   Then remove the stale entries:

   ```bash
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:delete betteroffice relay_url
   sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ config:app:delete betteroffice collaboration_secret
   ```

3. Migration records. Nextcloud records applied app migrations in
   `oc_migrations` keyed by app name. Without this step the new app re-runs
   every migration; they are written to be idempotent, but the records should
   still be moved so the history stays accurate:

   ```sql
   UPDATE oc_migrations SET app = 'betteroffice-nextcloud' WHERE app = 'betteroffice';
   ```

   `oc_migrations` has a primary key on `(app, version)`. Run this only if no
   `betteroffice-nextcloud` rows exist yet; otherwise the update collides with
   the existing primary key. Adjust the `oc_` prefix to match your Nextcloud
   database prefix.

After these steps, enable the new app and confirm `occ status` reports
`needsDbUpgrade: false`:

```bash
sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ app:enable betteroffice-nextcloud
sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ status
```

The relay itself is unaffected by the rename: its database, environment
variables and systemd unit do not change.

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

The app is files under `/var/www/nextcloud/apps/betteroffice-nextcloud` (owned by
`nextcloud:www-data`). Copy these runtime folders: `appinfo/`, `assets/`, `css/`, `dist/`, `img/`, `js/`, `lib/`, `templates/`, and `vendor/` (built with `composer install --no-dev`).
Leaving one out breaks the app, not the server routes: without `templates/` the editor page returns 500 (`template file not found: template:editor`); without `dist/` the XLSX and PPTX editors fail to open (their WASM engines 404); without `assets/` the DOCX worker 404s.
The live host also has an `l10n/` folder that is not in the repository; it was not checked against a build.

1. Build: `npm run build` in `app/`.
2. Back up the files to be replaced, as a tarball on the host.
3. Install the new files with `nextcloud:www-data` ownership.
4. Syntax-check the PHP files on the host with `php8.4 -l`.
5. Reload PHP-FPM: `sudo systemctl reload php8.4-fpm`.
6. Check the schema. Run `occ` as the `nextcloud` user. A sudo rule for that user does not exist, but `setpriv` under root works:

```
sudo -n setpriv --reuid=nextcloud --regid=www-data --init-groups php /var/www/nextcloud/occ status
```

`needsDbUpgrade: false` means every app's schema is current. If it is `true`, run the same command with `upgrade` in place of `status`, after the backup in the steps above.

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
- `occ upgrade` on the host has not been run; only `occ status` was checked.
- The relay's migration path on the host: `dist/migrate.js` has not been run there.
