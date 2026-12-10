import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RelayServerConfig } from './config.js';
import type { Room } from './room.js';
import { verifyCollaborationToken, TokenVerificationError } from './token.js';

const SAVE_PATH = /^\/room\/([^/]+)\/save$/;

/** What the save endpoint reads from the registry: a live room's saver, or none for a room nobody holds. */
export interface SaveRegistry {
	peek(roomId: string): Promise<Pick<Room, 'saver'> | null>;
}

/**
 * `POST /room/:roomId/save`: an editor's Save, written through the room's
 * writer like autosave is. The relay stays the only writer, so a manual save
 * cannot race it with a stale ETag. Authorised by a writer's collaboration
 * token; a read-only token is refused.
 */
export function handleSaveRequest(
	registry: SaveRegistry,
	config: RelayServerConfig,
	request: IncomingMessage,
	response: ServerResponse,
): boolean {
	const url = new URL(request.url ?? '', 'http://relay.invalid');
	const match = url.pathname.match(SAVE_PATH);
	if (!match) return false;

	let roomId: string;
	try {
		roomId = decodeURIComponent(match[1]);
	} catch {
		// A malformed escape throws here, before auth; unhandled it would end the process.
		response.writeHead(400);
		response.end();
		return true;
	}
	if (request.method !== 'POST') {
		response.writeHead(405, { allow: 'POST' });
		response.end();
		return true;
	}
	void respond(registry, config, request, response, roomId, url.searchParams.get('token'));
	return true;
}

async function respond(
	registry: SaveRegistry,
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

	const send = (status: number, body?: Record<string, unknown>): void => {
		response.writeHead(status, {
			'content-type': 'application/json',
			'cache-control': 'no-store',
			'access-control-allow-origin': config.allowedOrigin,
		});
		response.end(body === undefined ? undefined : JSON.stringify(body));
	};

	if (!token) {
		send(401);
		return;
	}
	try {
		const claims = verifyCollaborationToken(token, config.sharedSecret);
		if (claims.roomId !== roomId || claims.role !== 'write') {
			send(403);
			return;
		}
	} catch (error) {
		const reason = error instanceof TokenVerificationError ? error.reason : 'malformed';
		console.warn(`[relay] room ${roomId}: save request rejected (token ${reason})`);
		send(401);
		return;
	}

	const room = await registry.peek(roomId);
	if (!room) {
		send(409, { outcome: 'not-live' });
		return;
	}
	if (!room.saver) {
		send(503, { outcome: 'unavailable' });
		return;
	}
	try {
		send(200, { outcome: await room.saver() });
	} catch (error) {
		console.error(`[relay] room ${roomId}: save request failed`, error);
		send(500, { outcome: 'error' });
	}
}
