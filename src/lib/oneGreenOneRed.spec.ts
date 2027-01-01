import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/**
 * #2024: money in and a success are `positive`, money out is `expense`, an error is `negative`, three
 * roles of `src/routes/layout.css`. They had drifted to four greens and five reds, some written in a
 * chart as a hex. The first two are the member's choice (#2052), so no step of them may be written. The
 * tint (50, 100), the border, the focus ring and the hover of the red keep the ramp.
 */
const files = execFileSync('git', ['ls-files', 'src/*.svelte', 'src/*.ts'], { encoding: 'utf8' })
	.split('\n')
	.filter((file) => file && !/\.spec\.ts$|\.testing\.ts$/.test(file));

/** Tailwind's own values for these steps, in its two palettes, and the old swipe colours. */
const HEX =
	/#(?:10b981|059669|047857|e11d48|be123c|00bc7d|009966|ff2056|ec003f|c70036)\b|rgba?\((?:16, 185, 129|244, 63, 94)/;
const STEP =
	/(?<![\w:\]-])!?(?:class:)?(?:(?:text|bg|fill|stroke)-(?:emerald|green|rose|red)-[3-7]00)\b|emerald-\d+|var\(--color-(?:emerald|rose)-\d+\)/;

/** A comment is read first and whole, so a colour named in one is not a find. */
const COMMENT = /<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/;
const FIND = new RegExp(`${COMMENT.source}|(${HEX.source}|${STEP.source})`, 'gi');

const strays = (source: string) =>
	[...source.matchAll(FIND)].flatMap(([, stray]) => (stray ? [stray] : []));

it('sees a colour written beside the theme, and leaves a tint, a hover and a comment alone', () => {
	expect(strays(`<p class="text-sm text-rose-600">1</p>`)).toEqual(['text-rose-600']);
	expect(strays(`<i class:bg-emerald-500={on}></i>`)).toEqual(['class:bg-emerald-500']);
	expect(strays(`class="hover:bg-emerald-50"`)).toEqual(['emerald-50']);
	expect(strays(`const INCOME = '#10B981';`)).toEqual(['#10B981']);
	expect(strays(`stroke="var(--color-rose-600)"`)).toEqual(['var(--color-rose-600)']);
	expect(strays(`class="bg-rose-50 text-negative hover:bg-rose-700 border-rose-300"`)).toEqual([]);
	expect(strays(`// rose-600 was text-rose-600\n/* #10b981 */`)).toEqual([]);
});

it('paints money and errors from the roles of the theme', () => {
	expect(files.length).toBeGreaterThan(300);
	const found = files.flatMap((file) =>
		// The palette of the categories has its own green and pink: an identity, not a direction.
		strays(readFileSync(file, 'utf8'))
			.filter((stray) => !(file === 'src/lib/domain/colors.ts' && /10b981/.test(stray)))
			.map((stray) => `${file}: ${stray}`)
	);
	expect(found).toEqual([]);
});
