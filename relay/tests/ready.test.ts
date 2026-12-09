import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHealthServer } from '../src/app.js';
import { handleReadyRequest, type Database } from '../src/ready.js';

async function withServer(database: Database, timeoutMs: number, run: (port: number) => Promise<void>): Promise<void> {
	const server = createHealthServer(handleReadyRequest(database, timeoutMs));
	await new Promise<void>((resolve) => server.listen(0, resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('expected a TCP address');
	try {
		await run(address.port);
	} finally {
		server.close();
	}
}

const answering: Database = { query: async () => [] };
const failing: Database = { query: async () => Promise.reject(new Error('connect ECONNREFUSED')) };
const stalled: Database = { query: () => new Promise(() => {}) };

test('GET /ready responds 200 when the database answers', async () => {
	await withServer(answering, 1000, async (port) => {
		const response = await fetch(`http://127.0.0.1:${port}/ready`);
		assert.equal(response.status, 200);
		assert.equal(await response.text(), 'ready');
	});
});

test('GET /ready responds 503 when the database query fails', async () => {
	await withServer(failing, 1000, async (port) => {
		const response = await fetch(`http://127.0.0.1:${port}/ready`);
		assert.equal(response.status, 503);
	});
});

test('GET /ready responds 503 when the database does not answer in time', async () => {
	await withServer(stalled, 50, async (port) => {
		const response = await fetch(`http://127.0.0.1:${port}/ready`);
		assert.equal(response.status, 503);
	});
});

test('GET /health stays 200 while the database is down, so liveness is not coupled to it', async () => {
	await withServer(failing, 1000, async (port) => {
		const response = await fetch(`http://127.0.0.1:${port}/health`);
		assert.equal(response.status, 200);
		assert.equal(await response.text(), 'ok');
	});
});
