import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
import type { RelayServerConfig } from '../src/config.js';
import { handleSaveRequest } from '../src/saveRequest.js';
import type { CollaborationTokenClaims } from '../src/token.js';

const ALLOWED_ORIGIN = 'https://cloud.example.test';
const SHARED_SECRET = 'save-request-test-secret';
const config = { allowedOrigin: ALLOWED_ORIGIN, sharedSecret: SHARED_SECRET } as RelayServerConfig;

function base64Url(buffer: Buffer): string {
	return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function token(roomId: string, role: 'read' | 'write'): string {
	const claims: CollaborationTokenClaims = {
		iid: 'instance-1',
		sub: 'alice',
		name: 'Alice Anderson',
		avatar: null,
		fid: 1,
		format: 'docx',
		roomId,
		role,
		exp: Math.floor(Date.now() / 1000) + 300,
		jti: randomUUID(),
	} as CollaborationTokenClaims;
	const header = base64Url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
	const payload = base64Url(Buffer.from(JSON.stringify(claims)));
	const signature = base64Url(createHmac('sha256', SHARED_SECRET).update(`${header}.${payload}`).digest());
	return `${header}.${payload}.${signature}`;
}

const LIVE_ROOM = 'room-live';
let saves = 0;
const registry = {
	peek: async (roomId: string) =>
		roomId === LIVE_ROOM ? { saver: async () => (saves += 1, 'saved' as const) } : null,
};

let server: Server;
let port: number;

before(async () => {
	server = createServer((request, response) => {
		if (!handleSaveRequest(registry, config, request, response)) {
			response.writeHead(404);
			response.end();
		}
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	port = (server.address() as { port: number }).port;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

function post(path: string, method = 'POST'): Promise<{ status: number; body: string }> {
	return new Promise((resolve, reject) => {
		const request = httpRequest(
			{ host: '127.0.0.1', port, method, path, headers: { origin: ALLOWED_ORIGIN } },
			(response) => {
				let body = '';
				response.on('data', (chunk) => (body += chunk));
				response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
			},
		);
		request.on('error', reject);
		request.end();
	});
}

test('a writer token saves the live room and reports the outcome', async () => {
	saves = 0;
	const response = await post(`/room/${LIVE_ROOM}/save?token=${token(LIVE_ROOM, 'write')}`);
	assert.equal(response.status, 200);
	assert.deepEqual(JSON.parse(response.body), { outcome: 'saved' });
	assert.equal(saves, 1);
});

test('a read-only token is refused and the room is not saved', async () => {
	saves = 0;
	const response = await post(`/room/${LIVE_ROOM}/save?token=${token(LIVE_ROOM, 'read')}`);
	assert.equal(response.status, 403);
	assert.equal(saves, 0);
});

test('a token for another room is refused', async () => {
	saves = 0;
	const response = await post(`/room/${LIVE_ROOM}/save?token=${token('room-other', 'write')}`);
	assert.equal(response.status, 403);
	assert.equal(saves, 0);
});

test('a request with no token is refused', async () => {
	const response = await post(`/room/${LIVE_ROOM}/save`);
	assert.equal(response.status, 401);
});

test('a room nobody is connected to answers not-live instead of saving', async () => {
	const response = await post(`/room/room-gone/save?token=${token('room-gone', 'write')}`);
	assert.equal(response.status, 409);
	assert.deepEqual(JSON.parse(response.body), { outcome: 'not-live' });
});

test('only POST saves; other methods are refused', async () => {
	const response = await post(`/room/${LIVE_ROOM}/save?token=${token(LIVE_ROOM, 'write')}`, 'GET');
	assert.equal(response.status, 405);
});

test('a malformed room id is refused without ending the process', async () => {
	const response = await post(`/room/%E0%A4%A/save?token=${token(LIVE_ROOM, 'write')}`);
	assert.equal(response.status, 400);
	const after = await post(`/room/${LIVE_ROOM}/save?token=${token(LIVE_ROOM, 'write')}`);
	assert.equal(after.status, 200);
});

