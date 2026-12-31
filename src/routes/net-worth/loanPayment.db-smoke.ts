import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { env } from '$env/dynamic/private';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { prisma } from '$lib/server/db';
import { underlyingClient } from '$lib/server/database/plainRows';
import { createNetWorthAccount } from '$lib/server/net-worth/service';
import { requestEvent } from '$lib/testing/requestEvent';
import { load } from './+page.server';
import { GET } from './loan-payment/+server';

/**
 * Net worth stands on its balances (#1907): opening it reads no transaction, however long the
 * history, and the payment offered to a new loan comes from its own request.
 */

if (!process.env.DATABASE_URL) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

const PAYMENT_CENTS = 72_000;
/** The 5th of the month `months` away from this one. */
const fifth = (months: number) => {
	const now = new Date();
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 5));
};

type User = { id: string; email: string; role: 'USER' };
let user: User;

/** A member who has paid a loan each month for half a year, the last time this month or before. */
async function borrower(): Promise<User> {
	const email = `loan-payment-${crypto.randomUUID()}@budgetpilot.invalid`;
	const { id } = await prisma.user.create({
		data: { email, passwordHash: 'not-a-hash' },
		select: { id: true }
	});
	const owned = { ...DEFAULT_DENOMINATION, userId: id };
	const account = await prisma.account.create({ data: { ...owned, name: 'Current' } });
	const category = await prisma.category.create({ data: { userId: id, name: 'Housing' } });
	await prisma.transaction.createMany({
		data: [-6, -5, -4, -3, -2, -1, 0]
			.filter((months) => fifth(months) <= new Date())
			.map((months) => ({
				...owned,
				accountId: account.id,
				categoryId: category.id,
				date: fifth(months),
				label: 'PRLV PRÊT IMMO',
				amountCents: -PAYMENT_CENTS,
				type: 'expense',
				source: 'manual'
			}))
	});
	return { id, email, role: 'USER' };
}

const offered = async (member: User) =>
	(await GET(requestEvent({ locals: { user: member } }) as never)).json();

beforeEach(async () => {
	user = await borrower();
});
afterEach(() => vi.restoreAllMocks());

it('opens without reading a transaction, and sends no hint with the page', async () => {
	const read = (['findMany', 'findFirst', 'count', 'aggregate', 'groupBy'] as const).map((method) =>
		vi.spyOn(prisma.transaction, method)
	);
	// A batched read goes through the client under the money extension.
	read.push(vi.spyOn(underlyingClient(prisma).transaction, 'findMany') as never);
	const raw = vi.spyOn(prisma, '$queryRaw');
	const data = await load(requestEvent({ locals: { user } }) as never);
	// A read not awaited starts after the page: it would be seen here.
	await new Promise((done) => setTimeout(done, 200));
	expect(read.map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0, 0, 0, 0]);
	expect(raw).not.toHaveBeenCalled();
	expect(data).not.toHaveProperty('detectedLoan');

	// The same spies see the request that does read them.
	await offered(user);
	expect(read[5].mock.calls.length).toBeGreaterThan(0);
});

it('offers the payment to its own member, until a debt follows it', async () => {
	const other = await borrower();
	await prisma.transaction.deleteMany({ where: { userId: other.id } });
	expect(await offered(user)).toMatchObject({ amountCents: PAYMENT_CENTS });
	expect(await offered(other)).toBeNull();

	await createNetWorthAccount(user.id, {
		name: 'Home loan',
		type: 'debt',
		balance: '100000',
		loan: {
			payment: '720',
			know: 'rate',
			end: '',
			rate: '3',
			next: fifth(1).toISOString().slice(0, 10)
		}
	});
	expect(await offered(user)).toBeNull();
});
