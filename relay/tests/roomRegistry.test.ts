import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import mariadb from 'mariadb';
import { loadConfig } from '../src/config.js';
import { RoomRegistry } from '../src/roomRegistry.js';

const pool = mariadb.createPool(loadConfig().database);
after(() => pool.end());

test('the creation hook runs once per room, and its disposer runs when the room is evicted', async () => {
	const roomId = `test-${randomUUID()}`;
	const hooked: string[] = [];
	const disposed: string[] = [];
	const registry = new RoomRegistry(pool, (room) => {
		hooked.push(room.id);
		return () => {
			disposed.push(room.id);
		};
	});

	const room = await registry.get(roomId);
	await registry.get(roomId);
	assert.deepEqual(hooked, [roomId]);
	assert.deepEqual(disposed, []);

	await registry.evict(roomId);
	assert.deepEqual(disposed, [roomId]);
});

test('a join after eviction waits for the evicted room\'s disposer to finish', async () => {
	const roomId = `test-${randomUUID()}`;
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	let finished = false;
	const registry = new RoomRegistry(pool, () => async () => {
		await gate;
		finished = true;
	});

	await registry.get(roomId);
	void registry.evict(roomId);
	let rejoined = false;
	const rejoin = registry.get(roomId).then(() => {
		rejoined = true;
	});
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(rejoined, false, 'the rejoin must not rehydrate while the final save is still running');
	release();
	await rejoin;
	assert.equal(finished, true);
	await registry.evict(roomId);
});
