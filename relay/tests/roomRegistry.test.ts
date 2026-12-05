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
		return () => disposed.push(room.id);
	});

	const room = await registry.get(roomId);
	await registry.get(roomId);
	assert.deepEqual(hooked, [roomId]);
	assert.deepEqual(disposed, []);

	registry.evict(roomId);
	assert.deepEqual(disposed, [roomId]);
	// The awareness timer keeps the event loop alive until the room is destroyed.
	room.destroy();
});
