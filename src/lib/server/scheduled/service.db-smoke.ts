import { env } from '$env/dynamic/private';
import * as m from '$lib/paraglide/messages';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { MAX_SCHEDULED_TRANSACTIONS } from '$lib/domain/scheduledTransactions';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { resolveDatabaseProvider } from '$lib/server/database/provider';
import { loadUpcomingBillsMonth } from '$lib/server/upcoming-bills/service';
import {
	createScheduledTransaction,
	deleteScheduledTransaction,
	listScheduledTransactions
} from './service';

/**
 * #189 on a real engine. Ownership lives in the `where` clause, and a unit spec's fake decides what
 * that clause returns, so only an engine shows another member's id is refused and left intact. Each
 * label carries a per-run token so rows other tests left behind cannot tie an answer.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

// A refused reference is logged under a pseudonym keyed by this secret; the db-smoke `$env` is an
// empty stub on purpose (`vitest.db.env-stub.ts`), so the fixture is explicit.
env.RATE_LIMIT_HASH_SECRET = 'e5'.repeat(32);

const provider = resolveDatabaseProvider(process.env);
const createdUserIds: string[] = [];

function letters(length: number): string {
	return Array.from({ length }, () =>
		String.fromCharCode(97 + Math.floor(Math.random() * 26))
	).join('');
}

async function freshUser(): Promise<string> {
	const user = await prisma.user.create({
		data: {
			email: `scheduled-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	createdUserIds.push(user.id);
	return user.id;
}

const rent = (label: string) => ({
	label,
	amount: '950,00',
	direction: 'expense',
	cadence: 'monthly',
	firstDate: '2026-12-08'
});

afterAll(async () => {
	if (createdUserIds.length > 0) {
		await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
	}
	await prisma.$disconnect();
});

describe(`scheduled transactions (${provider})`, () => {
	let label: string;

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-03T12:00:00.000Z'));
		label = `Rent ${letters(10)}`;
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('stores the declaration in the member’s base and shows it on the month view', async () => {
		const owner = await freshUser();
		await createScheduledTransaction(owner, rent(label));

		const [stored] = await prisma.scheduledTransaction.findMany({ where: { userId: owner } });
		expect(stored).toMatchObject({
			label,
			amountCents: 95_000,
			currency: 'EUR',
			exponent: 2,
			cadence: 'monthly'
		});
		const view = await loadUpcomingBillsMonth(owner, '2026-12');
		expect(view.rows.map((row) => [row.dateIso, row.status, row.scheduledId])).toEqual([
			['2026-12-08', 'upcoming', stored.id]
		]);
		expect(view.remainingExpenseCents).toBe(95_000);
	});

	it('never lists or shows another member’s declaration', async () => {
		const owner = await freshUser();
		const stranger = await freshUser();
		await createScheduledTransaction(owner, rent(label));

		expect(await listScheduledTransactions(stranger)).toEqual([]);
		expect((await loadUpcomingBillsMonth(stranger, '2026-12')).rows).toEqual([]);
	});

	it('refuses to delete another member’s declaration as not found, and keeps it', async () => {
		const owner = await freshUser();
		const stranger = await freshUser();
		await createScheduledTransaction(owner, rent(label));
		const [{ id }] = await listScheduledTransactions(owner);

		await expect(deleteScheduledTransaction(stranger, id)).rejects.toMatchObject({ status: 404 });
		expect(await listScheduledTransactions(owner)).toHaveLength(1);

		await deleteScheduledTransaction(owner, id);
		expect(await listScheduledTransactions(owner)).toEqual([]);
	});

	it('refuses the declaration past the cap, by its reason', async () => {
		const owner = await freshUser();
		await prisma.scheduledTransaction.createMany({
			data: Array.from({ length: MAX_SCHEDULED_TRANSACTIONS }, () => ({
				...DEFAULT_DENOMINATION,
				userId: owner,
				label,
				direction: 'expense',
				amountCents: 100n,
				cadence: 'monthly',
				firstDate: new Date('2026-12-08T00:00:00.000Z')
			}))
		});

		await expect(createScheduledTransaction(owner, rent(label))).rejects.toMatchObject({
			status: 400,
			body: { message: expect.stringMatching(/100/) }
		});
	});

	/**
	 * #1563: the same form sent from two tabs. The figure is the one the issue measured: rows 0 to 2,
	 * and « still to pay » at twice the bill. The label is refolded on the second send, so an exact
	 * text comparison is red here too.
	 */
	it('refuses a second identical declaration, naming the first, and counts the bill once', async () => {
		const owner = await freshUser();
		await createScheduledTransaction(owner, rent(label));

		await expect(
			createScheduledTransaction(owner, { ...rent(label), label: `  ${label.toUpperCase()} ` })
		).rejects.toMatchObject({
			status: 400,
			body: { message: m.scheduled_error_duplicate({ label }) }
		});
		expect(await prisma.scheduledTransaction.count({ where: { userId: owner } })).toBe(1);
		expect((await loadUpcomingBillsMonth(owner, '2026-12')).remainingExpenseCents).toBe(95_000);
	});

	/** One field moved at a time: a clause dropped from the comparison refuses its own line here. */
	it.each([
		['label', { label: 'Garage' }],
		['amount', { amount: '950,01' }],
		['direction', { direction: 'income' }],
		['cadence', { cadence: 'yearly' }],
		['first date', { firstDate: '2026-12-09' }]
	])('accepts a declaration that differs by its %s alone', async (_, override) => {
		const owner = await freshUser();
		await createScheduledTransaction(owner, rent(label));
		await createScheduledTransaction(owner, { ...rent(label), ...override });
		expect(await prisma.scheduledTransaction.count({ where: { userId: owner } })).toBe(2);
	});

	it('accepts the same declaration in another currency', async () => {
		const owner = await freshUser();
		await createScheduledTransaction(owner, rent(label));
		await prisma.scheduledTransaction.updateMany({
			where: { userId: owner },
			data: { currency: 'USD' }
		});
		await createScheduledTransaction(owner, rent(label));
		expect(await prisma.scheduledTransaction.count({ where: { userId: owner } })).toBe(2);
	});

	it('compares with the member’s own declarations only', async () => {
		const owner = await freshUser();
		const stranger = await freshUser();
		await createScheduledTransaction(owner, rent(label));
		await createScheduledTransaction(stranger, rent(label));
		expect(await prisma.scheduledTransaction.count({ where: { userId: stranger } })).toBe(1);
	});

	it('accepts the declaration again once the first is deleted', async () => {
		const owner = await freshUser();
		await createScheduledTransaction(owner, rent(label));
		const [{ id }] = await listScheduledTransactions(owner);
		await deleteScheduledTransaction(owner, id);
		await createScheduledTransaction(owner, rent(label));
		expect(await listScheduledTransactions(owner)).toHaveLength(1);
	});

	// SQLite only: the adapter queues transactions, so the check and the write cannot interleave.
	// PostgreSQL and MariaDB run them side by side, and there both sends can still be stored.
	it.runIf(provider === 'sqlite')('stores one of two simultaneous identical sends', async () => {
		const owner = await freshUser();
		const sent = await Promise.allSettled([
			createScheduledTransaction(owner, rent(label)),
			createScheduledTransaction(owner, rent(label))
		]);
		expect(sent.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
		expect(await prisma.scheduledTransaction.count({ where: { userId: owner } })).toBe(1);
	});

	it('leaves a declaration in another currency out of the month view', async () => {
		const owner = await freshUser();
		await prisma.scheduledTransaction.create({
			data: {
				currency: 'USD',
				exponent: 2,
				userId: owner,
				label,
				direction: 'expense',
				amountCents: 5_000n,
				cadence: 'monthly',
				firstDate: new Date('2026-12-08T00:00:00.000Z')
			}
		});

		expect((await loadUpcomingBillsMonth(owner, '2026-12')).rows).toEqual([]);
	});
});
