import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import { initWasm as initXlsxWasm, openWorkbook } from '@betteroffice/xlsx';
import { initWasm as initPptxWasm, openPresentation } from '@betteroffice/pptx';
import { collaborationBaseFor, formatOf, serializeRoom } from '../src/saveWorker.js';
import { SOURCE, insertAtStart, seededDoc } from './docxFixture.js';

const SAMPLES = fileURLToPath(new URL('../../poc/sample-files/', import.meta.url));
const XLSX = readFileSync(join(SAMPLES, 'showcase.xlsx'));
const PPTX = readFileSync(join(SAMPLES, 'betteroffice-demo.pptx'));
const PPTX_WASM = fileURLToPath(new URL('../node_modules/@betteroffice/pptx/dist/generated/pptx_wasm_bg.wasm', import.meta.url));

/** The text of one part of a package, read through unzip so the check sees the words, not the zip. */
function partText(bytes: Uint8Array, part: string): string {
	const dir = mkdtempSync(join(tmpdir(), 'relay-save-'));
	try {
		const path = join(dir, 'saved.zip');
		writeFileSync(path, bytes);
		return execFileSync('unzip', ['-p', path, part]).toString('utf8');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** A room's document as an editor would hold it after opening the workbook, before any edit. */
async function seededWorkbook(bytes: Uint8Array): Promise<Y.Doc> {
	await initXlsxWasm();
	const handle = openWorkbook(bytes, { collaborative: true });
	try {
		const doc = new Y.Doc();
		Y.applyUpdate(doc, handle.encodeStateAsUpdate());
		return doc;
	} finally {
		handle.dispose();
	}
}

test('a package is recognised by the part every format carries', () => {
	assert.equal(formatOf(SOURCE), 'docx');
	assert.equal(formatOf(XLSX), 'xlsx');
	assert.equal(formatOf(PPTX), 'pptx');
	assert.throws(() => formatOf(Buffer.from('not an office file')), /not a DOCX, XLSX or PPTX package/);
});

test('a package is named by its own entries, not by bytes elsewhere in the file', () => {
	// A DOCX part name in the zip comment, after the central directory: a raw
	// substring search would take this PPTX for a DOCX, since DOCX is checked first.
	const commented = Buffer.concat([PPTX, Buffer.from('word/document.xml')]);
	const endRecord = commented.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
	commented.writeUInt16LE('word/document.xml'.length, endRecord + 20);
	assert.equal(formatOf(commented), 'pptx');
});

test('a room serialized to DOCX carries its edits and keeps the original text', async () => {
	const doc = await seededDoc();
	await insertAtStart(doc, 'EDIT-SER ');
	const xml = partText(await serializeRoom(doc, SOURCE), 'word/document.xml');
	assert.ok(xml.includes('EDIT-SER'), 'the edit is in the saved document');
	assert.ok(xml.includes('Welcome to BetterOffice'), 'the original text survives serialization');
});

test('a room with no edits serializes to the original text', async () => {
	const xml = partText(await serializeRoom(await seededDoc(), SOURCE), 'word/document.xml');
	assert.ok(xml.includes('Welcome to BetterOffice'));
	assert.ok(!xml.includes('EDIT-SER'));
});

test('a workbook room serializes to XLSX with its original cells', async () => {
	const saved = await serializeRoom(await seededWorkbook(XLSX), XLSX);
	assert.equal(formatOf(saved), 'xlsx');
	assert.ok(partText(saved, 'xl/sharedStrings.xml').includes('Q3 Sales Dashboard'), 'the original cell text survives serialization');
});

test('a rebased workbook base is accepted by an editor that opens the saved file', async () => {
	const saved = await serializeRoom(await seededWorkbook(XLSX), XLSX);
	const base = await collaborationBaseFor(saved);
	assert.ok(base !== null);
	const editor = openWorkbook(saved, { collaborative: true });
	try {
		assert.doesNotThrow(() => editor.applyUpdate(base));
	} finally {
		editor.dispose();
	}
});

test('a presentation room serializes to PPTX with the text an editor inserted', async () => {
	await initPptxWasm(readFileSync(PPTX_WASM));
	const editor = openPresentation(PPTX);
	try {
		const read = editor.readContent();
		assert.ok(read.ok, 'the sample deck is readable');
		editor.insertText(read.stories[0].storyId, 0, 'EDIT-PPTX ');
		const doc = new Y.Doc();
		Y.applyUpdate(doc, editor.encodeStateAsUpdate());

		const saved = await serializeRoom(doc, PPTX);
		assert.equal(formatOf(saved), 'pptx');
		const slides = partText(saved, 'ppt/slides/*.xml');
		assert.ok(slides.includes('EDIT-PPTX'), 'the inserted text is in the saved slides');
		assert.ok(slides.includes('Office files,'), 'the original slide text survives serialization');
	} finally {
		editor.dispose();
	}
});
