import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync.js';
import { insertAtStart, seededDoc, SOURCE } from './docxFixture.js';
import { NC_SECRET, NC_SKIP, NC_URL, docxText, downloadedBytes, fileInfo, openSession, removeUploads, upload } from './nextcloud.js';

/**
 * The full live path: the real relay process (`src/server.ts`, with autosave
 * on) takes an edit over its WebSocket and writes it to a file on Nextcloud,
 * both through the debounce and through the save before the last editor
 * leaves. Skipped unless the Nextcloud variables are set (see
 * nextcloudSave.integration.test.ts).
 */
const RELAY_PORT = Number(process.env.NC_TEST_RELAY_PORT ?? 8797);
const ORIGIN = 'http://relay-e2e.test';
const RELAY_DIR = fileURLToPath(new URL('..', import.meta.url));
const MESSAGE_SYNC = 0;

after(removeUploads);

interface RelayProcess {
	child: ChildProcess;
	log: () => string;
}

/** Starts the relay with autosave on a 1 s debounce, so the test does not wait long for a save. */
function startRelay(): Promise<RelayProcess> {
	const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
		cwd: RELAY_DIR,
		env: {
			...process.env,
			BETTEROFFICE_RELAY_PORT: String(RELAY_PORT),
			BETTEROFFICE_RELAY_SHARED_SECRET: NC_SECRET,
			BETTEROFFICE_RELAY_ALLOWED_ORIGIN: ORIGIN,
			BETTEROFFICE_RELAY_APP_URL: NC_URL,
			BETTEROFFICE_RELAY_AUTOSAVE_DEBOUNCE_SECONDS: '1',
			BETTEROFFICE_RELAY_AUTOSAVE_MAX_INTERVAL_SECONDS: '3',
		},
		stdio: ['ignore', 'pipe', 'pipe'],
	});
	let output = '';
	child.stdout?.on('data', (chunk: Buffer) => (output += chunk));
	child.stderr?.on('data', (chunk: Buffer) => (output += chunk));
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`relay did not start:\n${output}`)), 30_000);
		const check = () => {
			if (output.includes('listening on')) {
				clearTimeout(timer);
				resolve({ child, log: () => output });
			}
		};
		child.stdout?.on('data', check);
		child.once('exit', (code) => {
			clearTimeout(timer);
			reject(new Error(`relay exited with ${code}:\n${output}`));
		});
	});
}

async function stopRelay(relay: RelayProcess): Promise<void> {
	if (relay.child.exitCode !== null) return;
	const exited = new Promise((resolve) => relay.child.once('exit', resolve));
	relay.child.kill('SIGTERM');
	await exited;
}

function connect(roomId: string, token: string): Promise<WebSocket> {
	const ws = new WebSocket(`ws://127.0.0.1:${RELAY_PORT}/room/${encodeURIComponent(roomId)}?token=${encodeURIComponent(token)}`, {
		headers: { Origin: ORIGIN },
	});
	return new Promise((resolve, reject) => {
		ws.once('open', () => resolve(ws));
		ws.once('error', reject);
	});
}

/** One y-protocols Update frame carrying `update`, as the editor sends it. */
function updateFrame(update: Uint8Array): Uint8Array {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, MESSAGE_SYNC);
	syncProtocol.writeUpdate(encoder, update);
	return encoding.toUint8Array(encoder);
}

/** Polls the file on Nextcloud until its body contains `text`, or fails after `timeoutMs`. */
async function waitForText(name: string, text: string, timeoutMs: number): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	let lastError = 'no read completed';
	while (Date.now() < deadline) {
		// A read during a write can return a partial archive: that is "not saved yet", not a failure.
		try {
			if (docxText(await downloadedBytes(name)).includes(text)) return;
			lastError = 'the text was not in the file';
		} catch (error) {
			lastError = error instanceof Error ? error.message.split('\n')[0] : String(error);
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	assert.fail(`the file never contained "${text}" within ${timeoutMs} ms (last check: ${lastError})`);
}

test('an edit over the relay WebSocket reaches the file on Nextcloud, including one sent just before the last editor leaves', { skip: NC_SKIP, timeout: 120_000 }, async () => {
	const name = `relay-e2e-${randomUUID()}.docx`;
	await upload(name, SOURCE);
	const { fileId } = await fileInfo(name);
	const { roomId, token } = await openSession(fileId);

	const relay = await startRelay();
	try {
		const doc = await seededDoc();
		const ws = await connect(roomId, token);
		// The editor's first frame is its seed, the state before any edit; the relay does not count it as an edit.
		ws.send(updateFrame(Y.encodeStateAsUpdate(doc)));
		const beforeEdit = Y.encodeStateVector(doc);
		await insertAtStart(doc, 'E2E-LIVE ');
		ws.send(updateFrame(Y.encodeStateAsUpdate(doc, beforeEdit)));

		// The debounce saves this one, about a second after the edit.
		await waitForText(name, 'E2E-LIVE', 30_000);

		// Sent and closed inside the debounce, so only the save before the last editor leaves can write it.
		const deltas: Uint8Array[] = [];
		const onDelta = (update: Uint8Array): void => {
			deltas.push(update);
		};
		doc.on('update', onDelta);
		await insertAtStart(doc, 'E2E-LEAVE ');
		doc.off('update', onDelta);
		for (const delta of deltas) ws.send(updateFrame(delta));
		ws.close();

		await waitForText(name, 'E2E-LEAVE', 30_000);
		assert.ok(!relay.log().includes('save before close'), `the save before close did not fail:\n${relay.log()}`);
	} finally {
		await stopRelay(relay);
	}
});
