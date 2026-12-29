import { expect } from '@playwright/test';
import { loadEditorPage } from './editorDriver';
import { test } from './fixtures';

/**
 * A second save in the same session must carry the ETag the first save
 * returned. Without it the server refuses the write and the user's later edits
 * are not stored, while the first save looks fine.
 */
for (const { format, fileId, fileName, label } of [
	{ format: 'xlsx', fileId: 2, fileName: 'showcase.xlsx', label: 'Spreadsheet editor' },
	{ format: 'pptx', fileId: 3, fileName: 'betteroffice-demo.pptx', label: 'Presentation slide editor' },
]) {
	test(`${format}: a second save in the same session is accepted`, async ({ page }) => {
		await loadEditorPage(page, `/?fileId=${fileId}&fileName=${fileName}&format=${format}`, async () => {
			await expect(page.getByRole('application', { name: label })).toBeVisible({ timeout: 15_000 });
		});
		const editor = page.getByRole('application', { name: label });
		if (format === 'xlsx') await expect(page.getByRole('grid', { name: 'Spreadsheet grid' })).toBeVisible();
		else await expect(page.locator('canvas').first()).toBeVisible();

		const save = async () => {
			const response = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/document/'));
			if (format === 'xlsx') {
				await editor.click();
				await page.keyboard.press('ControlOrMeta+s');
			} else {
				await page.getByRole('group', { name: 'File' }).getByRole('button', { name: 'Save' }).click();
			}
			return (await response).status();
		};

		expect(await save()).toBe(200);
		await expect(page.locator('.betteroffice-save-status--saved')).toBeVisible();
		expect(await save()).toBe(200);
		await expect(page.locator('.betteroffice-save-status--saved')).toBeVisible();
	});
}
