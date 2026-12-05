import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import mariadb from 'mariadb';
import { loadConfig } from '../src/config.js';
import { RoomStore } from '../src/store.js';
import { SaveLeaseStore } from '../src/saveLease.js';

/**
 * Exercises `SaveLeaseStore` against a real MariaDB instance, for the same
 * reason as store.test.ts: the conditional UPDATEs are the whole guarantee,
 * and an in-memory double would not catch a mistake in them. Expiry is real
 * time, so the tests wait out a one-second lease.
 */
const pool = mariadb.createPool(loadConfig().database);
after(() => pool.end());

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function newLease(): Promise<SaveLeaseStore> {
	const roomId = `test-${randomUUID()}`;
	await new RoomStore(pool, roomId).ensureRoom();
	return new SaveLeaseStore(pool, roomId);
}

test('a free room grants a lease with fence 1, and a second holder is refused while it is held', async () => {
	const lease = await newLease();
	assert.equal(await lease.acquire('alice', 60), 1);
	assert.equal(await lease.acquire('bob', 60), null);
});

test('two holders racing for a free lease: exactly one is granted it', async () => {
	const lease = await newLease();
	const grants = await Promise.all([lease.acquire('alice', 60), lease.acquire('bob', 60)]);
	assert.equal(grants.filter((fence) => fence !== null).length, 1);
});

test('an expired lease can be taken, and the new fence is higher', async () => {
	const lease = await newLease();
	assert.equal(await lease.acquire('alice', 1), 1);
	await sleep(1_100);
	assert.equal(await lease.acquire('bob', 60), 2);
});

test('after a handover the previous leader can neither renew nor record a save', async () => {
	const lease = await newLease();
	assert.equal(await lease.acquire('alice', 1), 1);
	await sleep(1_100);
	assert.equal(await lease.acquire('bob', 60), 2);

	assert.equal(await lease.renew('alice', 1, 60), false);
	assert.equal(await lease.isCurrent('alice', 1), false);
	assert.equal(await lease.recordSave(1), false);
	assert.equal(await lease.isCurrent('bob', 2), true);
});

test('the current holder can renew its lease, which then outlives its first term', async () => {
	const lease = await newLease();
	const fence = await lease.acquire('alice', 1);
	assert.equal(await lease.renew('alice', fence!, 60), true);
	await sleep(1_100);
	assert.equal(await lease.isCurrent('alice', fence!), true);
});

test('an expired lease cannot be renewed by its old holder', async () => {
	const lease = await newLease();
	const fence = await lease.acquire('alice', 1);
	await sleep(1_100);
	assert.equal(await lease.renew('alice', fence!, 60), false);
	assert.equal(await lease.isCurrent('alice', fence!), false);
});

test('release by a non-holder changes nothing; release by the holder frees the lease at once', async () => {
	const lease = await newLease();
	const fence = await lease.acquire('alice', 60);
	assert.equal(await lease.release('bob', fence!), false);
	assert.equal(await lease.isCurrent('alice', fence!), true);

	assert.equal(await lease.release('alice', fence!), true);
	assert.equal(await lease.acquire('bob', 60), 2);
});

test('a recorded save is never moved back by an older one', async () => {
	const lease = await newLease();
	assert.equal(await lease.acquire('alice', 1), 1);
	assert.equal(await lease.recordSave(1), true);
	assert.equal(await lease.savedFence(), 1);

	await sleep(1_100);
	assert.equal(await lease.acquire('bob', 60), 2);
	assert.equal(await lease.recordSave(2), true);
	assert.equal(await lease.recordSave(1), false);
	assert.equal(await lease.savedFence(), 2);
});
