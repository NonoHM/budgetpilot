import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	assertMessageCatalogue,
	checkMessageCatalogue,
	countCompiledMessages
} from '../../../scripts/assert-message-catalogue.mjs';

/**
 * #1401. When the inlang message-format plugin cannot be loaded, `paraglide-js compile` logs a
 * warning, prints « Successfully compiled » and writes an EMPTY catalogue; `vite build` then
 * succeeds and every route answers 500. Two clauses close it: the plugin is resolved from
 * `node_modules`, so the build makes no network call; and a build whose compiled catalogue does
 * not hold every base-locale message fails, naming the plugin.
 */

const SETTINGS = JSON.parse(readFileSync('project.inlang/settings.json', 'utf8'));

const PLUGIN = './node_modules/@inlang/plugin-message-format/dist/index.js';

function indexOf(ids: string[]): string {
	return [
		'/* eslint-disable */',
		"/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */",
		...ids.map((id) => `export * from './${id}.js'`)
	].join('\n');
}

describe('inlang plugin resolution', () => {
	it('loads every module from a local path, never from the network', () => {
		expect(SETTINGS.modules.length).toBeGreaterThan(0);
		for (const module of SETTINGS.modules) {
			expect(module).not.toMatch(/^[a-z]+:/i);
		}
	});

	it('points every module at a file the install provides', () => {
		for (const module of SETTINGS.modules) {
			expect(existsSync(module), module).toBe(true);
		}
	});

	it('pins the plugin as an exact devDependency', () => {
		const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
		expect(pkg.devDependencies['@inlang/plugin-message-format']).toMatch(/^\d+\.\d+\.\d+$/);
	});
});

describe('countCompiledMessages', () => {
	it('counts one export per message module', () => {
		expect(countCompiledMessages(indexOf(['a', 'b', 'c']))).toBe(3);
	});

	it('counts zero in the index paraglide writes when the plugin failed to load', () => {
		expect(countCompiledMessages(indexOf([]))).toBe(0);
	});
});

describe('checkMessageCatalogue', () => {
	const baseKeys = ['a', 'b', 'c'];

	it('passes a catalogue holding every base-locale message', () => {
		expect(checkMessageCatalogue({ compiled: 3, baseKeys, modules: [PLUGIN] })).toBeNull();
	});

	it('fails an empty catalogue, naming the plugin', () => {
		const error = checkMessageCatalogue({ compiled: 0, baseKeys, modules: [PLUGIN] });
		expect(error).toContain('0 of 3');
		expect(error).toContain(PLUGIN);
	});

	it('fails a catalogue missing a single message', () => {
		expect(checkMessageCatalogue({ compiled: 2, baseKeys, modules: [PLUGIN] })).toContain('2 of 3');
	});

	it('fails when the base catalogue itself is empty', () => {
		expect(checkMessageCatalogue({ compiled: 0, baseKeys: [], modules: [PLUGIN] })).not.toBeNull();
	});
});

describe('assertMessageCatalogue', () => {
	function project(index: string | null): string {
		const root = mkdtempSync(join(tmpdir(), 'catalogue-'));
		mkdirSync(join(root, 'project.inlang'));
		mkdirSync(join(root, 'messages'));
		writeFileSync(join(root, 'project.inlang/settings.json'), JSON.stringify(SETTINGS));
		writeFileSync(
			join(root, `messages/${SETTINGS.baseLocale}.json`),
			JSON.stringify({ $schema: 'x', a: 'A', b: 'B' })
		);
		if (index !== null) {
			mkdirSync(join(root, 'out/messages'), { recursive: true });
			writeFileSync(join(root, 'out/messages/_index.js'), index);
		}
		return root;
	}

	it.each([
		['a complete catalogue', indexOf(['a', 'b']), false],
		['an empty catalogue', indexOf([]), true],
		['a missing catalogue', null, true]
	])('reads the project files and %s throws: %s', (_label, index, throws) => {
		const root = project(index);
		try {
			const run = () => assertMessageCatalogue(root, 'out');
			if (throws) expect(run).toThrow(/of 2 base-locale messages/);
			else expect(run).not.toThrow();
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
