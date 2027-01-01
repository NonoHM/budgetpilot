import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { tick } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import '../../../routes/layout.css';
import DonutChart from './DonutChart.svelte';
import { apportionPercentages } from '$lib/domain/apportion';
import type { DonutSegment } from './DonutChart.svelte';

/**
 * The legend's percentages, read off the rendered card rather than computed.
 *
 * Reading the DOM is the point: the defect is what a person sees, and every level below the
 * screen was already correct. `formatPercent` puts a narrow no-break space before the `%` in
 * `fr`, which is the locale the client project pins, so the digits are extracted rather than the
 * string compared.
 */
function legendPercents(container: HTMLElement): number[] {
	return [...container.querySelectorAll('ul li span:last-child')].map((el) =>
		Number((el.textContent ?? '').replace(/[^\d-]/g, ''))
	);
}

function segments(pcts: number[]): DonutSegment[] {
	return pcts.map((pct, i) => ({
		label: `C${i}`,
		color: '#111111',
		pct,
		amount: `${pct},00 €`
	}));
}

async function renderDonut(pcts: number[]) {
	return await render(DonutChart, {
		segments: segments(pcts),
		othersColor: '#d4d4d8',
		title: 'Sorties par catégorie',
		meta: '200,00 €',
		centerCaption: 'Total',
		centerValue: '200,00 €',
		emptyText: 'Rien'
	});
}

describe('DonutChart.svelte legend percentages', () => {
	/**
	 * Separates "the legend shows what the shared apportionment returns" from "the legend has its
	 * own arithmetic that happens to agree today".
	 *
	 * The expectation calls the production function rather than retyping its numbers, which is the
	 * only form that can catch a second implementation drifting from the first. It is the reason
	 * /reports can print these same five shares in three places without three chances to disagree:
	 * the page computes them once and the legend reaches the same answer by calling the same
	 * function, not by being kept in step.
	 */
	it('prints exactly what apportionPercentages returns for its own segments', async () => {
		expect.assertions(3);
		await page.viewport(1280, 900);

		for (const pcts of [
			[50.5, 49.5],
			[100 / 3, 100 / 3, 100 / 3],
			[42.4, 21.3, 8.3]
		]) {
			const { container } = await renderDonut(pcts);
			expect(legendPercents(container)).toEqual(apportionPercentages(pcts));
		}
	});

	/**
	 * Separates "the printed shares add up to the whole they are shares of" from "each share was
	 * rounded on its own and the total is whatever that happens to give".
	 *
	 * The input is two expense categories at 101,00 and 99,00 euros of a 200,00 euro total, so the
	 * exact shares are 50.500 and 49.500 and they sum to exactly 100 before anything is rounded.
	 * Measured on 2026-09-08 against the shipped code: it prints 51 % and 50 %, which is 101. That
	 * measured figure is the acceptance criterion here, not merely that this test can go red.
	 */
	it('two shares of 50.5 and 49.5 print 51 and 49, not 51 and 50', async () => {
		expect.assertions(2);
		await page.viewport(1280, 900);

		const { container } = await renderDonut([50.5, 49.5]);

		expect(legendPercents(container)).toEqual([51, 49]);
		expect(legendPercents(container).reduce((a, b) => a + b, 0)).toBe(100);
	});

	/**
	 * Separates "the deficit is handed to the largest fractional part" from "every share is
	 * floored or rounded independently and the total falls short".
	 *
	 * Three exact thirds is the other direction of the same defect: the shipped code prints
	 * 33 % three times, which is 99. Largest remainder gives the single leftover point to the
	 * first of the three tied fractions, so one row reads 34.
	 */
	it('three exact thirds print 34, 33 and 33, not 33 three times', async () => {
		expect.assertions(2);
		await page.viewport(1280, 900);

		const third = 100 / 3;
		const { container } = await renderDonut([third, third, third]);

		expect(legendPercents(container)).toEqual([34, 33, 33]);
		expect(legendPercents(container).reduce((a, b) => a + b, 0)).toBe(100);
	});

	/**
	 * Separates "the two points of deficit go to the two largest fractional parts" from "they are
	 * distributed by rounding each share on its own".
	 *
	 * 16.667 + 16.667 + 66.666 sums to exactly 100. The shipped code prints 17 + 17 + 67, which is
	 * 101, measured 2026-09-08. Largest remainder floors to 16 + 16 + 66 = 98 and gives its two
	 * spare points to the two .667 fractions, so the large slice reads 66 rather than 67. That the
	 * biggest slice is the one that moves is the whole reason the shortcut of forcing the last
	 * category to "100 minus the rest" is refused: it would put all the error on one slice by
	 * construction rather than on the slice with the smallest claim to it.
	 */
	it('16.667, 16.667 and 66.666 print 17, 17 and 66, not 17, 17 and 67', async () => {
		expect.assertions(2);
		await page.viewport(1280, 900);

		const { container } = await renderDonut([16.667, 16.667, 66.666]);

		expect(legendPercents(container)).toEqual([17, 17, 66]);
		expect(legendPercents(container).reduce((a, b) => a + b, 0)).toBe(100);
	});

	/**
	 * Separates "the labelled rows are apportioned within the whole ring" from "the labelled rows
	 * are inflated to 100 because they are the rows that have labels".
	 *
	 * This is the design we are NOT taking, asserted rather than described. On /reports the legend
	 * shows the top five categories and the ring draws everything else as one unlabelled arc, so
	 * the labelled rows are a subset and must keep summing to their own share of the whole. Running
	 * largest remainder over the displayed subset alone would print 50, 33 and 17 here and claim
	 * the reader's five categories are all of their spending.
	 *
	 * It passes on the shipped code too, which is exactly why it is written down: it is the
	 * regression this change could introduce and nothing else in the suite would catch it.
	 */
	it('a labelled subset beside a remainder arc is not inflated to 100', async () => {
		expect.assertions(2);
		await page.viewport(1280, 900);

		const { container } = await renderDonut([30, 20, 10]);

		expect(legendPercents(container)).toEqual([30, 20, 10]);
		expect(legendPercents(container).reduce((a, b) => a + b, 0)).toBe(60);
	});

	// #1744: a total above a million ran over the ring, and over the legend beside it.
	it.each([
		[390, '1 193,65 €', 20, 176],
		[1280, '1 193,65 €', 16, 128],
		[390, '4 267 125 000,00 HUF', 12, 208],
		[1280, '853 425,00 HUF', 15, 176],
		[1280, '4 267 125 000,00 HUF', 12, 208]
	])('holds the total inside the ring (%i, %s)', async (width, centerValue, atLeast, ring) => {
		await page.viewport(width, 800);
		const { container } = await render(DonutChart, {
			segments: [{ label: 'Logement', color: '#123456', pct: 100, amount: centerValue }],
			othersColor: '#999999',
			title: 'Sorties',
			meta: '',
			centerCaption: 'Total',
			centerValue,
			emptyText: ''
		});
		await document.fonts.ready;
		const figure = container.querySelector<HTMLElement>('[data-donut-total]')!;
		const text = figure.getBoundingClientRect();
		const hole = figure.parentElement!.getBoundingClientRect();
		expect(hole.width).toBeGreaterThan(0);
		expect(text.left).toBeGreaterThanOrEqual(hole.left);
		expect(text.right).toBeLessThanOrEqual(hole.right);
		expect(parseFloat(getComputedStyle(figure).fontSize)).toBeGreaterThanOrEqual(atLeast);
		expect(container.querySelector('[role=img]')!.getBoundingClientRect().width).toBe(ring);
	});
});

// #2021: a slice says its amount, in the middle of the ring.
describe('DonutChart.svelte read slice by slice', () => {
	/** 50 %, 30 % and 20 %, clockwise from the top: to the right, lower left, upper left. */
	async function donut() {
		await page.viewport(1280, 900);
		const { container, rerender } = await renderDonut([50, 30, 20]);
		const ring = container.querySelector<HTMLElement>('[role=img]')!;
		const rows = [...container.querySelectorAll<HTMLElement>('li')];
		async function press(type: string, target: Element, x = 0, y = 0, pointerType = 'mouse') {
			target.dispatchEvent(
				new PointerEvent(type, { bubbles: true, pointerType, clientX: x, clientY: y })
			);
			await tick();
		}
		return {
			rerender,
			ring,
			rows,
			press,
			/** At a share of the turn and of the radius. */
			async onRing(type: string, turn: number, radius = 0.8, pointerType = 'mouse') {
				const box = ring.getBoundingClientRect();
				const angle = turn * 2 * Math.PI;
				const reach = (radius * box.width) / 2;
				await press(
					type,
					ring,
					box.left + box.width / 2 + Math.sin(angle) * reach,
					box.top + box.height / 2 - Math.cos(angle) * reach,
					pointerType
				);
			},
			middle: () =>
				[...ring.querySelectorAll('span')].map((part) => part.textContent?.trim()).join(' '),
			/** The slices and the rows set apart, by rank. */
			lit: () => [
				[...ring.querySelectorAll('circle')].flatMap((arc, i) =>
					arc.hasAttribute('data-faded') ? [] : [i]
				),
				rows.flatMap((row, i) => (row.hasAttribute('data-read') ? [i] : []))
			]
		};
	}
	const REST = [[0, 1, 2], []];

	it('says the amount of the slice under the mouse, and lights its row', async () => {
		const { onRing, middle, lit } = await donut();
		expect(middle()).toBe('Total 200,00 €');
		expect(lit()).toEqual(REST);
		for (const [turn, rank, text] of [
			[0.02, 0, 'C0 50,00 €'],
			[0.48, 0, 'C0 50,00 €'],
			[0.52, 1, 'C1 30,00 €'],
			[0.78, 1, 'C1 30,00 €'],
			[0.82, 2, 'C2 20,00 €'],
			[0.98, 2, 'C2 20,00 €']
		] as const) {
			await onRing('pointermove', turn);
			expect(middle()).toBe(text);
			expect(lit()).toEqual([[rank], [rank]]);
		}
	});

	it('gives the total back in the middle, in the corners and when the mouse leaves', async () => {
		const { onRing, middle, lit, ring } = await donut();
		for (const radius of [0.3, 1.2]) {
			await onRing('pointermove', 0.6);
			expect(middle()).toBe('C1 30,00 €');
			await onRing('pointermove', 0.6, radius);
			expect(middle()).toBe('Total 200,00 €');
		}
		await onRing('pointermove', 0.6);
		ring.parentElement!.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
		await tick();
		expect(lit()).toEqual(REST);
	});

	it('lights the slice of the row under the mouse', async () => {
		const { press, rows, middle, lit } = await donut();
		await press('pointermove', rows[2].querySelector('span')!);
		expect(middle()).toBe('C2 20,00 €');
		expect(lit()).toEqual([[2], [2]]);
	});

	it('keeps what a finger touched, until a tap elsewhere', async () => {
		const { onRing, press, rows, ring, middle } = await donut();
		await press('pointerdown', rows[1], 0, 0, 'touch');
		ring.parentElement!.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'touch' }));
		await tick();
		expect(middle()).toBe('C1 30,00 €');
		await onRing('pointerdown', 0.1, 0.8, 'touch');
		expect(middle()).toBe('C0 50,00 €');
		await press('pointerdown', document.body, 0, 0, 'touch');
		expect(middle()).toBe('Total 200,00 €');
	});

	it('is one tab stop, with every amount said to a screen reader', async () => {
		const { middle, lit } = await donut();
		const focused = () => document.activeElement?.getAttribute('aria-label')?.replace(/\s/g, ' ');
		await userEvent.tab();
		expect(focused()).toBe('C0 · 50,00 € · 50 %');
		expect(middle()).toBe('C0 50,00 €');
		await userEvent.keyboard('{ArrowDown}');
		expect(focused()).toBe('C1 · 30,00 € · 30 %');
		expect(lit()).toEqual([[1], [1]]);
		await userEvent.keyboard('{End}');
		expect(middle()).toBe('C2 20,00 €');
		await userEvent.keyboard('{Escape}');
		expect(middle()).toBe('Total 200,00 €');
		await userEvent.keyboard('{Home}');
		expect(middle()).toBe('C0 50,00 €');
		await userEvent.tab();
		expect(middle()).toBe('Total 200,00 €');
	});

	// 24 px is the smallest target of WCAG 2.2, 2.5.8.
	it('leaves no gap between the rows, each tall enough to be pressed', async () => {
		const { rows } = await donut();
		const boxes = rows.map((row) => row.getBoundingClientRect());
		for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(24);
		expect(boxes[1].top).toBe(boxes[0].bottom);
	});

	it('cuts a long name rather than leave the ring', async () => {
		const { rerender, press, rows, ring } = await donut();
		await rerender({
			segments: [
				{ label: 'Restaurants et sorties '.repeat(4), color: '#1', pct: 100, amount: '9 €' }
			]
		});
		await press('pointermove', rows[0].isConnected ? rows[0] : document.querySelector('li')!);
		const hole = ring.querySelector('[data-donut-total]')!.parentElement!.getBoundingClientRect();
		const caption = ring.querySelector('span')!.getBoundingClientRect();
		expect(caption.left).toBeGreaterThanOrEqual(hole.left);
		expect(caption.right).toBeLessThanOrEqual(hole.right);
	});
});
