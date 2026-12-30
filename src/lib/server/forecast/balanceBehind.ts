import { detectionEndExclusive } from '$lib/domain/forecast';
import { prisma } from '$lib/server/db';

/**
 * The day of a checking balance that movements have passed since, or null (#1194). A balance is typed
 * or synced on a day; what the member spent after it is missing from the forecast's first figure, so
 * no range around that figure can be right.
 *
 * A movement counts against the checking account its import account is linked to. One linked to none
 * could be any of them, so it is held to the latest balance only.
 */
export async function balanceBehindSince(
	userId: string,
	/** The accounts the forecast starts from: one it left out, for want of a rate, is not asked. */
	anchorIds: readonly string[],
	todayIso: string
): Promise<string | null> {
	const anchors = await prisma.netWorthAccount.findMany({
		where: { userId, deletedAt: null, id: { in: [...anchorIds] } },
		select: {
			// The day a balance was said, never the account's `updatedAt`: a rename, a balance added for
			// a past day and a restore all move that one, and none of them says today's balance.
			snapshots: {
				where: { userId },
				orderBy: [{ capturedAt: 'desc' }, { id: 'desc' }],
				take: 1,
				select: { capturedAt: true }
			},
			accounts: { where: { userId }, select: { id: true, syncedBalanceDate: true } }
		}
	});

	const dated = anchors.flatMap(({ snapshots, accounts }) => {
		// A sync that finds the same balance writes no new one, only its own date.
		const said = [
			...snapshots.map((snapshot) => snapshot.capturedAt),
			...accounts.flatMap((account) => account.syncedBalanceDate ?? [])
		];
		if (said.length === 0) return [];
		return {
			accountIds: accounts.map((account) => account.id),
			at: said.reduce((latest, date) => (date > latest ? date : latest))
		};
	});
	if (dated.length === 0) return null;
	const latest = dated.reduce((left, right) => (right.at > left.at ? right : left)).at;

	const movedAfter = async (at: Date, account: object) => {
		const row = await prisma.transaction.findFirst({
			where: {
				userId,
				// The day after the balance's own: a movement of that day may already be in it.
				date: {
					gte: detectionEndExclusive(at.toISOString().slice(0, 10)),
					lt: detectionEndExclusive(todayIso)
				},
				...account
			},
			select: { id: true }
		});
		return row ? at.toISOString().slice(0, 10) : null;
	};
	const behind = await Promise.all([
		movedAfter(latest, { account: { netWorthAccountId: null } }),
		...dated
			.filter(({ accountIds }) => accountIds.length > 0)
			.map(({ at, accountIds }) => movedAfter(at, { accountId: { in: accountIds } }))
	]);
	return behind.flatMap((day) => day ?? []).sort()[0] ?? null;
}
