import { STATEMENT_ACCOUNTS } from '$lib/domain/account';
import { namedPage } from '$lib/server/database/longList';
import type { Prisma } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';
import {
	accountListRows,
	displayAccountName,
	GENERIC_BUCKET_NAME_KEY,
	invitationApplies
} from './projection';
import { readLastStatement } from './reconciliation';

const NAMED = { id: true, name: true, nameKey: true, source: true, institution: true } as const;
const BY_NAME = [{ name: 'asc' as const }, { id: 'asc' as const }];

export const countStatementAccounts = (userId: string, most: number) =>
	prisma.account.count({ where: { userId, ...STATEMENT_ACCOUNTS }, take: most });

/**
 * One page of the accounts a statement can come from (#1909): the ones in use by name, then the
 * archived ones, which stay listed so that archiving can be undone. Two reads rather than an order
 * on `archivedAt`, since PostgreSQL puts the empty dates last and the two others first.
 */
export async function statementAccountsPage(
	userId: string,
	asked: { search: string; page: string | null }
) {
	const mine = { userId, ...STATEMENT_ACCOUNTS };
	const inUse = { archivedAt: null };
	const archived = { archivedAt: { not: null } };
	const names = (kept: typeof inUse | typeof archived) =>
		prisma.account.findMany({
			where: { ...mine, ...kept },
			orderBy: BY_NAME,
			select: { ...NAMED, discriminant: true }
		});
	const read = (where: Prisma.AccountWhereInput, skip: number, take: number) =>
		prisma.account.findMany({
			where: { ...mine, ...where },
			orderBy: BY_NAME,
			skip,
			take,
			select: {
				...NAMED,
				discriminant: true,
				archivedAt: true,
				netWorthAccountId: true,
				netWorthAccount: { select: { name: true } },
				currency: true,
				exponent: true,
				openingDate: true,
				openingBalanceCents: true,
				statementDate: true,
				statementBalanceCents: true
			}
		});

	return namedPage(asked, {
		count: (most) => countStatementAccounts(userId, most),
		names: async () => (await Promise.all([names(inUse), names(archived)])).flat(),
		// What the row shows, the name on screen first: the bucket of an import is stored under another one.
		textsOf: (account) => [displayAccountName(account), account.discriminant],
		read: async (among, { skip, take }) => {
			const active = await prisma.account.count({ where: { ...mine, ...among, ...inUse } });
			const first = skip < active ? await read({ ...among, ...inUse }, skip, take) : [];
			const rest =
				first.length < take
					? await read({ ...among, ...archived }, Math.max(0, skip - active), take - first.length)
					: [];
			const accounts = [...first, ...rest];
			const [counts, statements] = await Promise.all([
				prisma.transaction.groupBy({
					by: ['accountId'],
					where: { userId, accountId: { in: accounts.map(({ id }) => id) } },
					_count: { _all: true }
				}),
				Promise.all(accounts.map((account) => readLastStatement(userId, account)))
			]);
			const countOf = new Map(counts.map(({ accountId, _count }) => [accountId, _count._all]));
			return accountListRows(
				accounts.map((account, i) => ({
					...account,
					transactionCount: countOf.get(account.id) ?? 0,
					lastStatement: statements[i]
				}))
			);
		}
	});
}

/**
 * Whether an account still carries the name an import gave it, on whichever page it is. Only the rows
 * that may are read, and `invitationApplies` decides, as it does for each row.
 */
export async function hasGenericAccount(userId: string): Promise<boolean> {
	return invitationApplies(
		await prisma.account.findMany({
			where: {
				userId,
				...STATEMENT_ACCOUNTS,
				institution: null,
				OR: [{ nameKey: GENERIC_BUCKET_NAME_KEY }, { nameKey: null }]
			},
			select: NAMED
		})
	);
}
