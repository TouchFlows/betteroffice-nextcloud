import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnostic, diagnosticsEnabled } from '../src/diagnostics.js';

function captureStderr(run: () => void): string[] {
	const lines: string[] = [];
	const original = console.error;
	console.error = (message: unknown) => lines.push(String(message));
	try {
		run();
	} finally {
		console.error = original;
	}
	return lines;
}

test('save diagnostics are off unless BETTEROFFICE_RELAY_DEBUG is exactly 1', () => {
	assert.equal(diagnosticsEnabled({}), false);
	assert.equal(diagnosticsEnabled({ BETTEROFFICE_RELAY_DEBUG: '0' }), false);
	assert.equal(diagnosticsEnabled({ BETTEROFFICE_RELAY_DEBUG: 'true' }), false);
	assert.equal(diagnosticsEnabled({ BETTEROFFICE_RELAY_DEBUG: '1' }), true);
});

test('diagnostic writes nothing when the flag is off, and a prefixed line when it is on', () => {
	assert.deepEqual(captureStderr(() => diagnostic('room r1: acquired', {})), []);
	assert.deepEqual(
		captureStderr(() => diagnostic('room r1: acquired', { BETTEROFFICE_RELAY_DEBUG: '1' })),
		['[relay-diag] room r1: acquired'],
	);
});
