import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import MonthStrip from './MonthStrip.svelte';
import type { UpcomingBillRowView } from '$lib/server/upcoming-bills/service';

let key = 0;
function row(day: string, overrides: Partial<UpcomingBillRowView> = {}): UpcomingBillRowView {
	return {
		rowKey: `row-${key++}`,
		dateIso: `2026-02-${day}`,
		status: 'upcoming',
		direction: 'expense',
		amountCents: -1_000,
		averageAmountCents: 1_000,
		...overrides
	} as UpcomingBillRowView;
}

async function strip(rows: UpcomingBillRowView[], todayIso = '2026-02-14') {
	const { container } = await render(MonthStrip, { bills: { month: '2026-02', todayIso, rows } });
	const bar = (day: number) =>
		container.querySelector<HTMLElement>(`[data-day="${day}"] [data-bar]`);
	return {
		container,
		bar,
		shades: (day: number) =>
			[...(bar(day)?.children ?? [])].map((part) => /bg-\S+/.exec(part.className)?.[0])
	};
}

describe('MonthStrip', () => {
	it('draws the days of the month shown, a bar only where something is due', async () => {
		const { container, bar } = await strip([row('05'), row('28')]);

		expect(container.querySelectorAll('[data-day]')).toHaveLength(28);
		expect(container.querySelectorAll('[data-bar]')).toHaveLength(2);
		expect(bar(5)).not.toBeNull();
		expect(bar(28)).not.toBeNull();
	});

	it('takes the colours of the list, and leaves an ignored payment out', async () => {
		const { shades, bar } = await strip([
			row('03', { status: 'overdue' }),
			row('04', { status: 'settled' }),
			row('20', { direction: 'income' }),
			row('21'),
			row('22', { status: 'ignored' })
		]);

		expect([3, 4, 20, 21].map(shades)).toEqual([
			['bg-amber-700'],
			['bg-zinc-400'],
			['bg-emerald-600'],
			['bg-zinc-950']
		]);
		expect(bar(22)).toBeNull();
	});

	it('gives several payments of one day a single, taller bar', async () => {
		const { bar, shades } = await strip([row('01'), row('01'), row('01'), row('02')]);

		expect(shades(1)).toHaveLength(3);
		expect(bar(1)!.style.height).toBe('40px');
		expect(parseFloat(bar(2)!.style.height)).toBeLessThan(40);
	});

	it('measures a settled payment by what it cost, the others by their usual amount', async () => {
		const { bar } = await strip([
			row('01', { status: 'settled', amountCents: -4_000, averageAmountCents: 1 }),
			row('20', { amountCents: -1, averageAmountCents: 4_000 })
		]);

		expect(bar(1)!.style.height).toBe('40px');
		expect(bar(20)!.style.height).toBe('40px');
	});

	it('marks today in its own month only, and drops the landmark it would cover', async () => {
		const labels = (container: Element) =>
			[...container.querySelectorAll('[data-month-strip] > div:last-child > span')].map((label) =>
				label.textContent?.trim()
			);

		const current = await strip([row('05')]);
		expect(current.container.querySelectorAll('[data-day="14"] [data-today]')).toHaveLength(1);
		expect(labels(current.container)).toEqual(['1', '8', '22', '28', '14']);

		const other = await strip([row('05')], '2026-03-14');
		expect(other.container.querySelector('[data-today]')).toBeNull();
		expect(labels(other.container)).toEqual(['1', '8', '15', '22', '28']);
	});
});
