import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import { createYrsSession, saveYrsDocx } from '@betteroffice/docx/yrs';
import { initWasm as initXlsxWasm, openWorkbook } from '@betteroffice/xlsx';
import { initWasm as initPptxWasm, openPresentation } from '@betteroffice/pptx';

export type OfficeFormat = 'docx' | 'xlsx' | 'pptx';

/** The part every package of a format carries. Zip stores entry names as plain bytes, so a substring search finds it. */
const FORMAT_PART: Record<OfficeFormat, string> = {
	docx: 'word/document.xml',
	xlsx: 'xl/workbook.xml',
	pptx: 'ppt/presentation.xml',
};

/** The PPTX engine cannot fetch its WASM under Node, so the bytes come from the installed package. */
const PPTX_WASM = fileURLToPath(new URL('../node_modules/@betteroffice/pptx/dist/generated/pptx_wasm_bg.wasm', import.meta.url));

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;

/**
 * The entry names in a zip's central directory. Read from the directory, not
 * searched for in the bytes, so a name inside an embedded file or the comment
 * does not count. Not a zip gives no names.
 */
function entryNames(zip: Uint8Array): Set<string> {
	const bytes = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
	const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
	if (end < 0 || end + 22 > bytes.length || bytes.readUInt32LE(end) !== END_OF_CENTRAL_DIRECTORY) return new Set();
	const count = bytes.readUInt16LE(end + 10);
	let offset = bytes.readUInt32LE(end + 16);
	const names = new Set<string>();
	for (let i = 0; i < count; i++) {
		if (bytes.readUInt32LE(offset) !== CENTRAL_DIRECTORY_ENTRY) throw new Error('corrupt zip central directory');
		const nameLength = bytes.readUInt16LE(offset + 28);
		const extraLength = bytes.readUInt16LE(offset + 30);
		const commentLength = bytes.readUInt16LE(offset + 32);
		names.add(bytes.toString('utf8', offset + 46, offset + 46 + nameLength));
		offset += 46 + nameLength + extraLength + commentLength;
	}
	return names;
}

export function formatOf(original: Uint8Array): OfficeFormat {
	const names = entryNames(original);
	const format = (Object.keys(FORMAT_PART) as OfficeFormat[]).find((candidate) => names.has(FORMAT_PART[candidate]));
	if (!format) throw new Error('not a DOCX, XLSX or PPTX package');
	return format;
}

/** A failed init is not remembered, so the next save tries again. */
function initOnce(init: () => Promise<void>): () => Promise<void> {
	let ready: Promise<void> | undefined;
	return () => {
		ready ??= init().catch((error: unknown) => {
			ready = undefined;
			throw error;
		});
		return ready;
	};
}

export const initXlsx = initOnce(() => initXlsxWasm());
export const initPptx = initOnce(() => initPptxWasm(readFileSync(PPTX_WASM)));

async function serializeDocx(doc: Y.Doc, original: Uint8Array): Promise<Uint8Array> {
	const session = await createYrsSession();
	try {
		session.openDocx(original, false);
		session.applyUpdate(Y.encodeStateAsUpdate(doc));
		return (await saveYrsDocx(session)).bytes;
	} finally {
		session.destroy();
	}
}

async function serializeXlsx(doc: Y.Doc, original: Uint8Array): Promise<Uint8Array> {
	await initXlsx();
	const workbook = openWorkbook(original, { collaborative: true });
	try {
		workbook.applyUpdate(Y.encodeStateAsUpdate(doc));
		return workbook.save();
	} finally {
		workbook.dispose();
	}
}

async function serializePptx(doc: Y.Doc, original: Uint8Array): Promise<Uint8Array> {
	await initPptx();
	const presentation = openPresentation(original);
	try {
		presentation.applyUpdate(Y.encodeStateAsUpdate(doc));
		return presentation.save();
	} finally {
		presentation.dispose();
	}
}

const SERIALIZERS: Record<OfficeFormat, (doc: Y.Doc, original: Uint8Array) => Promise<Uint8Array>> = {
	docx: serializeDocx,
	xlsx: serializeXlsx,
	pptx: serializePptx,
};

/**
 * The collaborative base an editor builds when it opens these exact bytes. The
 * xlsx engine checks a room's base against the file it opens, so after a save
 * the room needs this base again. Other formats have no such check: null.
 */
export async function collaborationBaseFor(bytes: Uint8Array): Promise<Uint8Array | null> {
	if (formatOf(bytes) !== 'xlsx') return null;
	await initXlsx();
	const workbook = openWorkbook(bytes, { collaborative: true });
	try {
		return workbook.encodeStateAsUpdate();
	} finally {
		workbook.dispose();
	}
}

/**
 * Serializes a room's document to the format of its original package (PLAN.md §9.2):
 * opens the original in a headless replica, applies the room's full CRDT state,
 * and writes the result. No browser or DOM is involved, so the relay can run it.
 * Each replica's WASM memory is freed in every case.
 */
export async function serializeRoom(doc: Y.Doc, original: Uint8Array): Promise<Uint8Array> {
	return SERIALIZERS[formatOf(original)](doc, original);
}
