import { expect } from '@playwright/test';
import { test } from './fixtures';
import { TEST_RELAY_URL } from './testRelay';

/**
 * PLAN.md §7.5: fonts are self-hosted and the editor does not depend on an
 * external font CDN at runtime. The editor looks up a missing font's
 * metric-compatible equivalent on Google Fonts by default, so opening a
 * document that names a font outside the bundle must not fetch from Google.
 *
 * The Roboto fixture names a family the editor has no bytes for unless a font
 * provider is configured. The provider is what makes the editor render that
 * family from the bundled, self-hosted faces, and it is the signal this spec
 * asserts on.
 */
const GOOGLE_FONT_HOST = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
const MISSING_PROVIDER = 'no font provider is configured';
const ROBOTO_DOCUMENT_PATH = `/?fileId=4&fileName=betteroffice-roboto-demo.docx&relayUrl=${encodeURIComponent(TEST_RELAY_URL)}`;

test.describe('docx: fonts are self-hosted', () => {
	test('a document in a family the bundle ships makes no request to a Google font host', async ({ page, room }) => {
		const googleFontRequests: string[] = [];
		page.on('request', (request) => {
			if (GOOGLE_FONT_HOST.test(request.url())) googleFontRequests.push(request.url());
		});

		await page.goto(ROBOTO_DOCUMENT_PATH);
		await expect(page.getByRole('menuitem', { name: 'File' })).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('[data-collaboration-status="connected"]')).toBeVisible({ timeout: 30_000 });
		// The font lookup runs as the document's fonts resolve, after the editor
		// is visible; give it time before asserting nothing was requested.
		await page.waitForTimeout(5_000);

		expect(googleFontRequests).toEqual([]);
	});

	test('the editor has a font provider, so the document family is not reported missing', async ({ page, room }) => {
		const missingProviderWarnings: string[] = [];
		page.on('console', (message) => {
			if (message.text().includes(MISSING_PROVIDER)) missingProviderWarnings.push(message.text());
		});

		await page.goto(ROBOTO_DOCUMENT_PATH);
		await expect(page.getByRole('menuitem', { name: 'File' })).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('[data-collaboration-status="connected"]')).toBeVisible({ timeout: 30_000 });
		await page.waitForTimeout(5_000);

		expect(missingProviderWarnings).toEqual([]);
	});
});
