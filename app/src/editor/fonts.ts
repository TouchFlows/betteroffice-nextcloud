import { configureDefaultFonts } from '@betteroffice/docx/layout';

/**
 * The bundled, self-hosted font faces (PLAN.md §7.5), loaded on first use so
 * the editor's entry chunk does not carry the font assets.
 */
configureDefaultFonts({ load: () => import('@betteroffice/fonts') });
