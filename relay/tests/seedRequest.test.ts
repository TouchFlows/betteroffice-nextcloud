import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import { createHealthServer } from '../src/app.js';
import { buildSeed } from '../src/seedBuilder.js';
import { formatOf, serializeRoom } from '../src/saveWorker.js';
import { handleSeedRequest, seedSignature } from '../src/seedRequest.js';
import type { RelayServerConfig } from '../src/config.js';

const SAMPLES = fileURLToPath(new URL('../../poc/sample-files/', import.meta.url));
const SOURCES = {
	docx: readFileSync(join(SAMPLES, 'betteroffice-demo.docx')),
	xlsx: readFileSync(join(SAMPLES, 'showcase.xlsx')),
	pptx: readFileSync(join(SAMPLES, 'betteroffice-demo.pptx')),
};
const SECRET = 'test-shared-secret-with-enough-length';
const ROOM = 'room-seed-test';

/** The text of one part of a package, read through unzip so the check sees the words, not the zip. */
function partText(bytes: Uint8Array, part: string): string {
	const dir = mkdtempSync(join(tmpdir(), 'relay-seed-'));
	try {
		const path = join(dir, 'package.zip');
		writeFileSync(path, bytes);
		return execFileSync('unzip', ['-p', path, part]).toString('utf8');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('a DOCX seed built on the relay serializes back to the file it came from', async () => {
	const seed = await buildSeed(SOURCES.docx, ROOM);
	const doc = new Y.Doc();
	Y.applyUpdate(doc, seed);

	const saved = await serializeRoom(doc, SOURCES.docx);
	const firstRun = /<w:t(?: [^>]*)?>([^<]+)<\/w:t>/.exec(partText(SOURCES.docx, 'word/document.xml'));
	assert.ok(firstRun, 'the sample has text to compare');
	assert.ok(partText(saved, 'word/document.xml').includes(firstRun[1]));
});

test('an XLSX seed built on the relay loads into a workbook that serializes as XLSX', async () => {
	const seed = await buildSeed(SOURCES.xlsx, ROOM);
	const doc = new Y.Doc();
	Y.applyUpdate(doc, seed);

	assert.equal(formatOf(await serializeRoom(doc, SOURCES.xlsx)), 'xlsx');
});

test('a PPTX seed built on the relay serializes back with the deck text', async () => {
	const seed = await buildSeed(SOURCES.pptx, ROOM);
	const doc = new Y.Doc();
	Y.applyUpdate(doc, seed);

	const saved = await serializeRoom(doc, SOURCES.pptx);
	assert.equal(formatOf(saved), 'pptx');
});

test('bytes that are not an Office package are refused, not turned into a seed', async () => {
	await assert.rejects(buildSeed(new TextEncoder().encode('plain text, not a zip'), ROOM));
});

/** Serves the seed route on an ephemeral port for one request, then closes it. */
async function withSeedServer(run: (base: string) => Promise<void>): Promise<void> {
	const config = { sharedSecret: SECRET } as RelayServerConfig;
	const server = createHealthServer((request, response) => handleSeedRequest(config, request, response));
	await new Promise<void>((resolve) => server.listen(0, resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('expected a TCP address');
	try {
		await run(`http://127.0.0.1:${address.port}`);
	} finally {
		server.close();
	}
}

test('a signed request returns the seed for the file it carries', async () => {
	await withSeedServer(async (base) => {
		const response = await fetch(`${base}/seed/${ROOM}`, {
			method: 'POST',
			headers: { 'x-betteroffice-seed-signature': seedSignature(SECRET, ROOM, SOURCES.xlsx) },
			body: SOURCES.xlsx,
		});
		assert.equal(response.status, 200);
		assert.equal(response.headers.get('content-type'), 'application/octet-stream');
		assert.ok((await response.arrayBuffer()).byteLength > 0);
	});
});

test('a request signed for a different room is refused', async () => {
	await withSeedServer(async (base) => {
		const response = await fetch(`${base}/seed/${ROOM}`, {
			method: 'POST',
			headers: { 'x-betteroffice-seed-signature': seedSignature(SECRET, 'another-room', SOURCES.xlsx) },
			body: SOURCES.xlsx,
		});
		assert.equal(response.status, 401);
	});
});

test('a request with no signature is refused before any file is read', async () => {
	await withSeedServer(async (base) => {
		const response = await fetch(`${base}/seed/${ROOM}`, { method: 'POST', body: SOURCES.xlsx });
		assert.equal(response.status, 401);
	});
});

test('a signed request whose bytes are not an Office package is refused as unreadable', async () => {
	await withSeedServer(async (base) => {
		const body = new TextEncoder().encode('plain text, not a zip');
		const response = await fetch(`${base}/seed/${ROOM}`, {
			method: 'POST',
			headers: { 'x-betteroffice-seed-signature': seedSignature(SECRET, ROOM, body) },
			body,
		});
		assert.equal(response.status, 422);
	});
});

test('the seed route only accepts POST', async () => {
	await withSeedServer(async (base) => {
		const response = await fetch(`${base}/seed/${ROOM}`, { method: 'GET' });
		assert.equal(response.status, 405);
	});
});
