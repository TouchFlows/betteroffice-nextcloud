import { test } from './fixtures';
import { openXlsxEditor } from './xlsxDriver';
import { expectReconnectWithFreshToken } from './reconnectDriver';

test.describe('xlsx: reconnect after the token expires', () => {
	test('a reconnect after the token expires asks for a fresh one and rejoins', async ({ page, request, room }) => {
		test.setTimeout(120_000);
		await expectReconnectWithFreshToken(page, request, room, () => openXlsxEditor(page));
	});
});
