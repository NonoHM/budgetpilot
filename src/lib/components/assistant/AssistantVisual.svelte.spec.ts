import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import type { Drawing, Visual } from '$lib/assistant/visual';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import AssistantVisual from './AssistantVisual.svelte';

/** One answer drawn (#1575): what each drawing says without its colours, and what it does not hide. */

const LONG = 'PAYMENTTOANEXTREMELYLONGMERCHANTNAMEWITHOUTANYSPACE '.repeat(3);
const bar = (key: string, more: object = {}) => ({
	key,
	label: key,
	href: `/transactions?category=${key}`,
	text: '€120.00',
	share: 60,
	...more
});
const DRAWINGS: Record<Drawing['kind'], Drawing> = {
	bars: { kind: 'bars', rows: [bar('Rent', { aside: '60%' }), bar(LONG)] },
	pairs: {
		kind: 'pairs',
		now: 'December',
		before: 'November',
		rows: [{ ...bar(LONG), beforeText: '€80.00', beforeShare: 40, change: '+€40.00' }]
	},
	months: {
		kind: 'months',
		limit: { text: '€300.00', height: 75 },
		months: ['Nov', 'Dec'].map((short, index) => ({
			key: short,
			at: 0.25 + index / 2,
			short,
			name: short,
			label: `${short}: €200.00`,
			count: '4 transactions',
			sides: [{ tone: 'out' as const, height: 50, over: index === 1, text: '€200.00' }]
		}))
	},
	curve: {
		kind: 'curve',
		points: [0, 0.5, 1].map((at) => ({
			key: String(at),
			at,
			top: 50 - at * 20,
			text: '€900.00',
			when: 'Dec 16',
			label: `Point ${at}: €900.00`,
			planned: []
		})),
		marked: 1,
		from: 'Today',
		to: 'Mar 16'
	},
	gauge: { kind: 'gauge', percent: 130, tone: 'danger', text: '€30.00 over', over: true, rows: [] },
	gauges: {
		kind: 'gauges',
		rows: [{ key: 'g', label: LONG, percent: 130, tone: 'danger', text: '€30.00 over', over: true }]
	},
	rows: {
		kind: 'rows',
		end: 'Dec 31',
		rows: [
			{ key: 'a', label: 'Power', date: 'Late', text: '€60.00', late: true, at: 0 },
			{ key: 'b', label: LONG, date: 'Dec 21', text: '€13.99', at: 0.4, href: '/upcoming-bills' }
		]
	}
};
const visual = (drawing?: Drawing, more: Partial<Visual> = {}): Visual => ({
	kind: 'figure',
	caption: 'Spending · December',
	figure: '€1,000.00',
	link: { href: '/transactions', label: 'See the transactions' },
	...(drawing && { drawing }),
	...more
});
const show = (shown: Visual, arrives = false) =>
	render(AssistantVisual, { visual: shown, arrives });

beforeEach(() => overwriteGetLocale(() => 'en'));
afterEach(() => overwriteGetLocale(() => 'fr'));

describe('every drawing', () => {
	const WIDTHS = [320, 390, 1280];
	it.each(Object.keys(DRAWINGS) as Drawing['kind'][])(
		'%s keeps its figures in sight on a narrow phone',
		async (kind) => {
			for (const width of WIDTHS) {
				await page.viewport(width, 800);
				const view = await show(visual(DRAWINGS[kind]));
				const figure = view.container.querySelector<HTMLElement>('figure')!;
				figure.parentElement!.style.width = `${Math.min(width, 360) - 40}px`;
				const edge = figure.getBoundingClientRect().right;
				for (const each of figure.querySelectorAll<HTMLElement>('.tabular-nums')) {
					// The axis of the line of days aside, no amount is cut nor pushed out.
					expect(each.scrollWidth, each.textContent!).toBeLessThanOrEqual(each.clientWidth + 1);
					expect(each.getBoundingClientRect().right).toBeLessThanOrEqual(edge + 1);
				}
				await view.unmount();
			}
		}
	);

	it.each(Object.keys(DRAWINGS) as Drawing['kind'][])(
		'%s is written for a screen reader too',
		async (kind) => {
			const { container } = await show(visual(DRAWINGS[kind]));
			const read = [...container.querySelectorAll('[aria-label]')]
				.map((each) => each.getAttribute('aria-label'))
				.join(' ');
			const copy = container.cloneNode(true) as HTMLElement;
			for (const hidden of copy.querySelectorAll('[aria-hidden=true], figcaption')) hidden.remove();
			expect(`${copy.textContent} ${read}`).toContain('€');
		}
	);
});

describe('a row', () => {
	it('opens its page, and is not a link without one', async () => {
		const { container } = await show(
			visual({ kind: 'bars', rows: [bar('Rent'), bar('Others', { href: undefined })] })
		);
		const links = [...container.querySelectorAll('a')].map((link) => link.getAttribute('href'));
		expect(links).toEqual(['/transactions?category=Rent', '/transactions']);
	});

	it('lights its dot on the line of days, which lights it back', async () => {
		const { container } = await show(visual(DRAWINGS.rows));
		const [first, second] = container.querySelectorAll('li');
		const dots = container.querySelectorAll<HTMLElement>('figure span.h-3\\.5');
		second.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
		await expect.poll(() => [...dots].map((dot) => dot.style.opacity)).toEqual(['0.35', '1']);
		second.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
		await expect.poll(() => dots[0].style.opacity).toBe('1');

		const line = dots[0].parentElement!;
		const { left, top } = line.getBoundingClientRect();
		line.dispatchEvent(
			new PointerEvent('pointerdown', { bubbles: true, clientX: left + 2, clientY: top + 4 })
		);
		await expect.poll(() => first.innerHTML.includes('bg-zinc-100')).toBe(true);
	});
});

describe('around the drawing', () => {
	it('says what no exchange rate left out', async () => {
		const { container } = await show(
			visual(undefined, { leftOut: { count: 2, currencies: ['JPY'] } })
		);
		expect(container.textContent).toContain('JPY');
	});

	it('moves only in an answer that has just come', async () => {
		const moving = (container: Element) =>
			container.getAnimations({ subtree: true }).filter((each) => each instanceof CSSAnimation);
		const still = await show(visual(DRAWINGS.bars));
		expect(moving(still.container)).toEqual([]);
		await still.unmount();
		const fresh = await show(visual(DRAWINGS.bars), true);
		expect(moving(fresh.container).length).toBeGreaterThan(0);
	});
});
