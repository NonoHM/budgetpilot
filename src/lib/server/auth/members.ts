import { COUNTED_ROWS, pageOf, type Paging } from '$lib/domain/paging';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import { creationOrder, searchedText } from '$lib/server/database/longList';
import type { Prisma } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';

export interface MemberFilter {
	/** Parts of an email or of a name (#1905). */
	search: string;
	role?: 'ADMIN' | 'USER';
}

export interface MemberRow {
	id: string;
	email: string;
	firstName: string | null;
	lastName: string | null;
	birthDate: Date | null;
	role: 'ADMIN' | 'USER';
	createdAt: Date;
	/** The last use of a session still on record, null when none is. */
	lastSeenAt: Date | null;
	/** Sessions and access tokens that still open the account. */
	sessionCount: number;
	tokenCount: number;
	twoFactor: boolean;
	/** Since when an administrator keeps the member out (#2032), null for an active one. */
	suspendedAt: Date | null;
	/** Signs in with a temporary password, to be replaced at once. */
	mustChangePassword: boolean;
	/** Until when that password opens a session; null when it no longer does, or there is none. */
	temporaryPasswordExpiresAt: Date | null;
	transactionCount: number;
	categoryCount: number;
	budgetCount: number;
}

/** The filter in the address of the page. */
export function readMemberFilter(params: URLSearchParams): MemberFilter {
	const role = params.get('role');
	return {
		search: searchedText(params.get('q')),
		role: role === 'ADMIN' || role === 'USER' ? role : undefined
	};
}

/** « Paul Mercier » is held by two columns, so each word is searched on its own. */
const searchedWords = (search: string) => [...new Set(search.split(/\s+/))].slice(0, 5);

/** An email is stored in small letters, a name as it was typed: its capitals are ignored too. */
function holding(word: string): Prisma.UserWhereInput {
	// MariaDB ignores them by itself. SQLite does for a to z only, hence the capital of « Élodie ».
	const anyCase =
		resolveDatabaseProvider(process.env) === 'postgresql' ? { mode: 'insensitive' } : {};
	const spellings = new Set([word, word.charAt(0).toUpperCase() + word.slice(1)]);
	return {
		OR: [
			{ email: { contains: word } },
			...[...spellings].flatMap((contains) => [
				{ firstName: { contains, ...anyCase } },
				{ lastName: { contains, ...anyCase } }
			])
		]
	};
}

/** One page of the accounts of the instance, the oldest first. For an administrator only. */
export async function listMembers(
	{ search, role }: MemberFilter,
	page: string | null
): Promise<{ members: MemberRow[]; paging: Paging }> {
	const where: Prisma.UserWhereInput = {
		...(search ? { AND: searchedWords(search).map(holding) } : {}),
		...(role ? { role } : {})
	};
	const { skip, take, ...paging } = pageOf(
		await prisma.user.count({ where, take: COUNTED_ROWS + 1 }),
		page
	);
	if (paging.total === 0) return { members: [], paging };

	const users = await prisma.user.findMany({
		where,
		select: {
			id: true,
			email: true,
			firstName: true,
			lastName: true,
			birthDate: true,
			role: true,
			createdAt: true,
			suspendedAt: true,
			totpEnabled: true,
			forcePasswordChange: true,
			temporaryPasswordExpiresAt: true
		},
		orderBy: creationOrder(paging.more, 'asc'),
		skip,
		take
	});
	// Never `_count` on the users: Prisma then counts the rows of every account before it keeps fifty.
	const held = { by: ['userId' as const], where: { userId: { in: users.map(({ id }) => id) } } };
	const open = { ...held.where, revokedAt: null, expiresAt: { gt: new Date() } };
	const [transactions, categories, budgets, sessions, tokens, seen] = await Promise.all([
		prisma.transaction.groupBy({ ...held, _count: { _all: true } }),
		prisma.category.groupBy({ ...held, _count: { _all: true } }),
		prisma.monthlyBudget.groupBy({ ...held, _count: { _all: true } }),
		prisma.session.groupBy({ ...held, where: open, _count: { _all: true } }),
		prisma.personalAccessToken.groupBy({ ...held, where: open, _count: { _all: true } }),
		prisma.session.groupBy({ ...held, _max: { lastSeenAt: true } })
	]);
	const byMember = (groups: { userId: string; _count: { _all: number } }[]) => {
		const counts = new Map(groups.map(({ userId, _count }) => [userId, _count._all]));
		return (id: string) => counts.get(id) ?? 0;
	};
	const [transactionsOf, categoriesOf, budgetsOf, sessionsOf, tokensOf] = [
		transactions,
		categories,
		budgets,
		sessions,
		tokens
	].map(byMember);
	const lastSeen = new Map(seen.map(({ userId, _max }) => [userId, _max.lastSeenAt]));
	return {
		members: users.map(({ totpEnabled, forcePasswordChange, ...user }) => ({
			...user,
			lastSeenAt: lastSeen.get(user.id) ?? null,
			sessionCount: sessionsOf(user.id),
			tokenCount: tokensOf(user.id),
			twoFactor: totpEnabled,
			mustChangePassword: forcePasswordChange,
			transactionCount: transactionsOf(user.id),
			categoryCount: categoriesOf(user.id),
			budgetCount: budgetsOf(user.id)
		})),
		paging
	};
}
