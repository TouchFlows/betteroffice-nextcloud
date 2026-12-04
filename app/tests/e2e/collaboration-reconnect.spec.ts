import { openEditor } from './editorDriver';
import { expectReconnectWithFreshToken } from './reconnectDriver';
import { test } from './fixtures';

test.describe('docx: reconnect after the token expires', () => {
	test('a reconnect after the token expires asks for a fresh one and rejoins', async ({ page, request, room }) => {
		test.setTimeout(120_000);
		await expectReconnectWithFreshToken(page, request, room, () => openEditor(page));
	});
});
