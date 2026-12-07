import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { serializeRoom } from '../src/saveWorker.js';
import { SOURCE, insertAtStart, seededDoc } from './docxFixture.js';

/** The document.xml text of a DOCX, read through unzip so the check sees the words, not the zip. */
function documentXml(docx: Uint8Array): string {
	const dir = mkdtempSync(join(tmpdir(), 'relay-save-'));
	try {
		const path = join(dir, 'saved.docx');
		writeFileSync(path, docx);
		return execFileSync('unzip', ['-p', path, 'word/document.xml']).toString('utf8');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('a room serialized to DOCX carries its edits and keeps the original text', async () => {
	const doc = await seededDoc();
	await insertAtStart(doc, 'EDIT-SER ');
	const xml = documentXml(await serializeRoom(doc, SOURCE));
	assert.ok(xml.includes('EDIT-SER'), 'the edit is in the saved document');
	assert.ok(xml.includes('Welcome to BetterOffice'), 'the original text survives serialization');
});

test('a room with no edits serializes to the original text', async () => {
	const xml = documentXml(await serializeRoom(await seededDoc(), SOURCE));
	assert.ok(xml.includes('Welcome to BetterOffice'));
	assert.ok(!xml.includes('EDIT-SER'));
});
