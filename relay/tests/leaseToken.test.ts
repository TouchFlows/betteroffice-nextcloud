import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LeaseTokenError, signSaveLease, verifySaveLease } from '../src/leaseToken.js';

const secret = 'test-secret';
const claims = { roomId: 'room-1', holder: 'relay-worker', fence: 3, exp: 2_000_000_000 };

test('a validly signed, unexpired save lease verifies and returns its claims', () => {
	assert.deepEqual(verifySaveLease(signSaveLease(claims, secret), secret, 1_000), claims);
});

test('a lease signed with another secret is rejected as a bad signature', () => {
	const token = signSaveLease(claims, 'other-secret');
	assert.throws(() => verifySaveLease(token, secret, 1_000), (error: unknown) =>
		error instanceof LeaseTokenError && error.reason === 'bad-signature',
	);
});

test('an expired lease is rejected even with a valid signature', () => {
	const token = signSaveLease({ ...claims, exp: 500 }, secret);
	assert.throws(() => verifySaveLease(token, secret, 1_000), (error: unknown) =>
		error instanceof LeaseTokenError && error.reason === 'expired',
	);
});

test('a lease with a fence below 1, or a missing claim, is rejected as malformed', () => {
	for (const bad of [{ ...claims, fence: 0 }, { ...claims, holder: undefined }]) {
		const token = signSaveLease(bad as typeof claims, secret);
		assert.throws(() => verifySaveLease(token, secret, 1_000), (error: unknown) =>
			error instanceof LeaseTokenError && error.reason === 'malformed',
		);
	}
});

test('a token without three segments is rejected as malformed', () => {
	assert.throws(() => verifySaveLease('not-a-token', secret, 1_000), (error: unknown) =>
		error instanceof LeaseTokenError && error.reason === 'malformed',
	);
});
