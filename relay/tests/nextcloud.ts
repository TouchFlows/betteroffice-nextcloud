import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Helpers for the tests that talk to a live Nextcloud. Not a test file: the
 * runner only picks up `*.test.ts`. The variables are documented on the
 * integration tests that use them.
 */
const env = process.env;
export const NC_SKIP: string | false = env.NC_TEST_URL === undefined ? 'NC_TEST_URL not set' : false;
export const NC_SECRET = env.NC_TEST_SECRET ?? '';
export const NC_URL = env.NC_TEST_URL ?? '';
export const NC_DAV = env.NC_TEST_DAV ?? '';
export const NC_USER = env.NC_TEST_USER ?? '';

const auth = `Basic ${Buffer.from(`${env.NC_TEST_USER ?? ''}:${env.NC_TEST_PASSWORD ?? ''}`).toString('base64')}`;

/** The text of a DOCX's body, read from the package's document part. */
export function docxText(bytes: Uint8Array): string {
	const dir = mkdtempSync(join(tmpdir(), 'relay-nc-'));
	try {
		const path = join(dir, 'file.docx');
		writeFileSync(path, bytes);
		return execFileSync('unzip', ['-p', path, 'word/document.xml']).toString('utf8');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** Files this run uploaded, removed by `removeUploads` when the test file ends. */
const uploaded: string[] = [];

export async function upload(name: string, bytes: Uint8Array): Promise<void> {
	const response = await fetch(`${NC_DAV}/${name}`, { method: 'PUT', headers: { Authorization: auth }, body: bytes });
	assert.ok(response.status === 201 || response.status === 204, `upload ${name} returned ${response.status}`);
	uploaded.push(name);
}

/**
 * Deletes every file this run uploaded. Runs even when a test failed, so a red
 * run leaves nothing behind on the shared account. A file already gone counts
 * as removed; any other failure fails the cleanup, so it is not hidden.
 */
export async function removeUploads(): Promise<void> {
	for (const name of uploaded.splice(0)) {
		const response = await fetch(`${NC_DAV}/${name}`, { method: 'DELETE', headers: { Authorization: auth } });
		assert.ok(response.status === 204 || response.status === 404, `delete ${name} returned ${response.status}`);
	}
}

/** The file's id and current ETag, from WebDAV. */
export async function fileInfo(name: string): Promise<{ fileId: number; etag: string }> {
	const response = await fetch(`${NC_DAV}/${name}`, {
		method: 'PROPFIND',
		headers: { Authorization: auth, Depth: '0', 'Content-Type': 'application/xml' },
		body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><oc:fileid/><d:getetag/></d:prop></d:propfind>',
	});
	const xml = await response.text();
	const fileId = /<oc:fileid>(\d+)<\/oc:fileid>/.exec(xml)?.[1];
	const etag = /<d:getetag>&quot;([^&]+)&quot;<\/d:getetag>/.exec(xml)?.[1];
	assert.ok(fileId && etag, `PROPFIND for ${name} returned no fileid/etag`);
	return { fileId: Number(fileId), etag };
}

export async function downloadedBytes(name: string): Promise<Uint8Array> {
	const response = await fetch(`${NC_DAV}/${name}`, { headers: { Authorization: auth } });
	return new Uint8Array(await response.arrayBuffer());
}

/** Opens the file's collaboration session through the app: the room it issued and the join token for it. */
export async function openSession(fileId: number): Promise<{ roomId: string; token: string }> {
	const response = await fetch(`${NC_URL}/collab/session/${fileId}`, {
		method: 'POST',
		headers: { Authorization: auth, 'OCS-APIRequest': 'true' },
	});
	assert.equal(response.status, 200, 'the app opens a session for the file');
	return (await response.json()) as { roomId: string; token: string };
}
