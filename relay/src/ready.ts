import type { RequestHandler } from './app.js';

/** A database that does not answer within this long counts as not ready. */
const READY_TIMEOUT_MS = 2000;

/** Only the one call `/ready` makes, so tests can stand in a fake without a real pool. */
export type Database = { query: (sql: string) => Promise<unknown> };

/**
 * `/ready` reports whether the relay can reach its database, for external
 * monitoring. `/health` deliberately does not check it: a liveness probe that
 * fails on a database blip would pull a relay that is still serving.
 */
export function handleReadyRequest(database: Database, timeoutMs = READY_TIMEOUT_MS): RequestHandler {
	return (request, response) => {
		if (request.url !== '/ready') return false;
		void databaseAnswers(database, timeoutMs).then((ready) => {
			response.writeHead(ready ? 200 : 503, { 'content-type': 'text/plain' });
			response.end(ready ? 'ready' : 'not ready');
		});
		return true;
	};
}

async function databaseAnswers(database: Database, timeoutMs: number): Promise<boolean> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timedOut = new Promise<false>((resolve) => {
		timer = setTimeout(() => resolve(false), timeoutMs);
	});
	const answered = database.query('SELECT 1').then(
		() => true,
		() => false,
	);
	try {
		return await Promise.race([answered, timedOut]);
	} finally {
		clearTimeout(timer);
	}
}
