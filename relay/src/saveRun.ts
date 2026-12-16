import { randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { signSaveLease } from './leaseToken.js';
import type { CollaborationTokenClaims } from './token.js';
import type { SaveLeaseStore } from './saveLease.js';
import type { Room } from './room.js';
import { serializeRoom } from './saveWorker.js';
import { diagnostic, diagnosticsEnabled } from './diagnostics.js';

/** The file as the Nextcloud app serves it: its bytes and current ETag. */
export interface OriginalDocument {
	bytes: Uint8Array;
	etag: string;
}

/** The file a save is for, and the user whose permissions the app rechecks (PLAN.md §9.3). */
export interface SaveTarget {
	roomId: string;
	fileId: number;
	actingUser: string;
}

/**
 * The file and user a save is for come from the verified collaboration token,
 * never from the caller: `fid` names the file, `sub` the user the app rechecks.
 */
export function saveTargetFromClaims(claims: Pick<CollaborationTokenClaims, 'roomId' | 'fid' | 'sub'>): SaveTarget {
	return { roomId: claims.roomId, fileId: claims.fid, actingUser: claims.sub };
}

/** Everything a save needs except the target, which a live room supplies. */
export type SaveDeps = Omit<SaveRunOptions, keyof SaveTarget | 'doc'>;

export type LiveSaveOutcome = SaveOutcome | 'no-writer';

/**
 * Saves the room a live connection is editing. The file and the acting user
 * come from the room's own verified tokens, so the save is for the file the
 * room was opened on, never one a caller names.
 */
export async function saveLiveRoom(room: Pick<Room, 'doc' | 'saveTarget'>, deps: SaveDeps): Promise<LiveSaveOutcome> {
	return saveAs(room.doc, room.saveTarget(), deps);
}

/** Saves a document for an explicit target. A null target has no acting user, so nothing is written. */
export async function saveAs(doc: Y.Doc, target: SaveTarget | null, deps: SaveDeps): Promise<LiveSaveOutcome> {
	if (!target) return 'no-writer';
	return saveRoom({ ...target, doc, ...deps });
}

/**
 * The only way the relay reaches the file (PLAN.md §9.3: the app remains the
 * sole writer). Both calls go through the app's own endpoints.
 */
export interface DocumentGateway {
	readOriginal(target: SaveTarget): Promise<OriginalDocument>;
	/** Presents the signed lease the app verifies itself. */
	writeDocument(input: SaveTarget & { bytes: Uint8Array; expectedEtag: string; leaseToken: string }): Promise<{ etag: string }>;
	/** Clears the file's session seed, under the same signed lease a write presents. */
	clearSeed(input: SaveTarget & { leaseToken: string }): Promise<void>;
}

/** Thrown by a gateway when the file changed since `readOriginal`. */
export class StaleEtagError extends Error {}

/** Thrown by a gateway when the app refuses the lease token. */
export class LeaseRefusedError extends Error {}

export type SaveOutcome = 'saved' | 'lease-held' | 'lease-lost' | 'stale-etag';

export type SeedOutcome = 'cleared' | 'lease-held' | 'lease-lost' | 'room-active';

/**
 * Once the room is empty and its file was saved, the app's seed for the file
 * must stop describing the base the room was built from: the next opener
 * builds from the saved file. Run under the save lease, so a previous leader
 * cannot clear it after a newer one has saved.
 */
export async function clearRoomSeed(options: {
	roomId: string;
	fileId: number;
	actingUser: string;
	holder: string;
	lease: SaveLeaseStore;
	gateway: DocumentGateway;
	secret: string;
	ttlSeconds: number;
}): Promise<SeedOutcome> {
	const { roomId, holder, lease, gateway, secret, ttlSeconds } = options;
	const fence = await lease.acquire(holder, ttlSeconds);
	if (fence === null) return 'lease-held';
	try {
		if (!(await lease.isCurrent(holder, fence))) return 'lease-lost';
		const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
		const leaseToken = signSaveLease({ roomId, holder, fence, exp }, secret);
		try {
			await gateway.clearSeed({ roomId, fileId: options.fileId, actingUser: options.actingUser, leaseToken });
		} catch (error) {
			if (error instanceof LeaseRefusedError) return 'lease-lost';
			throw error;
		}
		return 'cleared';
	} finally {
		await lease.release(holder, fence);
	}
}

/**
 * Retries a seed clear that another holder's lease blocked or that lost its lease,
 * so an emptied room does not keep a stale seed because one attempt was unlucky.
 * `stillEmpty` is checked before every attempt: once a joiner is back in the room,
 * the seed is no longer the room's to clear, and the retry stops with 'room-active'.
 */
export async function clearRoomSeedWithRetry(
	options: Parameters<typeof clearRoomSeed>[0],
	retry: { attempts: number; delayMs: number; sleep: (ms: number) => Promise<void>; stillEmpty: () => boolean },
): Promise<SeedOutcome> {
	let outcome: SeedOutcome = 'lease-held';
	for (let attempt = 1; attempt <= retry.attempts; attempt++) {
		if (!retry.stillEmpty()) return 'room-active';
		outcome = await clearRoomSeed(options);
		if (outcome === 'cleared') return outcome;
		if (attempt < retry.attempts) await retry.sleep(retry.delayMs);
	}
	return outcome;
}

export interface SaveRunOptions extends SaveTarget {
	holder: string;
	doc: Y.Doc;
	lease: SaveLeaseStore;
	gateway: DocumentGateway;
	secret: string;
	ttlSeconds: number;
	/** Runs once the file holds `bytes` and the fence is recorded; the room's stored base is rebuilt from them. */
	onSaved?: (bytes: Uint8Array) => void;
	/**
	 * The file the room's state was built from. Serialization needs it, not the file as the last save left it:
	 * the engine refuses a base that differs from the bytes it opens (xlsx). `resolveBase` returns the recorded
	 * copy, or records `firstRead` when there is none yet.
	 */
	base?: { resolveBase(firstRead: Uint8Array): Promise<Uint8Array> };
}

/**
 * One save by the room's writer (PLAN.md §9.2-9.3): take the lease, read the
 * original, serialize the room, check the lease still holds, write through
 * the app, and only then record the fence as saved. The lease is released
 * whatever the outcome.
 */
export async function saveRoom(options: SaveRunOptions): Promise<SaveOutcome> {
	const saveId = randomUUID().slice(0, 8);
	const { roomId, fileId, actingUser, holder, doc, lease, gateway, secret, ttlSeconds } = options;
	const target = { roomId, fileId, actingUser };
	const fence = await lease.acquire(holder, ttlSeconds);
	if (fence === null) return 'lease-held';
	diagnostic(`save ${saveId} room ${roomId}: acquired fence=${fence} holder=${holder}`);
	try {
		const original = await gateway.readOriginal(target);
		diagnostic(`save ${saveId} room ${roomId}: read original bytes=${original.bytes.length} etag=${original.etag}`);
		const template = options.base ? await options.base.resolveBase(original.bytes) : original.bytes;
		const bytes = await serializeRoom(doc, template);
		diagnostic(`save ${saveId} room ${roomId}: serialized bytes=${bytes.length}`);
		const current = await lease.isCurrent(holder, fence);
		diagnostic(`save ${saveId} room ${roomId}: isCurrent=${current} fence=${fence}`);
		if (!current) {
			if (diagnosticsEnabled()) diagnostic(`save ${saveId} room ${roomId}: lease-lost holder=${holder} fence=${fence} row=${await lease.describe()}`);
			return 'lease-lost';
		}

		const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
		const leaseToken = signSaveLease({ roomId, holder, fence, exp }, secret);
		try {
			diagnostic(`save ${saveId} room ${roomId}: writeDocument start`);
			await gateway.writeDocument({ ...target, bytes, expectedEtag: original.etag, leaseToken });
			diagnostic(`save ${saveId} room ${roomId}: writeDocument done`);
		} catch (error) {
			diagnostic(`save ${saveId} room ${roomId}: writeDocument threw ${error instanceof Error ? error.name : String(error)}: ${error instanceof Error ? error.message : ''}`);
			if (error instanceof StaleEtagError) return 'stale-etag';
			if (error instanceof LeaseRefusedError) return 'lease-lost';
			throw error;
		}
		// The file is written at this point. A refusal here means the record
		// and the file disagree, which must surface rather than read as a lost lease.
		if (!(await lease.recordSave(fence))) {
			throw new Error(`room ${roomId}: save under fence ${fence} reached the file but was not recorded`);
		}
		diagnostic(`save ${saveId} room ${roomId}: recorded fence=${fence}`);
		options.onSaved?.(bytes);
		return 'saved';
	} finally {
		await lease.release(holder, fence);
		diagnostic(`save ${saveId} room ${roomId}: released fence=${fence}`);
	}
}
