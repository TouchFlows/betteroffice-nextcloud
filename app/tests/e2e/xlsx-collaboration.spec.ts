import { expect, type BrowserContext } from '@playwright/test';
import { E2E_ORIGIN } from './e2eRoom';
import { newContext, test } from './fixtures';
import { appendToTitle, openXlsxEditor, workbookHasText, writeRefusal } from './xlsxDriver';

/**
 * XLSX collaboration, end to end: two independent browser sessions open the
 * same workbook in the real `XlsxEditorApp`, connect through the real relay
 * backed by a real MariaDB, and converge.
 *
 * This is the format-specific half of the wiring the DOCX and PPTX specs
 * cover. The spreadsheet's async editor never calls
 * `collaboration.onReplica`; the host reads the replica from
 * `onReady(api).collaboration` and adapts it with
 * `createAsyncCollaborationReplica` before handing it to the provider
 * (poc/RECONNAISSANCE.md §3). An editor wired the DOCX way still opens and
 * still saves -- it just never connects -- so this spec asserts convergence
 * and presence, not merely that the editor rendered.
 *
 * Only Nextcloud is mocked (`mockDocumentApi.ts`, `mockCollaborationApi.ts`),
 * as in the other collaboration specs: no live Nextcloud exists here.
 */
test.describe('xlsx: two browsers through the real relay', () => {
	test('cell text and presence converge between two sessions', async ({ browser, room }) => {
		test.setTimeout(180_000);

		const aliceContext = await newContext(browser, room);
		const bobContext = await newContext(browser, room);
		// Two distinguishable participants: the relay marks an entry `self` by
		// comparing the token's subject with the reader's, so two sessions with
		// the same identity would each filter the other out of their roster.
		await bobContext.addCookies([{ name: 'betteroffice-e2e-user', value: 'Bob', url: E2E_ORIGIN }]);
		const alice = await aliceContext.newPage();
		const bob = await bobContext.newPage();

		try {
			await openXlsxEditor(alice);

			// Alice edits before Bob joins, so Bob's copy can only come from
			// the seed plus the relay's persisted state.
			await appendToTitle(alice, '[from-alice]');
			await expect.poll(() => workbookHasText(alice, '[from-alice]'), { timeout: 20_000 }).toBe(true);

			await openXlsxEditor(bob);
			await expect.poll(() => workbookHasText(bob, '[from-alice]'), { timeout: 30_000 }).toBe(true);

			// And a live update the other way, from Bob into Alice's already-open
			// editor.
			await appendToTitle(bob, '[from-bob]');
			await expect.poll(() => workbookHasText(alice, '[from-bob]'), { timeout: 20_000 }).toBe(true);
			expect(await workbookHasText(bob, '[from-bob]')).toBe(true);

			// Presence (PLAN.md §8.6): awareness triggers the roster, but the
			// identity shown is the one the relay signed into each participant's
			// token -- so the display name and role must be Bob's, not whatever a
			// browser chose to call itself in its awareness payload.
			await expect(alice.locator('[data-collaboration-peers]')).toHaveAttribute(
				'data-collaboration-peers',
				'1',
				{ timeout: 30_000 },
			);
			const bobEntry = alice.locator('[data-collaboration-role="write"]');
			await expect(bobEntry).toContainText('Bob', { timeout: 30_000 });
			await expect(alice.locator('[data-collaboration-presence]')).toHaveAttribute(
				'data-collaboration-presence',
				'1',
				{ timeout: 30_000 },
			);
			// The avatar is the URL the token carries, served by the same mock
			// Nextcloud the token's other claims come from.
			await expect
				.poll(() => bobEntry
							.locator('.betteroffice-collaboration-presence__avatar')
							.evaluate((image: HTMLImageElement) => image.naturalWidth),
					{ timeout: 30_000 },
				)
				.toBeGreaterThan(0);
			await expect(bob.locator('[data-collaboration-role="write"]')).toContainText('Alice', {
				timeout: 30_000,
			});
		} finally {
			await aliceContext.close();
			await bobContext.close();
		}
	});

	/**
	 * The role half of the same wiring. A viewer in the room is what makes the
	 * server-issued role mean something: it must receive the writer's edits (so
	 * a share marked read-only is still useful), and it must not be able to
	 * write -- neither through the editor it was given, nor into the file.
	 *
	 * Three separate things are asserted, because each can fail on its own: the
	 * editor refuses the edit with its own `read-only` code, it offers no save
	 * affordance, and a save gesture never reaches the document API. A viewer
	 * that merely hid the toolbar would pass the first half of this spec.
	 */
	test('a read-only viewer receives the writer\'s edits and cannot write', async ({ browser, room, request }) => {
		test.setTimeout(180_000);

		const writerContext = await newContext(browser, room);
		const viewerContext = await newContext(browser, room);
		// `betteroffice-e2e-role=read` is what the mock's session endpoint signs
		// into the token, standing in for the server's own permission check.
		await viewerContext.addCookies([
			{ name: 'betteroffice-e2e-role', value: 'read', url: E2E_ORIGIN },
			{ name: 'betteroffice-e2e-user', value: 'Carol', url: E2E_ORIGIN },
		]);
		// Every close of the viewer's relay socket, so the spec can prove the
		// session is stable rather than merely connected at one instant.
		await viewerContext.addInitScript(() => {
			const closes: Array<{ code: number; reason: string; url: string }> = [];
			(window as unknown as { __testSocketCloses: typeof closes }).__testSocketCloses = closes;
			const Native = window.WebSocket;
			class TrackingWebSocket extends Native {
				constructor(url: string | URL, protocols?: string | string[]) {
					super(url, protocols);
					this.addEventListener('close', (event) => {
						closes.push({ code: event.code, reason: event.reason, url: String(url) });
					});
				}
			}
			(window as unknown as { WebSocket: typeof WebSocket }).WebSocket = TrackingWebSocket as unknown as typeof WebSocket;
		});
		const writer = await writerContext.newPage();
		const viewer = await viewerContext.newPage();

		try {
			await openXlsxEditor(writer);
			// `readOnly` is what the page passes for a file the user may not
			// update; the viewer joins the same room regardless, and the mock
			// session endpoint signs it a `read` token.
			await openXlsxEditor(viewer, { readOnly: true });

			// A live edit by the writer reaches the viewer, so the share is
			// useful rather than merely connected.
			await appendToTitle(writer, '[for-viewer]');
			await expect.poll(() => workbookHasText(viewer, '[for-viewer]'), { timeout: 30_000 }).toBe(true);

			// The viewer's own edits are refused by the editor, with its own
			// code -- not by a hidden button.
			expect(await writeRefusal(viewer, '[from-viewer]')).toBe('read-only');
			expect(await workbookHasText(viewer, '[from-viewer]')).toBe(false);
			expect(await workbookHasText(writer, '[from-viewer]')).toBe(false);

			// No save affordance, and a save gesture anyway writes nothing.
			await expect(viewer.getByRole('button', { name: /^Save$/ })).toHaveCount(0);
			await viewer.keyboard.press('ControlOrMeta+s');
			await viewer.waitForTimeout(1_500);
			await expect(viewer.locator('.betteroffice-save-status--saved')).toHaveCount(0);
			const state = (await (await request.get(`/__test__/document-state?room=${room}&fileId=2`)).json()) as {
				saved: boolean;
				refused: number;
			};
			expect(state.saved).toBe(false);
			// `saved` on its own can no longer tell the two outcomes apart: the
			// mock refuses a `read` session's PUT with the server's own 403, so a
			// viewer that started saving would leave the workbook untouched too.
			// `refused` counts those refusals, so zero is what shows the page
			// never attempted a save rather than had one turned away.
			expect(state.refused, 'the read-only page attempted a save').toBe(0);

			// And the writer sees the viewer as a read-only participant, from the
			// role the server signed -- the same roster path the two-writer spec
			// asserts.
			await expect(writer.locator('[data-collaboration-role="read"]')).toContainText('Carol', {
				timeout: 30_000,
			});

			// The regression this spec was written for. The spreadsheet provider
			// publishes a whole-state update when it joins, which the relay refuses
			// from a read token by closing the socket (1008) -- so before the
			// transport dropped those frames, the viewer was disconnected and
			// reconnected about once a second: it flickered in and out of the
			// roster and only caught up between reconnects. A viewer that is in the
			// room must not be thrown out by its own handshake.
			const closes = await viewer.evaluate(() =>
				(window as unknown as { __testSocketCloses: Array<{ code: number; reason: string; url: string }> })
					.__testSocketCloses.filter((close) => new URL(close.url).pathname.startsWith('/room/')),
			);
			expect(closes, `the viewer's relay socket was closed: ${JSON.stringify(closes)}`).toEqual([]);
		} finally {
			await writerContext.close();
			await viewerContext.close();
		}
	});

	/**
	 * The same role, from a client that ignores it. The spec above opens the
	 * page's real read-only path (`readOnly=1`), where the editor refuses the
	 * edit itself -- which proves the editor behaves, not that the role is
	 * enforced. Here the session is signed a `read` token but the editor is
	 * opened writable, so the edit really happens and something else has to
	 * stop it.
	 *
	 * For the spreadsheet that something is the transport, not the relay: a
	 * read-only viewer's provider sends a whole-state *update* as it joins, which
	 * the relay refuses by closing the socket with 1008, so `publishUpdates`
	 * keeps that frame off the wire and the viewer keeps the socket it opened.
	 * Both halves are asserted: the writer never sees the edit, and the viewer is
	 * never evicted for having tried. The second is what fails if
	 * `publishUpdates` stops following the session's role.
	 */
	test('a writable editor on a read token publishes nothing', async ({ browser, room }) => {
		test.setTimeout(180_000);

		const writerContext = await newContext(browser, room);
		const viewerContext = await newContext(browser, room);
		// The mock's session endpoint signs `read` into this context's token.
		await viewerContext.addCookies([
			{ name: 'betteroffice-e2e-role', value: 'read', url: E2E_ORIGIN },
			{ name: 'betteroffice-e2e-user', value: 'Mallory', url: E2E_ORIGIN },
		]);
		await viewerContext.addInitScript(() => {
			const closes: Array<{ code: number; reason: string; url: string }> = [];
			(window as unknown as { __testSocketCloses: typeof closes }).__testSocketCloses = closes;
			const Native = window.WebSocket;
			class TrackingWebSocket extends Native {
				constructor(url: string | URL, protocols?: string | string[]) {
					super(url, protocols);
					this.addEventListener('close', (event) => {
						closes.push({ code: event.code, reason: event.reason, url: String(url) });
					});
				}
			}
			(window as unknown as { WebSocket: typeof WebSocket }).WebSocket = TrackingWebSocket as unknown as typeof WebSocket;
		});
		const writer = await writerContext.newPage();
		const viewer = await viewerContext.newPage();

		try {
			await openXlsxEditor(writer);
			await appendToTitle(writer, '[from-writer]');

			// No `readOnly`: this is the client that ignores the role it was
			// signed. It still receives the writer's state, so the share is
			// useful -- which is what makes the negative assertion below mean
			// something rather than merely "nothing connected".
			await openXlsxEditor(viewer);
			await expect.poll(() => workbookHasText(viewer, '[from-writer]'), { timeout: 30_000 }).toBe(true);

			await appendToTitle(viewer, '[from-hostile]');
			// The edit really landed in the viewer's own workbook, so it is the
			// writer's copy that shows it was never published.
			await expect.poll(() => workbookHasText(viewer, '[from-hostile]'), { timeout: 20_000 }).toBe(true);

			await writer.waitForTimeout(1_500);
			expect(await workbookHasText(writer, '[from-hostile]')).toBe(false);

			// And nothing had to be refused at the relay: the frame was never
			// sent, so the viewer was never disconnected.
			const closes = await viewer.evaluate(() =>
				(window as unknown as { __testSocketCloses: Array<{ code: number; reason: string; url: string }> })
					.__testSocketCloses.filter((close) => new URL(close.url).pathname.startsWith('/room/')),
			);
			expect(closes, `the viewer's relay socket was closed: ${JSON.stringify(closes)}`).toEqual([]);
		} finally {
			await writerContext.close();
			await viewerContext.close();
		}
	});

	/**
	 * The write a viewer has left: the file itself.
	 *
	 * The tests above prove the transport keeps a read token's updates off the
	 * wire and the read-only page never asks for a save. Neither covers a
	 * client that ignores its role but is handed a writable editor -- its save
	 * goes straight to the document endpoint, not through the relay. What stops
	 * that is the server's permission check, which `mockDocumentApi.ts` mirrors
	 * from `FileAccessService::getWritableFile()`: the PUT must come back 403
	 * and leave the stored workbook untouched.
	 */
	test('a save from a read token is refused and leaves the workbook unchanged', async ({ browser, room, request }) => {
		test.setTimeout(120_000);

		const viewerContext = await newContext(browser, room);
		await viewerContext.addCookies([
			{ name: 'betteroffice-e2e-role', value: 'read', url: E2E_ORIGIN },
			{ name: 'betteroffice-e2e-user', value: 'Mallory', url: E2E_ORIGIN },
		]);
		const viewer = await viewerContext.newPage();

		const stateFor = async () =>
			(await request.get(`/__test__/document-state?room=${room}&fileId=2`)).json() as Promise<{
				etag: string;
				bytes: number;
				saved: boolean;
				refused: number;
			}>;

		try {
			// No `readOnly`: the client ignores the role it was signed, so its
			// save reaches the endpoint instead of being stopped before
			// serialization.
			await openXlsxEditor(viewer);
			const before = await stateFor();
			expect(before.refused).toBe(0);

			// The editor owns the gesture; the host only supplies `onSave`.
			await viewer.getByRole('application', { name: 'Spreadsheet editor' }).click();
			await viewer.keyboard.press('ControlOrMeta+s');

			// The server's answer, as the app reports it: a mock that accepted the
			// write would show `--saved` here instead.
			await expect(viewer.locator('.betteroffice-save-status--error')).toBeVisible({ timeout: 20_000 });
			await expect(viewer.locator('.betteroffice-save-status--saved')).toHaveCount(0);

			const after = await stateFor();
			// The relay refuses a read token at its own save endpoint, so the save
			// never reaches the document endpoint: the refusal count does not move.
			expect(after.refused, 'the save reached the document endpoint').toBe(before.refused);
			expect(after.saved).toBe(false);
			expect(after.etag).toBe(before.etag);
			expect(after.bytes).toBe(before.bytes);
		} finally {
			await viewerContext.close();
		}
	});
	/**
	 * A save through the relay writes new bytes, so the next open starts from a
	 * file the room's stored state was never built from. The reopened editor
	 * must still open it and show what was saved, not refuse with "Couldn't
	 * open this workbook" because the base fingerprint no longer matches.
	 */
	test('a workbook saved through the relay reopens with its edits', async ({ browser, room }) => {
		test.setTimeout(240_000);
		const documentUrl = `${E2E_ORIGIN}/index.php/apps/touchflows_betteroffice/document/2`;
		const etagOf = async (context: BrowserContext): Promise<string | null> =>
			(await context.request.get(documentUrl)).headers()['etag'] ?? null;

		const first = await newContext(browser, room);
		let savedEtag: string | null = null;
		try {
			const alice = await first.newPage();
			await openXlsxEditor(alice);
			savedEtag = await etagOf(first);
			await appendToTitle(alice, '[saved-once]');
			await expect.poll(() => etagOf(first), { timeout: 60_000 }).not.toBe(savedEtag);
		} finally {
			await first.close();
		}

		const second = await newContext(browser, room);
		try {
			const bob = await second.newPage();
			await openXlsxEditor(bob);
			await expect.poll(() => workbookHasText(bob, '[saved-once]'), { timeout: 30_000 }).toBe(true);
			await expect(bob.getByText("Couldn't open this workbook")).toHaveCount(0);
		} finally {
			await second.close();
		}
	});

	/**
	 * A second editor joins while the first is still open, after the relay has saved. The room's state is
	 * the one the first editor built, so the joiner must open against the same base, not the saved file.
	 */
	test('an editor who joins a live room after a relay save opens it with the edits', async ({ browser, room }) => {
		test.setTimeout(240_000);
		const documentUrl = `${E2E_ORIGIN}/index.php/apps/touchflows_betteroffice/document/2`;
		const etagOf = async (context: BrowserContext): Promise<string | null> =>
			(await context.request.get(documentUrl)).headers()['etag'] ?? null;

		const first = await newContext(browser, room);
		try {
			const alice = await first.newPage();
			await openXlsxEditor(alice);
			const opened = await etagOf(first);
			await appendToTitle(alice, '[joined-live]');
			await expect.poll(() => etagOf(first), { timeout: 60_000 }).not.toBe(opened);

			const second = await newContext(browser, room);
			try {
				const bob = await second.newPage();
				await openXlsxEditor(bob);
				await expect.poll(() => workbookHasText(bob, '[joined-live]'), { timeout: 30_000 }).toBe(true);
				await expect(bob.getByText("Couldn't open this workbook")).toHaveCount(0);
			} finally {
				await second.close();
			}
		} finally {
			await first.close();
		}
	});

	/**
	 * The relay autosaves the workbook, which moves the file's ETag on. A manual
	 * Save from the same editor must go through the relay too; sending its own
	 * bytes with the ETag it opened with would be refused as a conflict.
	 */
	test('a manual save after the relay has autosaved succeeds', async ({ browser, room }) => {
		test.setTimeout(240_000);
		const documentUrl = `${E2E_ORIGIN}/index.php/apps/touchflows_betteroffice/document/2`;
		const etagOf = async (context: BrowserContext): Promise<string | null> =>
			(await context.request.get(documentUrl)).headers()['etag'] ?? null;

		const context = await newContext(browser, room);
		try {
			const page = await context.newPage();
			await openXlsxEditor(page);
			const opened = await etagOf(context);
			await appendToTitle(page, '[manual-after-autosave]');
			await expect.poll(() => etagOf(context), { timeout: 60_000 }).not.toBe(opened);

			await page.getByRole('button', { name: 'Save', exact: true }).click();
			await expect(page.locator('.betteroffice-save-status--saved')).toBeVisible({ timeout: 30_000 });
			await expect(page.locator('.betteroffice-save-status--conflict')).toHaveCount(0);
		} finally {
			await context.close();
		}
	});
});
