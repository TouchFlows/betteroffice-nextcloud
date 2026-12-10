import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
import mariadb from 'mariadb';
import { loadConfig } from '../src/config.js';
import { handleBaseRequest } from '../src/baseRequest.js';
import { RoomStore } from '../src/store.js';
import type { RelayServerConfig } from '../src/config.js';
import type { CollaborationTokenClaims } from '../src/token.js';

/** The base an editor joining a saved room opens, served with a collaboration token for that room only. */
const pool = mariadb.createPool(loadConfig().database);
after(() => pool.end());

const ALLOWED_ORIGIN = 'https://cloud.example.test';
const SHARED_SECRET = 'base-request-test-secret';
const config = { allowedOrigin: ALLOWED_ORIGIN, sharedSecret: SHARED_SECRET } as RelayServerConfig;

function base64Url(buffer: Buffer): string {
	return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function token(roomId: string): string {
	const claims = {
		iid: 'instance-1', sub: 'alice', name: 'Alice Anderson', avatar: null, fid: 1, format: 'xlsx', roomId,
		role: 'read', exp: Math.floor(Date.now() / 1000) + 300, jti: randomUUID(),
	} as CollaborationTokenClaims;
	const header = base64Url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
	const payload = base64Url(Buffer.from(JSON.stringify(claims)));
	const signature = base64Url(createHmac('sha256', SHARED_SECRET).update(`${header}.${payload}`).digest());
	return `${header}.${payload}.${signature}`;
}

let server: Server;
let port: number;

before(async () => {
	server = createServer((request, response) => {
		if (!handleBaseRequest(pool, config, request, response)) {
			response.writeHead(404);
			response.end();
		}
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	port = (server.address() as { port: number }).port;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

function get(path: string, method = 'GET'): Promise<{ status: number; body: Buffer }> {
	return new Promise((resolve, reject) => {
		const request = httpRequest({ host: '127.0.0.1', port, method, path, headers: { origin: ALLOWED_ORIGIN } }, (response) => {
			const chunks: Buffer[] = [];
			response.on('data', (chunk: Buffer) => chunks.push(chunk));
			response.on('end', () => resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks) }));
		});
		request.on('error', reject);
		request.end();
	});
}

async function newRoom(): Promise<string> {
	const roomId = `test-${randomUUID()}`;
	await new RoomStore(pool, roomId).ensureRoom();
	return roomId;
}

test('a room with no saved base answers 404, so the editor opens the file as it is', async () => {
	const roomId = await newRoom();
	const response = await get(`/room/${roomId}/base?token=${token(roomId)}`);
	assert.equal(response.status, 404);
});

test('a room with a stored base serves those bytes to a joiner holding its token', async () => {
	const roomId = await newRoom();
	const base = new Uint8Array([80, 75, 3, 4, 9, 9]);
	await new RoomStore(pool, roomId).resolveBase(base);

	const response = await get(`/room/${roomId}/base?token=${token(roomId)}`);
	assert.equal(response.status, 200);
	assert.deepEqual(response.body, Buffer.from(base));
});

test('the base is refused without a token, and for another room', async () => {
	const roomId = await newRoom();
	await new RoomStore(pool, roomId).resolveBase(new Uint8Array([1]));

	assert.equal((await get(`/room/${roomId}/base`)).status, 401);
	assert.equal((await get(`/room/${roomId}/base?token=${token(await newRoom())}`)).status, 403);
});

test('only GET reads the base', async () => {
	const roomId = await newRoom();
	assert.equal((await get(`/room/${roomId}/base?token=${token(roomId)}`, 'POST')).status, 405);
});
