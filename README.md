# TouchFlows BetterOffice

Open, edit and save Word (DOCX), Excel (XLSX) and PowerPoint (PPTX) files directly in Nextcloud Files, with optional real-time collaboration through a relay you host.

TouchFlows BetterOffice is an open-source Nextcloud app, built with [BetterOffice](https://betteroffice.dev/)'s browser-based editors. It is not affiliated with or endorsed by the BetterOffice project. Files open and save through your own Nextcloud server. If a file changed elsewhere while you were editing, the save is refused and you get a conflict, not an overwritten file.

[![Sponsor](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=github)](https://github.com/sponsors/marktamis)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-Support-FFDD00?logo=buy-me-a-coffee&logoColor=000)](https://buymeacoffee.com/marktamis)

## Status

- Running on TouchFlows' own Nextcloud server.
- Listed in the [Nextcloud App Store](https://apps.nextcloud.com/apps/touchflows_betteroffice) since 2026-12-29.
- Tested on Nextcloud 31 to 35 for install, save and stale-save refusal, and upgrade from 0.3.0 on 31 to 33. The DOCX, XLSX and PPTX editors were opened in a browser on 35 and on the live 34.0.3 host. See [compatibility](docs/compatibility.md).
- Changes are recorded in the [changelog](CHANGELOG.md).

## Requirements

| Part | Requirement |
| --- | --- |
| Nextcloud | 31 to 35, with MariaDB |
| PHP | 8.3 or newer |
| App collaboration (optional) | A relay: Node.js 20, 22 or 24 and MariaDB 11.8 or newer |
| Browser | A current evergreen browser |

## Install the Nextcloud app

Install it from the App Store, in Nextcloud under Apps or with `occ app:install touchflows_betteroffice`, then check the schema as in step 3. To install it by hand instead:

1. Download the [release archive](https://github.com/TouchFlows/betteroffice-nextcloud/releases), or build it from source (`app/` folder, `npm ci && npm run build`, then `composer install --no-dev`).
2. Unpack the `touchflows_betteroffice` folder into Nextcloud's `apps/` directory, with the same owner as the other apps (for example `www-data`).
3. Enable the app and check the schema:

   ```bash
   occ app:enable touchflows_betteroffice
   occ status
   ```

   `needsDbUpgrade` must be `false`. The app runs its migrations on enable.
4. Open a DOCX, XLSX or PPTX file from Nextcloud Files. It should open in the editor and save with Ctrl+S.

The app's runtime folders are `appinfo/`, `assets/`, `css/`, `dist/`, `img/`, `js/`, `lib/`, `templates/` and `vendor/`. Leaving one out breaks the app. See [upgrade and rollback](docs/upgrade-and-rollback.md).

## Install the collaboration relay (optional)

Without a relay, documents still open, edit and save. Only live collaboration needs one.

1. Create a dedicated database and user. The relay must not use Nextcloud's database account.

   ```sql
   CREATE DATABASE betteroffice_relay CHARACTER SET utf8mb4;
   CREATE USER 'betteroffice_relay'@'localhost' IDENTIFIED BY '<password>';
   GRANT ALL PRIVILEGES ON betteroffice_relay.* TO 'betteroffice_relay'@'localhost';
   ```

2. Build the relay from `relay/`, then remove the build tools:

   ```bash
   npm ci
   npm run build
   npm prune --omit=dev
   ```

3. Create `.env` from [`relay/.env.example`](relay/.env.example) and set:
   - the `BETTEROFFICE_RELAY_DB_*` variables for the database above,
   - `BETTEROFFICE_RELAY_SHARED_SECRET`, copied from the app's admin settings page (step 6),
   - `BETTEROFFICE_RELAY_ALLOWED_ORIGIN`, the exact origin Nextcloud is served from, such as `https://cloud.example.com`,
   - `BETTEROFFICE_RELAY_APP_URL`, the app's address, such as `https://cloud.example.com/index.php/apps/touchflows_betteroffice`. Without it the relay carries live edits but does not save them to the file.

   Set the file to mode `600`, owned by the service account.
4. Apply the database schema:

   ```bash
   node dist/migrate.js
   ```

   Run it with `.env` loaded. [Upgrade and rollback](docs/upgrade-and-rollback.md#relay-database-migrations) has the exact command.
5. Run it under systemd with [`relay/deploy/betteroffice-relay.service`](relay/deploy/betteroffice-relay.service). Copy it to `/etc/systemd/system/`, adjust the paths and the account, then `systemctl enable --now betteroffice-relay`.
6. Serve the relay on a public `wss://` address that proxies to its local port (8787 by default). In Nextcloud, go to **Settings → Administration → TouchFlows BetterOffice**, set the relay URL, and copy the shared secret into the relay's `.env`. Restart the relay.

Check the relay with `curl -s -o /dev/null -w '%{http_code}' https://relay.example.com/ready`. It must return `200`. Full details are in [installation](docs/installation.md).

## Web application firewall (if you run Coraza with OWASP CRS)

Office files are binary archives, and CRS can score their contents as attacks. If saves return `403`, add the exclusions in [`docs/waf/betteroffice-exclusions.conf.example`](docs/waf/betteroffice-exclusions.conf.example). Each rule is limited to one host, one method and one route. Replace the placeholder host, pick unused rule IDs, and check your WAF log after the change.

## Development

See [docs/development.md](docs/development.md) for local setup of the app and the relay. [CONTRIBUTING.md](CONTRIBUTING.md) explains the contribution workflow.

## Repository layout

| Path | What it is |
| --- | --- |
| [`app/`](app/) | The Nextcloud app: PHP backend and React/TypeScript frontend |
| [`relay/`](relay/) | The collaboration relay: a WebSocket service with its own MariaDB database |
| [`docs/`](docs/) | Installation, configuration, security, upgrade and rollback, troubleshooting and compatibility |
| [`poc/`](poc/) | Phase 0 proof of concept, kept for reference only |

## Licence

Apache-2.0. See [LICENSE](LICENSE).

## Security

Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md). Do not open a public issue.
