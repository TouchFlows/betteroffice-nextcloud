import { test } from './fixtures';
import { openPptxEditor } from './pptxDriver';
import { expectReconnectWithFreshToken } from './reconnectDriver';

test.describe('pptx: reconnect after the token expires', () => {
	test('a reconnect after the token expires asks for a fresh one and rejoins', async ({ page, request, room }) => {
		test.setTimeout(120_000);
		await expectReconnectWithFreshToken(page, request, room, () => openPptxEditor(page));
	});
});
