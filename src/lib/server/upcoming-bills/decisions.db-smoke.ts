import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import { computeNameKey } from '$lib/server/naming/nameKey';
import {
	loadUpcomingBillsMonth,
	recordStreamAction,
	undoStreamAction,
	type UpcomingBillRowView
} from '$lib/server/upcoming-bills/service';
import { createScheduledTransaction } from '$lib/server/scheduled/service';
import { env } from '$env/dynamic/private';

env.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);

/**
 * A decision on one payment, stored then read back (#1841, #1842), on two payments the bank names the
 * same and takes two days apart: 49.99 on the 26th, 9.99 on the 28th.
 */
if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('This suite writes to a real database: set DATABASE_URL to a throwaway one.');
}

const provider = resolveDatabaseProvider(process.env);
const LABEL = 'INSURER PREMIUM';
const createdUserIds: string[] = [];

async function memberWithTwoPremiums(): Promise<string> {
	const { id: userId } = await prisma.user.create({
		data: {
			email: `decision-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	createdUserIds.push(userId);
	const name = 'Current account';
	const account = await prisma.account.create({
		data: { ...DEFAULT_DENOMINATION, userId, name, nameKey: computeNameKey(name), source: 'csv' },
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId, name: 'Insurance', nameKey: computeNameKey('Insurance') },
		select: { id: true }
	});
	await seedPremiums(userId, account.id, category.id);
	return userId;
}

async function seedPremiums(userId: string, accountId: string, categoryId: string) {
	await prisma.transaction.createMany({
		data: ['2026-08', '2026-09', '2026-10'].flatMap((month) =>
			(
				[
					['26', 4999n],
					['28', 999n]
				] as const
			).map(([day, amountCents]) => ({
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId,
				date: new Date(`${month}-${day}T00:00:00.000Z`),
				label: LABEL,
				amountCents: -amountCents,
				type: 'expense' as const,
				source: 'csv'
			}))
		)
	});
}

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
	await prisma.$disconnect();
});

describe(`a decision on one of two payments of one label (${provider})`, () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-20T12:00:00.000Z'));
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	const november = (userId: string) => loadUpcomingBillsMonth(userId, '2026-11');
	/** What the row's own form posts. */
	const decide = (userId: string, row: UpcomingBillRowView, kind: 'paid' | 'ignore') =>
		recordStreamAction(userId, {
			kind,
			direction: row.actionPayload.direction,
			label: row.actionPayload.label,
			dueDate: row.actionPayload.dueDate,
			anchorTransactionIds: JSON.parse(row.actionPayload.anchorTransactionIds),
			cadence: row.cadence
		});
	const shown = async (userId: string) => {
		const { rows, remainingExpenseCents } = await november(userId);
		return [
			...rows.map((row) => [row.dateIso, row.amountCents, row.status]),
			remainingExpenseCents
		];
	};

	it('marks one as paid, then the other, then takes one back', async () => {
		const userId = await memberWithTwoPremiums();
		const [large, small] = (await november(userId)).rows;
		expect(await shown(userId)).toEqual([
			['2026-11-26', -4999, 'upcoming'],
			['2026-11-28', -999, 'upcoming'],
			5998
		]);

		await decide(userId, large, 'paid');
		expect(await shown(userId)).toEqual([
			['2026-11-26', -4999, 'settled'],
			['2026-11-28', -999, 'upcoming'],
			999
		]);

		await decide(userId, small, 'paid');
		const { rows, remainingExpenseCents } = await november(userId);
		expect(remainingExpenseCents).toBe(0);
		expect(rows.map((row) => row.settledKind)).toEqual(['manual', 'manual']);

		await undoStreamAction(userId, rows[0].appliedActionId!);
		expect(await shown(userId)).toEqual([
			['2026-11-26', -4999, 'upcoming'],
			['2026-11-28', -999, 'settled'],
			4999
		]);
	});

	it('keeps the decision on its payment once the history was deleted and imported again', async () => {
		const userId = await memberWithTwoPremiums();
		await decide(userId, (await november(userId)).rows[1], 'ignore');
		const { accountId, categoryId } = await prisma.transaction.findFirstOrThrow({
			where: { userId }
		});
		await prisma.transaction.deleteMany({ where: { userId } });
		await seedPremiums(userId, accountId!, categoryId!);

		expect(await shown(userId)).toEqual([
			['2026-11-26', -4999, 'upcoming'],
			['2026-11-28', -999, 'ignored'],
			4999
		]);
	});

	it('stores one decision for a form sent several times at once, so taking it back works', async () => {
		const userId = await memberWithTwoPremiums();
		const [large] = (await november(userId)).rows;

		const sent = await Promise.all([1, 2, 3, 4].map(() => decide(userId, large, 'paid')));

		expect(new Set(sent.map(({ actionId }) => actionId)).size).toBe(1);
		await undoStreamAction(userId, sent[0].actionId);
		expect((await shown(userId)).at(-1)).toBe(5998);
	});

	it('leaves the other payment open once the one marked is declared from its next date', async () => {
		const userId = await memberWithTwoPremiums();
		await decide(userId, (await november(userId)).rows[0], 'paid');
		await createScheduledTransaction(userId, {
			label: 'Insurer',
			amount: '49.99',
			direction: 'expense',
			cadence: 'monthly',
			firstDate: '2026-12-26'
		});

		expect(await shown(userId)).toEqual([['2026-11-28', -999, 'upcoming'], 999]);
	});

	it('marks two weeks of a payment seen once', async () => {
		vi.setSystemTime(new Date('2026-11-01T12:00:00.000Z'));
		const userId = await memberWithTwoPremiums();
		await createScheduledTransaction(userId, {
			label: 'Gym class',
			amount: '12.00',
			direction: 'expense',
			cadence: 'weekly',
			firstDate: '2026-11-02'
		});
		const { accountId, categoryId } = await prisma.transaction.findFirstOrThrow({
			where: { userId }
		});
		await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				accountId,
				categoryId,
				date: new Date('2026-11-02T00:00:00.000Z'),
				label: 'GYM CLASS',
				amountCents: -1200n,
				type: 'expense',
				source: 'csv'
			}
		});
		vi.setSystemTime(new Date('2026-11-08T12:00:00.000Z'));
		const gym = async () =>
			(await november(userId)).rows.filter((row) => row.scheduledId && row.dateIso > '2026-11-02');
		const [first, second] = await gym();
		await decide(userId, first, 'paid');
		await decide(userId, second, 'paid');

		expect((await gym()).map((row) => [row.dateIso, row.status])).toEqual([
			['2026-11-09', 'settled'],
			['2026-11-16', 'settled'],
			['2026-11-23', 'upcoming'],
			['2026-11-30', 'upcoming']
		]);
	});

	it('reopens a payment decided twice, by an older version or by two tabs', async () => {
		const userId = await memberWithTwoPremiums();
		const [large, small] = (await november(userId)).rows;
		const { actionId } = await decide(userId, large, 'paid');
		const { id: _id, ...stored } = await prisma.recurringStreamAction.findUniqueOrThrow({
			where: { id: actionId }
		});
		await prisma.recurringStreamAction.create({ data: stored });
		await decide(userId, large, 'ignore');
		await decide(userId, small, 'paid');

		expect(await undoStreamAction(userId, actionId)).toBe('paid');

		expect(await shown(userId)).toEqual([
			['2026-11-26', -4999, 'upcoming'],
			['2026-11-28', -999, 'settled'],
			4999
		]);
	});

	it('refuses to take back the decision of another member', async () => {
		const [owner, stranger] = [await memberWithTwoPremiums(), await memberWithTwoPremiums()];
		const { actionId } = await decide(owner, (await november(owner)).rows[0], 'paid');

		await expect(undoStreamAction(stranger, actionId)).rejects.toMatchObject({ status: 404 });
		expect((await shown(owner)).at(-1)).toBe(999);
	});
});
