import { describe, expect, it } from 'vitest';
import type {
	UpcomingBillRowView,
	UpcomingBillsMonthView
} from '$lib/server/upcoming-bills/service';
import { MAX_BAR, monthPage } from './monthPage';

let key = 0;
function row(day: string, overrides: Partial<UpcomingBillRowView> = {}): UpcomingBillRowView {
	const cents = overrides.averageAmountCents ?? 1_000;
	return {
		rowKey: `row-${key++}`,
		label: 'Rent',
		tier: 'confirmed',
		dateIso: `2026-02-${day}`,
		status: 'upcoming',
		direction: 'expense',
		estimatePassed: false,
		amountCents: overrides.direction === 'income' ? cents : -cents,
		averageAmountCents: cents,
		countsInRemainingTotal: true,
		...overrides
	} as UpcomingBillRowView;
}
const settled = (day: string, overrides: Partial<UpcomingBillRowView> = {}) =>
	row(day, { status: 'settled', countsInRemainingTotal: false, ...overrides });

const month = (
	rows: UpcomingBillRowView[],
	overrides: Partial<UpcomingBillsMonthView> = {}
): UpcomingBillsMonthView => ({
	month: '2026-02',
	todayIso: '2026-02-10',
	isCurrentMonth: true,
	isFutureMonth: false,
	oldestNavigableMonth: '2025-02',
	streamCount: 1,
	emptyState: null,
	remainingExpenseCents: 0,
	expectedIncomeCents: 0,
	rows,
	observationCandidates: [],
	excludedStreams: [],
	...overrides
});
const many = (count: number, make: (index: number) => UpcomingBillRowView) =>
	Array.from({ length: count }, (_, index) => make(index));

describe('monthPage', () => {
	it('puts each payment in one group, in the order of the screen', () => {
		const rows = [
			settled('01'),
			row('02', { status: 'overdue' }),
			row('03', { estimatePassed: true, tier: 'uncertain' }),
			row('05', { status: 'ignored' }),
			row('17'),
			row('18')
		];
		const { groups, rowCount } = monthPage(month(rows));

		expect(groups.map(({ id, rows }) => [id, rows.map(({ dateIso }) => dateIso.slice(8))])).toEqual(
			[
				['overdue', ['02']],
				['soon', ['17']],
				['later', ['18']],
				['passed', ['03']],
				['settled', ['01', '05']]
			]
		);
		expect(rowCount).toBe(6);
	});

	it('keeps an ignored payment of a month to come in its date group', () => {
		const { groups } = monthPage(
			month([row('20', { status: 'ignored' })], { isFutureMonth: true, isCurrentMonth: false })
		);
		expect(groups.map(({ id }) => id)).toEqual(['later']);
	});

	it('sends fifty rows of a long group, with the count and the total of them all', () => {
		const rows = many(120, () => row('02', { status: 'overdue' }));
		const [first] = monthPage(month(rows)).groups;
		const [third] = monthPage(month(rows), new URLSearchParams('overdue=3')).groups;

		expect(first.rows).toEqual(rows.slice(0, 50));
		expect(first).toMatchObject({ count: 120, outflowCents: 120_000, asked: false });
		expect(first.paging).toMatchObject({ page: 1, totalPages: 3, hasNext: true });
		expect(third.rows).toEqual(rows.slice(100));
		expect(third).toMatchObject({ count: 120, outflowCents: 120_000, asked: true });
	});

	it('sends a group of fifty whole, and turns the page of the group named alone', () => {
		const late = many(50, () => row('02', { status: 'overdue' }));
		const paid = many(51, () => settled('01'));
		const { groups } = monthPage(month([...paid, ...late]), new URLSearchParams('settled=2'));

		expect(groups.map(({ rows, paging }) => [rows.length, paging.totalPages])).toEqual([
			[50, 1],
			[1, 2]
		]);
	});

	it('finds the next payment and the totals past the rows it sends', () => {
		const next = row('28');
		const page = monthPage(
			month([
				...many(60, () => settled('01')),
				settled('02', { direction: 'income', amountCents: 7_000 }),
				...many(60, () => row('12', { direction: 'income' })),
				next
			])
		);

		expect(page.nextBill).toBe(next);
		expect(page.paidCents).toBe(60_000);
		expect(page.receivedCents).toBe(7_000);
	});

	it('draws one part per payment, then one per colour once they no longer fit the bar', () => {
		const day = (count: number) =>
			monthPage(
				month(
					many(count, (index) =>
						index % 2 ? row('01', { status: 'overdue' }) : settled('01', { amountCents: -300 })
					)
				)
			).days[0];

		expect(day(MAX_BAR).parts).toHaveLength(MAX_BAR);
		expect(day(MAX_BAR + 2)).toMatchObject({
			dateIso: '2026-02-01',
			count: 42,
			cents: 21 * 1_300,
			parts: [
				{ look: 'overdue', cents: 21_000 },
				{ look: 'settled', cents: 6_300 }
			]
		});
	});

	it('writes the late payments of a day first, then the largest, never a rest of one', () => {
		const rows = [100, 200, 300, 400].map((cents) => row('20', { averageAmountCents: cents }));
		const late = row('20', { status: 'overdue', averageAmountCents: 50 });
		const written = (rows: UpcomingBillRowView[]) =>
			monthPage(month(rows)).days[0].written.map(({ averageAmountCents }) => averageAmountCents);

		expect(written([...rows, late])).toEqual([50, 400, 300, 200, 100]);
		expect(written([...rows, late, row('20', { averageAmountCents: 10 })])).toEqual([
			50, 400, 300, 200
		]);
	});
});
