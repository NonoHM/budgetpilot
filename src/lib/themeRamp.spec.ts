import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EXPENSE_COLORS, GAIN_COLORS } from './domain/appearance';
import { POSITIVE_HEX } from './domain/colors';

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

/** Relative luminance of `#fff` or an `oklch(L% C H)`, through Björn Ottosson's OKLab matrices. */
function luminance(color: string): number {
	if (color === '#fff') return 1;
	const [L, C, h] = color.match(/[\d.]+/g)!.map(Number);
	const a = C * Math.cos((h * Math.PI) / 180);
	const b = C * Math.sin((h * Math.PI) / 180);
	const l = (L / 100 + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m = (L / 100 - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s = (L / 100 - 0.0894841775 * a - 1.291485548 * b) ** 3;
	const inGamut = (channel: number) => Math.min(1, Math.max(0, channel));
	return (
		0.2126 * inGamut(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) +
		0.7152 * inGamut(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) +
		0.0722 * inGamut(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
	);
}

const contrast = (one: number, other: number) =>
	(Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);

describe('the dark ramp covers every painted hue step', () => {
	it('reads the tracked components and finds the steps the chrome is built from', () => {
		const { files, steps } = paintedSteps();
		// Calibration: a scan that read nothing would pass the coverage test below vacuously.
		expect(files).toBeGreaterThan(100);
		expect(steps).toContain('zinc-500');
		expect(steps).toContain('rose-50');
	});

	it('gives each painted step a light and a dark value in layout.css', () => {
		const themed = themedSteps();
		const missing = [...paintedSteps().steps].filter((step) => !themed.has(step)).sort();
		expect(missing).toEqual([]);
	});

	// WCAG 2.2, 1.4.3, on the two grounds text stands on: a card and the page. zinc-400 and
	// amber-600 are measured with them, to show that the figure can fail.
	it('keeps every step used for text at 4.5:1, in both themes', () => {
		const css = readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8');
		const sides = (name: string) =>
			css.match(new RegExp(`--color-${name}: light-dark\\((.+?\\)|#fff), (oklch\\(.+?\\))\\)`))!;
		const ratio = (step: string, side: 1 | 2) =>
			Math.min(
				...['white', 'zinc-50'].map((ground) =>
					contrast(luminance(sides(step)[side]), luminance(sides(ground)[side]))
				)
			);
		expect(ratio('zinc-400', 1)).toBeCloseTo(2.5, 1);
		expect(ratio('amber-600', 1)).toBeLessThan(4.5);
		for (const step of ['zinc-500', 'emerald-600', 'rose-600', 'amber-700', 'indigo-600'])
			for (const side of [1, 2] as const)
				expect(
					ratio(step, side),
					`${step}, ${side === 1 ? 'light' : 'dark'}`
				).toBeGreaterThanOrEqual(4.5);
	});

	it('keeps every colour of money readable on a hover, a ticked row and their own tint', () => {
		const css = readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8');
		const sides = (name: string) =>
			css.match(new RegExp(`--color-${name}: light-dark\\((.+?\\)|#fff), (oklch\\(.+?\\))\\)`))!;
		for (const step of ['emerald-600', 'sky-600', 'violet-600', 'rose-600', 'pink-800', 'zinc-950'])
			for (const ground of ['white', 'zinc-50', 'zinc-100', step.replace(/\d+$/, '50')])
				for (const side of [1, 2] as const)
					expect(
						contrast(luminance(sides(step)[side]), luminance(sides(ground)[side])),
						`${step} on ${ground}, ${side}`
					).toBeGreaterThanOrEqual(4.5);
	});

	it('paints every income colour of the settings, each step of it', () => {
		const css = readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8');
		const blocks = [...css.matchAll(/\[data-gain='(\w+)'\] \{([^}]+)\}/g)];
		expect(blocks.map(([, name]) => name)).toEqual([...GAIN_COLORS]);
		for (const [, name, body] of blocks) {
			expect(body.match(/--role-positive[\w-]*/g), name).toEqual(
				['', '-strong', '-soft', '-line'].map((step) => `--role-positive${step}`)
			);
			expect(body, name).toContain('--role-investment: ');
			for (const [, step] of body.matchAll(/var\(--color-([\w-]+)\)/g))
				expect(css, step).toContain(`--color-${step}: light-dark(`);
		}
	});

	// WCAG 2.2, 1.4.11: a bar holds 3:1 on a card, in both themes.
	it('paints every expense colour of the settings, its bar included', () => {
		const css = readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8');
		const pair = (name: string) =>
			css.match(new RegExp(`--color-${name}: light-dark\\((.+?\\)|#fff), (oklch\\(.+?\\))\\)`))!;
		const blocks = [...css.matchAll(/\[data-expense='(\w+)'\] \{([^}]+)\}/g)];
		expect(blocks.map(([, name]) => name)).toEqual([...EXPENSE_COLORS]);
		for (const [, name, body] of blocks) {
			expect(body.match(/--role-expense[\w-]*/g), name).toEqual(
				['', '-solid', '-soft'].map((step) => `--role-expense${step}`)
			);
			const solid = body.match(/-solid: (?:var\(--color-([\w-]+)\)|(.+));/)!;
			for (const side of [1, 2] as const)
				expect(
					contrast(
						luminance(solid[1] ? pair(solid[1])[side] : solid[2]),
						luminance(pair('white')[side])
					),
					`${name}, ${side}`
				).toBeGreaterThanOrEqual(3);
		}
	});

	// The PDF reads no CSS, so its green is a copy: this is what keeps it one.
	it('gives the PDF the green of the screen', () => {
		const css = readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8');
		expect(css).toContain('--role-positive: var(--color-emerald-600);');
		const green = css.match(/--color-emerald-600: light-dark\((oklch\(.+?\))/)![1];
		const channels = POSITIVE_HEX.match(/[0-9a-f]{2}/g)!.map((pair) => parseInt(pair, 16) / 255);
		const [r, g, b] = channels.map((c) =>
			c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
		);
		expect(0.2126 * r + 0.7152 * g + 0.0722 * b).toBeCloseTo(luminance(green), 2);
	});

	it('themes white, the card surface', () => {
		expect(readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8')).toMatch(
			/--color-white: light-dark\(#fff, /
		);
	});
});
