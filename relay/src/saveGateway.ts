import { signCompact } from './compactToken.js';
import { diagnostic } from './diagnostics.js';
import { LeaseRefusedError, StaleEtagError, type DocumentGateway, type OriginalDocument, type SaveTarget } from './saveRun.js';

export interface HttpDocumentGatewayOptions {
	/** The app's relay endpoints, e.g. `https://cloud.example/index.php/apps/touchflows_betteroffice`. */
	baseUrl: string;
	/** The secret the app and relay share; signs the relay's own requests. */
	secret: string;
	/** Lifetime of each signed request, seconds. */
	ttlSeconds: number;
}

/** A failure the app reports that is neither a stale ETag nor a refused lease: a misconfiguration or outage. */
export class DocumentGatewayError extends Error {
	constructor(
		readonly status: number,
		readonly reason: string,
	) {
		super(`app refused the relay request with ${status} (${reason})`);
	}
}

/**
 * The relay's HTTP client for the app's `/relay/document/{fileId}` endpoints
 * (`app/lib/Controller/RelayDocumentController.php`). It signs each request
 * with the shared secret, and maps the app's refusals onto the save run's
 * outcomes: a 409 is a stale ETag, a 403 a refused lease.
 */
export class HttpDocumentGateway implements DocumentGateway {
	constructor(
		private readonly options: HttpDocumentGatewayOptions,
		private readonly fetchImpl: typeof fetch = fetch,
	) {}

	async readOriginal(target: SaveTarget): Promise<OriginalDocument> {
		const response = await this.fetchImpl(this.documentUrl(target.fileId), {
			headers: { Authorization: `Bearer ${this.requestToken('source', target)}` },
		});
		if (!response.ok) throw await this.failure(response);
		const etag = response.headers.get('etag');
		if (etag === null) throw new DocumentGatewayError(response.status, 'missing-etag');
		return { bytes: new Uint8Array(await response.arrayBuffer()), etag };
	}

	async writeDocument(input: SaveTarget & { bytes: Uint8Array; expectedEtag: string; leaseToken: string }): Promise<{ etag: string }> {
		diagnostic(`PUT ${this.documentUrl(input.fileId)} bytes=${input.bytes.length} sending`);
		const response = await this.fetchImpl(this.documentUrl(input.fileId), {
			method: 'PUT',
			headers: {
				Authorization: `Bearer ${this.requestToken('save', input)}`,
				'X-BetterOffice-Lease': input.leaseToken,
				'If-Match': input.expectedEtag,
				'Content-Type': 'application/octet-stream',
			},
			body: input.bytes,
		});
		if (response.status === 409) throw new StaleEtagError('the file changed since it was read');
		if (response.status === 403) throw new LeaseRefusedError('the app refused the save lease');
		if (!response.ok) throw await this.failure(response);
		const body = (await response.json()) as { etag?: unknown };
		if (typeof body.etag !== 'string') throw new DocumentGatewayError(response.status, 'missing-etag');
		return { etag: body.etag };
	}

	async clearSeed(input: SaveTarget & { leaseToken: string }): Promise<void> {
		const response = await this.fetchImpl(`${this.options.baseUrl}/relay/seed/${input.fileId}`, {
			method: 'DELETE',
			headers: {
				Authorization: `Bearer ${this.requestToken('save', input)}`,
				'X-BetterOffice-Lease': input.leaseToken,
			},
		});
		if (response.status === 403) throw new LeaseRefusedError('the app refused the save lease');
		if (!response.ok) throw await this.failure(response);
	}

	private documentUrl(fileId: number): string {
		return `${this.options.baseUrl}/relay/document/${fileId}`;
	}

	private requestToken(purpose: 'source' | 'save', target: SaveTarget): string {
		const exp = Math.floor(Date.now() / 1000) + this.options.ttlSeconds;
		return signCompact(
			{ purpose, sub: target.actingUser, fid: target.fileId, roomId: target.roomId, exp },
			this.options.secret,
		);
	}

	private async failure(response: Response): Promise<DocumentGatewayError> {
		const body = (await response.json().catch(() => null)) as { reason?: unknown } | null;
		return new DocumentGatewayError(response.status, typeof body?.reason === 'string' ? body.reason : 'unknown');
	}
}
