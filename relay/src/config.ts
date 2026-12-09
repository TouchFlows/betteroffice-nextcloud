/**
 * Centralises env parsing so the server, the migration runner and tests all
 * read the same variables the same way.
 */
export interface RelayConfig {
	port: number;
	database: {
		host: string;
		port: number;
		database: string;
		user: string;
		password: string;
	};
	/** Participants a room admits at once; the next one is closed with 1013 (PLAN.md §13). */
	maxParticipantsPerRoom: number;
	/** Open connections one user may hold across all rooms; the next upgrade is refused with 429. */
	maxConnectionsPerUser: number;
	/** Frames a socket may send each second once its burst is spent; past it the socket is closed with 1008. */
	framesPerSecond: number;
	/** Frames a socket may send at once before the per-second rate applies. */
	frameBurst: number;
}

function positiveInteger(name: string, fallback: number): number {
	const value = Number(process.env[name] ?? fallback);
	if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive whole number`);
	return value;
}

/** Only the WebSocket server needs these -- `migrate.ts` must not require them just to run a migration. */
export interface RelayServerConfig extends RelayConfig {
	/** Shared with the Nextcloud app (`RoomService`) to verify collaboration tokens (§8.5). */
	sharedSecret: string;
	/** Exact origin the Nextcloud app is served from -- the relay rejects any other (§13 "Strict Origin validation"). */
	allowedOrigin: string;
}

function required(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`Missing required environment variable: ${name}`);
	return value;
}

export function loadConfig(): RelayConfig {
	return {
		port: Number(process.env.BETTEROFFICE_RELAY_PORT ?? 8787),
		database: {
			host: process.env.BETTEROFFICE_RELAY_DB_HOST ?? '127.0.0.1',
			port: Number(process.env.BETTEROFFICE_RELAY_DB_PORT ?? 3306),
			database: required('BETTEROFFICE_RELAY_DB_NAME'),
			user: required('BETTEROFFICE_RELAY_DB_USER'),
			password: required('BETTEROFFICE_RELAY_DB_PASSWORD'),
		},
		maxParticipantsPerRoom: positiveInteger('BETTEROFFICE_RELAY_MAX_PARTICIPANTS', 50),
		maxConnectionsPerUser: positiveInteger('BETTEROFFICE_RELAY_MAX_CONNECTIONS_PER_USER', 10),
		framesPerSecond: positiveInteger('BETTEROFFICE_RELAY_FRAMES_PER_SECOND', 100),
		frameBurst: positiveInteger('BETTEROFFICE_RELAY_FRAME_BURST', 300),
	};
}

export function loadServerConfig(): RelayServerConfig {
	return {
		...loadConfig(),
		sharedSecret: required('BETTEROFFICE_RELAY_SHARED_SECRET'),
		allowedOrigin: required('BETTEROFFICE_RELAY_ALLOWED_ORIGIN'),
	};
}

/** The save path (§9.3, §9.4) only. The server does not need these to run. */
export interface SaveConfig {
	appBaseUrl: string;
	sharedSecret: string;
	/** Save lease lifetime (§9.2). */
	ttlSeconds: number;
	/** Autosave fires this long after the last edit (§9.4). */
	debounceSeconds: number;
	/** An edit is never left unsaved longer than this (§9.4). */
	maxIntervalSeconds: number;
	/** Failed saves are retried this many times before waiting for the next edit. */
	maxRetries: number;
	/** A save running longer than this is abandoned; it must stay shorter than the lease it holds. */
	saveTimeoutSeconds: number;
}

function positiveSeconds(name: string, fallback: number): number {
	const value = Number(process.env[name] ?? fallback);
	if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number of seconds`);
	return value;
}

export function loadSaveConfig(): SaveConfig {
	const appBaseUrl = required('BETTEROFFICE_RELAY_APP_URL');
	let parsed: URL;
	try {
		parsed = new URL(appBaseUrl);
	} catch {
		throw new Error('BETTEROFFICE_RELAY_APP_URL must be an absolute http(s) URL');
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new Error('BETTEROFFICE_RELAY_APP_URL must be an absolute http(s) URL');
	}
	const ttl = Number(process.env.BETTEROFFICE_RELAY_SAVE_LEASE_TTL ?? 60);
	if (!Number.isInteger(ttl) || ttl <= 0) {
		throw new Error('BETTEROFFICE_RELAY_SAVE_LEASE_TTL must be a positive whole number of seconds');
	}
	const debounceSeconds = positiveSeconds('BETTEROFFICE_RELAY_AUTOSAVE_DEBOUNCE_SECONDS', 2);
	const maxIntervalSeconds = positiveSeconds('BETTEROFFICE_RELAY_AUTOSAVE_MAX_INTERVAL_SECONDS', 15);
	if (maxIntervalSeconds < debounceSeconds) {
		throw new Error('BETTEROFFICE_RELAY_AUTOSAVE_MAX_INTERVAL_SECONDS must not be shorter than the debounce');
	}
	const maxRetries = Number(process.env.BETTEROFFICE_RELAY_SAVE_MAX_RETRIES ?? 5);
	if (!Number.isInteger(maxRetries) || maxRetries < 0) {
		throw new Error('BETTEROFFICE_RELAY_SAVE_MAX_RETRIES must be a whole number, 0 or more');
	}
	const saveTimeoutSeconds = positiveSeconds('BETTEROFFICE_RELAY_SAVE_TIMEOUT_SECONDS', 30);
	if (saveTimeoutSeconds >= ttl) {
		throw new Error('BETTEROFFICE_RELAY_SAVE_TIMEOUT_SECONDS must be shorter than the save lease TTL');
	}
	return {
		appBaseUrl: appBaseUrl.replace(/\/+$/, ''),
		sharedSecret: required('BETTEROFFICE_RELAY_SHARED_SECRET'),
		ttlSeconds: ttl,
		debounceSeconds,
		maxIntervalSeconds,
		maxRetries,
		saveTimeoutSeconds,
	};
}
