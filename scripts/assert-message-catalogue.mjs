#!/usr/bin/env node
// Fails when the compiled paraglide catalogue does not hold every base-locale message (#1401).
//
// When the inlang message-format plugin cannot be loaded, `paraglide-js compile` logs a warning,
// prints « Successfully compiled » and writes an empty catalogue: the build then succeeds and
// every route answers 500. The SDK also drops import errors for local plugins, so a plugin
// missing from node_modules is just as silent. This check turns that into a failed build.
//
// Used by `npm run paraglide:compile` (CLI) and by the `assert-message-catalogue` Vite plugin.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Metadata in every catalogue, not a message id.
const IGNORED_KEYS = new Set(['$schema']);

/**
 * Counts the messages exported by paraglide's `messages/_index.js` (one re-export per message).
 * @param {string} indexSource
 * @returns {number}
 */
export function countCompiledMessages(indexSource) {
	return indexSource.match(/^export \* from '\.\/[^']+\.js'$/gm)?.length ?? 0;
}

/**
 * @param {{ compiled: number, baseKeys: string[], modules: string[] }} args
 * @returns {string | null} the failure message, or null when the catalogue is complete
 */
export function checkMessageCatalogue({ compiled, baseKeys, modules }) {
	const expected = baseKeys.length;
	if (expected > 0 && compiled === expected) return null;
	return (
		`Message catalogue incomplete: compiled ${compiled} of ${expected} base-locale messages. ` +
		`The inlang plugin did not load: ${modules.join(', ')}. ` +
		'Run `npm ci` and read the paraglide warning above.'
	);
}

/**
 * Reads the project's settings, base catalogue and compiled index, and throws on a gap.
 * @param {string} root the repository root
 * @param {string} [outdir] paraglide's output directory, relative to root
 */
export function assertMessageCatalogue(root, outdir = 'src/lib/paraglide') {
	const settings = JSON.parse(readFileSync(join(root, 'project.inlang/settings.json'), 'utf8'));
	const pattern = settings['plugin.inlang.messageFormat'].pathPattern;
	const basePath = join(root, pattern.replace('{locale}', settings.baseLocale));
	const baseKeys = Object.keys(JSON.parse(readFileSync(basePath, 'utf8'))).filter(
		(key) => !IGNORED_KEYS.has(key)
	);
	let indexSource = '';
	try {
		indexSource = readFileSync(join(root, outdir, 'messages/_index.js'), 'utf8');
	} catch {
		// A missing index is an empty catalogue: reported below with the same message.
	}
	const error = checkMessageCatalogue({
		compiled: countCompiledMessages(indexSource),
		baseKeys,
		modules: settings.modules ?? []
	});
	if (error) throw new Error(error);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		assertMessageCatalogue(process.cwd());
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	}
}
