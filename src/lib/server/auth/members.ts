import { COUNTED_ROWS, pageOf, type Paging } from '$lib/domain/paging';
import { creationOrder, searchedText } from '$lib/server/database/longList';
import type { Prisma } from '$lib/server/database/types';
import { prisma } from '$lib/server/db';

export interface MemberFilter {
	/** Part of an email. */
	search: string;
	role?: 'ADMIN' | 'USER';
}

export interface MemberRow {
	id: string;
	email: string;
	role: 'ADMIN' | 'USER';
	createdAt: Date;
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

/** One page of the accounts of the instance, the oldest first. For an administrator only. */
export async function listMembers(
	{ search, role }: MemberFilter,
	page: string | null
): Promise<{ members: MemberRow[]; paging: Paging }> {
	const where: Prisma.UserWhereInput = {
		...(search ? { email: { contains: search } } : {}),
		...(role ? { role } : {})
	};
	const { skip, take, ...paging } = pageOf(
		await prisma.user.count({ where, take: COUNTED_ROWS + 1 }),
		page
	);
	if (paging.total === 0) return { members: [], paging };

	const users = await prisma.user.findMany({
		where,
		select: { id: true, email: true, role: true, createdAt: true },
		orderBy: creationOrder(paging.more, 'asc'),
		skip,
		take
	});
	// Never `_count` on the users: Prisma then counts the rows of every account before it keeps fifty.
	const held = { by: ['userId' as const], where: { userId: { in: users.map(({ id }) => id) } } };
	const [transactions, categories, budgets] = await Promise.all([
		prisma.transaction.groupBy({ ...held, _count: { _all: true } }),
		prisma.category.groupBy({ ...held, _count: { _all: true } }),
		prisma.monthlyBudget.groupBy({ ...held, _count: { _all: true } })
	]);
	const byMember = (groups: { userId: string; _count: { _all: number } }[]) => {
		const counts = new Map(groups.map(({ userId, _count }) => [userId, _count._all]));
		return (id: string) => counts.get(id) ?? 0;
	};
	const [transactionsOf, categoriesOf, budgetsOf] = [transactions, categories, budgets].map(
		byMember
	);
	return {
		members: users.map((user) => ({
			...user,
			transactionCount: transactionsOf(user.id),
			categoryCount: categoriesOf(user.id),
			budgetCount: budgetsOf(user.id)
		})),
		paging
	};
}
