/**
 * A token bucket: holds up to `capacity` tokens, refilled at `refillPerSecond`.
 * `take()` spends one token and reports whether one was there to spend.
 */
export class TokenBucket {
	private tokens: number;
	private updatedAt: number;

	constructor(
		private readonly capacity: number,
		private readonly refillPerSecond: number,
		private readonly now: () => number = Date.now,
	) {
		this.tokens = capacity;
		this.updatedAt = now();
	}

	take(): boolean {
		const current = this.now();
		const elapsedSeconds = (current - this.updatedAt) / 1000;
		this.tokens = Math.min(this.capacity, this.tokens + elapsedSeconds * this.refillPerSecond);
		this.updatedAt = current;
		if (this.tokens < 1) return false;
		this.tokens -= 1;
		return true;
	}
}
