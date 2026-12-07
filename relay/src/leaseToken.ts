import { createHmac, timingSafeEqual } from 'node:crypto';
import { signCompact } from './compactToken.js';

/**
 * A save lease signed by the relay (PLAN.md §9.2-9.3): the Nextcloud app
 * checks it before writing the file, so a leader whose lease has moved on
 * cannot write even if it still reaches the app. The format is the same
 * compact HS256 token as the collaboration token (token.ts), signed with the
 * secret the relay and the app already share.
 */
export interface SaveLeaseClaims {
	roomId: string;
	holder: string;
	fence: number;
	/** Expiration, Unix seconds. */
	exp: number;
}

export class LeaseTokenError extends Error {
	constructor(readonly reason: 'malformed' | 'bad-signature' | 'expired') {
		super(`save lease token rejected: ${reason}`);
	}
}

export function signSaveLease(claims: SaveLeaseClaims, secret: string): string {
	return signCompact(claims, secret);
}

/** @param nowSeconds Injectable for tests; defaults to the real clock. */
export function verifySaveLease(
	token: string,
	secret: string,
	nowSeconds: number = Math.floor(Date.now() / 1000),
): SaveLeaseClaims {
	const parts = token.split('.');
	if (parts.length !== 3) throw new LeaseTokenError('malformed');
	const [headerPart, payloadPart, signaturePart] = parts;
	const expected = createHmac('sha256', secret).update(`${headerPart}.${payloadPart}`).digest();
	const actual = Buffer.from(signaturePart, 'base64url');
	if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
		throw new LeaseTokenError('bad-signature');
	}
	let claims: SaveLeaseClaims;
	try {
		claims = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
	} catch {
		throw new LeaseTokenError('malformed');
	}
	if (
		typeof claims.roomId !== 'string' ||
		typeof claims.holder !== 'string' ||
		!Number.isSafeInteger(claims.fence) ||
		claims.fence < 1 ||
		typeof claims.exp !== 'number'
	) {
		throw new LeaseTokenError('malformed');
	}
	if (claims.exp <= nowSeconds) throw new LeaseTokenError('expired');
	return claims;
}
