import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import mariadb from 'mariadb';
import { loadConfig } from '../src/config.js';
import { verifySaveLease, type SaveLeaseClaims } from '../src/leaseToken.js';
import { RoomStore } from '../src/store.js';
import { SaveLeaseStore } from '../src/saveLease.js';
import { LeaseRefusedError, StaleEtagError, saveLiveRoom, saveRoom, saveTargetFromClaims, type DocumentGateway, type OriginalDocument, type SaveTarget } from '../src/saveRun.js';
import { SOURCE, insertAtStart, seededDoc } from './docxFixture.js';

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
	beforeRead: () => Promise<void> = async () => {};
	beforeWrite: () => Promise<void> = async () => {};
	refuseLease = false;

	async readOriginal(target: SaveTarget): Promise<OriginalDocument> {
		this.reads += 1;
		this.targets.push(target);
		await this.beforeRead();
		return { bytes: SOURCE, etag: this.etag };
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
