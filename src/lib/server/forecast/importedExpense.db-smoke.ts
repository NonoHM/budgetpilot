import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { loadCashFlowForecast } from '$lib/server/forecast';

/**
 * #1820: an import stores the amount without its sign, and the direction in `type`. The forecast
 * added it as stored, so the money spent came in, in the past days and in the usual net.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const BALANCE = 100_000;
const WEEKLY = 7_000;
const HORIZON = 30;

let userId: string;

const daysAgo = (days: number) => {
	const now = new Date();
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days));
};

beforeAll(async () => {
	({ id: userId } = await prisma.user.create({
		data: {
			email: `forecast-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	}));
	await prisma.netWorthAccount.create({
		data: {
			userId,
			name: 'Current account',
			type: 'checking',
			balanceCents: BigInt(BALANCE),
			currency: 'EUR',
			exponent: 2
		}
	});
	const { id: accountId } = await prisma.account.create({
		data: {
			userId,
			name: 'Import',
			nameKey: computeNameKey('Import'),
			source: 'csv',
			currency: 'EUR',
			exponent: 2
		},
		select: { id: true }
	});
	const { id: categoryId } = await prisma.category.create({
		data: { userId, name: 'Shopping', nameKey: computeNameKey('Shopping') },
		select: { id: true }
	});
	// One purchase a week for a year, each with its own label: usual spending, no recurring payment.
	await prisma.transaction.createMany({
		data: Array.from({ length: 53 }, (_, week) => ({
			userId,
			accountId,
			categoryId,
			date: daysAgo(week * 7 + 1),
			label: `Shop ${String.fromCharCode(65 + (week % 26))}${String.fromCharCode(65 + Math.floor(week / 26))}`,
			amountCents: BigInt(WEEKLY),
			type: 'expense',
			source: 'csv',
			currency: 'EUR',
			exponent: 2
		}))
	});
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: userId } });
});

describe('#1820: the forecast of a member whose expenses were imported', () => {
	it('takes the past expense off the balance, and the usual spending off the days to come', async () => {
		const { flows, ledger } = await loadCashFlowForecast(userId, HORIZON);
		expect(flows).toEqual([]);

		const { days, todayIndex } = ledger;
		expect(days[todayIndex].balanceCents).toBe(BALANCE);
		// Yesterday's purchase is already out of yesterday's balance, not of the day before's.
		expect(days[todayIndex - 1].balanceCents).toBe(BALANCE);
		expect(days[todayIndex - 2].balanceCents).toBe(BALANCE + WEEKLY);
		expect(days.at(-1)?.balanceCents).toBe(BALANCE - (WEEKLY / 7) * HORIZON);
	});
});
