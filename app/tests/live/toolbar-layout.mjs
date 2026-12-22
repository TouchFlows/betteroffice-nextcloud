#!/usr/bin/env node
/**
 * Live toolbar layout check against a *real* Nextcloud.
 *
 * The editor's stylesheet (`@betteroffice/docx-react/styles.css`) is only
 * applied when the editor page loads the built `touchflows_betteroffice-editor` CSS. If
 * it is missing, every Tailwind utility (`.oox-root .flex`, ...) is dead and the
 * toolbar stacks its groups and buttons vertically. The Playwright suites mount
 * the editor on their own harness page with its own CSS, so they cannot see
 * that. This check opens a real document in the real Nextcloud page and asserts
 * the toolbar is laid out as a horizontal row of visible buttons.
 *
 * It logs in through Nextcloud's own login form, like `presence-avatar.mjs`:
 *
 *   BETTEROFFICE_LIVE_URL       Nextcloud origin, e.g. http://127.0.0.1:8099
 *   BETTEROFFICE_LIVE_FILE_ID   numeric id of a DOCX the user can edit
 *   BETTEROFFICE_LIVE_USER      user id
 *   BETTEROFFICE_LIVE_PASSWORD  user password
 *
 * Every failure is reported as a `FAIL` line; the exit status is 0 only when
 * every check passed.
 */
import { chromium } from '@playwright/test';

const LOGIN_TIMEOUT_MS = 45_000;
const EDITOR_TIMEOUT_MS = 90_000;
const MIN_VISIBLE_BUTTONS = 10;

const failures = [];

function check(ok, message) {
	console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`);
	if (!ok) failures.push(message);
}

function required(name) {
	const value = process.env[name];
	if (typeof value !== 'string' || value.trim() === '') {
		throw new Error(`Missing required environment variable ${name} (see docs/development.md, "Running against a real Nextcloud")`);
	}
	return value.trim();
}

async function run() {
	const origin = required('BETTEROFFICE_LIVE_URL').replace(/\/+$/, '');
	const fileId = required('BETTEROFFICE_LIVE_FILE_ID');
	if (!/^\d+$/.test(fileId)) throw new Error(`BETTEROFFICE_LIVE_FILE_ID must be numeric, got "${fileId}"`);
	const user = required('BETTEROFFICE_LIVE_USER');
	const password = required('BETTEROFFICE_LIVE_PASSWORD');

	const browser = await chromium.launch();
	const context = await browser.newContext();
	const page = await context.newPage();
	try {
		await page.goto(`${origin}/index.php/login`, { waitUntil: 'domcontentloaded' });
		await page.fill('input[name="user"]', user);
		await page.fill('input[name="password"]', password);
		await Promise.all([
			page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: LOGIN_TIMEOUT_MS }),
			page.click('#submit-form, button[type="submit"]'),
		]);

		await page.goto(`${origin}/index.php/apps/touchflows_betteroffice/editor/${fileId}`, { waitUntil: 'domcontentloaded' });
		const rail = page.locator('.oox-toolbar-rail').first();
		await rail.waitFor({ state: 'visible', timeout: EDITOR_TIMEOUT_MS });

		const layout = await rail.evaluate((element) => {
			const visibleButtons = Array.from(element.querySelectorAll('button')).filter((button) => button.getBoundingClientRect().width > 0).length;
			return { display: getComputedStyle(element).display, visibleButtons, height: element.getBoundingClientRect().height };
		});

		check(layout.display === 'flex', `toolbar rail is a flex row (computed display "${layout.display}"; "block" means the editor stylesheet did not load)`);
		check(layout.visibleButtons >= MIN_VISIBLE_BUTTONS, `toolbar shows at least ${MIN_VISIBLE_BUTTONS} visible buttons (found ${layout.visibleButtons})`);
		check(layout.height > 0 && layout.height < 80, `toolbar is one row high (height ${layout.height}px)`);
	} finally {
		await context.close();
		await browser.close();
	}
}

try {
	await run();
} catch (error) {
	const message = error instanceof Error ? error.message : String(error);
	check(false, message);
}

if (failures.length > 0) {
	console.log(`\n${failures.length} check(s) failed`);
	process.exit(1);
}
console.log('\nAll toolbar checks passed');
