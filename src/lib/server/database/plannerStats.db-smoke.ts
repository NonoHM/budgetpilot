import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { refreshPlannerStats } from './plannerStats';
import { resolveDatabaseProvider } from './provider';

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}

const ROWS = 3000;
let userId = '';

afterAll(async () => {
	await prisma.transaction.deleteMany({ where: { userId } });
	await prisma.user.deleteMany({ where: { id: userId } });
});

// #1900: SQLite only, the two other engines keep these figures by themselves.
describe.skipIf(resolveDatabaseProvider(process.env) !== 'sqlite')('SQLite planner figures', () => {
	it('counts every row, never a sample of them', async () => {
		userId = (
			await prisma.user.create({
				data: {
					email: `planner-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
					passwordHash: 'db-smoke-not-a-real-hash'
				},
				select: { id: true }
			})
		).id;
		const [account, category] = await Promise.all([
			prisma.account.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId,
					name: 'Compte courant',
					nameKey: computeNameKey('Compte courant'),
					source: 'csv'
				},
				select: { id: true }
			}),
			prisma.category.create({
				data: { userId, name: 'Divers', nameKey: computeNameKey('Divers') },
				select: { id: true }
			})
		]);
		await prisma.transaction.createMany({
			data: Array.from({ length: ROWS }, (_, i) => ({
				...DEFAULT_DENOMINATION,
				userId,
				accountId: account.id,
				categoryId: category.id,
				label: 'CARTE',
				source: 'csv',
				type: 'expense',
				amountCents: BigInt(1000 + i),
				date: new Date('2031-03-10T00:00:00.000Z')
			}))
		});
		// Figures an earlier run left are dropped, and the connection reads that they are gone:
		// `optimize` goes by the ones it holds in memory.
		await prisma.$executeRawUnsafe('ANALYZE sqlite_schema');
		await prisma.$executeRawUnsafe(`delete from sqlite_stat1 where tbl = 'Transaction'`);
		await prisma.$executeRawUnsafe('ANALYZE sqlite_schema');

		await refreshPlannerStats();

		const [{ stat }] = await prisma.$queryRawUnsafe<{ stat: string }[]>(
			`select stat from sqlite_stat1 where idx = 'Transaction_userId_manualCategorySource_date_idx'`
		);
		const rows = await prisma.transaction.count();
		const members = (await prisma.transaction.groupBy({ by: ['userId'] })).length;
		// The rows, then how many a member has on average. A count cut short gets the second one wrong.
		expect(stat.split(' ').slice(0, 2).map(Number)).toEqual([rows, Math.ceil(rows / members)]);
	});
});
