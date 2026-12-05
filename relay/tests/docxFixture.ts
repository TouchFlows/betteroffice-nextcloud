import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import { createYrsSession } from '@betteroffice/docx/yrs';

/**
 * Shared fixture for the save tests: the demo package the editors open, and
 * room documents built the way the app seeds them and the browsers edit them,
 * through a headless yrs replica. Not a test file itself: the runner only
 * picks up `*.test.ts`.
 */
export const SOURCE = new Uint8Array(
	readFileSync(fileURLToPath(new URL('../../poc/sample-files/betteroffice-demo.docx', import.meta.url))),
);

/** A room's document as the app seeds it, with no edits yet. */
export async function seededDoc(): Promise<Y.Doc> {
	const session = await createYrsSession();
	try {
		session.openDocx(SOURCE, true);
		const doc = new Y.Doc();
		Y.applyUpdate(doc, session.encodeStateAsUpdate());
		return doc;
	} finally {
		session.destroy();
	}
}

/** Inserts `text` at the start of the body, applying the resulting CRDT update to `doc`. */
export async function insertAtStart(doc: Y.Doc, text: string): Promise<void> {
	const session = await createYrsSession();
	try {
		session.openDocx(SOURCE, false);
		session.applyUpdate(Y.encodeStateAsUpdate(doc));
		const paraId = session.paragraphs('body')[0].paraId;
		const updates: Uint8Array[] = [];
		const off = session.onUpdate((update) => updates.push(update));
		session.replaceRange({ story: 'body', start: { paraId, offset: 0 }, end: { paraId, offset: 0 } }, text);
		off();
		for (const update of updates) Y.applyUpdate(doc, update);
	} finally {
		session.destroy();
	}
}
