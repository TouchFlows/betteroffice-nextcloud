import mariadb from 'mariadb';
import { createHealthServer } from './app.js';
import { loadSaveConfig, loadServerConfig } from './config.js';
import { attachAutosave } from './autosave.js';
import { handleReadyRequest } from './ready.js';
import { handlePresenceRequest } from './presence.js';
import { handleSaveRequest } from './saveRequest.js';
import { handleBaseRequest } from './baseRequest.js';
import { handleSeedRequest } from './seedRequest.js';
import { RoomRegistry } from './roomRegistry.js';
import { attachCollaborationServer } from './wsServer.js';

/**
 * Process bootstrap. Room lifecycle, the collaboration WebSocket endpoint
 * and durable persistence (§4.C, §8, §14.2) are wired here; `poc/relay/`
 * remains the Phase 0 proof that informed this implementation.
 *
 * One `RoomRegistry` is shared by the WebSocket endpoint and the presence
 * endpoint, so presence reports the same live rooms the sockets are in.
 */
const config = loadServerConfig();
const pool = mariadb.createPool(config.database);
// Autosave needs the app; without its URL the relay runs as before and saves nothing.
const saveConfig = process.env.BETTEROFFICE_RELAY_APP_URL ? loadSaveConfig() : null;
const registry = new RoomRegistry(
	pool,
	saveConfig
		? (room) => {
				const autosaver = attachAutosave(room, pool, saveConfig);
				room.saver = () => autosaver.saveNow();
				// A failed room's doc holds updates that were never made durable (§9.6), so it is not saved on the way out.
				return () => autosaver.stop(!room.isFailed);
			}
		: undefined,
);
const ready = handleReadyRequest(pool);
const server = createHealthServer((request, response) =>
	ready(request, response) || handleSaveRequest(registry, config, request, response) || handleSeedRequest(config, request, response) || handleBaseRequest(pool, config, request, response) || handlePresenceRequest(registry, config, request, response),
);
const wss = attachCollaborationServer(server, config, pool, registry);

server.listen(config.port, () => {
	console.log(`[relay] listening on :${config.port}`);
});

function shutdown(): void {
	// close() alone only stops accepting new connections; any still-open
	// WebSocket keeps the event loop alive and the DB pool open, which would
	// leave the process hanging on SIGTERM instead of exiting (PLAN.md §14.2
	// "graceful shutdown").
	wss.clients.forEach((client) => client.terminate());
	server.close(() => {
		void pool.end().finally(() => process.exit(0));
	});
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
