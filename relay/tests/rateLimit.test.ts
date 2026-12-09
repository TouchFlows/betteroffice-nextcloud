import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TokenBucket } from '../src/rateLimit.js';

function clock(start = 0): { now: () => number; advance: (ms: number) => void } {
	let time = start;
	return { now: () => time, advance: (ms) => (time += ms) };
}

test('a bucket admits its capacity at once, then refuses', () => {
	const bucket = new TokenBucket(3, 1, clock().now);
	assert.deepEqual([bucket.take(), bucket.take(), bucket.take(), bucket.take()], [true, true, true, false]);
});

test('a bucket refills at its rate and never holds more than its capacity', () => {
	const time = clock();
	const bucket = new TokenBucket(2, 1, time.now);
	bucket.take();
	bucket.take();
	assert.equal(bucket.take(), false);
	time.advance(1000);
	assert.equal(bucket.take(), true);
	assert.equal(bucket.take(), false);
	time.advance(60_000);
	assert.deepEqual([bucket.take(), bucket.take(), bucket.take()], [true, true, false]);
});
