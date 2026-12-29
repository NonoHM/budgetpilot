import type { TransactionClient } from './types.ts';

/**
 * One writer at a time over a member's rows: a write that changes nothing and holds the member's row
 * until the commit. False when the account is gone. Relative import: plain Node loads it.
 */
export async function lockMember(tx: TransactionClient, userId: string): Promise<boolean> {
	const { count } = await tx.user.updateMany({ where: { id: userId }, data: { id: userId } });
	return count > 0;
}
