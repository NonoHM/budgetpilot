import { isStatementAccount } from '$lib/domain/account';
import type { Prisma } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';

/**
 * The soft lock on the transactions a checked statement covers (#187).
 *
 * A row is locked when the balance the member checked counts it: its account has a recorded
 * statement, and the row falls in the days that balance sums. Worked out on each read and never
 * stored, so clearing the starting balance unlocks the whole account.
 *
 * Only a deletion is held back. No screen rewrites the amount, the date or the account of a stored
 * row, and a category, a nature, a tag or a split leaves the balance as it was. An import can still
 * add a row to a checked period: it shows as a difference. `adjustGap` asks nothing either: it
 * removes an adjustment only when that closes the difference on screen.
 *
 * A lock asks, it does not forbid: `unlock` posted with the deletion is the member's answer, given
 * in the confirmation that names the statement. A statement recorded between this read and the
 * deletion is not seen: the account then shows the difference.
 */

const DAY_MS = 86_400_000;
export const dayAfter = (date: Date) => new Date(date.getTime() + DAY_MS);

/** The days a balance sums: from the start of `from` to the end of `through`. */
export const balanceWindow = (from: Date | undefined, through: Date) => ({
	gte: from,
	lt: dayAfter(through)
});

/** What a query selects on an account for `lockedBy`. */
export const LOCK_SELECT = { source: true, openingDate: true, statementDate: true } as const;

type Checked = { source: string; openingDate: Date | null; statementDate: Date | null };

/** Null on an account that cannot be checked, so nothing locks where no screen can unlock. */
const windowOf = (account: Checked) =>
	isStatementAccount(account) && account.openingDate && account.statementDate
		? balanceWindow(account.openingDate, account.statementDate)
		: null;

/** The day of the statement that covers a row, or null when the row is free. */
export function lockedBy(row: { date: Date; account: Checked | null }): string | null {
	const window = row.account && windowOf(row.account);
	if (!window?.gte || row.date < window.gte || row.date >= window.lt) return null;
	return row.account?.statementDate?.toISOString().slice(0, 10) ?? null;
}

/** How many locked rows each import holds, for the imports that hold any. */
export async function lockedRowsByImport(
	userId: string,
	importBatchIds: string[]
): Promise<Map<string, number>> {
	const accounts = await prisma.account.findMany({
		where: { userId, statementDate: { not: null } },
		select: { id: true, ...LOCK_SELECT }
	});
	const locked: Prisma.TransactionWhereInput[] = accounts.flatMap((account) => {
		const date = windowOf(account);
		return date ? [{ accountId: account.id, date }] : [];
	});
	if (locked.length === 0 || importBatchIds.length === 0) return new Map();
	const counts = await prisma.transaction.groupBy({
		by: ['importBatchId'],
		where: { userId, importBatchId: { in: importBatchIds }, OR: locked },
		_count: { _all: true }
	});
	return new Map(counts.map((row) => [row.importBatchId ?? '', row._count._all]));
}

export async function lockedRowsOf(userId: string, importBatchId: string): Promise<number> {
	return (await lockedRowsByImport(userId, [importBatchId])).get(importBatchId) ?? 0;
}
