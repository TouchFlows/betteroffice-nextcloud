import { createHmac } from 'node:crypto';

/**
 * Signs claims as a compact HS256 token, the format the Nextcloud app verifies
 * (`app/lib/Service/RelayTokenService.php`). Shared by the save lease and the
 * relay's own requests to the app, so both are signed the same way.
 */
export function signCompact(claims: object, secret: string): string {
	const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
	const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
	const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
	return `${header}.${payload}.${signature}`;
}
