import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Pool } from 'mariadb';
import type { RelayServerConfig } from './config.js';
import { RoomStore } from './store.js';
import { verifyCollaborationToken, TokenVerificationError } from './token.js';

const BASE_PATH = /^\/room\/([^/]+)\/base$/;

/**
 * `GET /room/:roomId/base`: the file the room's state was built from. An editor
 * joining a room that has been saved opens this, not the file as it now stands,
 * because the room's state only applies to the base it came from. Any token for
 * the room may read it.
 */
export function handleBaseRequest(pool: Pool, config: RelayServerConfig, request: IncomingMessage, response: ServerResponse): boolean {
	const url = new URL(request.url ?? '', 'http://relay.invalid');
	const match = url.pathname.match(BASE_PATH);
	if (!match) return false;

	let roomId: string;
	try {
		roomId = decodeURIComponent(match[1]);
	} catch {
		response.writeHead(400);
		response.end();
		return true;
	}
	if (request.method !== 'GET') {
		response.writeHead(405, { allow: 'GET' });
		response.end();
		return true;
	}
	void respond(pool, config, request, response, roomId, url.searchParams.get('token'));
	return true;
}

async function respond(
	pool: Pool,
	config: RelayServerConfig,
	request: IncomingMessage,
	response: ServerResponse,
	roomId: string,
	token: string | null,
): Promise<void> {
	const origin = request.headers.origin;
	if (origin !== undefined && origin !== config.allowedOrigin) {
		response.writeHead(403);
		response.end();
		return;
	}

	const send = (status: number, body?: Uint8Array): void => {
		response.writeHead(status, {
			'content-type': body === undefined ? 'application/json' : 'application/octet-stream',
			'cache-control': 'no-store',
			'access-control-allow-origin': config.allowedOrigin,
		});
		response.end(body ?? JSON.stringify({ reason: status === 404 ? 'no-base' : 'refused' }));
	};

	if (!token) {
		send(401);
		return;
	}
	try {
		const claims = verifyCollaborationToken(token, config.sharedSecret);
		if (claims.roomId !== roomId) {
			send(403);
			return;
		}
	} catch (error) {
		const reason = error instanceof TokenVerificationError ? error.reason : 'malformed';
		console.warn(`[relay] room ${roomId}: base request rejected (token ${reason})`);
		send(401);
		return;
	}

	try {
		const base = await new RoomStore(pool, roomId).storedBase();
		if (base === null) {
			send(404);
			return;
		}
		send(200, base);
	} catch (error) {
		console.error(`[relay] room ${roomId}: base request failed`, error);
		response.writeHead(500);
		response.end();
	}
}
