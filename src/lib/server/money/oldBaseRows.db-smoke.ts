import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { setBaseCurrency } from '$lib/server/money/totalsCurrency';
import {
	createManualTransaction,
	ensureManualAccount,
	findManualAccount,
	saveBudget
} from '$lib/server/budget/dashboard';
import { load as budgetsLoad } from '../../../routes/budgets/+page.server';
import { load as dashboardLoad } from '../../../routes/+page.server';
import { load as upcomingBillsLoad } from '../../../routes/upcoming-bills/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1478, #1564, #1495: rows written in an old base, or read by a figure no notice covered.
 * No member here holds a rate, so a USD row is left out and counted (as in
 * convertedTotals.db-smoke.ts), which is the property each test separates.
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

const members: string[] = [];

async function newMember(): Promise<string> {
	const { id } = await prisma.user.create({
		data: {
			email: `old-base-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	members.push(id);
	return id;
}

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: members } } });
});

function event(userId: string, path: string) {
	return requestEvent({
		locals: { user: { id: userId, email: 'old-base@budgetpilot.invalid', role: 'USER' } },
		url: new URL(`http://localhost${path}`)
	});
}

function monthsAgo(months: number, hour = 12): Date {
	const now = new Date();
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1, hour));
}

/** A USD row with no rate, at `date`, of `kind`. */
async function usdRow(userId: string, date: Date, type: 'income' | 'expense') {
	const account = await prisma.account.upsert({
		where: { userId_name_source: { userId, name: 'Compte USD', source: 'csv' } },
		update: {},
		create: {
			currency: 'USD',
			exponent: 2,
			userId,
			name: 'Compte USD',
			nameKey: computeNameKey('Compte USD'),
			source: 'csv'
		},
		select: { id: true }
	});
	const category = await prisma.category.upsert({
		where: { userId_nameKey: { userId, nameKey: computeNameKey('Courses') } },
		update: {},
		create: { userId, name: 'Courses', nameKey: computeNameKey('Courses') },
		select: { id: true }
	});
	await prisma.transaction.create({
		data: {
			currency: 'USD',
			exponent: 2,
			userId,
			accountId: account.id,
			categoryId: category.id,
			date,
			label: `CB ${type} ${date.toISOString()}`,
			amountCents: BigInt(type === 'income' ? 5_000 : -5_000),
			type,
			source: 'csv'
		}
	});
}

type Counted = { leftOut: { count: number; currencies: string[] } };

describe('#1478 #1564: budgets in an old base', () => {
	it('/budgets lists them apart in their own currency, not the empty state', async () => {
		const userId = await newMember();
		await setBaseCurrency(userId, 'USD');
		await saveBudget(userId, { category: 'Courses', limit: '250' });
		await setBaseCurrency(userId, 'EUR');

		const data = (await budgetsLoad(event(userId, '/budgets'))) as Counted & {
			budgets: unknown[];
			otherBudgets: Array<{ categoryName: string; amountCents: number; currency: string }>;
		};
		expect(data.budgets).toEqual([]);
		expect(data.otherBudgets.map((b) => [b.categoryName, b.amountCents, b.currency])).toEqual([
			['Courses', 25_000, 'USD']
		]);
		// SvelteKit refuses to serialise an object with a symbol key, which a Prisma row with a
		// result extension carries: the page answered 500 in the browser while this load returned.
		expect(data.otherBudgets.flatMap((b) => Object.getOwnPropertySymbols(b))).toEqual([]);
		// Listed on the page, so the notice does not count them a second time.
		expect(data.leftOut).toEqual({ count: 0, currencies: [] });
	});
});

describe('#1478: the manual bucket follows a base change while it is empty', () => {
	it('an empty bucket is re-denominated in the new base', async () => {
		const userId = await newMember();
		await ensureManualAccount(userId);
		await setBaseCurrency(userId, 'JPY');
		const bucket = await findManualAccount(userId);
		expect([bucket?.currency, bucket?.exponent]).toEqual(['JPY', 0]);
	});

	it('a bucket holding an entry keeps its currency', async () => {
		const userId = await newMember();
		await createManualTransaction(userId, {
			date: '2026-11-02',
			label: 'Pain',
			amount: '-2,50',
			category: 'Courses'
		});
		await setBaseCurrency(userId, 'JPY');
		const bucket = await findManualAccount(userId);
		expect([bucket?.currency, bucket?.exponent]).toEqual(['EUR', 2]);
	});
});

describe('#1495 item 2: /budgets counts only the rows its figures read', () => {
	it('a foreign income row is not counted, a foreign expense row is', async () => {
		const userId = await newMember();
		await saveBudget(userId, { category: 'Courses', limit: '250' });
		await usdRow(userId, monthsAgo(0), 'income');
		const incomeOnly = (await budgetsLoad(event(userId, '/budgets'))) as Counted;
		expect(incomeOnly.leftOut).toEqual({ count: 0, currencies: [] });

		await usdRow(userId, monthsAgo(0), 'expense');
		const withExpense = (await budgetsLoad(event(userId, '/budgets'))) as Counted;
		expect(withExpense.leftOut).toEqual({ count: 1, currencies: ['USD'] });
	});
});

describe('#1495 item 1: the dashboard counts the budget carry window', () => {
	it('a foreign expense read only by the carry is counted', async () => {
		const userId = await newMember();
		await saveBudget(userId, { category: 'Courses', limit: '250', carry: 'true' });
		const carryFrom = monthsAgo(24).toISOString().slice(0, 7);
		await prisma.monthlyBudget.updateMany({
			where: { userId },
			data: { carryFromMonth: carryFrom }
		});
		// 20 months back: past the detector's 12 and the insights' 3, inside the carry.
		await usdRow(userId, monthsAgo(20), 'expense');

		const data = (await dashboardLoad(event(userId, '/'))) as Counted;
		expect(data.leftOut).toEqual({ count: 1, currencies: ['USD'] });
	});
});

describe('#1495 item 4: declarations in an old base are counted where the forecast reads them', () => {
	let userId: string;
	beforeAll(async () => {
		userId = await newMember();
		await prisma.scheduledTransaction.create({
			data: {
				userId,
				label: 'Loyer',
				direction: 'expense',
				amountCents: BigInt(80_000),
				currency: 'USD',
				exponent: 2,
				cadence: 'monthly',
				firstDate: monthsAgo(1)
			}
		});
	});

	it('/upcoming-bills', async () => {
		const data = (await upcomingBillsLoad(event(userId, '/upcoming-bills'))) as Counted;
		expect(data.leftOut).toEqual({ count: 1, currencies: ['USD'] });
	});

	it('the dashboard', async () => {
		const data = (await dashboardLoad(event(userId, '/'))) as Counted;
		expect(data.leftOut).toEqual({ count: 1, currencies: ['USD'] });
	});
});
