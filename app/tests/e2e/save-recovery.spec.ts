import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendText, firstParagraphText, openEditor, saveThroughApp } from './editorDriver';
import { test } from './fixtures';
import { appendToTitle as appendToDeckTitle, deckHasText, openPptxEditor } from './pptxDriver';
import { appendToTitle as appendToSheetTitle, openXlsxEditor, workbookHasText } from './xlsxDriver';

/**
 * PLAN.md §15.5, "Nextcloud unavailable during save" and "Network interrupted
 * during save", for each format: a save that does not reach the file must say
 * so, must keep the edit in the editor, must not have written anything, and
 * must save once the next attempt gets through.
 */

const MARKER = 'save-refused';

interface FormatUnderTest {
	name: string;
	fileId: number;
	open(page: Page): Promise<void>;
	edit(page: Page, text: string): Promise<void>;
	present(page: Page, text: string): Promise<boolean>;
	save(page: Page): Promise<void>;
}

const FORMATS: FormatUnderTest[] = [
	{
		name: 'docx',
		fileId: 1,
		open: openEditor,
		edit: (page, text) => appendText(page, ` [${text}]`),
		present: async (page, text) => (await firstParagraphText(page)).includes(text),
		save: async (page) => {
			await page.getByRole('textbox', { name: 'Document input' }).focus();
			await page.keyboard.press('ControlOrMeta+s');
		},
	},
	{
		name: 'pptx',
		fileId: 3,
		open: openPptxEditor,
		edit: (page, text) => appendToDeckTitle(page, ` [${text}]`),
		present: deckHasText,
		save: clickFileSave,
	},
	{
		name: 'xlsx',
		fileId: 2,
		open: openXlsxEditor,
		edit: (page, text) => appendToSheetTitle(page, ` [${text}]`),
		present: workbookHasText,
		save: clickFileSave,
	},
];

function clickFileSave(page: Page): Promise<void> {
	return page.getByRole('group', { name: 'File' }).getByRole('button', { name: 'Save' }).click();
}

/** Every part of the saved file, decompressed and concatenated. */
async function savedFileText(request: APIRequestContext, fileId: number, room: string): Promise<string> {
	const response = await request.get(`/index.php/apps/touchflows_betteroffice/document/${fileId}?room=${room}`);
	expect(response.ok()).toBe(true);
	const dir = mkdtempSync(join(tmpdir(), 'bo-save-recovery-'));
	try {
		const path = join(dir, 'saved.zip');
		writeFileSync(path, await response.body());
		return execFileSync('unzip', ['-p', path]).toString('utf8');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/**
 * The editors save through the relay, which writes the file itself, so the failure is set on the mock that
 * answers the relay's write rather than on the browser's request.
 */
async function failSavesFor(
	request: APIRequestContext,
	room: string,
	fileId: number,
	failure: { status: number } | { abort: true },
): Promise<void> {
	const query = new URLSearchParams({ room, fileId: String(fileId) });
	if ('abort' in failure) query.set('abort', '1');
	else query.set('status', String(failure.status));
	expect((await request.post(`/__test__/fail-saves?${query}`)).status()).toBe(204);
}

async function recoverSavesFor(request: APIRequestContext, room: string, fileId: number): Promise<void> {
	expect((await request.post(`/__test__/fail-saves?room=${room}&fileId=${fileId}&clear=1`)).status()).toBe(204);
}

for (const format of FORMATS) {
	for (const [failureName, failure] of [
		['Nextcloud answers 503', { status: 503 }],
		['the network drops the save', { abort: true }],
	] as const) {
		test.describe(`${format.name}: save recovery when ${failureName}`, () => {
			test('the error shows, the edit stays, and a save after recovery writes it', async ({
				page,
				request,
				room,
			}) => {
				test.setTimeout(120_000);
				await format.open(page);
				await format.edit(page, MARKER);

				await failSavesFor(request, room, format.fileId, failure);
				await format.save(page);
				await expect(page.locator('.betteroffice-save-status--error')).toBeVisible({ timeout: 30_000 });
				await expect(page.locator('.betteroffice-save-status--saved')).toHaveCount(0);

				expect(await format.present(page, MARKER)).toBe(true);
				expect(await savedFileText(request, format.fileId, room)).not.toContain(MARKER);

				await recoverSavesFor(request, room, format.fileId);
				if (format.name === 'docx') {
					await saveThroughApp(page);
				} else {
					await format.save(page);
					await expect(page.locator('.betteroffice-save-status--saved')).toBeVisible({ timeout: 30_000 });
				}
				expect(await savedFileText(request, format.fileId, room)).toContain(MARKER);
			});
		});
	}
}
