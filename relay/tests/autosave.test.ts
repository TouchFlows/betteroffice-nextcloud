import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { Autosaver, type AutosaveOptions } from '../src/autosave.js';
import type { LiveSaveOutcome } from '../src/saveRun.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAST: AutosaveOptions = { debounceMs: 30, maxIntervalMs: 200, maxRetries: 2 };

/** Replies with the scripted outcomes in order, then 'saved'. Counts every attempt. */
function scripted(outcomes: LiveSaveOutcome[] = []): { attempts: number; save: () => Promise<LiveSaveOutcome> } {
	const script = { attempts: 0, save: async (): Promise<LiveSaveOutcome> => {
		script.attempts += 1;
		return outcomes.shift() ?? 'saved';
	} };
	return script;
}

function edit(doc: Y.Doc): void {
	doc.getText('body').insert(0, 'x');
}

test('a burst of edits is saved once, after the debounce', async () => {
	const doc = new Y.Doc();
	const save = scripted();
	const autosaver = new Autosaver(doc, save.save, FAST, () => {});
	autosaver.start();
	try {
		edit(doc);
		edit(doc);
		edit(doc);
		await sleep(120);
		assert.equal(save.attempts, 1);
	} finally {
		autosaver.stop();
	}
});

test('edits that never go quiet are still saved within the maximum interval', async () => {
	const doc = new Y.Doc();
	const save = scripted();
	const autosaver = new Autosaver(doc, save.save, FAST, () => {});
	autosaver.start();
	try {
		// Each edit lands before the 30 ms debounce could fire, so only the maximum interval can save during the loop.
		for (let i = 0; i < 25; i += 1) {
			edit(doc);
			await sleep(10);
		}
		assert.ok(save.attempts >= 1, 'a save happened while edits were still arriving');
		await sleep(80);
		assert.ok(save.attempts >= 2, 'the edits after the first save were saved too');
	} finally {
		autosaver.stop();
	}
});

test('nothing is saved while nothing has changed', async () => {
	const save = scripted();
	const autosaver = new Autosaver(new Y.Doc(), save.save, FAST, () => {});
	autosaver.start();
	try {
		await sleep(100);
		assert.equal(save.attempts, 0);
	} finally {
		autosaver.stop();
	}
});

test('a refused save is retried, and the edit is clean once a retry succeeds', async () => {
	const doc = new Y.Doc();
	const save = scripted(['lease-held']);
	const autosaver = new Autosaver(doc, save.save, FAST, () => {});
	autosaver.start();
	try {
		edit(doc);
		await sleep(150);
		assert.equal(save.attempts, 2);
		await sleep(150);
		assert.equal(save.attempts, 2, 'a clean document is not saved again');
	} finally {
		autosaver.stop();
	}
});

test('retries stop after the limit and resume on the next edit', async () => {
	const doc = new Y.Doc();
	const save = scripted(['lease-held', 'lease-held', 'lease-held']);
	const autosaver = new Autosaver(doc, save.save, FAST, () => {});
	autosaver.start();
	try {
		edit(doc);
		await sleep(300);
		assert.equal(save.attempts, 3, 'the first attempt and two retries, then no more');
		edit(doc);
		await sleep(100);
		assert.equal(save.attempts, 4, 'a new edit starts a fresh attempt');
	} finally {
		autosaver.stop();
	}
});

test('a thrown save error is logged and retried', async () => {
	const doc = new Y.Doc();
	const logged: string[] = [];
	let attempts = 0;
	const autosaver = new Autosaver(
		doc,
		async () => {
			attempts += 1;
			if (attempts === 1) throw new Error('database unavailable');
			return 'saved';
		},
		FAST,
		(message) => logged.push(message),
	);
	autosaver.start();
	try {
		edit(doc);
		await sleep(150);
		assert.equal(attempts, 2);
		assert.ok(logged.some((message) => message.includes('database unavailable')));
	} finally {
		autosaver.stop();
	}
});

test('stop cancels a pending save and ignores later edits', async () => {
	const doc = new Y.Doc();
	const save = scripted();
	const autosaver = new Autosaver(doc, save.save, FAST, () => {});
	autosaver.start();
	edit(doc);
	autosaver.stop();
	edit(doc);
	await sleep(120);
	assert.equal(save.attempts, 0);
});

test('stop(true) saves an unsaved edit before it resolves', async () => {
	const doc = new Y.Doc();
	const save = scripted();
	const finalSave = scripted();
	const autosaver = new Autosaver(doc, save.save, { debounceMs: 1_000, maxIntervalMs: 5_000, maxRetries: 0 }, () => {}, finalSave.save);
	autosaver.start();
	edit(doc);

	await autosaver.stop(true);

	assert.equal(finalSave.attempts, 1);
	assert.equal(save.attempts, 0, 'the debounce never fired, so only the final save ran');
});

test('stop(true) saves nothing when nothing is unsaved', async () => {
	const doc = new Y.Doc();
	const finalSave = scripted();
	const autosaver = new Autosaver(doc, scripted().save, FAST, () => {}, finalSave.save);
	autosaver.start();

	await autosaver.stop(true);

	assert.equal(finalSave.attempts, 0);
});

test('stop() without saveFirst leaves an unsaved edit for the next writer', async () => {
	const doc = new Y.Doc();
	const finalSave = scripted();
	const autosaver = new Autosaver(doc, scripted().save, { debounceMs: 1_000, maxIntervalMs: 5_000, maxRetries: 0 }, () => {}, finalSave.save);
	autosaver.start();
	edit(doc);

	await autosaver.stop();

	assert.equal(finalSave.attempts, 0);
});

test('a failed final save is logged and does not throw out of stop', async () => {
	const doc = new Y.Doc();
	const logged: string[] = [];
	const autosaver = new Autosaver(
		doc,
		scripted().save,
		{ debounceMs: 1_000, maxIntervalMs: 5_000, maxRetries: 0 },
		(message) => logged.push(message),
		async () => 'lease-held',
	);
	autosaver.start();
	edit(doc);

	await autosaver.stop(true);

	assert.ok(logged.some((message) => message.includes('save before close: lease-held')));
});

test('a stale ETag stops autosave, reports the conflict once, and makes no further attempts', async () => {
	const doc = new Y.Doc();
	const save = scripted(['stale-etag']);
	const conflicts: string[] = [];
	const autosaver = new Autosaver(doc, save.save, FAST, () => {}, undefined, () => conflicts.push('conflict'));
	autosaver.start();
	try {
		edit(doc);
		await sleep(150);
		assert.equal(save.attempts, 1, 'a conflict is not retried');
		assert.deepEqual(conflicts, ['conflict']);

		edit(doc);
		await sleep(150);
		assert.equal(save.attempts, 1, 'edits after a conflict do not schedule another save');
		assert.deepEqual(conflicts, ['conflict']);
	} finally {
		autosaver.stop();
	}
});

test('stop(true) does not retry a save into a conflict', async () => {
	const doc = new Y.Doc();
	const save = scripted(['stale-etag']);
	const finalSave = scripted(['stale-etag']);
	const autosaver = new Autosaver(doc, save.save, FAST, () => {}, () => finalSave.save());
	autosaver.start();
	edit(doc);
	await sleep(150);
	await autosaver.stop(true);
	assert.equal(finalSave.attempts, 0, 'the closing save is skipped once the room is in conflict');
});
