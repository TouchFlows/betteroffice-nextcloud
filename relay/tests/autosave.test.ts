import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as Y from 'yjs';
import { Autosaver, type AutosaveOptions } from '../src/autosave.js';
import { setBrowserDiagnostics } from '../src/diagnostics.js';
import type { LiveSaveOutcome } from '../src/saveRun.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAST: AutosaveOptions = { debounceMs: 30, maxIntervalMs: 200, maxRetries: 2, saveTimeoutMs: 1_000 };

/** Replies with the scripted outcomes in order, then 'saved'. Counts every attempt. */
function scripted(outcomes: LiveSaveOutcome[] = []): { attempts: number; save: () => Promise<LiveSaveOutcome> } {
	const script = { attempts: 0, save: async (): Promise<LiveSaveOutcome> => {
		script.attempts += 1;
		return outcomes.shift() ?? 'saved';
	} };
	return script;
}

/** A room that already holds its seed, as one a client has synced into: edits to it are real edits. */
function seededDoc(): Y.Doc {
	const source = new Y.Doc();
	source.getText('body').insert(0, 'seed');
	const doc = new Y.Doc();
	Y.applyUpdate(doc, Y.encodeStateAsUpdate(source));
	return doc;
}

function edit(doc: Y.Doc): void {
	doc.getText('body').insert(0, 'x');
}

test('a burst of edits is saved once, after the debounce', async () => {
	const doc = seededDoc();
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
		await autosaver.stop();
	}
});

test('edits that never go quiet are still saved within the maximum interval', async () => {
	const doc = seededDoc();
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
		await autosaver.stop();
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
		await autosaver.stop();
	}
});

test('a refused save is retried, and the edit is clean once a retry succeeds', async () => {
	const doc = seededDoc();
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
		await autosaver.stop();
	}
});

test('retries stop after the limit and resume on the next edit', async () => {
	const doc = seededDoc();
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
		await autosaver.stop();
	}
});

test('a thrown save error is logged and retried', async () => {
	const doc = seededDoc();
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
		await autosaver.stop();
	}
});

test('stop cancels a pending save and ignores later edits', async () => {
	const doc = seededDoc();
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
	const doc = seededDoc();
	const save = scripted();
	const finalSave = scripted();
	const autosaver = new Autosaver(doc, save.save, { debounceMs: 1_000, maxIntervalMs: 5_000, maxRetries: 0, saveTimeoutMs: 1_000 }, () => {}, finalSave.save);
	autosaver.start();
	edit(doc);

	await autosaver.stop(true);

	assert.equal(finalSave.attempts, 1);
	assert.equal(save.attempts, 0, 'the debounce never fired, so only the final save ran');
});

test('stop(true) saves nothing when nothing is unsaved', async () => {
	const doc = seededDoc();
	const finalSave = scripted();
	const autosaver = new Autosaver(doc, scripted().save, FAST, () => {}, finalSave.save);
	autosaver.start();

	await autosaver.stop(true);

	assert.equal(finalSave.attempts, 0);
});

test('stop() without saveFirst leaves an unsaved edit for the next writer', async () => {
	const doc = seededDoc();
	const finalSave = scripted();
	const autosaver = new Autosaver(doc, scripted().save, { debounceMs: 1_000, maxIntervalMs: 5_000, maxRetries: 0, saveTimeoutMs: 1_000 }, () => {}, finalSave.save);
	autosaver.start();
	edit(doc);

	await autosaver.stop();

	assert.equal(finalSave.attempts, 0);
});

test('a failed final save is logged and does not throw out of stop', async () => {
	const doc = seededDoc();
	const logged: string[] = [];
	const autosaver = new Autosaver(
		doc,
		scripted().save,
		{ debounceMs: 1_000, maxIntervalMs: 5_000, maxRetries: 0, saveTimeoutMs: 1_000 },
		(message) => logged.push(message),
		async () => 'lease-held',
	);
	autosaver.start();
	edit(doc);

	await autosaver.stop(true);

	assert.ok(logged.some((message) => message.includes('save before close: lease-held')));
});

test('a stale ETag stops autosave, reports the conflict once, and makes no further attempts', async () => {
	const doc = seededDoc();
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
		await autosaver.stop();
	}
});

test('stop(true) does not retry a save into a conflict', async () => {
	const doc = seededDoc();
	const save = scripted(['stale-etag']);
	const finalSave = scripted(['stale-etag']);
	const autosaver = new Autosaver(doc, save.save, FAST, () => {}, () => finalSave.save());
	autosaver.start();
	edit(doc);
	await sleep(150);
	await autosaver.stop(true);
	assert.equal(finalSave.attempts, 0, 'the closing save is skipped once the room is in conflict');
});

test('a save that never finishes is abandoned after the timeout, logged, and retried', async () => {
	const doc = seededDoc();
	const logged: string[] = [];
	let attempts = 0;
	const autosaver = new Autosaver(
		doc,
		async () => {
			attempts += 1;
			if (attempts === 1) return new Promise<LiveSaveOutcome>(() => {});
			return 'saved';
		},
		{ ...FAST, saveTimeoutMs: 50 },
		(message) => logged.push(message),
	);
	autosaver.start();
	try {
		edit(doc);
		await sleep(250);
		assert.equal(attempts, 2);
		assert.ok(logged.some((message) => message.includes('did not finish within 50 ms')));
	} finally {
		await autosaver.stop();
	}
});

test('stop(true) returns even when the final save never finishes', async () => {
	const doc = seededDoc();
	const logged: string[] = [];
	const autosaver = new Autosaver(
		doc,
		scripted().save,
		{ debounceMs: 1_000, maxIntervalMs: 5_000, maxRetries: 0, saveTimeoutMs: 50 },
		(message) => logged.push(message),
		() => new Promise<LiveSaveOutcome>(() => {}),
	);
	autosaver.start();
	edit(doc);
	const outcome = await Promise.race([autosaver.stop(true).then(() => 'stopped'), sleep(1_000).then(() => 'hung')]);
	assert.equal(outcome, 'stopped');
	assert.ok(logged.some((message) => message.includes('save before close failed')));
});

test('the seed arriving in an empty room is not an edit, so nothing is saved', async () => {
	const source = new Y.Doc();
	source.getText('body').insert(0, 'seed');
	const doc = new Y.Doc();
	const save = scripted();
	const autosaver = new Autosaver(doc, save.save, FAST, () => {});
	autosaver.start();
	try {
		Y.applyUpdate(doc, Y.encodeStateAsUpdate(source));
		await sleep(120);
		assert.equal(save.attempts, 0);
	} finally {
		await autosaver.stop();
	}
});

test('afterStop runs once the final save has stored the room', async () => {
	const doc = seededDoc();
	const finalSave = scripted();
	let afterStops = 0;
	const autosaver = new Autosaver(doc, scripted().save, FAST, () => {}, finalSave.save, undefined, async () => {
		afterStops += 1;
	});
	autosaver.start();
	edit(doc);

	await autosaver.stop(true);

	assert.equal(finalSave.attempts, 1);
	assert.equal(afterStops, 1);
});

const QUICK_STOP_RETRY = { attempts: 5, delayMs: 1 } as const;

test('stop(true) retries a final save the lease refused, so the emptied room still gets its seed clear', async () => {
	const doc = seededDoc();
	const finalSave = scripted(['lease-held', 'lease-lost']);
	let afterStops = 0;
	const autosaver = new Autosaver(doc, scripted().save, { ...FAST, stopSaveRetry: QUICK_STOP_RETRY }, () => {}, finalSave.save, undefined, async () => {
		afterStops += 1;
	});
	autosaver.start();
	edit(doc);

	await autosaver.stop(true);

	assert.equal(finalSave.attempts, 3, 'two refusals, then the save that stores the room');
	assert.equal(afterStops, 1, 'the clear runs once the save has stored the room');
});

test('stop(true) does not retry a final save into a stale ETag', async () => {
	const doc = seededDoc();
	const finalSave = scripted(['stale-etag']);
	let afterStops = 0;
	const autosaver = new Autosaver(doc, scripted().save, { ...FAST, stopSaveRetry: QUICK_STOP_RETRY }, () => {}, finalSave.save, undefined, async () => {
		afterStops += 1;
	});
	autosaver.start();
	edit(doc);

	await autosaver.stop(true);

	assert.equal(finalSave.attempts, 1);
	assert.equal(afterStops, 0);
});

test('stop(true) gives up after its attempts when the lease never frees, and skips the clear', async () => {
	const doc = seededDoc();
	const finalSave = scripted(['lease-held', 'lease-held', 'lease-held']);
	let afterStops = 0;
	const logs: string[] = [];
	const autosaver = new Autosaver(doc, scripted().save, { ...FAST, stopSaveRetry: { attempts: 3, delayMs: 1 } }, (message) => logs.push(message), finalSave.save, undefined, async () => {
		afterStops += 1;
	});
	autosaver.start();
	edit(doc);

	await autosaver.stop(true);

	assert.equal(finalSave.attempts, 3);
	assert.equal(afterStops, 0, 'an unsaved edit keeps the stored base where it is');
	assert.deepEqual(logs, ['[relay] save before close: lease-held']);
});

test('afterStop is skipped while an edit is still unsaved', async () => {
	const doc = seededDoc();
	let afterStops = 0;
	const autosaver = new Autosaver(doc, scripted().save, FAST, () => {}, scripted().save, undefined, async () => {
		afterStops += 1;
	});
	autosaver.start();
	edit(doc);

	await autosaver.stop(false);

	assert.equal(afterStops, 0, 'the stored base must not move past an edit the file does not hold');
});

test('saveNow writes even with no unsaved edit, because the editor asked for it', async () => {
	const save = scripted();
	const autosaver = new Autosaver(seededDoc(), save.save, FAST, () => {});

	assert.equal(await autosaver.saveNow(), 'saved');
	assert.equal(save.attempts, 1);
});

test('saveNow that finds the file changed outside the room reports it and stops autosave', async () => {
	const doc = seededDoc();
	const save = scripted(['stale-etag']);
	let conflicts = 0;
	const autosaver = new Autosaver(doc, save.save, FAST, () => {}, undefined, () => {
		conflicts += 1;
	});

	assert.equal(await autosaver.saveNow(), 'stale-etag');
	assert.equal(conflicts, 1);
	edit(doc);
	await sleep(FAST.maxIntervalMs + 50);
	assert.equal(save.attempts, 1, 'a conflicted room waits for a decision instead of saving again');
});


test('each autosave attempt logs its start and outcome under one id, so overlapping saves can be told apart', async () => {
	setBrowserDiagnostics(true);
	try {
		const doc = seededDoc();
		const logs: string[] = [];
		const autosaver = new Autosaver(doc, scripted(['lease-held']).save, FAST, (message) => logs.push(message));
		autosaver.start();
		edit(doc);
		await sleep(120);
		edit(doc);
		await sleep(120);
		await autosaver.stop();

		const attemptLines = logs.filter((line) => line.includes('autosave attempt'));
		const ids = [...new Set(attemptLines.map((line) => line.match(/attempt ([0-9a-f]{8}) /)?.[1]))];
		assert.ok(ids.length >= 2, 'the refused save and its retry are separate attempts');
		for (const id of ids) {
			assert.equal(attemptLines.filter((line) => line.includes(`attempt ${id} `)).length, 2, 'each id has a start and an outcome');
		}
	} finally {
		setBrowserDiagnostics(null);
	}
});
