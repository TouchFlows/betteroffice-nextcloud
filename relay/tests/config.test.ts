import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadConfig, loadSaveConfig } from '../src/config.js';

test('loadConfig throws when a required database variable is missing', () => {
	const saved = { ...process.env };
	delete process.env.BETTEROFFICE_RELAY_DB_NAME;
	delete process.env.BETTEROFFICE_RELAY_DB_USER;
	delete process.env.BETTEROFFICE_RELAY_DB_PASSWORD;

	try {
		assert.throws(() => loadConfig(), /BETTEROFFICE_RELAY_DB_NAME/);
	} finally {
		process.env = saved;
	}
});

test('loadConfig applies defaults for host, port and relay port', () => {
	const saved = { ...process.env };
	process.env.BETTEROFFICE_RELAY_DB_NAME = 'betteroffice_relay';
	process.env.BETTEROFFICE_RELAY_DB_USER = 'betteroffice_relay';
	process.env.BETTEROFFICE_RELAY_DB_PASSWORD = 'secret';
	delete process.env.BETTEROFFICE_RELAY_PORT;
	delete process.env.BETTEROFFICE_RELAY_DB_HOST;
	delete process.env.BETTEROFFICE_RELAY_DB_PORT;

	try {
		const config = loadConfig();
		assert.equal(config.port, 8787);
		assert.equal(config.database.host, '127.0.0.1');
		assert.equal(config.database.port, 3306);
		assert.equal(config.database.database, 'betteroffice_relay');
	} finally {
		process.env = saved;
	}
});

const SAVE_VARS = [
	'BETTEROFFICE_RELAY_APP_URL',
	'BETTEROFFICE_RELAY_SHARED_SECRET',
	'BETTEROFFICE_RELAY_SAVE_LEASE_TTL',
	'BETTEROFFICE_RELAY_AUTOSAVE_DEBOUNCE_SECONDS',
	'BETTEROFFICE_RELAY_AUTOSAVE_MAX_INTERVAL_SECONDS',
	'BETTEROFFICE_RELAY_SAVE_MAX_RETRIES',
	'BETTEROFFICE_RELAY_SAVE_TIMEOUT_SECONDS',
] as const;

function withSaveEnv(values: Partial<Record<(typeof SAVE_VARS)[number], string>>, run: () => void): void {
	const saved = { ...process.env };
	for (const name of SAVE_VARS) delete process.env[name];
	Object.assign(process.env, values);
	try {
		run();
	} finally {
		process.env = saved;
	}
}

test('loadSaveConfig names the missing app URL', () => {
	withSaveEnv({ BETTEROFFICE_RELAY_SHARED_SECRET: 'secret' }, () => {
		assert.throws(() => loadSaveConfig(), /BETTEROFFICE_RELAY_APP_URL/);
	});
});

test('loadSaveConfig rejects a non-http app URL and a non-positive lease TTL', () => {
	withSaveEnv({ BETTEROFFICE_RELAY_APP_URL: 'ftp://nc.example/', BETTEROFFICE_RELAY_SHARED_SECRET: 'secret' }, () => {
		assert.throws(() => loadSaveConfig(), /absolute http\(s\) URL/);
	});
	withSaveEnv(
		{ BETTEROFFICE_RELAY_APP_URL: 'http://nc.example/index.php/apps/touchflows_betteroffice', BETTEROFFICE_RELAY_SHARED_SECRET: 'secret', BETTEROFFICE_RELAY_SAVE_LEASE_TTL: '0' },
		() => {
			assert.throws(() => loadSaveConfig(), /BETTEROFFICE_RELAY_SAVE_LEASE_TTL/);
		},
	);
});

test('loadSaveConfig strips trailing slashes and defaults the lease TTL to 60 seconds', () => {
	withSaveEnv(
		{ BETTEROFFICE_RELAY_APP_URL: 'http://nc.example/index.php/apps/touchflows_betteroffice//', BETTEROFFICE_RELAY_SHARED_SECRET: 'secret' },
		() => {
			const config = loadSaveConfig();
			assert.equal(config.appBaseUrl, 'http://nc.example/index.php/apps/touchflows_betteroffice');
			assert.equal(config.sharedSecret, 'secret');
			assert.equal(config.ttlSeconds, 60);
		},
	);
});

test('loadSaveConfig defaults autosave to a 2 second debounce, a 15 second maximum and 5 retries', () => {
	withSaveEnv({ BETTEROFFICE_RELAY_APP_URL: 'http://nc.example/index.php/apps/touchflows_betteroffice', BETTEROFFICE_RELAY_SHARED_SECRET: 'secret' }, () => {
		const config = loadSaveConfig();
		assert.equal(config.debounceSeconds, 2);
		assert.equal(config.maxIntervalSeconds, 15);
		assert.equal(config.maxRetries, 5);
	});
});

test('loadSaveConfig rejects a maximum interval shorter than the debounce, and a negative retry count', () => {
	const base = { BETTEROFFICE_RELAY_APP_URL: 'http://nc.example/', BETTEROFFICE_RELAY_SHARED_SECRET: 'secret' };
	withSaveEnv({ ...base, BETTEROFFICE_RELAY_AUTOSAVE_DEBOUNCE_SECONDS: '10', BETTEROFFICE_RELAY_AUTOSAVE_MAX_INTERVAL_SECONDS: '5' }, () => {
		assert.throws(() => loadSaveConfig(), /must not be shorter than the debounce/);
	});
	withSaveEnv({ ...base, BETTEROFFICE_RELAY_SAVE_MAX_RETRIES: '-1' }, () => {
		assert.throws(() => loadSaveConfig(), /BETTEROFFICE_RELAY_SAVE_MAX_RETRIES/);
	});
});

test('loadSaveConfig defaults the save timeout to 30 seconds, and rejects one not shorter than the lease TTL', () => {
	const base = { BETTEROFFICE_RELAY_APP_URL: 'http://nc.example/', BETTEROFFICE_RELAY_SHARED_SECRET: 'secret' };
	withSaveEnv(base, () => {
		assert.equal(loadSaveConfig().saveTimeoutSeconds, 30);
	});
	withSaveEnv({ ...base, BETTEROFFICE_RELAY_SAVE_TIMEOUT_SECONDS: '60' }, () => {
		assert.throws(() => loadSaveConfig(), /must be shorter than the save lease TTL/);
	});
});
