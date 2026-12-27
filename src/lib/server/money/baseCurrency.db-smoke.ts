import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { setBaseCurrency, totalsCurrency } from '$lib/server/money/totalsCurrency';
import { createManualTransaction, saveBudget } from '$lib/server/budget/dashboard';
import { createNetWorthAccount } from '$lib/server/net-worth/service';
import { createSavingsGoal } from '$lib/server/savings-goals/service';
import { load as transactionsLoad } from '../../../routes/transactions/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1451, second half: a member picks a base currency, every total is in it, and every new
 * member-level row (budget, goal, net worth account, manual bucket) is written in it. Nothing is
 * converted: rows in the old base are left out and counted (#313) until rates land (#1452, #1453).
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

let userId: string;

async function newMember(prefix: string): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `${prefix}-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	return id;
}

beforeAll(async () => {
	userId = await newMember('base-currency');
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: userId } });
});

describe('#1451: the base currency', () => {
	it('defaults to EUR, so an install that predates it reads as before', async () => {
		expect(await totalsCurrency(userId)).toEqual({ currency: 'EUR', exponent: 2 });
	});

	it('is set from the ISO 4217 table, with its exponent', async () => {
		await setBaseCurrency(userId, 'JPY');
		expect(await totalsCurrency(userId)).toEqual({ currency: 'JPY', exponent: 0 });
		await setBaseCurrency(userId, 'GBP');
		expect(await totalsCurrency(userId)).toEqual({ currency: 'GBP', exponent: 2 });
	});

	it('refuses a code ISO 4217 does not list, and keeps the old one', async () => {
		for (const code of ['TTC', 'gbp', 'XAU', '', 'toString']) {
			await expect(setBaseCurrency(userId, code)).rejects.toMatchObject({ status: 400 });
		}
		expect(await totalsCurrency(userId)).toEqual({ currency: 'GBP', exponent: 2 });
	});
});

describe('#1451: new member-level rows are written in the base', () => {
	let member: string;
	beforeAll(async () => {
		member = await newMember('base-writes');
		await setBaseCurrency(member, 'JPY');
	});
	afterAll(async () => {
		await prisma.user.deleteMany({ where: { id: member } });
	});

	it('a budget, read at the base exponent', async () => {
		await saveBudget(member, { category: 'Courses', limit: '30000' });
		const stored = await prisma.monthlyBudget.findFirstOrThrow({
			where: { userId: member },
			select: { amountCents: true, currency: true, exponent: true }
		});
		expect([Number(stored.amountCents), stored.currency, stored.exponent]).toEqual([
			30_000,
			'JPY',
			0
		]);
	});

	it('the first manual transaction creates the manual bucket in the base', async () => {
		await createManualTransaction(member, {
			date: '2026-11-02',
			label: 'Ramen',
			amount: '-1200',
			category: 'Courses'
		});
		const stored = await prisma.transaction.findFirstOrThrow({
			where: { userId: member, label: 'Ramen' },
			select: { amountCents: true, currency: true, exponent: true }
		});
		expect([Number(stored.amountCents), stored.currency, stored.exponent]).toEqual([
			-1200,
			'JPY',
			0
		]);
	});

	it('a savings goal', async () => {
		await createSavingsGoal(member, {
			name: 'Kyoto',
			targetAmount: '200000',
			trackingMode: 'manual'
		});
		const stored = await prisma.savingsGoal.findFirstOrThrow({
			where: { userId: member, name: 'Kyoto' },
			select: { targetAmountCents: true, currency: true, exponent: true }
		});
		expect([Number(stored.targetAmountCents), stored.currency, stored.exponent]).toEqual([
			200_000,
			'JPY',
			0
		]);
	});

	it('a net worth account with no currency posted, and its first snapshot', async () => {
		await createNetWorthAccount(member, { name: 'Yucho', type: 'checking', balance: '5000' });
		const stored = await prisma.netWorthAccount.findFirstOrThrow({
			where: { userId: member, name: 'Yucho' },
			select: {
				balanceCents: true,
				currency: true,
				exponent: true,
				snapshots: { select: { currency: true, exponent: true } }
			}
		});
		expect([Number(stored.balanceCents), stored.currency, stored.exponent]).toEqual([
			5000,
			'JPY',
			0
		]);
		expect(stored.snapshots).toEqual([{ currency: 'JPY', exponent: 0 }]);
	});
});

describe('#1451: a net worth account held in its own currency', () => {
	it('is created in the posted currency, read at its exponent', async () => {
		await createNetWorthAccount(userId, {
			name: 'Boubyan',
			type: 'savings',
			balance: '1.500',
			currency: 'KWD'
		});
		const stored = await prisma.netWorthAccount.findFirstOrThrow({
			where: { userId, name: 'Boubyan' },
			select: { balanceCents: true, currency: true, exponent: true }
		});
		expect([Number(stored.balanceCents), stored.currency, stored.exponent]).toEqual([
			1500,
			'KWD',
			3
		]);
	});

	it('refuses a currency ISO 4217 does not list, writing nothing', async () => {
		await expect(
			createNetWorthAccount(userId, {
				name: 'Fake',
				type: 'savings',
				balance: '10',
				currency: 'TTC'
			})
		).rejects.toMatchObject({ status: 400 });
		expect(await prisma.netWorthAccount.count({ where: { userId, name: 'Fake' } })).toBe(0);
	});
});

describe('#1451: totals follow the base, the old base is left out and counted', () => {
	it('/transactions with a GBP base: the band holds the GBP row, the EUR row is counted', async () => {
		const member = await newMember('base-totals');
		try {
			await setBaseCurrency(member, 'GBP');
			const category = await prisma.category.create({
				data: { userId: member, name: 'Courses', nameKey: computeNameKey('Courses') },
				select: { id: true }
			});
			for (const currency of ['EUR', 'GBP']) {
				const account = await prisma.account.create({
					data: {
						currency,
						exponent: 2,
						userId: member,
						name: `Compte ${currency}`,
						nameKey: computeNameKey(`Compte ${currency}`),
						source: 'csv'
					},
					select: { id: true }
				});
				await prisma.transaction.create({
					data: {
						currency,
						exponent: 2,
						userId: member,
						accountId: account.id,
						categoryId: category.id,
						date: new Date(Date.UTC(2026, 10, 2, 12)),
						label: `CB ${currency}`,
						amountCents: currency === 'GBP' ? 4_000 : 10_000,
						type: 'expense',
						source: 'csv'
					}
				});
			}
			const data = (await transactionsLoad(
				requestEvent({
					locals: { user: { id: member, email: 'base@budgetpilot.invalid', role: 'USER' } },
					url: new URL('http://localhost/transactions')
				})
			)) as {
				filteredTotals: { expenseCents: number };
				leftOut: { count: number; currencies: string[] };
			};
			expect(data.filteredTotals.expenseCents).toBe(4_000);
			expect(data.leftOut).toEqual({ count: 1, currencies: ['EUR'] });
		} finally {
			await prisma.user.deleteMany({ where: { id: member } });
		}
	});
});
