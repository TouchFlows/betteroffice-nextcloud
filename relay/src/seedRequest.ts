import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RelayServerConfig } from './config.js';
import { buildSeed } from './seedBuilder.js';

const SEED_PATH = /^\/seed\/([^/]+)$/;
const SIGNATURE_HEADER = 'x-betteroffice-seed-signature';

/** The app caps files at 50 MiB; a seed is built from one file, so the body is never larger. */
export const MAX_SEED_SOURCE_BYTES = 50 * 1024 * 1024;

/**
 * The signature the app computes over the room id and the file's SHA-256, so a
 * request is only accepted for the room it names and the exact bytes signed.
 */
export function seedSignature(sharedSecret: string, roomId: string, source: Uint8Array): string {
	const digest = createHash('sha256').update(source).digest('hex');
	return createHmac('sha256', sharedSecret).update(`${roomId}\n${digest}`).digest('hex');
}

function signatureMatches(expected: string, presented: string | undefined): boolean {
	if (presented === undefined) return false;
	const left = Buffer.from(expected, 'utf8');
	const right = Buffer.from(presented, 'utf8');
	return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * `POST /seed/:roomId`: the app sends a file's bytes and gets back the room's
 * initial collaborative state. The relay builds it, so a browser cannot supply
 * a seed that the file does not match. Authorised by the shared-secret signature.
 */
export function handleSeedRequest(config: RelayServerConfig, request: IncomingMessage, response: ServerResponse): boolean {
	const url = new URL(request.url ?? '', 'http://relay.invalid');
	const match = url.pathname.match(SEED_PATH);
	if (!match) return false;

	let roomId: string;
	try {
		roomId = decodeURIComponent(match[1]);
	} catch {
		response.writeHead(400);
		response.end();
		return true;
	}
	if (request.method !== 'POST') {
		response.writeHead(405, { allow: 'POST' });
		response.end();
		return true;
	}
	void respond(config, request, response, roomId);
	return true;
}

async function respond(config: RelayServerConfig, request: IncomingMessage, response: ServerResponse, roomId: string): Promise<void> {
	const send = (status: number, body?: Uint8Array | Record<string, unknown>): void => {
		if (body instanceof Uint8Array) {
			response.writeHead(status, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
			response.end(body);
			return;
		}
		response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
		response.end(body === undefined ? undefined : JSON.stringify(body));
	};

	const chunks: Buffer[] = [];
	let received = 0;
	for await (const chunk of request) {
		received += (chunk as Buffer).length;
		if (received > MAX_SEED_SOURCE_BYTES) {
			send(413, { reason: 'file-too-large' });
			request.resume();
			return;
		}
		chunks.push(chunk as Buffer);
	}
	const source = new Uint8Array(Buffer.concat(chunks));

	const presented = request.headers[SIGNATURE_HEADER];
	if (!signatureMatches(seedSignature(config.sharedSecret, roomId, source), typeof presented === 'string' ? presented : undefined)) {
		console.warn(`[relay] seed request for room ${roomId} rejected (signature)`);
		send(401, { reason: 'bad-signature' });
		return;
	}

	try {
		send(200, await buildSeed(source, roomId));
	} catch (error) {
		console.error(`[relay] seed request for room ${roomId} failed`, error);
		send(422, { reason: 'unreadable-file' });
	}
}
