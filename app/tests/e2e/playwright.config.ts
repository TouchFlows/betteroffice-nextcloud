import { defineConfig } from '@playwright/test';
import { TEST_RELAY_PORT, relayEnvironment } from './testRelay';

export default defineConfig({
	testDir: '.',
	// A page that is reloaded once (editorDriver.ts loadEditorPage) needs more
	// than the old 30s to finish inside one test.
	timeout: 60_000,
	fullyParallel: false,
	// Two workers: files run side by side, tests inside a file stay serial
	// because each drives its own browser pair. Safe because every execution
	// gets its own room and its own document-mock state (fixtures.ts), which is
	// what the --repeat-each=2 guard in CI keeps honest.
	workers: 2,
	use: {
		baseURL: 'http://localhost:5184',
		// Kept only for the run that failed: a trace is the DOM, network and
		// console timeline around the assertion, which a diff alone cannot show.
		trace: 'retain-on-failure',
	},
	webServer: [
		{
			// Through webServer.mjs, which stops the server when the run that
			// started it is killed: `exec` replaces Playwright's shell with the
			// wrapper, so the wrapper is Playwright's direct child and can see the
			// kill, and the server underneath it (a direct `node`, not `npx vite`)
			// is then stopped too. Without that, a killed run leaves this server on
			// :5184 and the relay on :8788, and the next run refuses to start.
			// The harness is built and then served as static files, not run under
			// the dev server: its module requests are what a host network change
			// cancels mid-load. `exec` makes the preview server the wrapper's
			// child, so the build is only the setup step, not the process to stop.
			command:
				"exec node tests/e2e/webServer.mjs sh -c 'node node_modules/vite/bin/vite.js build --config tests/e2e/vite.harness.config.ts && exec node node_modules/vite/bin/vite.js preview --config tests/e2e/vite.harness.config.ts --port 5184 --strictPort'",
			cwd: '../..',
			url: 'http://localhost:5184',
			reuseExistingServer: false,
			timeout: 60_000,
		},
		{
			// The real relay, against a real MariaDB -- the collaboration spec
			// proves convergence through the actual service, not a stand-in.
			// Its schema must already be migrated (relay/README.md); CI does
			// that before running these tests.
			// Same wrapper as above (webServer.mjs), and `node --import tsx` rather
			// than `npx tsx` so there is no package-runner process between the
			// wrapper and the relay it has to stop.
			command: 'exec node ../app/tests/e2e/webServer.mjs node --import tsx src/server.ts',
			cwd: '../../../relay',
			url: `http://127.0.0.1:${TEST_RELAY_PORT}/health`,
			reuseExistingServer: false,
			timeout: 60_000,
			env: { ...(process.env as Record<string, string>), ...relayEnvironment() },
		},
	],
});
