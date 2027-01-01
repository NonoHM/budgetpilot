import { createHash } from 'node:crypto';
import type { BankConnectorAccount } from '$lib/server/banking/connectors/types';
import { prisma } from '$lib/server/db';
import { withMemberLock } from '$lib/server/database/memberTransaction';
import { moveProviderKeys } from '$lib/server/import/providerKeys';

/**
 * Which bank account a stored `Account.providerAccountId` is, in a given session (#1996).
 *
 * The column holds one of two kinds of id. `stable:<digest>` outlives a consent and is found again
 * in the next session. Anything else is the id of ONE session: what 1.7 stored, and what is still
 * stored when the provider gives no stable id, or gives the same one to two accounts.
 *
 * A digest of the provider's value rather than the value: it has a fixed length, so it fits the
 * column on every engine, and a collation that folds case cannot equate two of them.
 */
const STABLE_PREFIX = 'stable:';

const isStable = (storedId: string) => storedId.startsWith(STABLE_PREFIX);

const stableForm = (stableId: string) =>
	STABLE_PREFIX + createHash('sha256').update(stableId, 'utf8').digest('hex');

/** The id to store for an account of this session. `session` is every account the session lists. */
export function storedIdFor(
	account: BankConnectorAccount,
	session: readonly BankConnectorAccount[]
): string {
	const { stableId } = account;
	if (!stableId) return account.id;
	const alone = session.filter((other) => other.stableId === stableId).length === 1;
	return alone ? stableForm(stableId) : account.id;
}

/**
 * Whether `storedId` already names an account the bank describes otherwise. Two accounts can share a
 * stable id and be consented to one at a time, so never meet in one session: currency and type are
 * then all that tells them apart. A value the bank left out decides nothing.
 */
export async function namesAnotherAccount(
	userId: string,
	source: string,
	storedId: string,
	described: { currency: string | null; cashAccountType: string | null }
): Promise<boolean> {
	const known = await prisma.account.findFirst({
		where: { userId, source, providerAccountId: storedId },
		select: { currency: true, providerCashAccountType: true }
	});
	if (!known) return false;
	const { currency, cashAccountType } = described;
	return (
		(currency !== null && currency !== known.currency) ||
		(cashAccountType !== null &&
			known.providerCashAccountType !== null &&
			cashAccountType !== known.providerCashAccountType)
	);
}

export type SessionAccount =
	| { kind: 'covered'; sessionId: string }
	/** The member did not agree to this account: the session names every account it has, and not it. */
	| { kind: 'left-out' }
	/** Nobody can say. Reading the others could store this account's rows twice, under another one. */
	| { kind: 'unknown' };

export function findInSession(
	storedId: string,
	session: readonly BankConnectorAccount[]
): SessionAccount {
	const match = session.find(
		(account) => account.id === storedId || storedIdFor(account, session) === storedId
	);
	if (match) return { kind: 'covered', sessionId: match.id };
	const ruledOut =
		isStable(storedId) &&
		session.every(({ stableId }) => stableId && stableForm(stableId) !== storedId);
	return { kind: ruledOut ? 'left-out' : 'unknown' };
}

/** Accounts of a connection, by the two columns that say which bank account each one is. */
const linkedWhere = (userId: string, connectionId: string) => ({
	userId,
	bankConnectionId: connectionId,
	providerAccountId: { not: null }
});

/** Whether the connection feeds an account still stored under the id of one session. */
export function needsStableIds(stored: readonly { providerAccountId: string | null }[]): boolean {
	return stored.some(
		({ providerAccountId }) => providerAccountId !== null && !isStable(providerAccountId)
	);
}

/**
 * Moves a connection's accounts from the id of `session` to their stable id, with the deduplication
 * keys built from it. Only while that session still lists them: afterwards nothing says which
 * account an old id was.
 *
 * One transaction per account, so a cut leaves each one entirely on the old id or on the new one,
 * and the next sync takes up the rest. Running it again changes nothing.
 */
export async function adoptStableIds(
	userId: string,
	connectionId: string,
	session: readonly BankConnectorAccount[]
): Promise<void> {
	for (const account of session) {
		const stableId = storedIdFor(account, session);
		if (stableId === account.id) continue;
		await withMemberLock(userId, async (tx) => {
			const stored = await tx.account.findFirst({
				where: { ...linkedWhere(userId, connectionId), providerAccountId: account.id },
				select: { id: true, source: true }
			});
			if (!stored) return;
			// The same bank account can already be known through another connection: two accounts under
			// one id would share their keys, and lose each other's rows.
			const holder = await tx.account.findFirst({
				where: { userId, source: stored.source, providerAccountId: stableId },
				select: { id: true }
			});
			if (holder) return;
			await tx.account.update({
				where: { id: stored.id, userId },
				data: { providerAccountId: stableId }
			});
			await moveProviderKeys(tx, userId, account.id, stableId);
		});
	}
}
