/**
 * Save-path diagnostics go to stderr when the relay runs with
 * BETTEROFFICE_RELAY_DEBUG=1, or when a collaborator's browser has switched
 * them on through the console hook (a `diagnostics` control frame, read in
 * wsServer.ts). The browser switch is process-wide and lasts until the relay
 * restarts, and it overrides the environment in both directions.
 */
let browserOverride: boolean | null = null;

export function setBrowserDiagnostics(enabled: boolean | null): void {
	browserOverride = enabled;
}

export function diagnosticsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return browserOverride ?? env.BETTEROFFICE_RELAY_DEBUG === '1';
}

export function diagnostic(message: string, env: NodeJS.ProcessEnv = process.env): void {
	if (diagnosticsEnabled(env)) console.error(`[relay-diag] ${message}`);
}

/** The text frame `{"type":"diagnostics","enabled":boolean}`; null for any other text. */
export function parseDiagnosticsControl(data: Buffer): boolean | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(data.toString('utf8'));
	} catch {
		return null;
	}
	if (typeof parsed !== 'object' || parsed === null) return null;
	const { type, enabled } = parsed as { type?: unknown; enabled?: unknown };
	return type === 'diagnostics' && typeof enabled === 'boolean' ? enabled : null;
}

/**
 * Applies a text frame from a participant. The switch is process-wide, so only a writer may
 * set it: a read-only viewer could otherwise turn save diagnostics on for every room. A
 * read-only frame is dropped rather than closing the socket, the same as the SyncStep2 replies
 * a viewer is refused.
 */
export function applyBrowserDiagnosticsControl(role: 'read' | 'write', data: Buffer): 'applied' | 'ignored' | 'malformed' {
	const enabled = parseDiagnosticsControl(data);
	if (enabled === null) return 'malformed';
	if (role === 'read') return 'ignored';
	setBrowserDiagnostics(enabled);
	return 'applied';
}
