import type { TransactionClient } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';

/**
 * What stands for the hash of SQLite's placeholder account until the first sign-up claims it. Its
 * email would not tell it apart: anyone may register that address once it is free.
 */
export const UNCLAIMED = 'BACKFILL_LOGIN_DISABLED';

/** An account somebody can sign in as. */
const REAL = { passwordHash: { not: UNCLAIMED } };

const ADMINISTRATOR = { role: 'ADMIN' as const, ...REAL };

/**
 * An instance that has members keeps an administrator (#438). What could take the last one away, or
 * open an account that needs one, first writes rows with the value they have, in its own transaction:
 * that holds them until the commit, so two such changes run one after the other and the second counts
 * what the first left. Counted from the writes, never from a read: on MySQL a read after the wait
 * could still show the rows as they were before it.
 */
const hold = (tx: TransactionClient, where: object) =>
	tx.user.updateMany({ where: { AND: [ADMINISTRATOR, where] }, data: { role: 'ADMIN' } });

/**
 * Whether the account is an administrator still, and it stays one until the commit. Enough for a
 * change to ANOTHER account: whatever becomes of that one, this administrator is left.
 */
export async function isStillAdministrator(
	tx: TransactionClient,
	userId: string
): Promise<boolean> {
	return (await hold(tx, { id: userId })).count === 1;
}

/**
 * The administrators now, read before the transaction starts for the two below, which hold them by
 * id: `role` has no index, so on MySQL a search by role would wait for every row another member
 * holds. One named since is missing from it, which can only refuse too much.
 */
export const administratorIds = async (): Promise<string[]> =>
	(await prisma.user.findMany({ where: ADMINISTRATOR, select: { id: true } })).map(({ id }) => id);

/** Whether one of these is an administrator still, and stays one until the commit. */
export async function isOneLeft(tx: TransactionClient, ids: string[]): Promise<boolean> {
	return (await hold(tx, { id: { in: ids } })).count > 0;
}

/** The only administrator of an instance that other people use asked to leave it. */
export class LastAdministrator extends Error {
	constructor() {
		super('The only administrator cannot leave an instance that has members');
	}
}

const membersBesides = (client: Pick<TransactionClient, 'user'>, userId: string) =>
	client.user.count({ where: { ...REAL, id: { not: userId } }, take: 1 });

/**
 * For the screen, which then says it instead of asking for a password in vain. Decides nothing:
 * `prepareDeparture` does, under the lock.
 */
export async function isLastAdministrator(userId: string): Promise<boolean> {
	const others = await prisma.user.count({
		where: { ...ADMINISTRATOR, id: { not: userId } },
		take: 1
	});
	return others === 0 && (await membersBesides(prisma, userId)) > 0;
}

/**
 * Before an account deletes itself, in that transaction: throws when the members who stay would have
 * no administrator. True for an administrator alone on the instance, who may go: the next sign-up is
 * then the first account again, and `endInvitations` has to follow the deletion.
 */
export async function prepareDeparture(
	tx: TransactionClient,
	userId: string,
	administrators: string[]
): Promise<boolean> {
	// A member, and nobody can name them before the commit: most departures, and they stop here.
	const member = await tx.user.updateMany({
		where: { id: userId, role: 'USER' },
		data: { role: 'USER' }
	});
	if (member.count === 1) return false;
	if ((await hold(tx, { id: { in: administrators } })).count > 1) return false;
	if ((await membersBesides(tx, userId)) > 0) throw new LastAdministrator();
	return true;
}

/**
 * Each open invitation would let somebody into the instance of the next first account. Once the
 * account that made them is deleted, none can be added: on PostgreSQL one still could before.
 */
export const endInvitations = (tx: TransactionClient) =>
	tx.invitation.updateMany({
		where: { usedAt: null, revokedAt: null },
		data: { revokedAt: new Date() }
	});
