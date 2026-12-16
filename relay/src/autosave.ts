import { randomUUID } from 'node:crypto';
import type { Pool } from 'mariadb';
import type { Doc, Transaction } from 'yjs';
import type { SaveConfig } from './config.js';
import type { Room } from './room.js';
import { diagnostic, diagnosticsEnabled } from './diagnostics.js';
import { HttpDocumentGateway } from './saveGateway.js';
import { SaveLeaseStore } from './saveLease.js';
import { RoomStore } from './store.js';
import { clearRoomSeedWithRetry, saveAs, saveLiveRoom, type LiveSaveOutcome, type SaveDeps } from './saveRun.js';
import { collaborationBaseFor } from './saveWorker.js';

/** How often an emptied room retries its seed clear when the save lease is busy or lost. */
export const SEED_CLEAR_RETRY = { attempts: 5, delayMs: 2_000 } as const;

/** One holder per process: a restart is a new holder, and the old process's lease simply expires. */
const HOLDER = `relay-${randomUUID()}`;

export interface AutosaveOptions {
	/** Save this long after the last edit. */
	debounceMs: number;
	/** Never leave an edit unsaved for longer than this, however busy the editing is. */
	maxIntervalMs: number;
	/** Failed attempts retried with a doubling delay before waiting for the next edit. */
	maxRetries: number;
	/** A save still running after this is abandoned as failed, so a hung save cannot block autosave or stop. */
	saveTimeoutMs: number;
	/** How stop(true) retries a final save that the lease refused, before it gives up and logs. */
	stopSaveRetry?: { attempts: number; delayMs: number };
}

const DEFAULT_STOP_SAVE_RETRY = { attempts: 5, delayMs: 2_000 } as const;

/** Rejects if `work` has not settled within `ms`. The work itself is left to finish or fail on its own. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`save did not finish within ${ms} ms`)), ms);
	});
	return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Saves a live room after its edits settle, and at the latest one maximum
 * interval after the first unsaved edit (PLAN.md §9.4). A save that does not
 * succeed is retried with backoff. A stale ETag is also retried, so the write
 * is repeated, but it never overwrites the file: the app refuses it (§9.5).
 */
export class Autosaver {
	private dirtySince: number | null = null;
	private edits = 0;
	private failures = 0;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private inFlight = false;
	private current: Promise<void> | undefined;
	private stopped = false;
	private conflicted = false;

	/**
	 * @param saveOnStop Makes the one save `stop(true)` runs, for the last editor leaving. Retried
	 * like any other save only by the caller; it runs once here.
	 */
	constructor(
		private readonly doc: Doc,
		private readonly save: () => Promise<LiveSaveOutcome>,
		private readonly options: AutosaveOptions,
		private readonly log: (message: string) => void = (message) => console.error(message),
		private readonly saveOnStop?: () => Promise<LiveSaveOutcome>,
		private readonly onConflict?: () => void,
		/** Runs when stop leaves no unsaved edit, so the room's stored base can follow the saved file. */
		private readonly afterStop?: () => Promise<void>,
	) {}

	start(): void {
		this.doc.on('update', this.onUpdate);
	}

	/**
	 * Stops autosave. An attempt already running is awaited. With `saveFirst`, an
	 * unsaved edit is then saved before this resolves, so the last editor leaving
	 * does not take its edits with it (§9.4).
	 */
	async stop(saveFirst = false): Promise<void> {
		this.stopped = true;
		clearTimeout(this.timer);
		this.doc.off('update', this.onUpdate);
		await this.current;
		if (saveFirst && this.dirtySince !== null && this.saveOnStop && !this.conflicted) {
			const retry = this.options.stopSaveRetry ?? DEFAULT_STOP_SAVE_RETRY;
			try {
				for (let attempt = 1; attempt <= retry.attempts; attempt++) {
					const outcome = await withTimeout(this.saveOnStop(), this.options.saveTimeoutMs);
					if (outcome === 'saved') {
						this.dirtySince = null;
						break;
					}
					// Only a busy or lost lease is worth waiting out; a stale ETag will not clear by itself.
					const transient = outcome === 'lease-held' || outcome === 'lease-lost';
					if (!transient || attempt === retry.attempts) {
						this.log(`[relay] save before close: ${outcome}`);
						break;
					}
					await new Promise((resolve) => setTimeout(resolve, retry.delayMs));
				}
			} catch (error) {
				this.log(`[relay] save before close failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		if (this.dirtySince === null) await this.afterStop?.();
	}

	/**
	 * Saves the room now, for an editor's Save. It writes even with no unsaved
	 * edit, because the editor asked for it.
	 */
	async saveNow(): Promise<LiveSaveOutcome> {
		if (this.conflicted) return 'stale-etag';
		await this.current;
		const outcome = await withTimeout(this.save(), this.options.saveTimeoutMs);
		if (outcome === 'saved') {
			this.dirtySince = null;
			this.failures = 0;
		} else if (outcome === 'stale-etag') {
			this.enterConflict();
		}
		return outcome;
	}

	private readonly onUpdate = (_update: Uint8Array, _origin: unknown, _doc: Doc, transaction: Transaction): void => {
		if (this.stopped || this.conflicted) return;
		// The first update into an empty room is the seed arriving from the editor, not an
		// edit. Saving it would only re-serialize the file the room was seeded from.
		if (transaction.beforeState.size === 0) return;
		this.edits += 1;
		this.failures = 0;
		this.dirtySince ??= Date.now();
		this.schedule(this.options.debounceMs);
	};

	private schedule(delayMs: number): void {
		let wait = delayMs;
		if (this.dirtySince !== null) {
			wait = Math.min(wait, Math.max(0, this.dirtySince + this.options.maxIntervalMs - Date.now()));
		}
		clearTimeout(this.timer);
		this.timer = setTimeout(() => this.flush(), wait);
	}

	private flush(): void {
		if (this.stopped || this.dirtySince === null || this.inFlight) return;
		this.current = this.attempt();
	}

	private async attempt(): Promise<void> {
		this.inFlight = true;
		const editsAtStart = this.edits;
		// Pairs each debounce or retry attempt's start line with its outcome. Saves run by stop or the editor's Save are not attempts and carry their own id in saveRun.
		const attemptId = randomUUID().slice(0, 8);
		let next: number | null = null;
		try {
			if (diagnosticsEnabled()) this.log(`[relay-diag] autosave attempt ${attemptId} start edits=${editsAtStart}`);
			const outcome = await withTimeout(this.save(), this.options.saveTimeoutMs);
			if (diagnosticsEnabled()) this.log(`[relay-diag] autosave attempt ${attemptId} outcome=${outcome}`);
			if (outcome === 'stale-etag') {
				// The file changed outside the room (PLAN.md §9.5). Retrying cannot succeed
				// until a person decides what to do, so autosave stops and the state is kept.
				this.enterConflict();
			} else if (outcome === 'saved') {
				this.failures = 0;
				// Edits that arrived while saving schedule their own save; only a save that
				// covered everything clears the unsaved mark.
				if (this.edits === editsAtStart) this.dirtySince = null;
				if (this.dirtySince !== null) next = this.options.debounceMs;
			} else {
				this.log(`[relay] autosave not saved: ${outcome}`);
				next = this.backoff();
			}
		} catch (error) {
			this.log(`[relay] autosave failed: ${error instanceof Error ? error.message : String(error)}`);
			next = this.backoff();
		} finally {
			this.inFlight = false;
		}
		if (next !== null && !this.stopped) this.schedule(next);
	}

	/** For a room already conflicted in storage: edits wait for a user decision instead of saving. */
	startConflicted(): void {
		this.conflicted = true;
	}

	private enterConflict(): void {
		this.conflicted = true;
		clearTimeout(this.timer);
		this.log('[relay] autosave stopped: the file changed outside the room; the collaborative state is kept');
		this.onConflict?.();
	}

	/** Doubling delay after each failure, capped at the maximum interval; null once the retries run out. */
	private backoff(): number | null {
		this.failures += 1;
		if (this.failures > this.options.maxRetries) {
			this.log(`[relay] autosave gave up after ${this.options.maxRetries} retries; waiting for the next edit`);
			return null;
		}
		return Math.min(this.options.debounceMs * 2 ** (this.failures - 1), this.options.maxIntervalMs);
	}
}

/**
 * Makes the room's stored state and base come from `saved`, the file the last save wrote. Only for a room with
 * no connected editor: their item IDs would not exist in a fresh base. Returns false when the format has no base.
 */
export async function rebaseStoredBase(store: RoomStore, saved: Uint8Array): Promise<boolean> {
	const base = await collaborationBaseFor(saved);
	if (base === null) return false;
	await store.checkpoint(base);
	await store.replaceBase(saved);
	return true;
}

/** Starts autosave for a room. Returns the handle that stops it when the room is evicted. */
export function attachAutosave(room: Room, pool: Pool, config: SaveConfig): Autosaver {
	let lastSaved = null as Uint8Array | null;
	const deps: SaveDeps = {
		// Durable, so a save after a restart still serializes against the base the room was built from.
		base: new RoomStore(pool, room.id),
		onSaved: (bytes) => {
			lastSaved = bytes;
		},
		holder: HOLDER,
		lease: new SaveLeaseStore(pool, room.id),
		gateway: new HttpDocumentGateway({
			baseUrl: config.appBaseUrl,
			secret: config.sharedSecret,
			ttlSeconds: config.ttlSeconds,
		}),
		secret: config.sharedSecret,
		ttlSeconds: config.ttlSeconds,
	};
	const autosaver = new Autosaver(
		room.doc,
		() => saveLiveRoom(room, deps),
		{
			debounceMs: config.debounceSeconds * 1000,
			maxIntervalMs: config.maxIntervalSeconds * 1000,
			maxRetries: config.maxRetries,
			saveTimeoutMs: config.saveTimeoutSeconds * 1000,
		},
		undefined,
		// After the last editor leaves, the save names the last writer, not a connected one.
		() => saveAs(room.doc, room.lastWriterTarget, deps),
		() => {
			room.markConflicted();
			new RoomStore(pool, room.id).setStatus('conflict').catch((error: unknown) =>
				console.error(`[relay] room ${room.id}: could not record the conflict`, error),
			);
		},
		// Once the room is empty, the stored base must match the file the last save wrote. Otherwise the
		// next editor opens that file against a base from before the save and refuses it (xlsx/pptx).
		async () => {
			if (lastSaved === null || room.conflicted || room.isFailed) return;
			if (await rebaseStoredBase(new RoomStore(pool, room.id), lastSaved)) diagnostic(`room ${room.id}: rebased stored base`);
			// Live rooms keep their seed, so a joiner opens the base they were built from; only an empty room clears it.
			const target = room.lastWriterTarget;
			if (!target) return;
			const outcome = await clearRoomSeedWithRetry(
				{ ...target, ...deps, holder: deps.holder },
				{
					...SEED_CLEAR_RETRY,
					sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
					stillEmpty: () => room.isEmpty,
				},
			);
			if (outcome !== 'cleared' && outcome !== 'room-active') console.warn(`[relay] room ${room.id}: session seed not cleared (${outcome}); the next opener may refuse the file`);
		},
	);
	if (room.conflicted) autosaver.startConflicted();
	autosaver.start();
	return autosaver;
}
