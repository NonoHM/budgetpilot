import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import CashFlowForecastChart from './CashFlowForecastChart.svelte';

/** Sixty days around today, a payment ten days ahead. */
const days = Array.from({ length: 61 }, (_, i) => ({
	date: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10),
	balanceCents: 100_000 + i * 1_000,
	events: i === 40 ? [{ amountCents: -5_000, label: 'Rent', cadence: 'monthly' as const }] : []
}));

async function show(viewport: number, room: number, shown = days) {
	await page.viewport(viewport, 844);
	const { container } = await render(CashFlowForecastChart, {
		days: shown,
		todayIndex: 30,
		hasBalanceAnchor: true
	});
	container.style.width = `${room}px`;
	const svg = container.querySelector('svg')!;
	await expect.poll(() => svg.viewBox.baseVal.width).toBe(room);
	return { container, svg, box: svg.getBoundingClientRect() };
}

describe('CashFlowForecastChart.svelte', () => {
	it.each([288, 358])('is as tall as the net worth curve on a phone, %i px wide', async (room) => {
		const { svg, box } = await show(390, room);
		expect(box.width).toBeCloseTo(room, 0);
		expect(box.height).toBeCloseTo(224, 0);
		// Drawn at its own size, so a dot stays round and a line keeps its weight.
		expect(svg.viewBox.baseVal.height).toBeCloseTo(box.height, 0);
	});

	it.each([
		[1168, 311],
		[302, 160]
	])('follows its width on a computer, 160 px at least: %i px wide', async (room, height) => {
		const { box } = await show(1280, room);
		expect(Math.abs(box.height - height)).toBeLessThan(1);
	});

	it('reads any day in a card on its point, never past the edges', async () => {
		const { container, svg, box } = await show(390, 358);
		const card = () => container.querySelector('[data-chart-card]');
		const at = (share: number, type: string) =>
			svg.dispatchEvent(
				new PointerEvent(type, {
					pointerType: 'touch',
					bubbles: true,
					clientX: box.left + box.width * share,
					clientY: box.top + 50
				})
			);

		at(0, 'pointerdown');
		await expect.poll(() => card()?.textContent).toContain('1 nov.');
		// The curve's first day is low: the card stands above it, on the drawing.
		await expect.poll(() => card()!.getBoundingClientRect().bottom).toBeLessThan(box.bottom - 20);
		at(1, 'pointermove');
		await expect.poll(() => card()?.textContent).toContain('31 déc.');
		await expect
			.poll(() => card()!.getBoundingClientRect().right)
			.toBeLessThanOrEqual(box.right + 1);
	});

	it('reads a day with two payments of the same name and amount', async () => {
		const gym = { amountCents: -3_000, label: 'Gym', cadence: 'monthly' as const };
		const { container, svg, box } = await show(
			390,
			358,
			days.map((day, i) => (i === 40 ? { ...day, events: [gym, { ...gym }] } : day))
		);
		svg.dispatchEvent(
			new PointerEvent('pointerdown', {
				pointerType: 'touch',
				bubbles: true,
				clientX: box.left + (box.width * 40) / 60,
				clientY: box.top + 50
			})
		);
		const card = () => container.querySelector('[data-chart-card]')?.textContent ?? '';
		await expect.poll(() => card().match(/Gym/g)?.length).toBe(2);
	});

	it('is one tab stop, whatever its length', async () => {
		const { container } = await show(390, 358);
		const stops = [...container.querySelectorAll<HTMLElement>('button')].map((b) => b.tabIndex);
		expect(stops).toHaveLength(61);
		expect(stops.filter((stop) => stop === 0)).toHaveLength(1);
	});
});

// #2016
it('moves to another horizon, its dots on the line, and not when its figures change', async () => {
	await page.viewport(1280, 844);
	const { container, rerender } = await render(CashFlowForecastChart, {
		days,
		todayIndex: 30,
		hasBalanceAnchor: true
	});
	const drawn = () =>
		[...container.querySelectorAll('svg path')].map((p) => p.getAttribute('d')).join();
	const dots = () => [...container.querySelectorAll('svg circle')].map((c) => c.getAttribute('cy'));
	await expect.poll(() => container.querySelector('svg')!.viewBox.baseVal.width).not.toBe(600);

	await rerender({ days: days.map((day, i) => ({ ...day, balanceCents: 100_000 - i * 900 })) });
	const still = drawn();
	await new Promise((done) => setTimeout(done, 100));
	expect(drawn()).toBe(still);

	await rerender({ days: days.slice(0, 45) });
	await new Promise((done) => setTimeout(done, 200));
	const [moving, riding] = [drawn(), dots()];
	expect(moving).not.toBe(still);
	await expect.poll(drawn).not.toBe(moving);
	expect(dots()).not.toEqual(riding);
});
