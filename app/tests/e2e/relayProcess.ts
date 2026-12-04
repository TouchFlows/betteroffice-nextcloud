import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { relayEnvironment } from './testRelay';

/**
 * A relay the test controls, for the recovery scenarios that need one to die
 * and come back. The shared relay on `TEST_RELAY_PORT` is started by
 * playwright.config.ts and serves every other spec in parallel, so a test
 * that kills a relay runs its own on a separate port, against the same
 * MariaDB and the same token secret.
 */
const RELAY_DIR = fileURLToPath(new URL('../../../relay', import.meta.url));

export interface ControlledRelay {
	readonly url: string;
	start(): Promise<void>;
	/** SIGKILL, as a crash: no shutdown hook runs, only what was already persisted survives. */
	crash(): Promise<void>;
	stop(): Promise<void>;
}

export function controlledRelay(port: number): ControlledRelay {
	let child: ChildProcess | undefined;

	async function waitUntilHealthy(): Promise<void> {
		const deadline = Date.now() + 60_000;
		for (;;) {
			try {
				const response = await fetch(`http://127.0.0.1:${port}/health`);
				if (response.ok) return;
			} catch {
				// not listening yet
			}
			if (Date.now() > deadline) throw new Error(`relay on port ${port} never became healthy`);
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
	}

	async function exitOf(process: ChildProcess): Promise<void> {
		if (process.exitCode !== null || process.signalCode !== null) return;
		await new Promise<void>((resolve) => process.once('exit', () => resolve()));
	}

	return {
		url: `ws://127.0.0.1:${port}`,

		async start() {
			child = spawn('node', ['--import', 'tsx', 'src/server.ts'], {
				cwd: RELAY_DIR,
				env: { ...process.env, ...relayEnvironment(), BETTEROFFICE_RELAY_PORT: String(port) },
				stdio: ['ignore', 'pipe', 'pipe'],
			});
			for (const stream of [child.stdout, child.stderr]) {
				stream?.on('data', (chunk: Buffer) => process.stdout.write(`[controlled-relay ${port}] ${chunk}`));
			}
			await waitUntilHealthy();
		},

		async crash() {
			if (!child) return;
			const exited = exitOf(child);
			child.kill('SIGKILL');
			await exited;
		},

		async stop() {
			if (!child) return;
			const exited = exitOf(child);
			child.kill('SIGTERM');
			await exited;
			child = undefined;
		},
	};
}
