import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { createManualTransaction } from '$lib/server/budget/dashboard';

import { recordSyncedBalance, updateNetWorthAccount } from '$lib/server/net-worth/service';
import { updateSavingsGoal } from '$lib/server/savings-goals/service';
import { load as transactionsLoad } from '../../../routes/transactions/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1451, the plumbing half, through real writes. Every amount a member types is read at the
 * exponent of the row it lands in, and every total compares the PAIR. Measured before the change:
 * « 1000 » typed into a yen account stored 100000 under exponent 0, which reads ¥100,000.
 *
 * Yen rows are planted directly: no screen creates one yet (#1451's second half does). The writes
 * under test are the ones a member reaches today.
 */

env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL to a throwaway database.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

/** `dashboard.ts`'s private name for the manual bucket. */
const MANUAL_ACCOUNT_NAME = 'Compte manuel';
const JPY = { currency: 'JPY', exponent: 0 };
let userId: string;

beforeAll(async () => {
	({ id: userId } = await prisma.user.create({
		data: {
			email: `denomination-writes-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	}));
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: userId } });
});

describe('#1451: a typed amount is read at the exponent of the row it lands in', () => {
	it('a manual transaction lands in the manual bucket, in its pair', async () => {
		await prisma.account.create({
			data: {
				...JPY,
				userId,
				name: MANUAL_ACCOUNT_NAME,
				nameKey: computeNameKey(MANUAL_ACCOUNT_NAME),
				source: 'manual'
			}
		});
		await createManualTransaction(userId, {
			date: '2026-11-02',
			label: 'Ramen',
			amount: '-1000',
			category: 'Courses'
		});
		const stored = await prisma.transaction.findFirstOrThrow({
			where: { userId, label: 'Ramen' },
			select: { amountCents: true, currency: true, exponent: true }
		});
		expect([Number(stored.amountCents), stored.currency, stored.exponent]).toEqual([
			-1000,
			'JPY',
			0
		]);
	});

	it('a net worth balance edit', async () => {
		const account = await prisma.netWorthAccount.create({
			data: { ...JPY, userId, name: 'Yucho', type: 'checking', balanceCents: 0 },
			select: { id: true }
		});
		await updateNetWorthAccount(userId, account.id, {
			name: 'Yucho',
			type: 'checking',
			balance: '5000'
		});
		const stored = await prisma.netWorthAccount.findUniqueOrThrow({
			where: { id: account.id },
			select: { balanceCents: true, snapshots: { select: { balanceCents: true, exponent: true } } }
		});
		expect(Number(stored.balanceCents)).toBe(5000);
		expect(
			stored.snapshots.map((s) => ({ balanceCents: Number(s.balanceCents), exponent: s.exponent }))
		).toEqual([{ balanceCents: 5000, exponent: 0 }]);
	});

	it('a savings goal edit keeps the goal pair and reads at its exponent', async () => {
		const goal = await prisma.savingsGoal.create({
			data: {
				...JPY,
				userId,
				name: 'Kyoto',
				targetAmountCents: 10_000,
				currentAmountCents: 0,
				startingBalanceCents: 0
			},
			select: { id: true }
		});
		await updateSavingsGoal(userId, goal.id, {
			name: 'Kyoto',
			targetAmount: '20000',
			trackingMode: 'manual',
			currentAmount: '300'
		});
		const stored = await prisma.savingsGoal.findUniqueOrThrow({
			where: { id: goal.id },
			select: { targetAmountCents: true, currentAmountCents: true, currency: true, exponent: true }
		});
		expect([
			Number(stored.targetAmountCents),
			Number(stored.currentAmountCents),
			stored.currency,
			stored.exponent
		]).toEqual([20_000, 300, 'JPY', 0]);
	});

	it('a goal edit refuses a link to an account in another pair', async () => {
		const goal = await prisma.savingsGoal.create({
			data: {
				...JPY,
				userId,
				name: 'Osaka',
				targetAmountCents: 10_000,
				currentAmountCents: 0,
				startingBalanceCents: 0
			},
			select: { id: true }
		});
		const euros = await prisma.netWorthAccount.create({
			data: {
				currency: 'EUR',
				exponent: 2,
				userId,
				name: 'Livret',
				type: 'savings',
				balanceCents: 99_900
			},
			select: { id: true }
		});
		await expect(
			updateSavingsGoal(userId, goal.id, {
				name: 'Osaka',
				targetAmount: '20000',
				trackingMode: 'linked',
				netWorthAccountId: euros.id
			})
		).rejects.toMatchObject({ status: 400 });
		const stored = await prisma.savingsGoal.findUniqueOrThrow({
			where: { id: goal.id },
			select: { currentAmountCents: true, netWorthAccountId: true }
		});
		expect([Number(stored.currentAmountCents), stored.netWorthAccountId]).toEqual([0, null]);
	});

	it('a synced balance at another exponent is never written into the account', async () => {
		const account = await prisma.netWorthAccount.create({
			data: { ...JPY, userId, name: 'Sync', type: 'checking', balanceCents: 1000 },
			select: { id: true }
		});
		await recordSyncedBalance(userId, account.id, 123_456, new Date(), {
			currency: 'JPY',
			exponent: 2
		});
		const stored = await prisma.netWorthAccount.findUniqueOrThrow({
			where: { id: account.id },
			select: { balanceCents: true }
		});
		expect(Number(stored.balanceCents)).toBe(1000);
	});

	// #1500: the same value at another exponent IS written, converted exactly. Breaks: the old
	// `sameDenomination` gate leaves the headline at 1000 forever for an account stored before #1451.
	it('a synced balance at another exponent that converts exactly is written in the account unit', async () => {
		const account = await prisma.netWorthAccount.create({
			data: { ...JPY, userId, name: 'Sync exact', type: 'checking', balanceCents: 1000 },
			select: { id: true }
		});
		await recordSyncedBalance(userId, account.id, 120_000, new Date(), {
			currency: 'JPY',
			exponent: 2
		});
		const stored = await prisma.netWorthAccount.findUniqueOrThrow({
			where: { id: account.id },
			select: { balanceCents: true }
		});
		expect(Number(stored.balanceCents)).toBe(1200);
	});
});

// #1453: the same code at another exponent is another unit (#1451), now converted rather than left
// out: 10.000 EUR at exponent 3 is 10.00 EUR at exponent 2, exactly, with no stored rate.
describe('#1451, #1453: a total compares the pair, and converts the same code at another exponent', () => {
	it('/transactions: a EUR row at exponent 3 is listed, converted into the band and counted', async () => {
		const { id: otherId } = await prisma.user.create({
			data: {
				email: `denomination-totals-${crypto.randomUUID()}@budgetpilot.invalid`,
				passwordHash: 'db-smoke-not-a-real-hash'
			},
			select: { id: true }
		});
		try {
			const category = await prisma.category.create({
				data: { userId: otherId, name: 'Courses', nameKey: computeNameKey('Courses') },
				select: { id: true }
			});
			for (const exponent of [2, 3]) {
				const account = await prisma.account.create({
					data: {
						currency: 'EUR',
						exponent,
						userId: otherId,
						name: `Compte ${exponent}`,
						nameKey: computeNameKey(`Compte ${exponent}`),
						source: 'csv'
					},
					select: { id: true }
				});
				await prisma.transaction.create({
					data: {
						currency: 'EUR',
						exponent,
						userId: otherId,
						accountId: account.id,
						categoryId: category.id,
						date: new Date(Date.UTC(2026, 10, 2, 12)),
						label: `CB ${exponent}`,
						amountCents: 10_000,
						type: 'expense',
						source: 'csv'
					}
				});
			}
			for (const path of ['/transactions', '/transactions?q=cb']) {
				const data = (await transactionsLoad(
					requestEvent({
						locals: { user: { id: otherId, email: 'pair@budgetpilot.invalid', role: 'USER' } },
						url: new URL(`http://localhost${path}`)
					})
				)) as {
					transactions: unknown[];
					filteredTotals: { expenseCents: number };
					leftOut: { count: number; currencies: string[] };
					converted: { count: number; currencies: string[] };
				};
				expect(data.transactions).toHaveLength(2);
				expect(data.filteredTotals.expenseCents).toBe(10_000 + 1_000);
				expect(data.converted).toEqual({ count: 1, currencies: ['EUR'] });
				expect(data.leftOut).toEqual({ count: 0, currencies: [] });
			}
		} finally {
			await prisma.user.deleteMany({ where: { id: otherId } });
		}
	});
});

describe('#1451: the manual bound is in major units of the bucket (narrow pass)', () => {
	it('accepts ten billion dinar typed into a dinar manual bucket', async () => {
		const { id: dinarId } = await prisma.user.create({
			data: {
				email: `denomination-bound-${crypto.randomUUID()}@budgetpilot.invalid`,
				passwordHash: 'db-smoke-not-a-real-hash'
			},
			select: { id: true }
		});
		try {
			await prisma.account.create({
				data: {
					currency: 'KWD',
					exponent: 3,
					userId: dinarId,
					name: MANUAL_ACCOUNT_NAME,
					nameKey: computeNameKey(MANUAL_ACCOUNT_NAME),
					source: 'manual'
				}
			});
			await createManualTransaction(dinarId, {
				date: '2026-11-02',
				label: 'Loyer',
				amount: '-10000000000',
				category: 'Logement'
			});
			const stored = await prisma.transaction.findFirstOrThrow({
				where: { userId: dinarId, label: 'Loyer' },
				select: { amountCents: true }
			});
			expect(Number(stored.amountCents)).toBe(-10_000_000_000_000);
		} finally {
			await prisma.user.deleteMany({ where: { id: dinarId } });
		}
	});
});
