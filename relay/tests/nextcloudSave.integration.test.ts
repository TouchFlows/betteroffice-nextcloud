import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import mariadb from 'mariadb';
import { signCompact } from '../src/compactToken.js';
import { loadConfig } from '../src/config.js';
import { HttpDocumentGateway } from '../src/saveGateway.js';
import { SaveLeaseStore } from '../src/saveLease.js';
import { RoomStore } from '../src/store.js';
import { LeaseRefusedError, StaleEtagError, saveRoom } from '../src/saveRun.js';
import { SOURCE, insertAtStart, seededDoc } from './docxFixture.js';
import { NC_SKIP, docxText, downloadedBytes, fileInfo, openSession, removeUploads, upload } from './nextcloud.js';

/**
 * The whole save path against a live Nextcloud: the app opens a session and
 * issues the room, the relay saves through the app's `/relay/document`
 * endpoints, and the file on the Nextcloud side is what changes. Needs a
 * running instance; skipped unless `NC_TEST_URL` is set, so the normal suite
 * stays hermetic.
 *
 *   NC_TEST_URL       app base, e.g. http://127.0.0.1:8080/index.php/apps/touchflows_betteroffice
 *   NC_TEST_DAV       WebDAV root, e.g. http://127.0.0.1:8080/remote.php/dav/files/alice
 *   NC_TEST_USER      Nextcloud user that owns the file (alice)
 *   NC_TEST_PASSWORD  that user's password
 *   NC_TEST_SECRET    the app's collaboration_secret, shared with the relay
 */
const env = process.env;
const SKIP = NC_SKIP;
const pool = mariadb.createPool(loadConfig().database);
after(() => pool.end());
after(removeUploads);

test('the relay saves a room through the live app, and the file on Nextcloud carries the edit', { skip: SKIP }, async () => {
	const name = `relay-save-${randomUUID()}.docx`;
	await upload(name, SOURCE);
	const { fileId, etag: initialEtag } = await fileInfo(name);
	const { roomId } = await openSession(fileId);
	const secret = env.NC_TEST_SECRET ?? '';

	const doc = await seededDoc();
	await insertAtStart(doc, 'NC-E2E ');
	const store = new RoomStore(pool, roomId);
	await store.ensureRoom();
	const lease = new SaveLeaseStore(pool, roomId);
	const gateway = new HttpDocumentGateway({ baseUrl: env.NC_TEST_URL ?? '', secret, ttlSeconds: 60 });

	const outcome = await saveRoom({
		roomId, fileId, actingUser: env.NC_TEST_USER ?? '', holder: 'relay-worker', doc, lease, gateway, secret, ttlSeconds: 60,
	});

	assert.equal(outcome, 'saved');
	assert.ok(docxText(await downloadedBytes(name)).includes('NC-E2E'), 'the edit is in the file on Nextcloud');
	const { etag: savedEtag } = await fileInfo(name);
	assert.notEqual(savedEtag, initialEtag, 'the save changed the file');
	assert.equal(await lease.savedFence(), 1);
});

test('the app refuses a write under a lease older than the newest it accepted', { skip: SKIP }, async () => {
	const name = `relay-stale-lease-${randomUUID()}.docx`;
	await upload(name, SOURCE);
	const { fileId, etag } = await fileInfo(name);
	const { roomId } = await openSession(fileId);
	const secret = env.NC_TEST_SECRET ?? '';
	const gateway = new HttpDocumentGateway({ baseUrl: env.NC_TEST_URL ?? '', secret, ttlSeconds: 60 });
	const exp = Math.floor(Date.now() / 1000) + 60;
	const fresh = signCompact({ roomId, holder: 'relay-worker', fence: 2, exp }, secret);
	const stale = signCompact({ roomId, holder: 'relay-worker', fence: 1, exp }, secret);
	const target = { roomId, fileId, actingUser: env.NC_TEST_USER ?? '' };

	await gateway.writeDocument({ ...target, bytes: SOURCE, expectedEtag: etag, leaseToken: fresh });
	const { etag: afterFresh } = await fileInfo(name);
	await assert.rejects(
		gateway.writeDocument({ ...target, bytes: SOURCE, expectedEtag: afterFresh, leaseToken: stale }),
		LeaseRefusedError,
	);
});

test('the app refuses a write whose ETag is no longer the file\'s', { skip: SKIP }, async () => {
	const name = `relay-stale-etag-${randomUUID()}.docx`;
	await upload(name, SOURCE);
	const { fileId, etag } = await fileInfo(name);
	const { roomId } = await openSession(fileId);
	const secret = env.NC_TEST_SECRET ?? '';
	const gateway = new HttpDocumentGateway({ baseUrl: env.NC_TEST_URL ?? '', secret, ttlSeconds: 60 });
	// The ETag follows the modification time, which has one-second resolution: wait past it, or an
	// identical re-upload in the same second would leave the ETag unchanged.
	await new Promise((resolve) => setTimeout(resolve, 1_100));
	await upload(name, SOURCE); // a second write changes the ETag under the relay
	const lease = signCompact({ roomId, holder: 'relay-worker', fence: 1, exp: Math.floor(Date.now() / 1000) + 60 }, secret);

	await assert.rejects(
		gateway.writeDocument({ roomId, fileId, actingUser: env.NC_TEST_USER ?? '', bytes: SOURCE, expectedEtag: etag, leaseToken: lease }),
		StaleEtagError,
	);
});
