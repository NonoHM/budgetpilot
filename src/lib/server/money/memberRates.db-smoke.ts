import { env } from '$env/dynamic/private';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { MAX_MEMBER_RATES } from '$lib/domain/exchangeRate';
import {
	exchangeRatesScreen,
	removeMemberRate,
	setMemberRate,
	typedRatesPage
} from './memberRates';
import { SUMMARY_ROWS } from '$lib/domain/paging';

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

// #1569: the rates a member can store are bounded, so no member grows the arrays every rates read
// loads. Refused past the cap rather than trimmed; replacing a stored day is not a new rate.
describe('#1569: setMemberRate past the cap', () => {
	let carol: string;
	beforeAll(async () => {
		carol = await newMember('rates-carol');
		await prisma.memberRate.createMany({
			data: Array.from({ length: MAX_MEMBER_RATES }, (_, i) => ({
				userId: carol,
				currency: 'USD',
				date: new Date(Date.UTC(1990, 0, 1) + i * 86_400_000),
				rate: '1.1'
			}))
		});
	});
	afterAll(async () => {
		await prisma.user.deleteMany({ where: { id: carol } });
	});

	it('refuses a new day at the cap, and stores nothing', async () => {
		expect(
			await setMemberRate(carol, { currency: 'GBP', date: '2026-11-27', rate: '0.8' }, TODAY)
		).toBe('limit');
		expect(await prisma.memberRate.count({ where: { userId: carol } })).toBe(MAX_MEMBER_RATES);
	});

	it('still replaces a day already stored', async () => {
		expect(
			await setMemberRate(carol, { currency: 'USD', date: '1990-01-01', rate: '1.2' }, TODAY)
		).toBe('saved');
		expect(
			await prisma.memberRate.findFirst({
				where: { userId: carol, currency: 'USD', date: day('1990-01-01') },
				select: { rate: true }
			})
		).toEqual({ rate: '1.2' });
	});
});

describe('#1452: removeMemberRate', () => {
	it('refuses another member rate as not found, and leaves it', async () => {
		const own = await prisma.memberRate.findFirstOrThrow({
			where: { userId: alice },
			select: { id: true }
		});
		expect(await removeMemberRate(bob, own.id)).toBeNull();
		expect(await prisma.memberRate.count({ where: { id: own.id } })).toBe(1);
	});

	it('removes the member own rate', async () => {
		const own = await prisma.memberRate.findFirstOrThrow({
			where: { userId: alice },
			select: { id: true }
		});
		expect(await removeMemberRate(alice, own.id)).toMatchObject({ id: own.id });
		expect(await removeMemberRate(alice, own.id)).toBeNull();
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
			{
				currency: 'CHF',
				found: null,
				typedId: null,
				missing: expect.any(String),
				waitingSince: null
			},
			{
				currency: 'GBP',
				found: { rate: '0.85', date: day('2026-11-20'), source: 'member' },
				typedId: expect.any(String),
				missing: null,
				waitingSince: null
			}
		]);
		// Shown once: with the rates in force, not among the others too.
		expect([screen.typed, screen.total]).toEqual([[], 1]);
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

	it('lists a currency only a price is in, the one asked for, and nobody else’s', async () => {
		const [erin, frank] = [await newMember('rates-erin'), await newMember('rates-frank')];
		for (const [userId, quotedCurrency] of [
			[erin, 'USD'],
			[frank, 'CHF']
		]) {
			const { id: accountId } = await prisma.netWorthAccount.create({
				data: {
					userId,
					name: 'PEA',
					nameKey: `k-${crypto.randomUUID()}`,
					type: 'investment',
					balanceCents: 16_000n,
					currency: 'EUR',
					exponent: 2
				}
			});
			await prisma.investmentPosition.create({
				data: {
					userId,
					accountId,
					name: 'Apple',
					nameKey: `k-${crypto.randomUUID()}`,
					quantity: '1',
					price: '160',
					pricedOn: '2026-12-31',
					quotedPrice: '200',
					quotedCurrency
				}
			});
		}
		const listed = async (asked?: string) =>
			(await exchangeRatesScreen(erin, TODAY, asked)).currencies.map((c) => c.currency);
		const seen = [await listed(), await listed('JPY')];
		await prisma.user.deleteMany({ where: { id: { in: [erin, frank] } } });
		expect(seen).toEqual([['USD'], ['JPY', 'USD']]);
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
			{
				currency: 'ISK',
				found: null,
				typedId: null,
				missing: 'not_published',
				waitingSince: null
			}
		]);
	});

	// Critique 2026-12-04 (P0): the rate form dated today saved a rate no past row could use, so the
	// left-out notice it was reached from never moved. The screen names the oldest row still waiting.
	async function memberWithGbpRows(isos: string[]): Promise<string> {
		const id = await newMember('rates-waiting');
		const account = await prisma.account.create({
			data: {
				userId: id,
				name: 'Pounds',
				nameKey: `w-${crypto.randomUUID()}`,
				currency: 'GBP',
				exponent: 2
			},
			select: { id: true }
		});
		const category = await prisma.category.create({
			data: { userId: id, name: 'Food', nameKey: 'food' },
			select: { id: true }
		});
		for (const iso of isos)
			await prisma.transaction.create({
				data: {
					userId: id,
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
		return id;
	}
	const ecb = (iso: string) =>
		prisma.referenceRate.upsert({
			where: { date_currency: { date: day(iso), currency: 'GBP' } },
			create: { date: day(iso), currency: 'GBP', rate: '0.63' },
			update: {}
		});
	const waitingSince = async (id: string, today: string) =>
		(await exchangeRatesScreen(id, day(today))).currencies.find((c) => c.currency === 'GBP')
			?.waitingSince;

	it('names the oldest row a currency still has no rate for, and nothing once a rate covers it', async () => {
		const erin = await memberWithGbpRows(['2001-03-12', '2001-03-05']);
		const waiting = await exchangeRatesScreen(erin, day('2001-03-20'));
		await setMemberRate(erin, { currency: 'GBP', date: '2001-03-05', rate: '0.6' }, TODAY);
		const covered = await waitingSince(erin, '2001-03-20');
		await prisma.user.delete({ where: { id: erin } });
		expect(waiting.currencies).toEqual([
			{
				currency: 'GBP',
				found: null,
				typedId: null,
				missing: expect.any(String),
				waitingSince: day('2001-03-05')
			}
		]);
		expect(covered).toBeNull();
	});

	// Contradiction pass F2: the oldest row covered by an ECB rate, a later one past its week.
	it('names a waiting row that is not the oldest', async () => {
		await ecb('1999-05-03');
		const id = await memberWithGbpRows(['1999-05-03', '1999-05-24']);
		const since = await waitingSince(id, '1999-05-30');
		await prisma.user.delete({ where: { id } });
		expect(since).toEqual(day('1999-05-24'));
	});

	// Contradiction pass F1: a typed rate older than a stored ECB rate loses to it, so the row after
	// that ECB rate's week still waits after the save, and is named.
	it('names the row a typed rate cannot reach past a newer stale ECB rate', async () => {
		await ecb('1999-06-08');
		const id = await memberWithGbpRows(['1999-06-01', '1999-06-28']);
		await setMemberRate(id, { currency: 'GBP', date: '1999-06-01', rate: '0.6' }, TODAY);
		const since = await waitingSince(id, '1999-06-30');
		await prisma.user.delete({ where: { id } });
		expect(since).toEqual(day('1999-06-28'));
	});

	// Contradiction pass F5: a date after today cannot be typed, so a row after today is not named.
	it('does not name a row dated after today', async () => {
		const id = await memberWithGbpRows(['2001-04-10']);
		const since = await waitingSince(id, '2001-03-20');
		await prisma.user.delete({ where: { id } });
		expect(since).toBeNull();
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

// #1910: 2,000 typed rates made a page 109 screens high, and every one of them was read for it.
describe('#1910: many typed rates', () => {
	const STORED = 300;
	const first = Date.UTC(2020, 0, 1);
	const nth = (n: number) => new Date(first + n * 86_400_000);
	const AFTER_ALL = nth(400);
	let frank: string;

	/** Rows of `MemberRate` handed to the application while `read` runs. */
	async function rowsRead<T>(read: () => Promise<T>): Promise<{ answer: T; rows: number }> {
		const many = vi.spyOn(prisma.memberRate, 'findMany');
		const one = vi.spyOn(prisma.memberRate, 'findFirst');
		try {
			const answer = await read();
			const lists = await Promise.all(many.mock.results.map((call) => call.value));
			const singles = await Promise.all(one.mock.results.map((call) => call.value));
			return { answer, rows: lists.flat().length + singles.filter(Boolean).length };
		} finally {
			many.mockRestore();
			one.mockRestore();
		}
	}

	beforeAll(async () => {
		frank = await newMember('rates-frank');
		const account = await prisma.account.create({
			data: { userId: frank, name: 'Krona', nameKey: 'krona', currency: 'ISK', exponent: 0 },
			select: { id: true }
		});
		const category = await prisma.category.create({
			data: { userId: frank, name: 'Food', nameKey: 'food' },
			select: { id: true }
		});
		await prisma.transaction.createMany({
			data: [10, 200, 399].map((n) => ({
				userId: frank,
				accountId: account.id,
				categoryId: category.id,
				currency: 'ISK',
				exponent: 0,
				date: nth(n),
				label: `WALK ${n}`,
				amountCents: -100n,
				type: 'expense' as const,
				source: 'csv' as const
			}))
		});
		// The later a rate's day, the earlier it was typed, but for the one in force.
		await prisma.memberRate.createMany({
			data: Array.from({ length: STORED }, (_, n) => ({
				userId: frank,
				currency: n % 3 === 0 ? 'XOF' : 'ISK',
				date: nth(n),
				rate: '150',
				updatedAt: new Date(Date.UTC(2026, 0, 1) - n * 60_000)
			}))
		});
	});
	afterAll(async () => {
		await prisma.user.delete({ where: { id: frank } });
	});

	it('counts the rows a read hands over', async () => {
		const { rows } = await rowsRead(() =>
			prisma.memberRate.findMany({ where: { userId: frank }, select: { id: true } })
		);
		expect(rows).toBe(STORED);
	});

	it('shows the last typed ones and the one in force, and reads no other', async () => {
		const { answer, rows } = await rowsRead(() => exchangeRatesScreen(frank, AFTER_ALL));
		const inForce = await prisma.memberRate.findFirstOrThrow({
			where: { userId: frank, currency: 'ISK', date: nth(299) }
		});
		expect(answer.currencies).toEqual([
			{
				currency: 'ISK',
				found: { rate: '150', date: nth(299), source: 'member' },
				typedId: inForce.id,
				missing: null,
				waitingSince: null
			}
		]);
		expect(answer.typed.map(({ date }) => date)).toEqual([0, 1, 2].map(nth));
		expect(answer.total).toBe(STORED);
		// The summary, the one in force, and at most one for each time the ECB's rates run out.
		expect(rows).toBeLessThanOrEqual(SUMMARY_ROWS + 2);
	});

	it('leaves the rate in force out of the last typed ones', async () => {
		await setMemberRate(frank, { currency: 'ISK', date: '2020-10-26', rate: '151' }, AFTER_ALL);
		expect(nth(299).toISOString().slice(0, 10)).toBe('2020-10-26');
		const { typed } = await exchangeRatesScreen(frank, AFTER_ALL);
		expect(typed.map(({ date }) => date)).toEqual([0, 1, 2].map(nth));
	});

	it('reads one page of them, the latest day first', async () => {
		const { answer, rows } = await rowsRead(() => typedRatesPage(frank, null, '2'));
		expect(rows).toBe(50);
		expect(answer.paging).toMatchObject({ page: 2, totalPages: 6, total: STORED });
		expect(answer.rates[0].date).toEqual(nth(249));
		expect(answer.currencies).toEqual(['ISK', 'XOF']);
	});

	it('narrows them to one currency', async () => {
		const { rates, paging, currencies } = await typedRatesPage(frank, 'XOF', null);
		expect(paging.total).toBe(100);
		expect(new Set(rates.map(({ currency }) => currency))).toEqual(new Set(['XOF']));
		expect(currencies).toEqual(['ISK', 'XOF']);
	});

	it('shows another member nothing of them', async () => {
		const other = await newMember('rates-gina');
		const seen = await typedRatesPage(other, 'ISK', null);
		await prisma.user.delete({ where: { id: other } });
		expect(seen).toMatchObject({ rates: [], currencies: [], paging: { total: 0 } });
	});
});
