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

async function show(viewport: number, room: number) {
	await page.viewport(viewport, 844);
	const { container } = await render(CashFlowForecastChart, {
		days,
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

	it('gives each marked day a target of 24 px', async () => {
		const { container } = await show(390, 358);
		for (const point of container.querySelectorAll('[data-forecast-point]')) {
			const { width, height } = point.getBoundingClientRect();
			expect(Math.min(width, height)).toBeGreaterThanOrEqual(24);
		}
	});

	it('reads any day under a finger, and lets it go on a tap elsewhere', async () => {
		const { container, svg, box } = await show(390, 358);
		const card = () => container.querySelector('[data-forecast-card]')?.textContent ?? '';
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
		await expect.poll(card).toContain('1 nov.');
		at(1, 'pointermove');
		await expect.poll(card).toContain('31 déc.');
		// The click a phone sends once the finger is lifted.
		svg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await expect.poll(card).toContain('31 déc.');
		document.body.click();
		await expect.poll(card).toBe('');
	});
});
