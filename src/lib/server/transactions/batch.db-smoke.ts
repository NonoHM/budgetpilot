import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { prisma } from '$lib/server/db';
import { manualCategoryUpdate } from '$lib/server/transactions/manualCategory';
import { afterAll, describe, expect, it } from 'vitest';
import { forEachTransactionBatch } from './batch';

/**
 * A long read while its rows change (#1858). The read resumed from a row, so a row deleted between
 * two batches ended it with no error. Only a real engine can say where a batch resumes.
 *
 * See vitest.db.config.ts for how to run it.
 */

if (!process.env.DATABASE_URL) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const createdUserIds: string[] = [];

afterAll(async () => {
	// Transactions before categories: see parameterLimit.db-smoke.ts.
	await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
});

const day = (index: number) => new Date(Date.UTC(2026, 0, 1 + index));

/** `days` days of three transactions each, so that a batch of two ends inside a day. */
async function seedMember(days: number) {
	const { id: userId } = await prisma.user.create({
		data: {
			email: `batch-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	createdUserIds.push(userId);
	const account = await prisma.account.create({
		data: { ...DEFAULT_DENOMINATION, userId, name: 'Batch smoke', source: 'manual' },
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId, name: 'Batch', nameKey: computeNameKey('Batch') },
		select: { id: true }
	});
	await prisma.transaction.createMany({
		data: Array.from({ length: days * 3 }, (_, index) => ({
			...DEFAULT_DENOMINATION,
			userId,
			accountId: account.id,
			categoryId: category.id,
			date: day(Math.floor(index / 3)),
			label: `Row ${index}`,
			amountCents: 100 + index,
			type: 'expense',
			source: index % 2 === 0 ? 'csv' : 'manual'
		}))
	});
	return userId;
}

/** What one query, with no batch, gives: the reference each walk is compared with. */
async function idsInOrder(userId: string, order: 'asc' | 'desc') {
	const rows = await prisma.transaction.findMany({
		where: { userId },
		orderBy: [{ date: order }, { id: order }],
		select: { id: true }
	});
	return rows.map(({ id }) => id);
}

describe.each(['desc', 'asc'] as const)('a batched read, %s', (order) => {
	it('reads every other row when the last of each batch is deleted before the next', async () => {
		const userId = await seedMember(5);
		const expected = await idsInOrder(userId, order);

		const seen: string[] = [];
		await forEachTransactionBatch(
			{ userId },
			{ id: true },
			async (rows) => {
				seen.push(...rows.map(({ id }) => id));
				await prisma.transaction.delete({ where: { id: rows[rows.length - 1].id } });
			},
			{ batchSize: 2, order }
		);

		expect(expected).toHaveLength(15);
		expect(seen).toEqual(expected);
	});

	it('skips no row when the last of a batch moves to the far end before the next', async () => {
		const userId = await seedMember(5);
		const expected = await idsInOrder(userId, order);
		const farEnd = order === 'desc' ? day(-30) : day(30);

		const seen = new Set<string>();
		let moved = false;
		await forEachTransactionBatch(
			{ userId },
			{ id: true },
			async (rows) => {
				for (const { id } of rows) seen.add(id);
				if (moved) return;
				moved = true;
				await prisma.transaction.update({
					where: { id: rows[rows.length - 1].id },
					data: { date: farEnd }
				});
			},
			{ batchSize: 2, order }
		);

		expect([...seen].sort()).toEqual([...expected].sort());
	});

	it('skips no row when the last of each batch leaves the filter before the next', async () => {
		const userId = await seedMember(5);
		const expected = await idsInOrder(userId, order);

		const seen: string[] = [];
		await forEachTransactionBatch(
			{ userId, manualCategory: null },
			{ id: true },
			async (rows) => {
				seen.push(...rows.map(({ id }) => id));
				await prisma.transaction.update({
					where: { id: rows[rows.length - 1].id },
					data: manualCategoryUpdate('Batch', null)
				});
			},
			{ batchSize: 2, order }
		);

		expect(seen).toEqual(expected);
	});

	/**
	 * Rows written before #758 can hold a date that an engine stores and Prisma reads back as another
	 * one (`0050` on MariaDB). Resumed from the date read, the walk goes back and never ends.
	 */
	it('ends, each row read once, on dates that do not read back as stored', async () => {
		const userId = await seedMember(1);
		await prisma.transaction.updateMany({
			where: { userId },
			data: { date: new Date('0050-01-16T00:00:00.000Z') }
		});

		const seen: string[] = [];
		await forEachTransactionBatch(
			{ userId },
			{ id: true },
			(rows) => {
				seen.push(...rows.map(({ id }) => id));
				if (seen.length > 10) return false;
			},
			{ batchSize: 2, order }
		);

		expect(seen).toEqual(await idsInOrder(userId, order));
	});

	/**
	 * Past the days around its last row a batch goes by the date alone (#1959), as the larger ones here
	 * do, among rows in their usual form, a year MariaDB reads back as another, and on SQLite the same
	 * days written another way.
	 */
	it.each([1, 5, 8, 11])('reads every row once and in order, %i at a time', async (batchSize) => {
		const userId = await seedMember(12);
		const old = (await idsInOrder(userId, 'desc')).slice(3, 9);
		await prisma.transaction.updateMany({
			where: { id: { in: old } },
			data: { date: new Date('0050-01-08T00:00:00.000Z') }
		});
		if ((process.env.DATABASE_PROVIDER ?? 'sqlite') === 'sqlite') {
			await prisma.$executeRaw`UPDATE "Transaction" SET "date" = replace("date", '+00:00', 'Z') WHERE "userId" = ${userId} AND "source" = 'manual'`;
		}

		const seen: string[] = [];
		await forEachTransactionBatch(
			{ userId },
			{ id: true },
			(rows) => {
				seen.push(...rows.map(({ id }) => id));
				if (seen.length > 40) return false;
			},
			{ batchSize, order }
		);

		expect(seen).toHaveLength(36);
		expect(seen).toEqual(await idsInOrder(userId, order));
	});

	it.each([
		{ shape: 'top', isDeleted: true },
		{ shape: 'top', isDeleted: false },
		{ shape: 'nested', isDeleted: false }
	])('keeps the filter of its caller in every batch: $shape, $isDeleted', async (plan) => {
		const [mine, other] = [await seedMember(6), await seedMember(6)];
		const date = { gte: day(1), lt: day(5) };
		const OR = [{ source: 'csv' }, { label: 'Row 7' }];
		const where =
			plan.shape === 'top' ? { userId: mine, date, OR } : { AND: [{ userId: mine, date }, { OR }] };
		const expected = await prisma.transaction.findMany({
			where,
			orderBy: [{ date: order }, { id: order }],
			select: { id: true, userId: true }
		});

		// With each last row deleted, every batch resumes from a position and not from a row.
		const rows: Array<{ id: string; userId: string }> = [];
		await forEachTransactionBatch(
			where,
			{ id: true, userId: true },
			async (batch) => {
				rows.push(...batch);
				if (plan.isDeleted) {
					await prisma.transaction.delete({ where: { id: batch[batch.length - 1].id } });
				}
			},
			{ batchSize: 2, order }
		);

		expect(rows.filter((row) => row.userId === other)).toEqual([]);
		// Rows 3 to 14 hold six even ones, and row 7.
		expect(expected).toHaveLength(7);
		expect(rows.map(({ id }) => id)).toEqual(expected.map(({ id }) => id));
	});

	it('stops at the day its caller asked for', async () => {
		const userId = await seedMember(5);
		const seen: string[] = [];
		await forEachTransactionBatch(
			{ userId, date: { equals: day(2) } },
			{ id: true },
			(rows) => {
				seen.push(...rows.map(({ id }) => id));
			},
			{ batchSize: 2, order }
		);
		expect(seen).toHaveLength(3);
	});
});

// SQLite compares dates as text, and Prisma writes them with « +00:00 »: a date that a script or an
// older tool stored with « Z » is the same day, and sorts after it.
it.runIf((process.env.DATABASE_PROVIDER ?? 'sqlite') === 'sqlite')(
	'reads the rows whose date is written another way',
	async () => {
		const userId = await seedMember(3);
		await prisma.$executeRaw`UPDATE "Transaction" SET "date" = replace("date", '+00:00', 'Z') WHERE "userId" = ${userId} AND "source" = 'manual'`;
		const expected = await idsInOrder(userId, 'desc');

		const seen: string[] = [];
		await forEachTransactionBatch(
			{ userId },
			{ id: true },
			(rows) => {
				seen.push(...rows.map(({ id }) => id));
			},
			1
		);

		expect(expected).toHaveLength(9);
		expect(seen).toEqual(expected);
	}
);

// The batches read under the extension that turns 64-bit amounts into numbers (#1902), so they do it
// themselves, on every column a select can reach from a row.
it('hands out plain amounts, on the row and on what hangs from it', async () => {
	const userId = await seedMember(1);
	const first = await prisma.transaction.findFirstOrThrow({
		where: { userId, amountCents: 100 },
		select: { id: true, accountId: true, categoryId: true }
	});
	await prisma.account.update({
		where: { id: first.accountId! },
		data: { openingBalanceCents: 700n }
	});
	await prisma.transactionSplit.create({
		data: {
			transactionId: first.id,
			categoryId: first.categoryId!,
			amountCents: 100n,
			position: 0
		}
	});

	const rows: unknown[] = [];
	await forEachTransactionBatch(
		{ userId, id: first.id },
		{
			amountCents: true,
			splits: { select: { amountCents: true } },
			account: { select: { openingBalanceCents: true, statementBalanceCents: true } }
		},
		(batch) => {
			rows.push(...batch.map((row) => Object.getOwnPropertyDescriptors(row)));
		}
	);

	expect(rows).toEqual([
		expect.objectContaining({
			// A value and not a getter: a getter is what the extension costs.
			amountCents: expect.objectContaining({ value: 100 }),
			splits: expect.objectContaining({ value: [{ amountCents: 100 }] }),
			account: expect.objectContaining({
				value: { openingBalanceCents: 700, statementBalanceCents: null }
			})
		})
	]);
});
