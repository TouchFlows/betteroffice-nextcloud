import { expect, type Browser, type Page } from '@playwright/test';
import { appendText, firstParagraphText, loadEditorPage, openEditor, waitForEditor } from './editorDriver';
import { newContext, test } from './fixtures';
import { controlledRelay } from './relayProcess';

/**
 * PLAN.md §15.5: an update the relay has accepted is never silently lost. Two
 * recovery scenarios that need the relay's persistence to be what survives:
 * a browser closing mid-session, and the relay process dying with a room
 * still open.
 */

const RECOVERY_RELAY_PORT = 8789;

async function openEditorOn(page: Page, relayUrl: string): Promise<void> {
	await loadEditorPage(page, `/?fileId=1&fileName=demo.docx&relayUrl=${encodeURIComponent(relayUrl)}`, async () => {
		await expect(page.getByRole('menuitem', { name: 'File' })).toBeVisible({ timeout: 15_000 });
		await expect(page.locator('[data-collaboration-status="connected"]')).toBeVisible({ timeout: 15_000 });
		await waitForEditor(page);
	});
}

async function openTwo(browser: Browser, room: string) {
	const aliceContext = await newContext(browser, room);
	const bobContext = await newContext(browser, room);
	return { aliceContext, bobContext, alice: await aliceContext.newPage(), bob: await bobContext.newPage() };
}

test.describe('docx: recovery keeps what the relay accepted', () => {
	test('a browser closed mid-session loses nothing: a later session still has its edit', async ({
		browser,
		room,
	}) => {
		test.setTimeout(180_000);
		const { aliceContext, bobContext, alice, bob } = await openTwo(browser, room);
		const carolContext = await newContext(browser, room);
		try {
			await openEditor(bob);
			await openEditor(alice);
			await appendText(alice, ' [closed-browser]');
			// Bob has it live, so the relay has accepted it before Alice goes away.
			await expect.poll(() => firstParagraphText(bob), { timeout: 20_000 }).toContain('[closed-browser]');

			await aliceContext.close();

			// A session opened after Alice is gone can only get the edit from the
			// relay's own store.
			const carol = await carolContext.newPage();
			await openEditor(carol);
			await expect.poll(() => firstParagraphText(carol), { timeout: 20_000 }).toContain('[closed-browser]');
		} finally {
			await aliceContext.close().catch(() => undefined);
			await bobContext.close();
			await carolContext.close();
		}
	});

	test('the relay killed with a room open loses nothing and the editors reconnect to its restart', async ({
		browser,
		room,
	}) => {
		test.setTimeout(240_000);
		const relay = controlledRelay(RECOVERY_RELAY_PORT);
		await relay.start();
		const { aliceContext, bobContext, alice, bob } = await openTwo(browser, room);
		const carolContext = await newContext(browser, room);
		try {
			await openEditorOn(bob, relay.url);
			await openEditorOn(alice, relay.url);
			await appendText(alice, ' [before-crash]');
			await expect.poll(() => firstParagraphText(bob), { timeout: 20_000 }).toContain('[before-crash]');

			await relay.crash();
			await expect(alice.locator('[data-collaboration-status="connected"]')).toHaveCount(0, { timeout: 15_000 });
			await expect(bob.locator('[data-collaboration-status="connected"]')).toHaveCount(0, { timeout: 15_000 });

			await relay.start();
			await expect(alice.locator('[data-collaboration-status="connected"]')).toBeVisible({ timeout: 60_000 });
			await expect(bob.locator('[data-collaboration-status="connected"]')).toBeVisible({ timeout: 60_000 });

			// The restarted relay serves the state it persisted before the crash.
			const carol = await carolContext.newPage();
			await openEditorOn(carol, relay.url);
			await expect.poll(() => firstParagraphText(carol), { timeout: 20_000 }).toContain('[before-crash]');

			// And the live path works again after the restart.
			await appendText(alice, ' [after-restart]');
			await expect.poll(() => firstParagraphText(bob), { timeout: 20_000 }).toContain('[after-restart]');
			await expect.poll(() => firstParagraphText(carol), { timeout: 20_000 }).toContain('[after-restart]');
		} finally {
			await aliceContext.close().catch(() => undefined);
			await bobContext.close();
			await carolContext.close();
			await relay.stop();
		}
	});
});
