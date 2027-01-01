import { afterEach, describe, expect, it, vi } from 'vitest';
import '../routes/layout.css';
import { EASE_OUT, fadeInPage, MOTION, rowLeave } from './motion';

function reduceMotion() {
	vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
}
afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

/** Reads one declaration out of the css a transition returns at `t`, 1 being fully present. */
function declared(css: string, property: string): string | undefined {
	return css
		.split(';')
		.map((line) => line.split(':').map((part) => part.trim()))
		.findLast(([name]) => name === property)?.[1];
}

describe('rowLeave', () => {
	function row(parentStyle = '') {
		document.body.innerHTML = `<ul style="${parentStyle}"><li style="height:50px">x</li></ul>`;
		return document.querySelector('li')!;
	}

	it('fades first, then closes the gap', () => {
		const { css, duration } = rowLeave(row());
		expect(duration).toBe(MOTION.rowLeaveMs);
		expect(css!(1, 0)).toContain('opacity: 1');
		// Half way through, the row is unreadable but its place is not closed yet.
		expect(Number(declared(css!(0.5, 0.5), 'opacity'))).toBe(0);
		expect(parseFloat(declared(css!(0.5, 0.5), 'height')!)).toBeGreaterThan(0);
		expect(parseFloat(declared(css!(0, 1), 'height')!)).toBe(0);
	});

	// Without it the rows below move up by the gap in one jump once the element is gone.
	it('takes the flex gap of its list with it', () => {
		const { css } = rowLeave(row('display:flex;flex-direction:column;gap:8px'));
		expect(parseFloat(declared(css!(1, 0), 'margin-bottom')!)).toBeCloseTo(0);
		expect(parseFloat(declared(css!(0, 1), 'margin-bottom')!)).toBeCloseTo(-8);
	});

	// A table row has no height to animate: it fades and nothing else.
	it('only fades a table row', () => {
		document.body.innerHTML = '<table><tbody><tr><td>x</td></tr></tbody></table>';
		const { css, duration } = rowLeave(document.querySelector('tr')!);
		expect(duration).toBe(MOTION.rowFadeMs);
		expect(css!(0, 1)).toBe('opacity: 0');
	});

	it('is instant for a row something else took away', () => {
		expect(rowLeave(row(), { dealtWith: false }).duration).toBe(0);
	});

	it('is instant under reduced motion', () => {
		reduceMotion();
		expect(rowLeave(row()).duration).toBe(0);
	});
});

describe('fadeInPage', () => {
	// A transform here would become the containing block of every `fixed` child of the page.
	it('animates opacity and nothing else', () => {
		const main = document.body.appendChild(document.createElement('div'));
		fadeInPage(main);
		const [animation] = main.getAnimations();
		const effect = animation.effect as KeyframeEffect;
		expect(effect.getTiming().duration).toBe(MOTION.pageFadeMs);
		const animated = effect
			.getKeyframes()
			.flatMap((frame) => Object.keys(frame))
			.filter((key) => !['offset', 'computedOffset', 'easing', 'composite'].includes(key));
		expect(new Set(animated)).toEqual(new Set(['opacity']));
	});

	it('leaves a page that opens on a sheet alone', () => {
		const main = document.body.appendChild(document.createElement('div'));
		main.innerHTML = '<div role="dialog"></div>';
		fadeInPage(main);
		expect(main.getAnimations()).toHaveLength(0);
	});

	it('does not run under reduced motion', () => {
		reduceMotion();
		const main = document.body.appendChild(document.createElement('div'));
		fadeInPage(main);
		expect(main.getAnimations()).toHaveLength(0);
	});
});

it('has one curve, the same in the styles', () => {
	const inStyles = getComputedStyle(document.documentElement).getPropertyValue('--ease-settle');
	expect(inStyles.replace(/\s/g, '').replaceAll('0.', '.')).toBe(
		EASE_OUT.replace(/\s/g, '').replaceAll('0.', '.')
	);
});
