import { loadEditorPage } from './editorDriver';
import { expect } from '@playwright/test';
import { test } from './fixtures';

/**
 * PLAN.md §7.5 for the presentation editor: the deck's families come from the
 * bundled, self-hosted faces, so opening the demo deck fetches font files from
 * the app's own origin and nothing from a Google font host.
 */
const GOOGLE_FONT_HOST = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
// @betteroffice/fonts 0.6.0 serves compressed faces (`*.ttf-<hash>.zst` from
// Vite's asset naming), so the check allows the hash and the `.zst` suffix.
const FONT_FILE = /\.(ttf|otf|woff2?)(-[A-Za-z0-9_-]+)?(\.zst)?(\?|$)/;

test('pptx: a run that names the theme font loads the face the theme gives it', async ({ page, room }) => {
	const fontRequests: string[] = [];
	page.on('request', (request) => {
		if (FONT_FILE.test(request.url())) fontRequests.push(request.url());
	});

	await loadEditorPage(page, '/?fileId=5&fileName=betteroffice-theme-fonts.pptx&format=pptx', async () => {
		await expect(page.getByRole('application', { name: 'Presentation slide editor' })).toBeVisible({ timeout: 15_000 });
	});
	await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
	await page.waitForTimeout(5_000);

	expect(fontRequests.some((url) => /Roboto/.test(url))).toBe(true);
});

test('pptx: the deck loads its bundled font files from the app origin and no Google font host', async ({ page, room }) => {
	const fontRequests: string[] = [];
	const googleFontRequests: string[] = [];
	page.on('request', (request) => {
		if (FONT_FILE.test(request.url())) fontRequests.push(request.url());
		if (GOOGLE_FONT_HOST.test(request.url())) googleFontRequests.push(request.url());
	});

	await loadEditorPage(page, '/?fileId=3&fileName=betteroffice-demo.pptx&format=pptx', async () => {
		await expect(page.getByRole('application', { name: 'Presentation slide editor' })).toBeVisible({ timeout: 15_000 });
	});
	await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
	// Font faces are fetched as the deck's families are resolved, after the first paint.
	await page.waitForTimeout(5_000);

	expect(googleFontRequests).toEqual([]);
	expect(fontRequests.length).toBeGreaterThan(0);
	const origin = new URL(page.url()).origin;
	for (const url of fontRequests) expect(new URL(url).origin).toBe(origin);
});
