import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * #1462. The dark theme sets one light and one dark value per hue step in `src/routes/layout.css`.
 * A step that a component paints and that block does not define stays light in the dark theme:
 * bright text on nothing, or a white tint behind light text. Nothing on screen says which step was
 * missed, so this scan is the gate. Scanned through `git ls-files`, which is what a clone has.
 */

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Tailwind 4's chromatic and grey scales. Lime is the brand: the primary paints it from literals
// that hold in both themes, so it is the one scale left out on purpose.
const HUES = [
	'slate',
	'gray',
	'zinc',
	'neutral',
	'stone',
	'red',
	'orange',
	'amber',
	'yellow',
	'green',
	'emerald',
	'teal',
	'cyan',
	'sky',
	'blue',
	'indigo',
	'violet',
	'purple',
	'fuchsia',
	'pink',
	'rose',
	'mauve',
	'olive',
	'mist',
	'taupe'
];
const STEP = new RegExp(`-(${HUES.join('|')})-(50|[1-9]00|950)\\b`, 'g');

function paintedSteps(): { files: number; steps: Set<string> } {
	const files = execFileSync('git', ['ls-files', 'src/*.svelte', 'src/*.ts'], {
		cwd: REPO_ROOT,
		encoding: 'utf8'
	})
		.split('\n')
		.filter((file) => file && !/\.spec\.ts$|\.test\.ts$/.test(file));
	const steps = new Set<string>();
	for (const file of files) {
		for (const match of readFileSync(`${REPO_ROOT}${file}`, 'utf8').matchAll(STEP)) {
			steps.add(`${match[1]}-${match[2]}`);
		}
	}
	return { files: files.length, steps };
}

function themedSteps(): Set<string> {
	const css = readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8');
	return new Set(
		[...css.matchAll(/--color-([a-z]+-(?:50|[1-9]00|950)): light-dark\(/g)].map((m) => m[1])
	);
}

describe('the dark ramp covers every painted hue step', () => {
	it('reads the tracked components and finds the steps the chrome is built from', () => {
		const { files, steps } = paintedSteps();
		// Calibration: a scan that read nothing would pass the coverage test below vacuously.
		expect(files).toBeGreaterThan(100);
		expect(steps).toContain('zinc-500');
		expect(steps).toContain('rose-600');
	});

	it('gives each painted step a light and a dark value in layout.css', () => {
		const themed = themedSteps();
		const missing = [...paintedSteps().steps].filter((step) => !themed.has(step)).sort();
		expect(missing).toEqual([]);
	});

	it('themes white, the card surface', () => {
		expect(readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8')).toMatch(
			/--color-white: light-dark\(#fff, /
		);
	});
});
