import { inspectPresentation, type PptxFontFace } from '@betteroffice/pptx';
import { createFontProvider } from '@betteroffice/fonts';

interface DeckFont {
	family: string;
	bold: boolean;
	italic: boolean;
}

interface FontScheme {
	majorFont?: { latin?: string };
	minorFont?: { latin?: string };
}

interface DeckInspection {
	themes?: ReadonlyArray<{ theme?: { fontScheme?: FontScheme } }>;
}

/** A run names its theme's heading or body face this way (`a:latin/@typeface`). */
const THEME_FACE: Record<string, keyof FontScheme> = { '+mj-lt': 'majorFont', '+mn-lt': 'minorFont' };

/**
 * The family a run draws in. The inspection reports `+mn-lt` and `+mj-lt` as
 * written, so they are read from the deck's first theme; a reference the theme
 * does not resolve is undefined and the run is left to the browser.
 */
function concreteFamily(family: string, fontScheme: FontScheme | undefined): string | undefined {
	const slot = THEME_FACE[family];
	if (slot === undefined) return family;
	return fontScheme?.[slot]?.latin || undefined;
}

/** Every run's family in the inspection, so only the faces this deck uses are loaded. */
function deckFonts(node: unknown, found: DeckFont[] = []): DeckFont[] {
	if (Array.isArray(node)) {
		for (const item of node) deckFonts(item, found);
		return found;
	}
	if (node === null || typeof node !== 'object') return found;
	const record = node as Record<string, unknown>;
	if (typeof record.fontFamily === 'string') {
		found.push({ family: record.fontFamily, bold: record.bold === true, italic: record.italic === true });
	}
	for (const value of Object.values(record)) deckFonts(value, found);
	return found;
}

/**
 * The self-hosted faces (PLAN.md §7.5) for the families a presentation uses,
 * for the PPTX editor's `fonts` prop. A family with no bundled face is left to
 * the browser, and a failed export leaves the deck to browser fallbacks rather
 * than keeping it closed.
 */
export async function pptxFontFaces(bytes: Uint8Array): Promise<PptxFontFace[]> {
	let inspection: DeckInspection;
	try {
		inspection = inspectPresentation(bytes) as DeckInspection;
	} catch (error) {
		console.warn('[betteroffice] could not read the deck fonts, using browser fallbacks', error);
		return [];
	}

	const fontScheme = inspection.themes?.[0]?.theme?.fontScheme;
	const provider = createFontProvider();
	const wanted = new Map<string, DeckFont>();
	for (const font of deckFonts(inspection)) {
		const family = concreteFamily(font.family, fontScheme);
		if (family === undefined) continue;
		wanted.set(`${family}|${font.bold}|${font.italic}`, { ...font, family });
	}

	const faces: PptxFontFace[] = [];
	for (const font of wanted.values()) {
		const load = provider.resolveFamily(font.family, font.bold, font.italic);
		if (!load) continue;
		try {
			faces.push({ family: font.family, bold: font.bold, italic: font.italic, bytes: new Uint8Array(await load()) });
		} catch (error) {
			console.warn(`[betteroffice] could not load the bundled face for ${font.family}, using a browser fallback`, error);
		}
	}
	return faces;
}
