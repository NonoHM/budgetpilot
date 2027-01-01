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

/** The way back: an sRGB colour, 0 to 255, as OKLCH. */
function toOklch(rgb: number[]): [number, number, number] {
	const [r, g, b] = rgb.map((v) => {
		const c = v / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	const hue = (Math.atan2(B, A) * 180) / Math.PI;
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		Number(Math.hypot(A, B).toFixed(6)),
		Number(((hue + 360) % 360).toFixed(4))
	];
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
		expect(blocks.map(([, name]) => name)).toEqual([...GAIN_COLORS, 'custom']);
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
		expect(blocks.map(([, name]) => name)).toEqual([...EXPENSE_COLORS, 'custom']);
		for (const [, name, body] of blocks) {
			expect(body.match(/--role-expense[\w-]*(?=:)/g), name).toEqual(
				['', '-solid', '-soft'].map((step) => `--role-expense${step}`)
			);
			if (name === 'custom') continue; // Its bar is its text, measured below.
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

	// Outside @supports the build rewrites it, and the ink card, dark in both themes, then takes the
	// light side: figures at 2:1 that no count of the ramp sees.
	it('writes a role with light-dark() behind @supports only', () => {
		const css = readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8').replace(
			/\/\*[\s\S]*?\*\//g,
			''
		);
		const bare = css.replace(/^@supports[^{]+\{\n[\s\S]*?^\}/gm, '');
		expect(css).toContain('light-dark(');
		expect(bare).not.toMatch(/--(?:role|color)-[\w-]+: light-dark\(/);
	});

	// The member's own colour: whatever they pick, its text reads on every ground, its tint included.
	it('keeps any custom colour at 4.5:1, in both themes', () => {
		const css = readFileSync(`${REPO_ROOT}src/routes/layout.css`, 'utf8');
		const bounds = (kind: string, role: string) => {
			const block = css.match(new RegExp(`\\[data-${kind}='custom'\\] \\{([^}]+)\\}`))![1];
			const numbers = block
				.match(new RegExp(`--role-${role}: light-dark\\(([^;]+);`))![1]
				.match(/min\(l, ([\d.]+)\) c h\)|max\(l, ([\d.]+)\) c h\)/g)!;
			return numbers.map((bound) => Number(bound.match(/[\d.]+/)![0]));
		};
		const [most, least] = bounds('gain', 'positive');
		expect(bounds('expense', 'expense')).toEqual([most, least]);

		const oklch = (l: number, c: number, h: number) => luminance(`oklch(${l * 100}% ${c} ${h})`);
		let worst = { light: 21, dark: 21 };
		const steps = [0, 51, 102, 153, 204, 255];
		for (const r of steps)
			for (const g of steps)
				for (const b of steps) {
					const [l, c, h] = toOklch([r, g, b]);
					const light = oklch(Math.min(l, most), c, h);
					const dark = oklch(Math.max(l, least), c, h);
					worst = {
						light: Math.min(
							worst.light,
							contrast(light, oklch(0.967, 0, 0)),
							contrast(light, oklch(0.97, Math.min(c, 0.02), h))
						),
						dark: Math.min(
							worst.dark,
							contrast(dark, oklch(0.25, 0, 0)),
							contrast(dark, oklch(0.25, Math.min(c, 0.045), h))
						)
					};
				}
		expect(worst.light).toBeGreaterThanOrEqual(4.5);
		expect(worst.dark).toBeGreaterThanOrEqual(4.5);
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
