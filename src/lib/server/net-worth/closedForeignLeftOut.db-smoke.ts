import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { load as netWorthLoad } from '../../../routes/net-worth/+page.server';
import { requestEvent } from '$lib/testing/requestEvent';

/**
 * #1470, measured: a closed GBP account (no GBP rate) still has its snapshots on the curve's
 * past, the curve drops them, and the page's left-out notice read 0: it counted open accounts only.
 * Driven through the route load, since the notice is what the member reads.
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

const BALANCE = 100_000;
const day = (n: number) => new Date(Date.UTC(2026, 10, n, 12));
let userId: string;

beforeAll(async () => {
	({ id: userId } = await prisma.user.create({
		data: {
			email: `closed-foreign-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	}));
	for (const [currency, deletedAt] of [
		['EUR', null],
		['GBP', day(3)]
	] as const) {
		const account = await prisma.netWorthAccount.create({
			data: {
				currency,
				exponent: 2,
				userId,
				name: `Courant ${currency}`,
				type: 'checking',
				balanceCents: BigInt(BALANCE),
				deletedAt
			},
			select: { id: true }
		});
		await prisma.netWorthSnapshot.create({
			data: {
				currency,
				exponent: 2,
				userId,
				accountId: account.id,
				type: 'checking',
				balanceCents: BigInt(BALANCE),
				capturedAt: day(1)
			}
		});
	}
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: userId } });
});

describe('#1470: the notice counts a closed foreign account the curve left out', () => {
	it('/net-worth counts the closed GBP account', async () => {
		const data = (await netWorthLoad(
			requestEvent({
				locals: { user: { id: userId, email: 'closed@budgetpilot.invalid', role: 'USER' } },
				url: new URL('http://localhost/net-worth')
			})
		)) as {
			series: Array<{ totalCents: number }>;
			leftOut: { count: number; currencies: string[] };
		};
		expect(data.series.at(-1)?.totalCents).toBe(BALANCE);
		expect(data.leftOut).toEqual({ count: 1, currencies: ['GBP'] });
	});
});
