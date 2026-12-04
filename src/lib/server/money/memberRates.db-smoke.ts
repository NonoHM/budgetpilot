import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '$lib/server/db';
import { exchangeRatesScreen, removeMemberRate, setMemberRate } from './memberRates';

/** #1452: the rates a member types, scoped to that member on every read and write. */

env.RATE_LIMIT_HASH_SECRET = 'a9'.repeat(32);

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL to a throwaway database.'
	);
}
if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('DATABASE_URL points at dev.db. Point it at a throwaway database instead.');
}

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const TODAY = day('2026-11-27');
let alice: string;
let bob: string;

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
	alice = await newMember('rates-alice');
	bob = await newMember('rates-bob');
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: [alice, bob] } } });
});

describe('#1452: setMemberRate', () => {
	it('stores the rate as typed, at UTC midnight of its date', async () => {
		expect(
			await setMemberRate(alice, { currency: 'GBP', date: '2026-11-27', rate: '0.834' }, TODAY)
		).toBe('saved');
		expect(
			await prisma.memberRate.findMany({
				where: { userId: alice, currency: 'GBP' },
				select: { date: true, rate: true }
			})
		).toEqual([{ date: day('2026-11-27'), rate: '0.834' }]);
	});

	it('typing the same currency and date again replaces the member own rate', async () => {
		await setMemberRate(alice, { currency: 'GBP', date: '2026-11-27', rate: '0.84' }, TODAY);
		expect(
			await prisma.memberRate.findMany({
				where: { userId: alice, currency: 'GBP' },
				select: { rate: true }
			})
		).toEqual([{ rate: '0.84' }]);
	});

	// Each refusal names its reason; nothing is stored for any of them.
	it.each([
		[{ currency: 'EUR', date: '2026-11-27', rate: '1' }, 'currency'],
		[{ currency: 'XYZ', date: '2026-11-27', rate: '1' }, 'currency'],
		[{ currency: 'gbp', date: '2026-11-27', rate: '1' }, 'currency'],
		[{ currency: 'USD', date: '2026-02-30', rate: '1.08' }, 'date'],
		[{ currency: 'USD', date: '0001-01-01', rate: '1.08' }, 'date'],
		// The screen caps the date at today; the server is the control (#1452 security pass).
		[{ currency: 'USD', date: '2026-11-28', rate: '1.08' }, 'date'],
		[{ currency: 'USD', date: '2026-11-27', rate: '0' }, 'rate'],
		[{ currency: 'USD', date: '2026-11-27', rate: '1,08' }, 'rate']
	])('refuses %j for its %s', async (input, reason) => {
		expect(await setMemberRate(bob, input, TODAY)).toBe(reason);
		expect(await prisma.memberRate.count({ where: { userId: bob } })).toBe(0);
	});
});

describe('#1452: removeMemberRate', () => {
	it('refuses another member rate as not found, and leaves it', async () => {
		const own = await prisma.memberRate.findFirstOrThrow({
			where: { userId: alice },
			select: { id: true }
		});
		expect(await removeMemberRate(bob, own.id)).toBe('not-found');
		expect(await prisma.memberRate.count({ where: { id: own.id } })).toBe(1);
	});

	it('removes the member own rate', async () => {
		const own = await prisma.memberRate.findFirstOrThrow({
			where: { userId: alice },
			select: { id: true }
		});
		expect(await removeMemberRate(alice, own.id)).toBe('removed');
		expect(await prisma.memberRate.count({ where: { id: own.id } })).toBe(0);
	});
});

describe('#1452: exchangeRatesScreen', () => {
	it('lists the currencies the member uses beyond EUR, each with the rate in force', async () => {
		await prisma.user.update({ where: { id: bob }, data: { baseCurrency: 'CHF' } });
		await prisma.account.create({
			data: {
				userId: bob,
				name: 'Pounds',
				nameKey: `p-${crypto.randomUUID()}`,
				currency: 'GBP',
				exponent: 2
			}
		});
		await setMemberRate(bob, { currency: 'GBP', date: '2026-11-20', rate: '0.85' }, TODAY);
		// Alice's rate for CHF must never reach Bob's screen.
		await setMemberRate(alice, { currency: 'CHF', date: '2026-11-20', rate: '0.93' }, TODAY);

		const screen = await exchangeRatesScreen(bob, day('2026-11-27'));
		expect(screen.currencies).toEqual([
			{ currency: 'CHF', found: null, missing: expect.any(String), waitingSince: null },
			{
				currency: 'GBP',
				found: { rate: '0.85', date: day('2026-11-20'), source: 'member' },
				missing: null,
				waitingSince: null
			}
		]);
		expect(screen.typed.map((r) => [r.currency, r.rate])).toEqual([['GBP', '0.85']]);
	});

	// Contradiction pass on the code, finding 1: a budget kept in GBP after the base went back to
	// EUR needs a rate, and the form is the only place to type one.
	it('lists a currency only a budget or a savings goal carries', async () => {
		const carol = await newMember('rates-carol');
		await prisma.monthlyBudget.create({
			data: { userId: carol, categoryName: 'Food', amountCents: 100n, currency: 'GBP', exponent: 2 }
		});
		await prisma.savingsGoal.create({
			data: { userId: carol, name: 'Trip', targetAmountCents: 100n, currency: 'CHF', exponent: 2 }
		});
		const screen = await exchangeRatesScreen(carol, TODAY);
		await prisma.user.delete({ where: { id: carol } });
		expect(screen.currencies.map((c) => c.currency)).toEqual(['CHF', 'GBP']);
	});

	// Design critique: "not yet" for a currency the ECB never publishes tells the member to wait for
	// something that will not come. Stored rows for other currencies say which case this is.
	it('says the ECB publishes no rate for a currency it has rows for others but not this one', async () => {
		const dave = await newMember('rates-dave');
		await prisma.account.create({
			data: {
				userId: dave,
				name: 'Krona',
				nameKey: `k-${crypto.randomUUID()}`,
				currency: 'ISK',
				exponent: 0
			}
		});
		await prisma.referenceRate.upsert({
			where: { date_currency: { date: day('2001-03-01'), currency: 'USD' } },
			create: { date: day('2001-03-01'), currency: 'USD', rate: '0.93' },
			update: {}
		});
		const screen = await exchangeRatesScreen(dave, day('2001-03-05'));
		await prisma.referenceRate.delete({
			where: { date_currency: { date: day('2001-03-01'), currency: 'USD' } }
		});
		await prisma.user.delete({ where: { id: dave } });
		expect(screen.currencies).toEqual([
			{ currency: 'ISK', found: null, missing: 'not_published', waitingSince: null }
		]);
	});

	// Critique 2026-12-04 (P0): the rate form dated today saved a rate no past row could use, so the
	// left-out notice it was reached from never moved. The screen names the oldest row still waiting.
	it('names the oldest row a currency still has no rate for, and nothing once a rate covers it', async () => {
		const erin = await newMember('rates-erin');
		const account = await prisma.account.create({
			data: {
				userId: erin,
				name: 'Pounds',
				nameKey: `e-${crypto.randomUUID()}`,
				currency: 'GBP',
				exponent: 2
			},
			select: { id: true }
		});
		const category = await prisma.category.create({
			data: { userId: erin, name: 'Food', nameKey: 'food' },
			select: { id: true }
		});
		for (const iso of ['2001-03-12', '2001-03-05'])
			await prisma.transaction.create({
				data: {
					userId: erin,
					accountId: account.id,
					categoryId: category.id,
					currency: 'GBP',
					exponent: 2,
					date: day(iso),
					label: `WALK ${iso}`,
					amountCents: -100n,
					type: 'expense',
					source: 'csv'
				}
			});
		const waiting = await exchangeRatesScreen(erin, day('2001-03-20'));
		await setMemberRate(erin, { currency: 'GBP', date: '2001-03-05', rate: '0.6' }, TODAY);
		const covered = await exchangeRatesScreen(erin, day('2001-03-20'));
		await prisma.user.delete({ where: { id: erin } });
		expect(waiting.currencies).toEqual([
			{ currency: 'GBP', found: null, missing: expect.any(String), waitingSince: day('2001-03-05') }
		]);
		expect(covered.currencies[0]?.waitingSince).toBeNull();
	});

	it('a stale ECB rate is shown as no rate, not replaced by an older typed one', async () => {
		await prisma.memberRate.deleteMany({ where: { userId: bob } });
		await setMemberRate(bob, { currency: 'GBP', date: '2001-01-02', rate: '0.6' }, TODAY);
		await prisma.referenceRate.upsert({
			where: { date_currency: { date: day('2001-02-01'), currency: 'GBP' } },
			create: { date: day('2001-02-01'), currency: 'GBP', rate: '0.63' },
			update: {}
		});
		const screen = await exchangeRatesScreen(bob, day('2001-02-20'));
		expect(screen.currencies.find((c) => c.currency === 'GBP')).toMatchObject({
			found: null,
			missing: 'stale'
		});
		await prisma.referenceRate.delete({
			where: { date_currency: { date: day('2001-02-01'), currency: 'GBP' } }
		});
	});
});
