import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { after, before, test } from 'node:test';
import { signCompact } from '../src/compactToken.js';
import { verifySaveLease } from '../src/leaseToken.js';
import { DocumentGatewayError, HttpDocumentGateway } from '../src/saveGateway.js';
import { LeaseRefusedError, StaleEtagError } from '../src/saveRun.js';

/**
 * The relay's HTTP client against a stand-in for the app's endpoints. The stand-in
 * checks both signed tokens with the shared secret, as the app does, so a request
 * the gateway sends is one the app would accept.
 */
const SECRET = 'shared-secret';
const TARGET = { roomId: 'room-1', fileId: 1, actingUser: 'alice' };

interface Reply {
	status: number;
	body?: unknown;
	etag?: string;
}

let server: Server;
let baseUrl: string;
let reply: (req: IncomingMessage, body: Buffer) => Reply;
let seen: Array<{ method: string; url: string; headers: IncomingMessage['headers']; body: Buffer }> = [];

before(async () => {
	server = createServer((req, res: ServerResponse) => {
		const chunks: Buffer[] = [];
		req.on('data', (chunk: Buffer) => chunks.push(chunk));
		req.on('end', () => {
			const body = Buffer.concat(chunks);
			seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
			const response = reply(req, body);
			res.statusCode = response.status;
			if (response.etag !== undefined) res.setHeader('ETag', response.etag);
			res.setHeader('Content-Type', 'application/json');
			res.end(response.body === undefined ? '' : JSON.stringify(response.body));
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
	const address = server.address();
	if (address === null || typeof address === 'string') throw new Error('no port');
	baseUrl = `http://127.0.0.1:${address.port}/index.php/apps/touchflows_betteroffice`;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));

function gateway(): HttpDocumentGateway {
	return new HttpDocumentGateway({ baseUrl, secret: SECRET, ttlSeconds: 60 });
}

/** Verifies a relay request token the way RelayTokenService.php does, returning its claims. */
function requestClaims(authorization: string | undefined): Record<string, unknown> {
	if (authorization === undefined || !authorization.startsWith('Bearer ')) {
		throw new Error('the request carries no bearer token');
	}
	const [header, payload, signature] = authorization.slice('Bearer '.length).split('.');
	const expected = createHmac('sha256', SECRET).update(`${header}.${payload}`).digest('base64url');
	assert.equal(signature, expected, 'the request token is signed with the shared secret');
	return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

test('readOriginal sends a source-purpose request for the acting user and returns the file and its ETag', async () => {
	seen = [];
	reply = () => ({ status: 200, etag: '"etag-1"' });
	const original = await gateway().readOriginal(TARGET);
	assert.equal(original.etag, '"etag-1"');
	assert.equal(seen[0].method, 'GET');
	assert.equal(seen[0].url, '/index.php/apps/touchflows_betteroffice/relay/document/1');
	const claims = requestClaims(seen[0].headers.authorization);
	assert.deepEqual(claims, { purpose: 'source', sub: 'alice', fid: 1, roomId: 'room-1', exp: claims.exp });
});

test('writeDocument presents the lease and the ETag it read, and returns the new ETag', async () => {
	seen = [];
	reply = () => ({ status: 200, body: { etag: 'etag-2' } });
	const bytes = new Uint8Array([80, 75, 3, 4]);
	const lease = { roomId: 'room-1', holder: 'relay-worker', fence: 2, exp: Math.floor(Date.now() / 1000) + 60 };
	const token = signCompact(lease, SECRET);

	const result = await gateway().writeDocument({ ...TARGET, bytes, expectedEtag: '"etag-1"', leaseToken: token });

	assert.deepEqual(result, { etag: 'etag-2' });
	assert.equal(seen[0].method, 'PUT');
	assert.equal(seen[0].headers['if-match'], '"etag-1"');
	assert.deepEqual(seen[0].body, Buffer.from(bytes));
	assert.equal(requestClaims(seen[0].headers.authorization).purpose, 'save');
	assert.equal(verifySaveLease(seen[0].headers['x-betteroffice-lease'] as string, SECRET, 0).fence, 2);
});

test('a 409 from the app is a stale ETag, not a lease problem', async () => {
	reply = () => ({ status: 409, body: { reason: 'stale-etag' } });
	await assert.rejects(
		gateway().writeDocument({ ...TARGET, bytes: new Uint8Array(), expectedEtag: '"old"', leaseToken: 'x.y.z' }),
		StaleEtagError,
	);
});

test('a 403 from the app on a write is a refused lease', async () => {
	reply = () => ({ status: 403, body: { reason: 'stale-lease' } });
	await assert.rejects(
		gateway().writeDocument({ ...TARGET, bytes: new Uint8Array(), expectedEtag: '"e"', leaseToken: 'x.y.z' }),
		LeaseRefusedError,
	);
});

test('a refusal to read is reported with the app\'s reason, not mistaken for a stale ETag or refused lease', async () => {
	reply = () => ({ status: 403, body: { reason: 'wrong-room' } });
	await assert.rejects(gateway().readOriginal(TARGET), (error: unknown) =>
		error instanceof DocumentGatewayError && error.status === 403 && error.reason === 'wrong-room',
	);
});
