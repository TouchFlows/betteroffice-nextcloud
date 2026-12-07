import type { Pool } from 'mariadb';

/**
 * The save lease for one room (PLAN.md §9.2): one designated writer at a
 * time, identified by a fencing token that rises on every grant. Each
 * condition is one conditional UPDATE, so two relays racing for the same
 * lease cannot both win it, and expiry is read from the database clock so
 * relay instances with skewed clocks agree on it.
 */
export class SaveLeaseStore {
	constructor(
		private readonly pool: Pool,
		readonly roomId: string,
	) {}

	async ensureLease(): Promise<void> {
		await this.pool.query('INSERT IGNORE INTO room_save_leases (room_id) VALUES (?)', [this.roomId]);
	}

	/** Grants the lease when no unexpired one is held. Returns the new fencing token, or null. */
	async acquire(holder: string, ttlSeconds: number): Promise<number | null> {
		await this.ensureLease();
		const conn = await this.pool.getConnection();
		try {
			await conn.beginTransaction();
			const granted = await conn.query(
				'UPDATE room_save_leases SET holder = ?, fence = fence + 1, expires_at = NOW(3) + INTERVAL ? SECOND ' +
					'WHERE room_id = ? AND (holder IS NULL OR expires_at < NOW(3))',
				[holder, ttlSeconds, this.roomId],
			);
			let fence: number | null = null;
			if (granted.affectedRows === 1) {
				const [row] = await conn.query('SELECT fence FROM room_save_leases WHERE room_id = ?', [this.roomId]);
				fence = Number(row.fence);
			}
			await conn.commit();
			return fence;
		} catch (error) {
			await conn.rollback();
			throw error;
		} finally {
			conn.release();
		}
	}

	/** Extends the lease only for its current holder, at its current fence, while it is still unexpired. */
	async renew(holder: string, fence: number, ttlSeconds: number): Promise<boolean> {
		const result = await this.pool.query(
			'UPDATE room_save_leases SET expires_at = NOW(3) + INTERVAL ? SECOND ' +
				'WHERE room_id = ? AND holder = ? AND fence = ? AND expires_at >= NOW(3)',
			[ttlSeconds, this.roomId, holder, fence],
		);
		return result.affectedRows === 1;
	}

	/** Gives the lease up, so the next holder can take it without waiting for expiry. */
	async release(holder: string, fence: number): Promise<boolean> {
		const result = await this.pool.query(
			'UPDATE room_save_leases SET holder = NULL, expires_at = NULL WHERE room_id = ? AND holder = ? AND fence = ?',
			[this.roomId, holder, fence],
		);
		return result.affectedRows === 1;
	}

	/** DIAGNOSTIC: the lease row as the database sees it right now. */
	async describe(): Promise<string> {
		const rows = await this.pool.query(
			'SELECT fence, saved_fence, holder, expires_at, NOW(3) AS now FROM room_save_leases WHERE room_id = ?',
			[this.roomId],
		);
		return JSON.stringify(rows[0] ?? null, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
	}

	/** True while `holder` holds the lease at `fence` and it has not expired. The save path checks this before writing. */
	async isCurrent(holder: string, fence: number): Promise<boolean> {
		const rows = await this.pool.query(
			'SELECT 1 FROM room_save_leases WHERE room_id = ? AND holder = ? AND fence = ? AND expires_at >= NOW(3)',
			[this.roomId, holder, fence],
		);
		return rows.length === 1;
	}

	/**
	 * Records that a save made under `fence` reached the file. Refused unless
	 * `fence` is still the newest grant, so a previous leader's late save
	 * cannot move the record back.
	 */
	async recordSave(fence: number): Promise<boolean> {
		const result = await this.pool.query(
			'UPDATE room_save_leases SET saved_fence = ? WHERE room_id = ? AND fence = ? AND saved_fence <= ?',
			[fence, this.roomId, fence, fence],
		);
		return result.affectedRows === 1;
	}

	async savedFence(): Promise<number> {
		const [row] = await this.pool.query('SELECT saved_fence FROM room_save_leases WHERE room_id = ?', [this.roomId]);
		return Number(row?.saved_fence ?? 0);
	}
}
