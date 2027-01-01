import { createHash } from 'node:crypto';
import type { TransactionClient } from '$lib/server/auth';
import type { prisma } from '$lib/server/db';

/**
 * What lets a request be sent twice and stored once: the API's `Idempotency-Key` (#1731) and the key
 * a form is opened with (#1750). One table, one lifetime, and one rule for a key that comes back with
 * other content: it is refused. Never judged on the content itself, since two equal coffees are two.
 */

/** How long a key is remembered at least. While what it added exists, it always is. */
const KEY_KEPT_MS = 30 * 86_400_000;

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export interface KeyedRequest {
	userId: string;
	keyHash: string;
	requestHash: string;
	/** Empty for a form of the app. */
	tokenName: string;
}

/** The same key came back with another request. */
export class KeyReused extends Error {}

/** What a request added, by the column its key remembers it in, or by the id made from its key. */
export type Added =
	| { readonly transactionId: string }
	| { readonly budgetId: string }
	| { readonly netWorthAccountId: string }
	| { readonly keyId: string };

/**
 * The id of what else a key adds (#1800, #1801): `ApiCreation` has no column for it, and this finds
 * it without one. It is no secret, like any id: a request only ever reaches a row with its member
 * beside it.
 */
const idOfKey = (userId: string, keyHash: string) =>
	`api${sha256(`${userId}\n${keyHash}`).slice(0, 32)}`;

/** Which of these ids still name something of this member that has its id from a key. */
export async function stillThere(tx: TransactionClient, userId: string, ids: string[]) {
	const query = { where: { userId, id: { in: ids } }, select: { id: true } } as const;
	const rows = [
		...(await tx.category.findMany(query)),
		...(await tx.tag.findMany(query)),
		...(await tx.account.findMany(query)),
		// Deleted, a goal keeps its row.
		...(await tx.savingsGoal.findMany({
			...query,
			where: { ...query.where, deletedAt: null }
		})),
		...(await tx.categoryRule.findMany(query)),
		...(await tx.scheduledTransaction.findMany(query)),
		...(await tx.memberRate.findMany(query)),
		...(await tx.receipt.findMany(query))
	];
	return new Set(rows.map(({ id }) => id));
}

/** Forgets the keys older than a month whose row is gone. */
async function forgetOldKeys(tx: TransactionClient, userId: string, now: Date) {
	const old = await tx.apiCreation.findMany({
		where: {
			userId,
			transactionId: null,
			budgetId: null,
			netWorthAccountId: null,
			createdAt: { lt: new Date(now.getTime() - KEY_KEPT_MS) }
		},
		select: { id: true, keyHash: true }
	});
	if (old.length === 0) return;
	const kept = await stillThere(
		tx,
		userId,
		old.map(({ keyHash }) => idOfKey(userId, keyHash))
	);
	const gone = old.filter(({ keyHash }) => !kept.has(idOfKey(userId, keyHash)));
	await tx.apiCreation.deleteMany({ where: { userId, id: { in: gone.map(({ id }) => id) } } });
}

const BEFORE = {
	requestHash: true,
	transactionId: true,
	budgetId: true,
	netWorthAccount: { select: { id: true, deletedAt: true } }
} as const;
const keyOf = (userId: string, keyHash: string) => ({
	where: { userId_keyHash: { userId, keyHash } },
	select: BEFORE
});
export type Before = NonNullable<
	Awaited<ReturnType<typeof prisma.apiCreation.findUnique<ReturnType<typeof keyOf>>>>
>;

/** What this key did before, if it was sent: outside the member's lock, it only spares work. */
export const findKey = (db: TransactionClient, userId: string, keyHash: string) =>
	db.apiCreation.findUnique(keyOf(userId, keyHash));

/** The id of what this key added, or null once it is deleted. */
export async function addedByKey(
	tx: TransactionClient,
	userId: string,
	keyId: string,
	before: Before
): Promise<string | null> {
	// A removed net worth account keeps its row, for the past of the curve.
	const account = before.netWorthAccount?.deletedAt === null ? before.netWorthAccount.id : null;
	return (
		before.transactionId ??
		before.budgetId ??
		account ??
		((await stillThere(tx, userId, [keyId])).has(keyId) ? keyId : null)
	);
}

/**
 * Runs `first` the first time a key is sent, and `again` each time it comes back. Only under the
 * member's lock, which makes the second of two sent at once wait for the first.
 */
export async function runOnce<T>(
	tx: TransactionClient,
	{ userId, keyHash, requestHash, tokenName }: KeyedRequest,
	first: (keyId: string) => Promise<{ result: T; columns?: object }>,
	again: (keyId: string, before: Before) => Promise<T>
): Promise<{ result: T; isFirst: boolean }> {
	const keyId = idOfKey(userId, keyHash);
	const before = await findKey(tx, userId, keyHash);
	if (before) {
		if (before.requestHash !== requestHash) throw new KeyReused();
		return { result: await again(keyId, before), isFirst: false };
	}
	const { result, columns } = await first(keyId);

	const now = new Date();
	await forgetOldKeys(tx, userId, now);
	await tx.apiCreation.create({
		data: { ...columns, userId, keyHash, requestHash, tokenName, createdAt: now }
	});
	return { result, isFirst: true };
}

/** What `runOnce` keeps of something added: its id, and the column that holds it if there is one. */
export const keepAdded = (added: Added) => ({
	result: Object.values(added)[0] as string,
	columns: 'keyId' in added ? {} : added
});
