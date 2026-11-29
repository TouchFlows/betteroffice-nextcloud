/**
 * The role a browser context is signed as, for the mocks that have to answer
 * like the server would.
 *
 * The real app derives the role from the user's permissions on the file; the
 * harness has no Nextcloud to consult, so a per-context cookie stands in for
 * that check (PLAN.md §8.6). Both mocks read it: `mockCollaborationApi.ts`
 * signs it into the collaboration token, and `mockDocumentApi.ts` enforces it
 * on a write the way `FileAccessService::getWritableFile()` does.
 *
 * A cookie rather than a header for the same reason as `E2E_ROOM_COOKIE`:
 * the editors' own fetches would otherwise need changing to send it.
 */
export const E2E_ROLE_COOKIE = 'betteroffice-e2e-role';

/**
 * `read` when the context asked for a view-only session, `write` otherwise --
 * the same default the session endpoint uses for a context that names no role.
 */
export function roleCookieValue(cookieHeader: string | undefined): 'read' | 'write' {
	const prefix = `${E2E_ROLE_COOKIE}=`;
	const cookie = (cookieHeader ?? '')
		.split(';')
		.map((part) => part.trim())
		.find((part) => part.startsWith(prefix));
	return cookie?.slice(prefix.length).trim() === 'read' ? 'read' : 'write';
}
