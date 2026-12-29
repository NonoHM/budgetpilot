import { prisma } from '$lib/server/db';
import { displayAccountName } from '$lib/server/accounts/projection';

/**
 * The accounts a member's transactions can be narrowed to, for the Account filter and the export
 * dialog. An account without a transaction would only offer an empty list; an archived one keeps its
 * rows, so it stays.
 */
export async function transactionAccounts(userId: string): Promise<{ id: string; name: string }[]> {
	const accounts = await prisma.account.findMany({
		where: { userId, transactions: { some: {} } },
		select: { id: true, name: true, nameKey: true, source: true, institution: true }
	});
	return accounts
		.map((account) => ({ id: account.id, name: displayAccountName(account) }))
		.sort((a, b) => a.name.localeCompare(b.name));
}
