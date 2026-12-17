import { createYrsSession } from '@betteroffice/docx/yrs';
import { openWorkbook } from '@betteroffice/xlsx';
import { openPresentation } from '@betteroffice/pptx';
import { formatOf, initPptx, initXlsx } from './saveWorker.js';

/**
 * The room's initial collaborative state, built from the file bytes on the
 * relay so no browser supplies it (the browser's seed was never checked
 * against the file). Each format uses the same engine the save path uses, so
 * the seed and the saved file come from one engine version. DOCX tags the
 * state with the room id as its opening generation, as the editor did.
 */
export async function buildSeed(bytes: Uint8Array, roomId: string): Promise<Uint8Array> {
	switch (formatOf(bytes)) {
		case 'docx': {
			const session = await createYrsSession();
			try {
				session.seedFromDocx(bytes, { generation: roomId });
				return session.encodeState();
			} finally {
				session.destroy();
			}
		}
		case 'xlsx': {
			await initXlsx();
			const workbook = openWorkbook(bytes, { collaborative: true });
			try {
				return workbook.encodeStateAsUpdate();
			} finally {
				workbook.dispose();
			}
		}
		case 'pptx': {
			await initPptx();
			const presentation = openPresentation(bytes);
			try {
				return presentation.encodeStateAsUpdate();
			} finally {
				presentation.dispose();
			}
		}
	}
}
