import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import mariadb from 'mariadb';
import { loadConfig } from '../src/config.js';
import { rebaseStoredBase } from '../src/autosave.js';
import { RoomStore } from '../src/store.js';
import { SOURCE } from './docxFixture.js';

/** The room's stored base is rebuilt from the saved file once it empties; the rebase must not touch a format with no base. */
const pool = mariadb.createPool(loadConfig().database);
after(() => pool.end());

const SAMPLES = fileURLToPath(new URL('../../poc/sample-files/', import.meta.url));
const XLSX = readFileSync(join(SAMPLES, 'showcase.xlsx'));

async function newStore(): Promise<RoomStore> {
	const store = new RoomStore(pool, `test-${randomUUID()}`);
	await store.ensureRoom();
	return store;
}

test('an emptied xlsx room gets its stored base and checkpoint from the saved file', async () => {
	const store = await newStore();
	const earlier = new Uint8Array([7, 7, 7]);
	await store.resolveBase(earlier);

	assert.equal(await rebaseStoredBase(store, XLSX), true);

	assert.deepEqual(await store.resolveBase(earlier), new Uint8Array(XLSX), 'the base now follows the saved file');
	assert.equal((await store.readUpdates()).length, 1, 'the checkpoint is the only frame left');
});

test('a docx room has no base to rebuild, so nothing is rebased', async () => {
	const store = await newStore();
	const recorded = new Uint8Array([1, 2, 3]);
	await store.resolveBase(recorded);

	assert.equal(await rebaseStoredBase(store, SOURCE), false);
	assert.deepEqual(await store.resolveBase(new Uint8Array([9])), recorded);
});
