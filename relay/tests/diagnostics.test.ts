import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import { applyBrowserDiagnosticsControl, diagnostic, diagnosticsEnabled, parseDiagnosticsControl, setBrowserDiagnostics } from '../src/diagnostics.js';

afterEach(() => setBrowserDiagnostics(null));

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

test('a browser switch overrides the environment in both directions until it is reset', () => {
	setBrowserDiagnostics(true);
	assert.equal(diagnosticsEnabled({}), true);
	setBrowserDiagnostics(false);
	assert.equal(diagnosticsEnabled({ BETTEROFFICE_RELAY_DEBUG: '1' }), false);
	setBrowserDiagnostics(null);
	assert.equal(diagnosticsEnabled({ BETTEROFFICE_RELAY_DEBUG: '1' }), true);
});

test('only a well-formed diagnostics control frame is read as a switch', () => {
	assert.equal(parseDiagnosticsControl(Buffer.from('{"type":"diagnostics","enabled":true}')), true);
	assert.equal(parseDiagnosticsControl(Buffer.from('{"type":"diagnostics","enabled":false}')), false);
	assert.equal(parseDiagnosticsControl(Buffer.from('{"type":"diagnostics","enabled":"yes"}')), null);
	assert.equal(parseDiagnosticsControl(Buffer.from('{"type":"other","enabled":true}')), null);
	assert.equal(parseDiagnosticsControl(Buffer.from('not json')), null);
	assert.equal(parseDiagnosticsControl(Buffer.from('null')), null);
});

test('a writer can switch the browser diagnostics on and off', () => {
	assert.equal(applyBrowserDiagnosticsControl('write', Buffer.from('{"type":"diagnostics","enabled":true}')), 'applied');
	assert.equal(diagnosticsEnabled({}), true);
	assert.equal(applyBrowserDiagnosticsControl('write', Buffer.from('{"type":"diagnostics","enabled":false}')), 'applied');
	assert.equal(diagnosticsEnabled({}), false);
});

test('a read-only viewer cannot switch the process-wide diagnostics on', () => {
	assert.equal(applyBrowserDiagnosticsControl('read', Buffer.from('{"type":"diagnostics","enabled":true}')), 'ignored');
	assert.equal(diagnosticsEnabled({}), false);
});

test('a malformed diagnostics frame is reported, not applied', () => {
	assert.equal(applyBrowserDiagnosticsControl('write', Buffer.from('not json')), 'malformed');
	assert.equal(diagnosticsEnabled({}), false);
});
