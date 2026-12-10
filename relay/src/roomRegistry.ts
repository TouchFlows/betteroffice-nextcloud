import type { Pool } from 'mariadb';
import { Room } from './room.js';
import { RoomStore } from './store.js';

/**
 * Tracks in-memory `Room` instances by id. Room creation is async (it
 * rehydrates from MariaDB before any peer may join), so two near-simultaneous
 * first joiners for the same room must share one in-flight creation instead
 * of racing to create it twice -- `rooms` holds the `Promise<Room>` itself,
 * not just the resolved room, so a second caller awaits the same promise.
 */
export class RoomRegistry {
	private readonly rooms = new Map<string, Promise<Room>>();
	private readonly disposers = new Map<string, () => void | Promise<void>>();
	/** An evicted room's disposer still running (its final save and rebase); a rejoin waits for it. */
	private readonly closing = new Map<string, Promise<void>>();

	/** @param onCreate Runs once for each room created here; the disposer it returns runs when the room is evicted. */
	constructor(
		private readonly pool: Pool,
		private readonly onCreate?: (room: Room) => () => void | Promise<void>,
	) {}

	async get(roomId: string): Promise<Room> {
		await this.closing.get(roomId);
		let roomPromise = this.rooms.get(roomId);
		if (!roomPromise) {
			roomPromise = Room.create(roomId, new RoomStore(this.pool, roomId)).then((room) => {
				if (this.onCreate) this.disposers.set(roomId, this.onCreate(room));
				return room;
			});
			this.rooms.set(roomId, roomPromise);
			// Let a failed creation (e.g. a DB hiccup) be retried by the next joiner.
			roomPromise.catch(() => this.rooms.delete(roomId));
		}
		return roomPromise;
	}

	/**
	 * The room if it is live in this process, without creating one: presence
	 * must answer for a room nobody is connected to (an empty list) rather
	 * than instantiate it and rehydrate its whole update log.
	 */
	async peek(roomId: string): Promise<Room | null> {
		const roomPromise = this.rooms.get(roomId);
		if (!roomPromise) return null;
		try {
			return await roomPromise;
		} catch {
			return null;
		}
	}

	/** Drops a room that failed or emptied out, so the next join rehydrates fresh. */
	evict(roomId: string): Promise<void> {
		const roomPromise = this.rooms.get(roomId);
		const dispose = this.disposers.get(roomId);
		this.disposers.delete(roomId);
		this.rooms.delete(roomId);
		if (!roomPromise) return Promise.resolve();
		// The room's awareness timer keeps the process alive until destroy() stops it.
		const done = roomPromise
			.then(async (room) => {
				await dispose?.();
				room.destroy();
			})
			.catch((error: unknown) => console.error(`[relay] room ${roomId}: closing failed`, error));
		this.closing.set(roomId, done);
		void done.then(() => {
			if (this.closing.get(roomId) === done) this.closing.delete(roomId);
		});
		return done;
	}

	get size(): number {
		return this.rooms.size;
	}
}
