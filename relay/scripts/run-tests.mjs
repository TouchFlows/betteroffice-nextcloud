/**
 * Runs the relay test suite from an explicit list of `*.test.ts` files.
 *
 * Bare `node --test` picks its own files, and Node 20's rules do not include
 * `.ts` — so that job reported "tests 0 / pass 0" and went green without
 * running a single test. Handing the runner the files itself makes every
 * supported Node version execute the same suite, and refusing an empty list
 * turns that silent no-op into a failure instead of a vacuous pass.
 *
 * The list is built with `fs` rather than a shell glob on purpose: a shell
 * glob (this script's predecessor) silently expands to nothing under a
 * non-interactive `bash -e` without `globstar`, which is how the suite first
 * stopped running anything in CI.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const testsDir = fileURLToPath(new URL('../tests/', import.meta.url));

const files = readdirSync(testsDir, { recursive: true })
	.map(String)
	.filter((name) => name.endsWith('.test.ts'))
	.sort()
	.map((name) => join(testsDir, name));

if (files.length === 0) {
	console.error(`No *.test.ts files found under ${testsDir} — refusing to report an empty run as green.`);
	process.exit(1);
}

const { error, status } = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files], {
	stdio: 'inherit',
});

if (error) {
	throw error;
}

process.exit(status ?? 1);
