import type { Prisma } from '../database/types.ts';
import { applyKindSign } from '$lib/domain/transaction';
import type { Denomination } from '$lib/domain/money';
import type { TransactionSort } from '$lib/domain/transactionSort';
import { convertRows } from '$lib/server/money/conversion';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { collectAllTransactions } from './batch';
import { EFFECTIVE_CATEGORY_SELECT } from './nature';
import { matchedMagnitude, resolveTransactionType, type TransactionRowForTotals } from './totals';

interface AmountRow extends Denomination {
	id: string;
	date: Date;
	amountCents: number;
	type: string | null;
}

/**
 * Rows by the amount the list SHOWS, given newest first, which is the order equal amounts keep. Not a
 * job for the engine: the stored sign follows the way in (an imported expense is positive), the shown
 * amount is a part's under a category filter, and currencies compare only once converted. A row
 * with no rate has no place among the others and comes last, both ways.
 */
async function byAmount<Row extends AmountRow>(
	userId: string,
	rows: readonly Row[],
	dir: TransactionSort['dir'],
	base: Denomination,
	magnitude: (row: Row) => number
): Promise<Row[]> {
	const { rows: converted } = await convertRows(userId, rows, base);
	const shown = new Map(
		converted.map((row) => [row.id, applyKindSign(magnitude(row), resolveTransactionType(row))])
	);
	const way = dir === 'asc' ? 1 : -1;
	return rows.toSorted((a, b) => {
		const [left, right] = [shown.get(a.id), shown.get(b.id)];
		if (left === undefined || right === undefined) {
			return Number(left === undefined) - Number(right === undefined);
		}
		return way * (left - right);
	});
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
	const nameKey = category ? computeNameKey(category) : null;
	return byAmount(userId, rows, sort.dir, base, (row) => matchedMagnitude(row, nameKey));
}

const AMOUNT_SELECT = {
	id: true,
	date: true,
	amountCents: true,
	currency: true,
	exponent: true,
	type: true
} as const;

/** The ids of one page of the filtered list, sorted by amount over every page. */
export async function pageIdsByAmount(
	userId: string,
	where: Prisma.TransactionWhereInput,
	dir: TransactionSort['dir'],
	base: Denomination,
	category: string,
	page: { skip: number; take: number }
): Promise<string[]> {
	const sorted: readonly { id: string }[] = category
		? await orderMatched(
				userId,
				await collectAllTransactions(where, { ...AMOUNT_SELECT, ...EFFECTIVE_CATEGORY_SELECT }),
				{ key: 'amount', dir },
				base,
				category
			)
		: await byAmount(
				userId,
				// No relation in this select, so a batch is not bound by the parameters of one.
				await collectAllTransactions(where, AMOUNT_SELECT, { batchSize: 5_000 }),
				dir,
				base,
				(row) => Math.abs(row.amountCents)
			);
	return sorted.slice(page.skip, page.skip + page.take).map((row) => row.id);
}
