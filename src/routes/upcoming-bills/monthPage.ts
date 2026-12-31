import { pageOf, type Paging } from '$lib/domain/paging';
import { outflowCents } from '$lib/domain/upcomingBills';
import type {
	UpcomingBillRowView,
	UpcomingBillsMonthView
} from '$lib/server/upcoming-bills/service';

/**
 * The month as the screen needs it (#1907): every count and total over all of its payments, but only
 * a page of rows for each group. A long history can hold thousands in one month, and drawing them
 * all cost more than reading them. A group of fifty or fewer is sent whole, on one page.
 */
const GROUP_IDS = ['overdue', 'soon', 'later', 'passed', 'settled'] as const;
export type BillGroupId = (typeof GROUP_IDS)[number];

/** Where « In the next 7 days » ends. Up to there a row also says how far off it is. */
export const NEAR_HORIZON_DAYS = 7;
/** Payments written on a day's card before the rest is counted, never a rest of one. */
const WRITTEN = 4;
/** The tallest bar of the strip, in pixels. */
export const MAX_BAR = 40;

export interface BillGroup {
	id: BillGroupId;
	count: number;
	/** Of the whole group, see `outflowCents`. */
	outflowCents: number;
	paging: Paging;
	/** The address names a page of this group. */
	asked: boolean;
	rows: UpcomingBillRowView[];
}

const LOOKS = ['overdue', 'expense', 'income', 'settled'] as const;
export type BillLook = (typeof LOOKS)[number];

/** A day of the strip with something to draw. */
export interface BillsDay {
	dateIso: string;
	count: number;
	cents: number;
	parts: { look: BillLook; cents: number }[];
	/** What its card writes: late first, then the largest. */
	written: UpcomingBillRowView[];
}

export type BillsMonthPage = Omit<UpcomingBillsMonthView, 'rows'> & {
	rowCount: number;
	/** Those that hold something, in the order of the screen. */
	groups: BillGroup[];
	days: BillsDay[];
	/** The next payment still ahead, on the current month: what is late has its own group. */
	nextBill: UpcomingBillRowView | null;
	paidCents: number;
	receivedCents: number;
};

export const lookOf = (row: UpcomingBillRowView): BillLook =>
	row.status === 'overdue' || row.status === 'settled' ? row.status : row.direction;
const centsOf = (row: UpcomingBillRowView) =>
	row.status === 'settled' ? Math.abs(row.amountCents) : row.averageAmountCents;

export function monthPage(
	{ rows, ...month }: UpcomingBillsMonthView,
	/** `overdue=2`: the page of a group, by its id. */
	address: URLSearchParams = new URLSearchParams()
): BillsMonthPage {
	const groupOf = groupFinder(month);
	const byGroup = Map.groupBy(rows, groupOf);
	const settled = rows.filter((row) => row.status === 'settled');
	return {
		...month,
		rowCount: rows.length,
		groups: GROUP_IDS.flatMap((id) => {
			const own = byGroup.get(id);
			if (!own) return [];
			const { skip, take, ...paging } = pageOf(own.length, address.get(id), undefined, Infinity);
			return [
				{
					id,
					count: own.length,
					outflowCents: outflowCents(own),
					paging,
					asked: address.has(id),
					rows: own.slice(skip, skip + take)
				}
			];
		}),
		days: daysOf(rows),
		nextBill:
			(month.isCurrentMonth &&
				rows.find(
					(row) =>
						row.status === 'upcoming' && row.direction === 'expense' && row.tier !== 'uncertain'
				)) ||
			null,
		paidCents: outflowCents(settled),
		receivedCents: settled
			.filter((row) => row.direction === 'income')
			.reduce((sum, row) => sum + row.amountCents, 0)
	};
}

/**
 * Late first, then what is ahead by how soon it falls, then what is behind: an estimate whose date
 * went by with no payment, which is never called late, and what is settled. A payment can be marked
 * paid before its month starts, so a future month has a settled group too; an ignored row keeps its
 * date group there and joins the settled ones otherwise.
 */
function groupFinder({
	todayIso,
	isFutureMonth
}: Pick<UpcomingBillsMonthView, 'todayIso' | 'isFutureMonth'>) {
	const near = new Date(`${todayIso}T00:00:00.000Z`);
	near.setUTCDate(near.getUTCDate() + NEAR_HORIZON_DAYS);
	const boundary = near.toISOString().slice(0, 10);
	return (row: UpcomingBillRowView): BillGroupId => {
		if (row.status === 'settled' || (row.status === 'ignored' && !isFutureMonth)) return 'settled';
		if (row.status === 'overdue') return 'overdue';
		if (row.estimatePassed && row.status === 'upcoming') return 'passed';
		return row.dateIso <= boundary ? 'soon' : 'later';
	};
}

function daysOf(rows: readonly UpcomingBillRowView[]): BillsDay[] {
	const byDay = Map.groupBy(
		rows.filter((row) => row.status !== 'ignored'),
		(row) => row.dateIso
	);
	return [...byDay]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([dateIso, own]) => ({
			dateIso,
			count: own.length,
			cents: own.reduce((sum, row) => sum + centsOf(row), 0),
			parts: partsOf(own),
			written: own
				.toSorted(
					(a, b) =>
						Number(b.status === 'overdue') - Number(a.status === 'overdue') ||
						centsOf(b) - centsOf(a)
				)
				.slice(0, own.length > WRITTEN + 1 ? WRITTEN : own.length)
		}));
}

/** One part per payment. More than the tallest bar has pixels for: one per colour then, in the
 *  same order on every day. */
function partsOf(rows: readonly UpcomingBillRowView[]): BillsDay['parts'] {
	const parts = rows.map((row) => ({ look: lookOf(row), cents: Math.max(1, centsOf(row)) }));
	if (parts.length <= MAX_BAR) return parts;
	return LOOKS.map((look) => ({
		look,
		cents: parts.reduce((sum, part) => sum + (part.look === look ? part.cents : 0), 0)
	})).filter(({ cents }) => cents > 0);
}
