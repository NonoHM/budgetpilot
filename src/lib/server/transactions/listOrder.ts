import { setImmediate as nextTurn } from 'node:timers/promises';
import { prisma } from '$lib/server/db';
import type { Prisma } from '../database/types.ts';
import { applyKindSign, getTransactionKind } from '$lib/domain/transaction';
import type { Denomination } from '$lib/domain/money';
import type { TransactionSort } from '$lib/domain/transactionSort';
import { convertRows } from '$lib/server/money/conversion';
import { inTotalsCurrency } from '$lib/server/money/totalsCurrency';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { EFFECTIVE_CATEGORY_SELECT } from './nature';
import { matchedMagnitude, resolveTransactionType, type TransactionRowForTotals } from './totals';

interface AmountRow extends Denomination {
	id: string;
	date: Date;
	amountCents: number;
	type: string | null;
}

/**
 * What the list SHOWS for each row, in the totals currency. Not the stored figure: its sign follows
 * the way in (an imported expense is positive), a category filter shows a part's amount, and
 * currencies compare only once converted. A row with no rate is absent.
 */
async function shownAmounts<Row extends AmountRow & TransactionRowForTotals>(
	userId: string,
	rows: readonly Row[],
	base: Denomination,
	category: string
): Promise<Map<string, number>> {
	const nameKey = category ? computeNameKey(category) : null;
	const { rows: converted } = await convertRows(userId, rows, base);
	return new Map(
		converted.map((row) => [
			row.id,
			applyKindSign(matchedMagnitude(row, nameKey), resolveTransactionType(row))
		])
	);
}

/** The whole matched set, already in memory and newest first, in the order asked. */
export async function orderMatched<Row extends AmountRow & TransactionRowForTotals>(
	userId: string,
	rows: readonly Row[],
	sort: TransactionSort,
	base: Denomination,
	category: string
): Promise<readonly Row[]> {
	if (sort.key === 'date') return sort.dir === 'desc' ? rows : rows.toReversed();
	const shown = await shownAmounts(userId, rows, base, category);
	const inOrder = comparePlaced(sort.dir === 'asc' ? 1 : -1);
	return rows
		.map((row) => ({ row, id: row.id, date: row.date, shown: shown.get(row.id) }))
		.sort(inOrder)
		.map(({ row }) => row);
}

const PLACE_SELECT = { id: true, date: true, amountCents: true } as const;

/** Under this depth, reading every row before the page costs less than counting the piles. */
const COUNT_PILES_FROM = 1_000;

interface Placed {
	id: string;
	date: Date;
	/** The amount the list shows, in the totals currency. No rate: no place among the others. */
	shown: number | undefined;
}

/** By amount, a row without one last both ways, then newest first: the order of both reads. */
function comparePlaced(way: 1 | -1) {
	return (a: Placed, b: Placed): number => {
		if (a.shown === undefined || b.shown === undefined) {
			const unplaced = Number(a.shown === undefined) - Number(b.shown === undefined);
			if (unplaced !== 0) return unplaced;
		} else if (a.shown !== b.shown) return way * (a.shown - b.shown);
		return b.date.getTime() - a.date.getTime() || (a.id < b.id ? 1 : -1);
	};
}

/**
 * The ids of one page of the filtered list, sorted by amount over every page.
 *
 * The engine sorts, so a page never reads the whole history (47 s and 3.7 GB for a million rows when
 * it did). It cannot sort by the amount SHOWN, but among rows of one type and one stored sign that
 * order is the stored one, or its reverse: six piles, merged here. One type each, never an `OR`, so
 * that an index on (userId, type, amountCents) gives a page without a sort. Only the rows whose
 * amount is worked out are all read: another currency, a type nothing knows, and under a category
 * filter a split row.
 */
export async function pageIdsByAmount(
	userId: string,
	where: Prisma.TransactionWhereInput,
	dir: TransactionSort['dir'],
	base: Denomination,
	category: string,
	page: { skip: number; take: number }
): Promise<string[]> {
	const way = dir === 'asc' ? 1 : -1;
	const inBase = inTotalsCurrency(base);
	const stored: Prisma.TransactionWhereInput = category
		? { AND: [where, inBase, { splits: { none: {} } }] }
		: { AND: [where, inBase] };
	const workedOut: Prisma.TransactionWhereInput = {
		AND: [
			where,
			{
				OR: [
					{ NOT: inBase },
					// Does not match a row with no type, which has its piles.
					{ type: { notIn: ['income', 'expense'] } },
					...(category ? [{ splits: { some: {} } }] : [])
				]
			}
		]
	};

	const piles = (['income', 'expense', null] as const).flatMap((type) =>
		(['gte', 'lt'] as const).map((side) => {
			const sign = side === 'gte' ? 1 : -1;
			// What turns a stored amount of this pile into the one shown.
			const factor = getTransactionKind({ type, amountCents: sign }) === 'income' ? sign : -sign;
			return {
				where: { AND: [stored, { type, amountCents: { [side]: 0 } }] },
				factor,
				order: way * factor === 1 ? ('asc' as const) : ('desc' as const)
			};
		})
	);
	const extra = await placeWorkedOut(userId, workedOut, base, category);

	const counts: number[] = [];
	if (page.skip >= COUNT_PILES_FROM) {
		for (const pile of piles) {
			counts.push(await prisma.transaction.count({ where: pile.where }));
			await nextTurn();
		}
	}
	const known = counts.reduce((sum, count) => sum + count, extra.length);

	const read: Placed[] = [...extra];
	let passed = 0;
	for (const [index, pile] of piles.entries()) {
		// The rows of this pile that stand before the page wherever the other piles fall.
		const skip = counts.length ? Math.max(0, page.skip - (known - counts[index])) : 0;
		passed += skip;
		const rows = await prisma.transaction.findMany({
			where: pile.where,
			select: PLACE_SELECT,
			orderBy: [{ amountCents: pile.order }, { date: 'desc' }, { id: 'desc' }],
			skip,
			take: page.skip - skip + page.take
		});
		for (const { id, date, amountCents } of rows) {
			read.push({ id, date, shown: pile.factor * amountCents });
		}
		// As in `forEachTransactionBatch`: SQLite serves no other request until this turn ends (#1876).
		await nextTurn();
	}
	const start = page.skip - passed;
	return read
		.sort(comparePlaced(way))
		.slice(start, start + page.take)
		.map((row) => row.id);
}

/** Under the parameters one query may carry, a split row's parts included (`batch.ts`). */
const ID_CHUNK_SIZE = 500;

/**
 * The rows whose shown amount the engine cannot tell, each with its own. Their ids first, in no
 * order: a batched read asks for the newest first, and SQLite then opens every row of the member
 * to find these few (3.5 s for a million, against 0.3 s).
 */
async function placeWorkedOut(
	userId: string,
	where: Prisma.TransactionWhereInput,
	base: Denomination,
	category: string
): Promise<Placed[]> {
	const ids = await prisma.transaction.findMany({ where, select: { id: true } });
	const placed: Placed[] = [];
	for (let i = 0; i < ids.length; i += ID_CHUNK_SIZE) {
		await nextTurn();
		const rows = await prisma.transaction.findMany({
			where: { userId, id: { in: ids.slice(i, i + ID_CHUNK_SIZE).map((row) => row.id) } },
			select: {
				...PLACE_SELECT,
				currency: true,
				exponent: true,
				type: true,
				...EFFECTIVE_CATEGORY_SELECT
			}
		});
		const shown = await shownAmounts(userId, rows, base, category);
		for (const { id, date } of rows) placed.push({ id, date, shown: shown.get(id) });
	}
	return placed;
}
