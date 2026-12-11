import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer, type Server } from 'node:http';
import { createHmac, randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import mariadb, { type Pool } from 'mariadb';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync.js';
import { loadConfig, type RelayServerConfig } from '../src/config.js';
import { attachCollaborationServer } from '../src/wsServer.js';
import { Room } from '../src/room.js';
import { RoomStore } from '../src/store.js';
import type { CollaborationTokenClaims } from '../src/token.js';

const ALLOWED_ORIGIN = 'https://cloud.example.test';
const SHARED_SECRET = 'wsserver-test-secret';

const pool = mariadb.createPool(loadConfig().database);
const config: RelayServerConfig = { ...loadConfig(), sharedSecret: SHARED_SECRET, allowedOrigin: ALLOWED_ORIGIN };

function base64Url(buffer: Buffer): string {
	return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function token(claims: Partial<CollaborationTokenClaims> & Pick<CollaborationTokenClaims, 'roomId' | 'role'>): string {
	const full: CollaborationTokenClaims = {
		iid: 'instance-1',
		sub: 'alice',
		fid: 1,
		format: 'docx',
		exp: Math.floor(Date.now() / 1000) + 300,
		jti: randomUUID(),
		...claims,
	};
	const header = base64Url(Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
	const payload = base64Url(Buffer.from(JSON.stringify(full)));
	const signature = base64Url(createHmac('sha256', SHARED_SECRET).update(`${header}.${payload}`).digest());
	return `${header}.${payload}.${signature}`;
}

async function withServer(run: (port: number) => Promise<void>, overrides: Partial<RelayServerConfig> = {}): Promise<void> {
	const server: Server = createServer();
	attachCollaborationServer(server, { ...config, ...overrides }, pool);
	await new Promise<void>((resolve) => server.listen(0, resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('expected a TCP address');
	try {
		await run(address.port);
	} finally {
		// A test that fails mid-way can leave a socket open, and `close()` waits
		// for every connection to end -- so drop them first instead of hanging.
		server.closeAllConnections?.();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

function waitForClose(socket: WebSocket): Promise<{ code: number }> {
	return new Promise((resolve) => socket.on('close', (code) => resolve({ code })));
}

function waitForOpen(socket: WebSocket): Promise<void> {
	return new Promise((resolve, reject) => {
		socket.on('open', () => resolve());
		socket.on('close', (code, reason) => reject(new Error(`closed before opening: ${code} ${reason}`)));
		// A destroyed pre-handshake socket (origin/token rejection) surfaces
		// as an 'error', not a 'close' -- and an EventEmitter throws if an
		// 'error' event has no listener at all, so this must handle it even
		// though these tests only care that the connection never opened.
		socket.on('error', (error) => reject(error));
	});
}

test('a connection from an unexpected Origin is destroyed without a WebSocket handshake', async () => {
	await withServer(async (port) => {
		const roomId = `room-${randomUUID()}`;
		const socket = new WebSocket(`ws://127.0.0.1:${port}/room/${roomId}?token=irrelevant`, {
			origin: 'https://evil.example',
		});
		await assert.rejects(waitForOpen(socket));
		socket.terminate();
	});
});

test('a connection with no token is rejected', async () => {
	await withServer(async (port) => {
		const roomId = `room-${randomUUID()}`;
		const socket = new WebSocket(`ws://127.0.0.1:${port}/room/${roomId}`, {
			origin: ALLOWED_ORIGIN,
		});
		await assert.rejects(waitForOpen(socket));
		socket.terminate();
	});
});

test('a connection with a token for a different room is rejected', async () => {
	await withServer(async (port) => {
		const roomId = `room-${randomUUID()}`;
		const mismatchedToken = token({ roomId: `other-${randomUUID()}`, role: 'write' });
		const socket = new WebSocket(`ws://127.0.0.1:${port}/room/${roomId}?token=${mismatchedToken}`, {
			origin: ALLOWED_ORIGIN,
		});
		await assert.rejects(waitForOpen(socket));
		socket.terminate();
	});
});

test('a connection with a validly signed token for the right room is accepted', async () => {
	await withServer(async (port) => {
		const roomId = `room-${randomUUID()}`;
		const validToken = token({ roomId, role: 'write' });
		const socket = new WebSocket(`ws://127.0.0.1:${port}/room/${roomId}?token=${validToken}`, {
			origin: ALLOWED_ORIGIN,
		});
		await waitForOpen(socket);
		socket.close();
		await waitForClose(socket);
		socket.terminate();
	});
});

test('a read-only token may connect but has its sync (edit) frames rejected', async () => {
	await withServer(async (port) => {
		const roomId = `room-${randomUUID()}`;
		const readToken = token({ roomId, role: 'read' });
		const socket = new WebSocket(`ws://127.0.0.1:${port}/room/${roomId}?token=${readToken}`, {
			origin: ALLOWED_ORIGIN,
		});
		await waitForOpen(socket);

		const closed = waitForClose(socket);
		// Message type 0 (sync), subtype 2 (Update) is an edit attempt; both
		// leading bytes are single-byte varints.
		socket.send(new Uint8Array([0, 2, 1, 2]));
		const { code } = await closed;
		assert.equal(code, 1008);
		socket.terminate();
	});
});

test('a read-only token may complete the sync handshake so it can receive the document', async () => {
	await withServer(async (port) => {
		const roomId = `room-${randomUUID()}`;
		const readToken = token({ roomId, role: 'read' });
		const socket = new WebSocket(`ws://127.0.0.1:${port}/room/${roomId}?token=${readToken}`, {
			origin: ALLOWED_ORIGIN,
		});
		await waitForOpen(socket);

		// Message type 0 (sync), subtype 0 (SyncStep1), then a length-1
		// state vector holding a single varint 0 ("no clients") -- exactly
		// what a read-only client sends on open. Gating every
		// message-type-0 frame would close this connection before it could
		// ever receive the document, so this must stay open.
		socket.send(new Uint8Array([0, 0, 1, 0]));
		await new Promise((resolve) => setTimeout(resolve, 200));
		assert.equal(socket.readyState, WebSocket.OPEN);

		socket.close();
		await waitForClose(socket);
		socket.terminate();
	});
});

/** The frame a client answers the room's SyncStep1 with: its whole state. */
function syncStep2Frame(doc: Y.Doc): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, 0);
	syncProtocol.writeSyncStep2(encoder, doc);
	return encoding.toUint8Array(encoder);
}

/** The frame a client submits an edit with: message type 0, subtype 2 (Update). */
function updateFrame(doc: Y.Doc): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, 0);
	syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc));
	return encoding.toUint8Array(encoder);
}

/** Every byte the room would rebuild itself from on the next join, as one buffer. */
async function durableBytes(pool: Pool, roomId: string): Promise<Buffer> {
	const frames = await new RoomStore(pool, roomId).readUpdates();
	return Buffer.concat(frames.map((frame) => Buffer.from(frame)));
}

function docWithText(text: string): Y.Doc {
	const doc = new Y.Doc();
	doc.getText('body').insert(0, text);
	return doc;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Connects and records every frame from the moment the socket exists, so the
 * room's own join frames cannot arrive before the recording starts.
 */
async function openRoomSocket(
	port: number,
	roomId: string,
	role: 'read' | 'write',
): Promise<{ socket: WebSocket; received: Buffer[] }> {
	const socket = new WebSocket(`ws://127.0.0.1:${port}/room/${roomId}?token=${token({ roomId, role })}`, {
		origin: ALLOWED_ORIGIN,
	});
	const received: Buffer[] = [];
	socket.on('message', (data: Buffer) => received.push(Buffer.from(data)));
	await waitForOpen(socket);
	return { socket, received };
}

test("a read-only token's SyncStep2 answer is dropped instead of merged into the room", async () => {
	const marker = 'READONLY-MARKER';
	const opened: WebSocket[] = [];
	try {
		await withServer(async (port) => {
			// Control: from a write peer the very same frame does reach the room,
			// so the assertion below fails if the frame is not actually dropped.
			const controlRoom = `room-${randomUUID()}`;
			const writer = await openRoomSocket(port, controlRoom, 'write');
			opened.push(writer.socket);
			writer.socket.send(syncStep2Frame(docWithText(marker)));
			await sleep(100);
			const observer = await openRoomSocket(port, controlRoom, 'write');
			opened.push(observer.socket);
			await sleep(400);
			assert.ok(
				Buffer.concat(observer.received).includes(marker),
				"a write peer's SyncStep2 must reach the room (control)",
			);

			// A read peer answers the room's own SyncStep1 the moment it joins, so
			// that answer must be dropped rather than close the connection -- but
			// it must not reach the room either, or a participant whose edit was
			// just rejected could push it in by reconnecting.
			const roomId = `room-${randomUUID()}`;
			const reader = await openRoomSocket(port, roomId, 'read');
			opened.push(reader.socket);
			reader.socket.send(syncStep2Frame(docWithText(marker)));
			await sleep(200);
			assert.equal(reader.socket.readyState, WebSocket.OPEN);
			const peer = await openRoomSocket(port, roomId, 'write');
			opened.push(peer.socket);
			await sleep(400);
			assert.ok(!Buffer.concat(peer.received).includes(marker));

			// Closed before the server does, so its `close()` has nothing to wait
			// for even when an assertion above throws.
			for (const socket of opened) socket.terminate();
		});
	} finally {
		for (const socket of opened) socket.terminate();
	}
});

test("a read-only token's save is refused and never becomes durable room state", async () => {
	const marker = 'READONLY-SAVE-MARKER';
	const opened: WebSocket[] = [];
	await withServer(async (port) => {
		try {
			// Control: the same frame from a write peer is rejected by nothing,
			// so the assertions below cannot pass merely because the durable
			// read is broken or because no frame reaches the room at all.
			const controlRoom = `room-${randomUUID()}`;
			const writer = await openRoomSocket(port, controlRoom, 'write');
			opened.push(writer.socket);
			writer.socket.send(updateFrame(docWithText(marker)));
			await sleep(400);
			assert.ok(
				(await durableBytes(pool, controlRoom)).includes(marker),
				"a write peer's save must reach durable storage (control)",
			);

			// A read peer's Update is an outright violation: the relay closes the
			// connection before the room merges it. Asserting the close alone
			// would still pass if the relay closed the socket *and* applied the
			// edit -- and an edit left in MariaDB is replayed into the room on
			// every later join, so it would outlive the refusal itself.
			const roomId = `room-${randomUUID()}`;
			const reader = await openRoomSocket(port, roomId, 'read');
			opened.push(reader.socket);
			const closed = waitForClose(reader.socket);
			reader.socket.send(updateFrame(docWithText(marker)));
			const { code } = await closed;
			assert.equal(code, 1008);
			await sleep(400);

			const store = new RoomStore(pool, roomId);
			assert.ok(
				!(await durableBytes(pool, roomId)).includes(marker),
				"a read-only token's save must not be persisted",
			);

			// And a room rebuilt from that storage carries none of it, which is
			// what a client joining after the refusal would actually receive.
			const rehydrated = await Room.create(roomId, store);
			try {
				assert.equal(rehydrated.doc.getText('body').toString(), '');
			} finally {
				rehydrated.destroy();
			}
		} finally {
			// `withServer` waits for `server.close()`, which waits for every
			// connection -- so a failing assertion must still drop its sockets
			// here, or a clean failure would hang instead of reporting.
			for (const socket of opened) socket.terminate();
		}
	});
});

test('a text frame is rejected -- binary only', async () => {
	await withServer(async (port) => {
		const roomId = `room-${randomUUID()}`;
		const validToken = token({ roomId, role: 'write' });
		const socket = new WebSocket(`ws://127.0.0.1:${port}/room/${roomId}?token=${validToken}`, {
			origin: ALLOWED_ORIGIN,
		});
		await waitForOpen(socket);
		const closed = waitForClose(socket);
		socket.send('not binary');
		const { code } = await closed;
		assert.equal(code, 1003);
		socket.terminate();
	});
});

test.after(async () => {
	await pool.end();
});

function connectAs(port: number, roomId: string, sub: string): WebSocket {
	return new WebSocket(`ws://127.0.0.1:${port}/room/${roomId}?token=${token({ roomId, role: 'write', sub })}`, {
		origin: ALLOWED_ORIGIN,
	});
}

test('a user over the connection limit is refused with 429, and another user is still admitted', async () => {
	await withServer(
		async (port) => {
			const roomId = `room-${randomUUID()}`;
			const first = connectAs(port, roomId, 'alice');
			await waitForOpen(first);
			const second = connectAs(port, roomId, 'alice');
			await assert.rejects(waitForOpen(second), /429/);
			const other = connectAs(port, roomId, 'bob');
			await waitForOpen(other);
			first.terminate();
			other.terminate();
			second.terminate();
		},
		{ maxConnectionsPerUser: 1 },
	);
});

test('a room at its participant limit closes the next participant with 1013', async () => {
	await withServer(
		async (port) => {
			const roomId = `room-${randomUUID()}`;
			const alice = connectAs(port, roomId, 'alice');
			await waitForOpen(alice);
			// The room sends its sync state once the participant has joined, so
			// this makes sure alice is counted before bob connects.
			await new Promise((resolve) => alice.once('message', resolve));
			const bob = connectAs(port, roomId, 'bob');
			const bobClosed = waitForClose(bob);
			await waitForOpen(bob).catch(() => undefined);
			assert.equal((await bobClosed).code, 1013);
			alice.terminate();
			bob.terminate();
		},
		{ maxParticipantsPerRoom: 1 },
	);
});

test('a socket that sends past its frame burst is closed with 1008', async () => {
	await withServer(
		async (port) => {
			const roomId = `room-${randomUUID()}`;
			const socket = connectAs(port, roomId, 'alice');
			const closed = waitForClose(socket);
			await waitForOpen(socket);
			// The room sends its state once the socket has joined, so the burst arrives
			// after the frames are being processed, not while the room is still resolving.
			await new Promise((resolve) => socket.once('message', resolve));
			const encoder = encoding.createEncoder();
			encoding.writeVarUint(encoder, 0);
			syncProtocol.writeSyncStep1(encoder, new Y.Doc());
			const frame = Buffer.from(encoding.toUint8Array(encoder));
			for (let i = 0; i < 5; i++) socket.send(frame);
			assert.equal((await closed).code, 1008);
			socket.terminate();
		},
		{ frameBurst: 3, framesPerSecond: 1 },
	);
});

test('a room id that is not valid percent-encoding is dropped without ending the process', async () => {
	await withServer(async (port) => {
		// Two in a row: the first must not end the process for the second to be answered.
		for (let attempt = 0; attempt < 2; attempt += 1) {
			const refused = new WebSocket(`ws://127.0.0.1:${port}/room/%E0%A4%A?token=irrelevant`, { origin: config.allowedOrigin });
			await assert.rejects(waitForOpen(refused));
			refused.terminate();
		}
	});
});
