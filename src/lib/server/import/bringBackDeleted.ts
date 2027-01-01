import { readAgainFrom } from '$lib/server/banking/sync/service';
import { withMemberLock } from '$lib/server/database/memberTransaction';

/** Past a year of statements in one file. A longer list is no answer this app gave. */
export const MAX_BROUGHT_BACK = 50_000;
/** Ids in one query, under every engine's limit on its parameters. */
const IDS_PER_QUERY = 500;

/**
 * Forgets deletions, so that the next sync or the same file adds those transactions again (#1870). The
 * ids come from the page: one that is not this member's counts for nothing. Returns how many it forgot.
 *
 * `sync` is for what a sync just left out: the next one then reads from the oldest of those days, which
 * the last one read too, or as far back as a first sync when that is later. The page never asks for it
 * after a file, whose rows can be older: a sync from there would also add back what the member removed
 * with a whole import.
 */
export function bringBackDeleted(
	userId: string,
	ids: string[],
	{ sync }: { sync: boolean }
): Promise<number> {
	return withMemberLock(userId, async (tx) => {
		const firstDay = new Map<string, Date>();
		let broughtBack = 0;
		for (let start = 0; start < ids.length; start += IDS_PER_QUERY) {
			const where = { userId, id: { in: ids.slice(start, start + IDS_PER_QUERY) } };
			const deletions = await tx.deletedTransaction.findMany({
				where,
				select: { date: true, account: { select: { bankConnectionId: true } } }
			});
			for (const { date, account } of deletions) {
				const connectionId = account.bankConnectionId;
				if (!connectionId) continue;
				const first = firstDay.get(connectionId);
				if (!first || date < first) firstDay.set(connectionId, date);
			}
			broughtBack += (await tx.deletedTransaction.deleteMany({ where })).count;
		}
		if (sync) {
			for (const [connectionId, day] of firstDay) {
				await readAgainFrom(tx, userId, connectionId, day);
			}
		}
		return broughtBack;
	});
}
