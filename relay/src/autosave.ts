import { randomUUID } from 'node:crypto';
import type { Pool } from 'mariadb';
import type { Doc, Transaction } from 'yjs';
import type { SaveConfig } from './config.js';
import type { Room } from './room.js';
import { diagnosticsEnabled } from './diagnostics.js';
import { HttpDocumentGateway } from './saveGateway.js';
import { SaveLeaseStore } from './saveLease.js';
import { RoomStore } from './store.js';
import { saveAs, saveLiveRoom, type LiveSaveOutcome, type SaveDeps } from './saveRun.js';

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
}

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
		if (!saveFirst || this.dirtySince === null || !this.saveOnStop || this.conflicted) return;
		try {
			const outcome = await withTimeout(this.saveOnStop(), this.options.saveTimeoutMs);
			if (outcome !== 'saved') this.log(`[relay] save before close: ${outcome}`);
		} catch (error) {
			this.log(`[relay] save before close failed: ${error instanceof Error ? error.message : String(error)}`);
		}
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
		let next: number | null = null;
		try {
			if (diagnosticsEnabled()) this.log(`[relay-diag] autosave attempt start edits=${editsAtStart}`);
			const outcome = await withTimeout(this.save(), this.options.saveTimeoutMs);
			if (diagnosticsEnabled()) this.log(`[relay-diag] autosave attempt outcome=${outcome}`);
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

/** Starts autosave for a room. Returns the handle that stops it when the room is evicted. */
export function attachAutosave(room: Room, pool: Pool, config: SaveConfig): Autosaver {
	const deps: SaveDeps = {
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
	);
	if (room.conflicted) autosaver.startConflicted();
	autosaver.start();
	return autosaver;
}
