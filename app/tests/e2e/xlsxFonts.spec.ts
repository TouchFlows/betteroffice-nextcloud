import { loadEditorPage } from './editorDriver';
import { expect } from '@playwright/test';
import { test } from './fixtures';

/**
 * PLAN.md §7.5 for the spreadsheet editor: the workbook's fonts come from the
 * bundled, self-hosted faces, and no font host is contacted at runtime. The
 * engine's default would fetch families it does not bundle from fonts.bunny.net.
 */
const EXTERNAL_FONT_HOST = /^https:\/\/(fonts\.(googleapis|gstatic)\.com|fonts\.bunny\.net)\//;

test('xlsx: the workbook contacts no external font host', async ({ page, room }) => {
	const externalFontRequests: string[] = [];
	page.on('request', (request) => {
		if (EXTERNAL_FONT_HOST.test(request.url())) externalFontRequests.push(request.url());
	});

	await loadEditorPage(page, '/?fileId=6&fileName=showcase-remote-font.xlsx&format=xlsx', async () => {
		await expect(page.getByRole('application', { name: 'Spreadsheet editor' })).toBeVisible({ timeout: 15_000 });
	});
	await expect(page.getByRole('grid', { name: 'Spreadsheet grid' })).toBeVisible();
	await page.waitForTimeout(5_000);

	expect(externalFontRequests).toEqual([]);
});

/**
 * The accepted fallback (docs/privacy.md, docs/security.md): a font pack the
 * app does not bundle is fetched from jsDelivr. This CJK workbook must make that
 * request, so the decision stays visible. If the fallback is ever turned off,
 * this assertion should change with the docs.
 */
const JSDELIVR_HOST = /^https:\/\/cdn\.jsdelivr\.net\//;

test('xlsx: CJK text fetches its missing font pack from jsDelivr (accepted fallback)', async ({ page, room }) => {
	const cdnRequests: string[] = [];
	page.on('request', (request) => {
		if (JSDELIVR_HOST.test(request.url())) cdnRequests.push(request.url());
	});

	await loadEditorPage(page, '/?fileId=7&fileName=showcase-cjk-font.xlsx&format=xlsx', async () => {
		await expect(page.getByRole('application', { name: 'Spreadsheet editor' })).toBeVisible({ timeout: 15_000 });
	});
	await expect(page.getByRole('grid', { name: 'Spreadsheet grid' })).toBeVisible();
	await page.waitForTimeout(10_000);

	expect(cdnRequests.some((url) => url.includes('@betteroffice/fonts-cjk@'))).toBe(true);
});
