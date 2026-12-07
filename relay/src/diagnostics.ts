/**
 * Save-path diagnostics are written to stderr only when the relay process runs
 * with BETTEROFFICE_RELAY_DEBUG=1. Read at each call so a restart is the only
 * way to change it; the variable is not a browser or protocol switch.
 */
export function diagnosticsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.BETTEROFFICE_RELAY_DEBUG === '1';
}

export function diagnostic(message: string, env: NodeJS.ProcessEnv = process.env): void {
	if (diagnosticsEnabled(env)) console.error(`[relay-diag] ${message}`);
}
