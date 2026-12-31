import type { TransactionClient } from '$lib/server/auth';
import { utcDay } from '$lib/server/money/conversion';

/**
 * With positions, an account's balance is their sum plus its cash (#1460), so nothing else may state
 * it. Every other door asks here, in its own transaction, under the member's lock. Positions on
 * another type are what an older version left behind: they state nothing until it is one again.
 */

export async function holdsPositions(
	tx: TransactionClient,
	userId: string,
	accountId: string
): Promise<boolean> {
	const held = await tx.investmentPosition.findFirst({
		where: { userId, accountId, account: { type: 'investment' } },
		select: { id: true }
	});
	return held !== null;
}

/**
 * Whether a balance for `asOf` (absent: now) would replace the one the positions give. A day before
 * the newest balance only fills in the curve. That balance's own day does not: `recordBalanceWithin`
 * puts a second one of a day after the first. Null when it would not, else the day of the newest.
 */
export async function positionsStateBalance(
	tx: TransactionClient,
	userId: string,
	accountId: string,
	asOf?: Date
): Promise<{ newest: Date | null } | null> {
	if (!(await holdsPositions(tx, userId, accountId))) return null;
	if (!asOf) return { newest: null };
	const newest = await tx.netWorthSnapshot.findFirst({
		where: { userId, accountId },
		orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
		select: { capturedAt: true }
	});
	if (newest && utcDay(asOf) < utcDay(newest.capturedAt)) return null;
	return { newest: newest?.capturedAt ?? null };
}
