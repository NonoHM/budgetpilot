import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import type { Denomination } from '$lib/domain/money';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { load as reportsLoad } from '../../../routes/reports/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1584: each /reports view counts the rows left out of ITS figures, and no other view's.
 *
 * USD has no rate here, so every foreign thing is left out. The fixture gives each view its own
 * count, so a view reading another's window or counter gets a different number:
 * - period: this month and its undrawn comparison month hold one row each, a custom March 2023 one;
 * - monthly (thirteen months to June 2026): one row only the bars reach, two the forecast shares;
 * - forecast (twelve months back): those two rows, a checking account and a declaration.
 */

env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const USD: Denomination = { currency: 'USD', exponent: 2 };
const ROW_DATES = [
	'2023-03-10', // a custom period neither other view reaches
	'2025-06-02', // first bar, before the forecast's lookback
	'2026-05-10', // the comparison month of « this month »
	'2026-06-10'
];

let userId: string;

beforeAll(async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-15T12:00:00.000Z') });
	({ id: userId } = await prisma.user.create({
		data: {
			email: `views-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	}));
	const account = await prisma.account.create({
		data: { ...USD, userId, name: 'USD', nameKey: computeNameKey('USD'), source: 'csv' },
		select: { id: true }
	});
	const category = await prisma.category.create({
		data: { userId, name: 'Courses', nameKey: computeNameKey('Courses') },
		select: { id: true }
	});
	await prisma.transaction.createMany({
		data: ROW_DATES.map((day) => ({
			...USD,
			userId,
			accountId: account.id,
			categoryId: category.id,
			date: new Date(`${day}T12:00:00.000Z`),
			label: `Row ${day}`,
			amountCents: BigInt(-1_000),
			type: 'expense',
			source: 'csv'
		}))
	});
	await prisma.netWorthAccount.create({
		data: { ...USD, userId, name: 'Checking', type: 'checking', balanceCents: BigInt(1_000) }
	});
	await prisma.scheduledTransaction.create({
		data: {
			...USD,
			userId,
			label: 'Declared',
			direction: 'expense',
			amountCents: BigInt(1_000),
			cadence: 'monthly',
			firstDate: new Date('2026-07-01T00:00:00.000Z')
		}
	});
});

afterAll(async () => {
	vi.useRealTimers();
	await prisma.user.deleteMany({ where: { id: userId } });
});

const MARCH_2023 = 'period=custom&from=2023-03-01&to=2023-03-31';

async function leftOutCount(view: string, period = MARCH_2023): Promise<number> {
	const data = (await reportsLoad(
		requestEvent({
			locals: { user: { id: userId, email: 'views@budgetpilot.invalid', role: 'USER' } },
			url: new URL(`http://localhost/reports?${period}&view=${view}`)
		})
	)) as { leftOut: { count: number } };
	return data.leftOut.count;
}

describe('#1584: the left-out notice of each /reports view', () => {
	it('period counts the selected period alone when nothing is compared', async () => {
		expect(await leftOutCount('period')).toBe(1);
	});

	it('period skips the comparison month when the comparison is not drawn', async () => {
		expect(await leftOutCount('period', 'period=this-month')).toBe(1);
	});

	it('period says nothing of a comparison month left out while its own rows are whole', async () => {
		vi.setSystemTime(new Date('2026-07-15T12:00:00.000Z'));
		try {
			expect(await leftOutCount('period', 'period=this-month')).toBe(0);
		} finally {
			vi.setSystemTime(new Date('2026-06-15T12:00:00.000Z'));
		}
	});

	it('monthly counts the thirteen months of its bars', async () => {
		expect(await leftOutCount('monthly')).toBe(3);
	});

	it('forecast counts its lookback rows, checking accounts and declarations', async () => {
		expect(await leftOutCount('forecast')).toBe(4);
	});
});
