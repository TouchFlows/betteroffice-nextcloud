import { requestCollaborationSession } from './session';

/**
 * Asks the relay to write its live room now (`POST /room/:id/save`). The relay
 * answers with the outcome of its own save, so the editor never sends its own
 * bytes with an ETag the relay may already have moved past.
 */
export async function requestRelaySave(relayUrl: string, roomId: string, token: string): Promise<string> {
	const base = relayUrl
		.trim()
		.replace(/\/+$/, '')
		.replace(/^ws(s?):\/\//i, (_match, secure: string) => (secure ? 'https://' : 'http://'));
	if (!/^https?:\/\//i.test(base)) {
		throw new Error(`Unsupported collaboration relay URL: ${relayUrl}`);
	}
	const response = await fetch(`${base}/room/${encodeURIComponent(roomId)}/save?token=${encodeURIComponent(token)}`, {
		method: 'POST',
		credentials: 'omit',
		headers: { Accept: 'application/json' },
	});
	if (response.status === 401 || response.status === 403) {
		throw new Error(`The relay refused the save (${response.status})`);
	}
	const body = (await response.json().catch(() => null)) as { outcome?: unknown } | null;
	if (typeof body?.outcome !== 'string') {
		throw new Error(`The relay answered the save with ${response.status}`);
	}
	return body.outcome;
}

/**
 * Save while collaborating: the relay writes its room, and this maps its outcome to the
 * editor's save status. A stale ETag is a conflict, anything else that did not save is an error.
 */
export async function saveThroughRelay(relayUrl: string, fileId: number): Promise<'saved' | 'conflict' | 'error'> {
	try {
		const fresh = await requestCollaborationSession(fileId);
		const outcome = await requestRelaySave(relayUrl, fresh.roomId, fresh.token);
		return outcome === 'saved' ? 'saved' : outcome === 'stale-etag' ? 'conflict' : 'error';
	} catch {
		return 'error';
	}
}
