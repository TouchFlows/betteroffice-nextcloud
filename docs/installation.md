# Installation

BetterOffice has two parts. The Nextcloud app edits files. The collaboration
relay carries live edits between people editing the same document. The app
works without the relay, but collaboration needs it.

## Requirements

| | Requirement | Tested |
| --- | --- | --- |
| Nextcloud | 31 to 35 (`app/appinfo/info.xml`) | Smoke-tested on 31.0.14, 32.0.15, 33.0.12, 34.0.7, 35.0.3 (see [compatibility](compatibility.md)) |
| PHP | 8.3 or newer | CI runs 8.3 and 8.4 |
| Database (Nextcloud) | MariaDB 10.6 or newer | MariaDB 11.8 only. PostgreSQL and SQLite are declared but not tested |
| Relay | Node.js 20, 22 or 24, MariaDB 11.8 or newer | Node 22 on the production host |
| Browser | A current evergreen browser | Chromium only (Playwright). See [compatibility](compatibility.md) |

## 1. Install the app

From the [Nextcloud App Store](https://apps.nextcloud.com/apps/touchflows_betteroffice):

```bash
occ app:install touchflows_betteroffice
```

From a release archive, unpack it into Nextcloud's `apps/` directory, then:

```bash
occ app:enable touchflows_betteroffice
```

The app runs its database migrations on enable. Confirm with
`occ status`: `needsDbUpgrade` must be `false`.

## 2. Install the relay (for live collaboration)

Skip this section to run without collaboration. Documents still open, edit and
save.

1. Create a dedicated database and user. The relay must not use Nextcloud's
   database user:

   ```sql
   CREATE DATABASE betteroffice_relay CHARACTER SET utf8mb4;
   CREATE USER 'betteroffice_relay'@'localhost' IDENTIFIED BY '<password>';
   GRANT ALL PRIVILEGES ON betteroffice_relay.* TO 'betteroffice_relay'@'localhost';
   ```

2. Build the relay from a release, then remove the build tools (the build itself
   needs the development dependencies):

   ```bash
   npm ci
   npm run build
   npm prune --omit=dev
   ```

3. Create the environment file, `.env`. Copy `relay/.env.example` and set the
   `BETTEROFFICE_RELAY_DB_*` variables, the shared secret, the allowed
   origin, and `BETTEROFFICE_RELAY_APP_URL`. Without the app URL the relay runs
   but does not save documents to Nextcloud. The variables are listed in [configuration](configuration.md).
   Set the file to mode `600` and make the service account its owner.

4. Apply the database schema, as the service account, with `.env` loaded
   (the same form as in [upgrade and rollback](upgrade-and-rollback.md#relay-database-migrations)):

   ```bash
   sudo -u betteroffice-relay sh -c 'set -a; . /opt/betteroffice-relay/.env; set +a; cd /opt/betteroffice-relay && /opt/node-22/bin/node dist/migrate.js'
   ```

   Replace `/opt/betteroffice-relay` and the Node path with your own.

5. Run the relay under systemd. Copy
   [`relay/deploy/betteroffice-relay.service`](../relay/deploy/betteroffice-relay.service)
   to `/etc/systemd/system/`, adjust the paths and the service account, then:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now betteroffice-relay
   ```

6. Put the relay behind HTTPS. Serve it on a public `wss://` address, and
   proxy that address to the relay's local port (8787 by default). The exact
   proxy configuration depends on your server.

## 3. Connect the app to the relay

In Nextcloud, go to **Settings → Administration → TouchFlows BetterOffice**.

- **Relay URL:** the public `wss://` address from step 6, or set it with:

  ```bash
  occ config:app:set touchflows_betteroffice relay_url --value="wss://relay.example.com"
  ```

- **Collaboration secret:** copy the value shown on that page into the relay's
  `BETTEROFFICE_RELAY_SHARED_SECRET`, then restart the relay. Regenerating the
  secret on that page stops every token already issued, so open editors lose
  collaboration until the relay has the new value.

The allowed origin in the relay's `.env` must be the exact origin Nextcloud is
served from, for example `https://cloud.example.com`.

## 4. Check the installation

1. Relay health: `curl -s -o /dev/null -w '%{http_code}' https://relay.example.com/ready`
   must return `200`. `/health` only shows the process is running. `/ready`
   also checks the database, so point monitoring at `/ready`.
2. Open a DOCX, XLSX and PPTX file from Nextcloud Files. Each should open in the
   editor and save with Ctrl+S.
3. With a relay, open the same document in two browsers. Edits should appear in
   both.

## Web application firewall

If the app runs behind Coraza with OWASP CRS and saves return `403`, use the
example exclusions in [`waf/betteroffice-exclusions.conf.example`](waf/betteroffice-exclusions.conf.example).
Replace the placeholder host, pick unused rule IDs, and check the WAF log after
each change. Rule `9100001` disables the rule engine for one route, so replace it
with specific rule removals once you know which rules fire.

## Upgrade and rollback

See [upgrade and rollback](upgrade-and-rollback.md). If you are upgrading from
a version that used the old app ID (`betteroffice`), follow the
[migration runbook](upgrade-and-rollback.md#migrating-from-the-old-app-id-betteroffice)
first.

## Not yet covered

- The relay proxy configuration. It depends on the server, so this page gives
  only the requirement, not a config file.
- Installation on PostgreSQL or SQLite.
- A fresh install from the App Store listing. The app was listed on 2026-12-29,
  and no install from the store is recorded yet. Sections 1 and 4.2 were
  run from the release archive on Nextcloud 35.0.3 (`docs/compatibility.md`).
