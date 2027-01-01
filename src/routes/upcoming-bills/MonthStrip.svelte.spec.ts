import '../layout.css';
import { afterEach, describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import MonthStrip from './MonthStrip.svelte';
import { amountsHidden, toggleAmounts } from '$lib/money/amountsHidden.svelte';
import { HIDDEN_AMOUNT } from '$lib/money/display';
import type {
	UpcomingBillRowView,
	UpcomingBillsMonthView
} from '$lib/server/upcoming-bills/service';
import { monthPage } from './monthPage';

// A date of the current year is written without its year, so the year is pinned.
beforeAll(
	() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-14T12:00:00.000Z') })
);
afterAll(() => void vi.useRealTimers());

let key = 0;
function row(day: string, overrides: Partial<UpcomingBillRowView> = {}): UpcomingBillRowView {
	return {
		rowKey: `row-${key++}`,
		label: 'Loyer',
		variability: 'fixed',
		dateIso: `2026-02-${day}`,
		status: 'upcoming',
		direction: 'expense',
		amountCents: -1_000,
		averageAmountCents: 1_000,
		...overrides
	} as UpcomingBillRowView;
}

async function strip(rows: UpcomingBillRowView[], todayIso = '2026-02-14') {
	const { container } = await render(MonthStrip, {
		bills: monthPage({ month: '2026-02', todayIso, rows } as UpcomingBillsMonthView)
	});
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
			[...container.querySelectorAll('[data-landmarks] > span')].map((label) =>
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

describe('MonthStrip, a day read', () => {
	afterEach(() => {
		if (amountsHidden()) toggleAmounts();
	});

	const plain = (text: string | null | undefined) => text?.replace(/\s+/g, ' ').trim();
	const names = (container: Element) =>
		[...container.querySelectorAll('button')].map((day) => plain(day.getAttribute('aria-label')));
	const lines = (container: Element) =>
		[...container.querySelectorAll('[data-chart-card] [data-line]')].map((line) =>
			plain(line.textContent)
		);

	it('offers the days with a payment, each named by its payments', async () => {
		const { container } = await strip([
			row('05', { amountCents: -85_000, averageAmountCents: 85_000 }),
			row('20', { label: 'Salaire', direction: 'income', amountCents: 210_000 }),
			row('22', { status: 'ignored' })
		]);
		expect(names(container)).toEqual([
			'5 févr. : Loyer −850,00 €',
			'20 févr. : Salaire +2 100,00 €'
		]);
	});

	it('shows the day, then its payments late ones first then the largest, their state in words', async () => {
		const { container } = await strip([
			row('05', { label: 'Musique', status: 'overdue', daysLate: 9 }),
			row('05', {
				label: 'Remboursement',
				direction: 'income',
				amountCents: 2_000,
				status: 'settled'
			}),
			row('05', {
				amountCents: -85_000,
				averageAmountCents: 1,
				status: 'settled'
			})
		]);
		await userEvent.tab();
		expect(plain(container.querySelector('[data-chart-card] [data-day-read]')?.textContent)).toBe(
			'5 févr.'
		);
		expect(lines(container)).toEqual([
			'Musique 9 j de retard −10,00 €',
			'Loyer payé −850,00 €',
			'Remboursement reçu +20,00 €'
		]);
	});

	it('writes what is late first, however small, and what no total counts', async () => {
		const large = Array.from({ length: 5 }, (_, index) =>
			row('05', { label: `P${index}`, averageAmountCents: 9_000 - index })
		);
		const { container } = await strip([
			...large,
			row('05', { label: 'Musique', status: 'overdue', daysLate: 9, averageAmountCents: 100 }),
			row('20', { label: 'Presse', tier: 'uncertain' })
		]);
		await userEvent.tab();
		expect(lines(container)[0]).toBe('Musique 9 j de retard −10,00 €');
		expect(names(container)[1]).toBe('20 févr. : Presse hors total −10,00 €');
	});

	it('writes a variable payment as the range the list shows', async () => {
		const { container } = await strip([
			row('05', { variability: 'variable', minAmountCents: 4_000, maxAmountCents: 6_000 })
		]);
		expect(names(container)).toEqual(['5 févr. : Loyer −40 à −60 €']);
	});

	// Five are written, six become four and « et 2 autres »: never « et 1 autres ».
	it('counts the payments past the fourth', async () => {
		const many = (count: number) =>
			Array.from({ length: count }, (_, index) =>
				row('01', { label: `P${index}`, averageAmountCents: 1_000 - index })
			);
		const five = await strip(many(5));
		await userEvent.tab();
		expect(lines(five.container)).toEqual(
			['P0', 'P1', 'P2', 'P3', 'P4'].map((label) => `${label} −10,00 €`)
		);
		five.container.remove();

		const six = await strip(many(6));
		await userEvent.tab();
		expect(lines(six.container)).toEqual([
			'P0 −10,00 €',
			'P1 −10,00 €',
			'P2 −10,00 €',
			'P3 −10,00 €',
			'et 2 autres'
		]);
	});

	it('fades the other days while one is read', async () => {
		const { container, bar } = await strip([row('05'), row('20')]);
		expect(container.querySelectorAll('[data-faded]')).toHaveLength(0);
		await userEvent.tab();
		expect(bar(5)!.hasAttribute('data-faded')).toBe(false);
		expect(bar(20)!.hasAttribute('data-faded')).toBe(true);
		// Grey on faded white is not told apart by its shade: the day read is underlined too.
		expect(
			[...container.querySelectorAll('[data-reading]')].map((mark) =>
				mark.closest('[data-day]')?.getAttribute('data-day')
			)
		).toEqual(['5']);
	});

	it('hides its amounts with the others', async () => {
		toggleAmounts();
		const { container } = await strip([row('05')]);
		expect(names(container)).toEqual([`5 févr. : Loyer −${HIDDEN_AMOUNT}`]);
	});
});
