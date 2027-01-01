import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import { withMemberLock } from '$lib/server/database/memberTransaction';
import { computeDedupeKeyHash, dedupeKeyUpdate } from './dedupeKey';
import { providerKeyPrefix, providerKeyScope } from './dedupeRecompute';

/** SQLite refuses a query of about 1 000 parameters (#1809). */
const HASHES_PER_QUERY = 500;

/**
 * Moves every key of the member built on `oldId` to `newId`: what follows a change of
 * `Account.providerAccountId` (#1996).
 *
 * Every source, since a statement imported into a synced account keys on that account's provider id
 * too, and wherever the row was filed since: the duplicate check compares keys across all the
 * member's accounts. A content key names no provider id, and is left alone.
 *
 * A key another row already holds is left as it was: that row answers the duplicate check, and
 * taking its key would fail the whole move.
 */
export async function moveProviderKeys(
	tx: TransactionClient,
	userId: string,
	oldId: string,
	newId: string
): Promise<void> {
	const rows = await tx.transaction.findMany({
		where: { userId, dedupeKey: { contains: providerKeyScope(oldId) } },
		select: { id: true, source: true, dedupeKey: true }
	});
	const moves = rows.flatMap(({ id, source, dedupeKey }) => {
		// Decided here, not by the query: it also matches a label, and folds case on MariaDB.
		const oldPrefix = providerKeyPrefix(source, oldId);
		if (!dedupeKey?.startsWith(oldPrefix)) return [];
		return [{ id, key: providerKeyPrefix(source, newId) + dedupeKey.slice(oldPrefix.length) }];
	});
	const taken = new Set<string>();
	for (let start = 0; start < moves.length; start += HASHES_PER_QUERY) {
		const hashes = moves
			.slice(start, start + HASHES_PER_QUERY)
			.map(({ key }) => computeDedupeKeyHash(key));
		const held = await tx.transaction.findMany({
			where: { userId, dedupeKeyHash: { in: hashes } },
			select: { dedupeKeyHash: true }
		});
		for (const { dedupeKeyHash } of held) taken.add(dedupeKeyHash!);
	}
	for (const { id, key } of moves) {
		if (taken.has(computeDedupeKeyHash(key))) continue;
		await tx.transaction.update({ where: { id, userId }, data: dedupeKeyUpdate(key) });
	}
}

/**
 * For a writer that keyed its rows on `usedId` before writing them: the account may have moved to
 * its stable id meanwhile, and the rows written since would be stored again by the next import.
 */
export async function followProviderAccount(
	userId: string,
	accountId: string,
	usedId: string
): Promise<void> {
	const currentId = async (db: Pick<TransactionClient, 'account'>) =>
		(
			await db.account.findFirst({
				where: { id: accountId, userId },
				select: { providerAccountId: true }
			})
		)?.providerAccountId;
	// Read without the lock first: the ordinary import finds the id it used.
	const now = await currentId(prisma);
	if (!now || now === usedId) return;
	await withMemberLock(userId, async (tx) => {
		const settled = await currentId(tx);
		if (settled && settled !== usedId) await moveProviderKeys(tx, userId, usedId, settled);
	});
}
