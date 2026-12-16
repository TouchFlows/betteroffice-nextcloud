import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import mariadb from 'mariadb';
import { loadConfig } from '../src/config.js';
import { verifySaveLease, type SaveLeaseClaims } from '../src/leaseToken.js';
import { RoomStore } from '../src/store.js';
import { SaveLeaseStore } from '../src/saveLease.js';
import { LeaseRefusedError, StaleEtagError, clearRoomSeed, clearRoomSeedWithRetry, saveLiveRoom, saveRoom, saveTargetFromClaims, type DocumentGateway, type OriginalDocument, type SaveTarget } from '../src/saveRun.js';
import { SOURCE, insertAtStart, seededDoc } from './docxFixture.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import { initWasm as initXlsxWasm, openWorkbook } from '@betteroffice/xlsx';

const SAMPLES = fileURLToPath(new URL('../../poc/sample-files/', import.meta.url));
const XLSX = readFileSync(join(SAMPLES, 'showcase.xlsx'));

/**
 * The save run against the real lease table, with the app replaced by a
 * gateway double. The double checks the signed lease exactly as the app will,
 * so what it accepts is what the app must accept.
 */
const pool = mariadb.createPool(loadConfig().database);
after(() => pool.end());

const SECRET = 'test-shared-secret';
const HOLDER = 'relay-worker';
const FILE_ID = 1;
const ACTING_USER = 'alice';

class FakeGateway implements DocumentGateway {
	etag = 'etag-1';
	reads = 0;
	targets: SaveTarget[] = [];
	writes: Array<{ bytes: Uint8Array; claims: SaveLeaseClaims }> = [];
	seedClears: Array<{ roomId: string; claims: SaveLeaseClaims }> = [];
	beforeRead: () => Promise<void> = async () => {};
	beforeWrite: () => Promise<void> = async () => {};
	refuseLease = false;

	async readOriginal(target: SaveTarget): Promise<OriginalDocument> {
		this.reads += 1;
		this.targets.push(target);
		await this.beforeRead();
		return { bytes: SOURCE, etag: this.etag };
	}

	async clearSeed(input: { roomId: string; leaseToken: string }): Promise<void> {
		this.seedClears.push({ roomId: input.roomId, claims: verifySaveLease(input.leaseToken, SECRET) });
	}

	async writeDocument(input: { bytes: Uint8Array; expectedEtag: string; leaseToken: string }): Promise<{ etag: string }> {
		await this.beforeWrite();
		if (this.refuseLease) throw new LeaseRefusedError('refused');
		if (input.expectedEtag !== this.etag) throw new StaleEtagError('changed');
		const claims = verifySaveLease(input.leaseToken, SECRET);
		this.writes.push({ bytes: input.bytes, claims });
		this.etag = `etag-${this.writes.length + 1}`;
		return { etag: this.etag };
	}
}

async function newRoom(): Promise<{ roomId: string; lease: SaveLeaseStore }> {
	const roomId = `test-${randomUUID()}`;
	await new RoomStore(pool, roomId).ensureRoom();
	return { roomId, lease: new SaveLeaseStore(pool, roomId) };
}

test('the writer saves through the app, records its fence, and releases the lease', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	const doc = await seededDoc();
	await insertAtStart(doc, 'EDIT-RUN ');

	const outcome = await saveRoom({ roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, doc, lease, gateway, secret: SECRET, ttlSeconds: 60 });

	assert.equal(outcome, 'saved');
	assert.equal(gateway.writes.length, 1);
	assert.equal(gateway.writes[0].claims.fence, 1);
	assert.equal(gateway.writes[0].claims.holder, HOLDER);
	assert.equal(gateway.writes[0].claims.roomId, roomId);
	assert.deepEqual(gateway.targets, [{ roomId, fileId: FILE_ID, actingUser: ACTING_USER }]);
	assert.equal(await lease.savedFence(), 1);
	assert.equal(await lease.isCurrent(HOLDER, 1), false, 'the lease is released after the save');
	assert.equal(await lease.acquire('someone-else', 60), 2);
});

test('a room whose lease is held elsewhere is neither read nor written', async () => {
	const { roomId, lease } = await newRoom();
	assert.equal(await lease.acquire('someone-else', 60), 1);
	const gateway = new FakeGateway();

	const outcome = await saveRoom({ roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, doc: await seededDoc(), lease, gateway, secret: SECRET, ttlSeconds: 60 });

	assert.equal(outcome, 'lease-held');
	assert.equal(gateway.reads, 0);
	assert.equal(gateway.writes.length, 0);
});

test('a file changed since it was read is not overwritten, and the fence is not recorded', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	gateway.beforeWrite = async () => {
		gateway.etag = 'etag-changed-elsewhere';
	};

	const outcome = await saveRoom({ roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, doc: await seededDoc(), lease, gateway, secret: SECRET, ttlSeconds: 60 });

	assert.equal(outcome, 'stale-etag');
	assert.equal(gateway.writes.length, 0);
	assert.equal(await lease.savedFence(), 0);
	assert.equal(await lease.acquire('someone-else', 60), 2, 'the lease is released after a refused save');
});

test('a write the app refuses leaves the recorded fence where it was', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	gateway.refuseLease = true;

	const outcome = await saveRoom({ roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, doc: await seededDoc(), lease, gateway, secret: SECRET, ttlSeconds: 60 });

	assert.equal(outcome, 'lease-lost');
	assert.equal(await lease.savedFence(), 0);
});

test('a lease lost while the room is being read blocks the write', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	gateway.beforeRead = async () => {
		await lease.release(HOLDER, 1);
	};

	const outcome = await saveRoom({ roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, doc: await seededDoc(), lease, gateway, secret: SECRET, ttlSeconds: 60 });

	assert.equal(outcome, 'lease-lost');
	assert.equal(gateway.writes.length, 0);
	assert.equal(await lease.savedFence(), 0);
});

test('a save takes its file and user from the verified token claims, not from the caller', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	const target = saveTargetFromClaims({ roomId, fid: 153, sub: 'alice' });

	const outcome = await saveRoom({
		...target, holder: HOLDER, doc: await seededDoc(), lease, gateway, secret: SECRET, ttlSeconds: 60,
	});

	assert.equal(outcome, 'saved');
	assert.deepEqual(gateway.targets, [{ roomId, fileId: 153, actingUser: 'alice' }]);
});

test('a live room with no connected writer is not saved', async () => {
	const { lease } = await newRoom();
	const gateway = new FakeGateway();

	const outcome = await saveLiveRoom({ doc: await seededDoc(), saveTarget: () => null }, {
		holder: HOLDER, lease, gateway, secret: SECRET, ttlSeconds: 60,
	});

	assert.equal(outcome, 'no-writer');
	assert.equal(gateway.reads, 0);
	assert.equal(await lease.savedFence(), 0);
});

test('a live room is saved for the file and writer its tokens name', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();

	const outcome = await saveLiveRoom(
		{ doc: await seededDoc(), saveTarget: () => ({ roomId, fileId: 153, actingUser: 'alice' }) },
		{ holder: HOLDER, lease, gateway, secret: SECRET, ttlSeconds: 60 },
	);

	assert.equal(outcome, 'saved');
	assert.deepEqual(gateway.targets, [{ roomId, fileId: 153, actingUser: 'alice' }]);
});

test('a workbook room saves again after its first save, serializing against the base it was built from', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	// The app now holds what the last save wrote, so each read returns that.
	gateway.readOriginal = async (target: SaveTarget): Promise<OriginalDocument> => {
		gateway.reads += 1;
		gateway.targets.push(target);
		return { bytes: gateway.writes.at(-1)?.bytes ?? XLSX, etag: gateway.etag };
	};
	await initXlsxWasm();
	const handle = openWorkbook(XLSX, { collaborative: true });
	const doc = new Y.Doc();
	Y.applyUpdate(doc, handle.encodeStateAsUpdate());
	handle.dispose();
	const options = { roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, doc, lease, gateway, secret: SECRET, ttlSeconds: 60, base: new RoomStore(pool, roomId) };

	assert.equal(await saveRoom(options), 'saved');
	assert.equal(await saveRoom(options), 'saved');
	assert.equal(gateway.writes.length, 2);
});

test('a restarted relay still saves a workbook room that was written to since it was built', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	gateway.readOriginal = async (target: SaveTarget): Promise<OriginalDocument> => {
		gateway.reads += 1;
		gateway.targets.push(target);
		return { bytes: gateway.writes.at(-1)?.bytes ?? XLSX, etag: gateway.etag };
	};
	await initXlsxWasm();
	const seed = (): Y.Doc => {
		const handle = openWorkbook(XLSX, { collaborative: true });
		const doc = new Y.Doc();
		Y.applyUpdate(doc, handle.encodeStateAsUpdate());
		handle.dispose();
		return doc;
	};
	const options = (doc: Y.Doc, base: RoomStore) => ({ roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, doc, lease, gateway, secret: SECRET, ttlSeconds: 60, base });

	assert.equal(await saveRoom(options(seed(), new RoomStore(pool, roomId))), 'saved');
	// The relay restarts: its room is rebuilt from the same base, and the file is the one the save wrote.
	assert.equal(await saveRoom(options(seed(), new RoomStore(pool, roomId))), 'saved');
	assert.equal(gateway.writes.length, 2);
});

test('the recorded base is the first read, and a rebase replaces it', async () => {
	const { roomId } = await newRoom();
	const store = new RoomStore(pool, roomId);
	const first = new Uint8Array([1, 2, 3]);

	assert.deepEqual(await store.resolveBase(first), first);
	assert.deepEqual(await store.resolveBase(new Uint8Array([9, 9])), first, 'a later read does not replace the recorded base');
	await store.replaceBase(new Uint8Array([4, 5]));
	assert.deepEqual(await store.resolveBase(new Uint8Array([9, 9])), new Uint8Array([4, 5]));
});

test('an emptied room clears its file seed under the save lease, and not while another holder has it', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	const options = { roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, lease, gateway, secret: SECRET, ttlSeconds: 60 };

	assert.equal(await clearRoomSeed(options), 'cleared');
	assert.equal(gateway.seedClears.length, 1);
	assert.equal(gateway.seedClears[0].claims.roomId, roomId);
	assert.equal(gateway.seedClears[0].claims.holder, HOLDER);
	assert.notEqual(await lease.acquire('someone-else', 60), null, 'the lease is free again after the clear');
	assert.equal(await clearRoomSeed(options), 'lease-held');
	assert.equal(gateway.seedClears.length, 1, 'nothing is cleared while another holder has the lease');
});

test('a seed clear blocked by another holder is retried until the lease frees', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	const options = { roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, lease, gateway, secret: SECRET, ttlSeconds: 60 };
	const other = await lease.acquire('someone-else', 60);
	assert.notEqual(other, null);
	const sleeps: number[] = [];

	const outcome = await clearRoomSeedWithRetry(options, {
		attempts: 3,
		delayMs: 5,
		stillEmpty: () => true,
		sleep: async (ms) => {
			sleeps.push(ms);
			await lease.release('someone-else', other!);
		},
	});

	assert.equal(outcome, 'cleared');
	assert.deepEqual(sleeps, [5], 'one back-off, then the retry clears');
	assert.equal(gateway.seedClears.length, 1);
});

test('a seed clear that stays blocked gives up after its attempts and reports the last outcome', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	const options = { roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, lease, gateway, secret: SECRET, ttlSeconds: 60 };
	const other = await lease.acquire('someone-else', 60);
	assert.notEqual(other, null);
	const sleeps: number[] = [];

	const outcome = await clearRoomSeedWithRetry(options, {
		attempts: 3,
		delayMs: 5,
		stillEmpty: () => true,
		sleep: async (ms) => {
			sleeps.push(ms);
		},
	});

	assert.equal(outcome, 'lease-held');
	assert.deepEqual(sleeps, [5, 5], 'no back-off after the final attempt');
	assert.equal(gateway.seedClears.length, 0, 'nothing is cleared while the lease stays held');
	await lease.release('someone-else', other!);
});

test('a seed clear that succeeds first time does not back off', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	const options = { roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, lease, gateway, secret: SECRET, ttlSeconds: 60 };
	const sleeps: number[] = [];

	assert.equal(await clearRoomSeedWithRetry(options, { attempts: 3, delayMs: 5, stillEmpty: () => true, sleep: async (ms) => void sleeps.push(ms) }), 'cleared');
	assert.deepEqual(sleeps, []);
});

test('a seed clear does not run once a joiner is back in the room', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	const options = { roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, lease, gateway, secret: SECRET, ttlSeconds: 60 };

	assert.equal(await clearRoomSeedWithRetry(options, { attempts: 3, delayMs: 5, stillEmpty: () => false, sleep: async () => {} }), 'room-active');
	assert.equal(gateway.seedClears.length, 0, 'a room with a joiner keeps its seed');
	assert.notEqual(await lease.acquire('someone-else', 60), null, 'and never took the save lease');
});

test('a seed clear retry stops when a joiner returns during the back-off', async () => {
	const { roomId, lease } = await newRoom();
	const gateway = new FakeGateway();
	const options = { roomId, fileId: FILE_ID, actingUser: ACTING_USER, holder: HOLDER, lease, gateway, secret: SECRET, ttlSeconds: 60 };
	const other = await lease.acquire('someone-else', 60);
	assert.notEqual(other, null);
	let joined = false;
	const sleeps: number[] = [];

	const outcome = await clearRoomSeedWithRetry(options, {
		attempts: 5,
		delayMs: 5,
		stillEmpty: () => !joined,
		sleep: async (ms) => {
			sleeps.push(ms);
			joined = true;
		},
	});

	assert.equal(outcome, 'room-active');
	assert.deepEqual(sleeps, [5], 'stops at the next attempt instead of retrying');
	assert.equal(gateway.seedClears.length, 0);
	await lease.release('someone-else', other!);
});

