import * as Y from 'yjs';
import { createYrsSession, saveYrsDocx } from '@betteroffice/docx/yrs';

/**
 * Serializes a room's document to DOCX (PLAN.md §9.2): opens the original
 * package in a headless yrs replica, applies the room's full CRDT state, and
 * writes the result. No browser or DOM is involved, so the relay can run it.
 * The replica's WASM memory is freed in every case.
 */
export async function serializeRoom(doc: Y.Doc, original: Uint8Array): Promise<Uint8Array> {
	const session = await createYrsSession();
	try {
		session.openDocx(original, false);
		session.applyUpdate(Y.encodeStateAsUpdate(doc));
		return (await saveYrsDocx(session)).bytes;
	} finally {
		session.destroy();
	}
}
