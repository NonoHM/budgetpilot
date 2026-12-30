import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '$lib/server/db';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { ROWS_PER_PAGE } from '$lib/domain/paging';
import { proposeTransferPairs, type PairLeg } from '$lib/domain/transferPair';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { loadRateLookup } from '$lib/server/money/rateLookup';
import { resolveTransactionType } from './totals';
import { listTransferProposals, loadTransferProposalView } from './transferPairs';

// #1900: the proposals are looked for by a targeted query, no longer by reading the member's whole
// history. Two claims: the answer is the one the whole history gives, and few rows are read.

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a ' +
			'server engine) to a throwaway database explicitly.'
	);
}

const WINDOW_DAYS = 5;
const createdUserIds: string[] = [];

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
	await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
});

async function member() {
	const { id: userId } = await prisma.user.create({
		data: {
			email: `candidates-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	createdUserIds.push(userId);
	const accounts: string[] = [];
	for (const name of ['Compte courant', 'Livret A', 'PEL']) {
		const { id } = await prisma.account.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				name,
				nameKey: computeNameKey(name),
				source: 'csv'
			},
			select: { id: true }
		});
		accounts.push(id);
	}
	const { id: categoryId } = await prisma.category.create({
		data: { userId, name: 'Divers', nameKey: computeNameKey('Divers') },
		select: { id: true }
	});
	return { userId, accounts, categoryId };
}
type Member = Awaited<ReturnType<typeof member>>;

const transaction = (
	m: Member,
	over: {
		account: number;
		date: string;
		amountCents: number;
		type: string | null;
		currency?: string;
		exponent?: number;
		source?: string;
	}
) => {
	const { account, date, amountCents, ...rest } = over;
	return {
		...DEFAULT_DENOMINATION,
		id: `cand-${crypto.randomUUID()}`,
		userId: m.userId,
		accountId: m.accounts[account],
		categoryId: m.categoryId,
		label: 'VIREMENT',
		source: 'csv',
		date: new Date(date),
		amountCents: BigInt(amountCents),
		...rest
	};
};

/** The oracle: every leg of the member, as the page read them before #1900. */
async function fromWholeHistory(userId: string) {
	const rows = await prisma.transaction.findMany({
		where: { userId, transferPairId: null, splits: { none: {} }, source: { not: 'adjustment' } },
		select: {
			id: true,
			accountId: true,
			date: true,
			amountCents: true,
			type: true,
			currency: true,
			exponent: true
		}
	});
	const legs = rows.map((row): PairLeg => ({
		id: row.id,
		accountId: row.accountId,
		date: row.date.toISOString().slice(0, 10),
		amountCents: row.amountCents,
		kind: resolveTransactionType(row),
		currency: row.currency,
		exponent: row.exponent,
		transferPairId: null,
		splitCount: 0
	}));
	const { proposed, ambiguous } = proposeTransferPairs(
		legs,
		WINDOW_DAYS,
		await loadRateLookup(userId, legs)
	);
	return { proposed, ambiguous };
}

/** mulberry32: a failing seed is replayed from its number alone. */
function random(seed: number) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

describe('the same proposals as the whole history', () => {
	// `foreign` is the share of rows outside the member's main currency: none, a few, half.
	it.each([
		[1, 0],
		[2, 0],
		[3, 0.03],
		[4, 0.03],
		[5, 0.5],
		[6, 0.5]
	])('seed %i, foreign share %d', async (seed, foreign) => {
		const next = random(seed);
		const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)];
		const m = await member();
		const other = await member();
		await prisma.memberRate.create({
			data: {
				userId: m.userId,
				currency: 'USD',
				date: new Date('2031-01-01T00:00:00.000Z'),
				rate: '1.17'
			}
		});
		const rows = Array.from({ length: 400 }, () => {
			const odd = next() < foreign;
			const currency = odd ? pick(['USD', 'EUR', 'GBP']) : 'EUR';
			const exponent = odd && currency === 'EUR' ? 3 : 2;
			const base = 1000 + Math.floor(next() * 35) * 100;
			const scaled =
				exponent === 3 ? base * 10 : currency === 'USD' ? Math.round(base * 1.17) : base;
			return transaction(next() < 0.05 ? other : m, {
				account: Math.floor(next() * 3),
				// Up to 200 days, at any time of day: a restored date may be a full instant.
				date: new Date(
					Date.UTC(2031, 2, 1 + Math.floor(next() * 200)) +
						(next() < 0.3 ? Math.floor(next() * 86_399_999) : 0)
				).toISOString(),
				amountCents: next() < 0.02 ? 0 : next() < 0.3 ? -scaled : scaled,
				type: next() < 0.06 ? null : pick(['income', 'expense']),
				currency,
				exponent,
				source: next() < 0.04 ? 'adjustment' : 'csv'
			});
		});
		await prisma.transaction.createMany({ data: rows });
		await prisma.transactionSplit.createMany({
			data: rows
				.filter((row) => row.userId === m.userId && next() < 0.04)
				.map((row) => ({
					transactionId: row.id,
					categoryId: m.categoryId,
					amountCents: row.amountCents,
					position: 0
				}))
		});

		const expected = await fromWholeHistory(m.userId);
		// The data must exercise both answers, or the comparison proves nothing.
		expect(expected.proposed.length).toBeGreaterThan(5);
		expect(expected.ambiguous.length).toBeGreaterThan(5);
		expect(await listTransferProposals(m.userId, WINDOW_DAYS)).toEqual(expected);
	});

	it.each([1, 5, 31])('keeps both edges of a window of %i days, at any time of day', async (w) => {
		const m = await member();
		const day = (offset: number, time: string) =>
			new Date(Date.UTC(2031, 5, 15 + offset)).toISOString().slice(0, 10) + `T${time}Z`;
		const rows = [
			transaction(m, {
				account: 0,
				type: 'income',
				amountCents: 100,
				date: day(0, '00:00:00.000')
			}),
			transaction(m, {
				account: 1,
				type: 'expense',
				amountCents: 100,
				date: day(w, '23:59:59.999')
			}),
			transaction(m, {
				account: 0,
				type: 'income',
				amountCents: 200,
				date: day(0, '23:59:59.999')
			}),
			transaction(m, {
				account: 1,
				type: 'expense',
				amountCents: -200,
				date: day(-w, '00:00:00.000')
			}),
			transaction(m, {
				account: 0,
				type: 'income',
				amountCents: 300,
				date: day(0, '23:00:00.000')
			}),
			transaction(m, {
				account: 1,
				type: 'expense',
				amountCents: 300,
				date: day(w + 1, '00:00:00.000')
			})
		];
		await prisma.transaction.createMany({ data: rows });
		const { proposed } = await listTransferProposals(m.userId, w);
		expect(proposed.flat().sort()).toEqual(
			rows
				.slice(0, 4)
				.map((row) => row.id)
				.sort()
		);
	});
});

// SQLite refuses a query over its parameter limit (P2029): red with 1000 ids in one read.
it('answers more candidates than one query may name', async () => {
	const m = await member();
	const PAIRS = 1100;
	await prisma.transaction.createMany({
		data: Array.from({ length: 2 * PAIRS }, (_, i) =>
			transaction(m, {
				account: i % 2,
				type: i % 2 ? 'income' : 'expense',
				amountCents: 1000 + (i >> 1),
				date: '2031-03-10T00:00:00.000Z'
			})
		)
	});
	const { proposed } = await listTransferProposals(m.userId, WINDOW_DAYS);
	expect(proposed).toHaveLength(PAIRS);
	// One page of them, and how many there are.
	const { pairs, total } = await loadTransferProposalView(m.userId, { windowDays: WINDOW_DAYS });
	expect(total).toBe(PAIRS);
	expect(pairs.map((pair) => [pair.outId, pair.inId].sort())).toEqual(
		proposed.slice(0, ROWS_PER_PAGE)
	);
});

/** Counted in rows, not in seconds: a time limit goes red on a runner that is only slower (#1772). */
async function rowsRead(run: () => Promise<unknown>): Promise<number> {
	let read = 0;
	const counted =
		<A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
		async (...args: A) => {
			const result = await call(...args);
			if (Array.isArray(result)) read += result.length;
			return result;
		};
	const findMany = prisma.transaction.findMany.bind(prisma.transaction);
	const queryRaw = prisma.$queryRaw.bind(prisma);
	vi.spyOn(prisma.transaction, 'findMany').mockImplementation(counted(findMany) as never);
	vi.spyOn(prisma, '$queryRaw').mockImplementation(counted(queryRaw) as never);
	await run();
	return read;
}

describe('the rows read', () => {
	async function history(size: number) {
		const m = await member();
		await prisma.transaction.createMany({
			data: Array.from({ length: size }, (_, i) =>
				transaction(m, {
					account: 0,
					type: i % 20 === 0 ? 'income' : 'expense',
					// No two alike, so none is anyone's candidate.
					amountCents: 10_000 + i,
					date: new Date(Date.UTC(2031, 0, 1 + (i % 300))).toISOString()
				})
			)
		});
		for (const [account, type] of [
			[0, 'expense'],
			[1, 'income']
		] as const) {
			await prisma.transaction.create({
				data: transaction(m, { account, type, amountCents: 777, date: '2031-03-10T00:00:00.000Z' })
			});
		}
		return m;
	}

	it('does not grow with a history that holds no other candidate', async () => {
		const [small, large] = [await history(500), await history(3000)];
		const read = async (m: Member) => {
			const rows = await rowsRead(async () => {
				const { pairs } = await loadTransferProposalView(m.userId, { windowDays: WINDOW_DAYS });
				expect(pairs).toHaveLength(1);
			});
			vi.restoreAllMocks();
			return rows;
		};
		const [few, many] = [await read(small), await read(large)];
		expect(many).toBe(few);
		expect(many).toBeLessThan(500);
	});
});

// Step 3 of the read: the other side of foreign rows, over more separate windows than one query takes.
it('finds the partners of foreign rows spread over many months', async () => {
	const m = await member();
	const PAIRS = 60;
	await prisma.memberRate.create({
		data: {
			userId: m.userId,
			currency: 'USD',
			date: new Date('2030-01-01T00:00:00.000Z'),
			rate: '2'
		}
	});
	const day = (i: number) => new Date(Date.UTC(2031, 0, 1 + i * 20)).toISOString();
	await prisma.transaction.createMany({
		data: Array.from({ length: PAIRS }, (_, i) => [
			transaction(m, { account: 0, type: 'expense', amountCents: 10_000 + i, date: day(i) }),
			// A second EUR row a day keeps EUR the main currency.
			transaction(m, { account: 0, type: 'expense', amountCents: 9_000_000 + i, date: day(i) }),
			transaction(m, {
				account: 1,
				type: 'income',
				amountCents: 20_000 + 2 * i,
				currency: 'USD',
				date: day(i)
			})
		]).flat()
	});
	const found = await listTransferProposals(m.userId, WINDOW_DAYS);
	expect(found.proposed).toHaveLength(PAIRS);
	expect(found).toEqual(await fromWholeHistory(m.userId));
});

describe('one member only', () => {
	it('never reads another member’s matching row', async () => {
		const [mine, theirs] = [await member(), await member()];
		const date = '2031-03-10T00:00:00.000Z';
		await prisma.transaction.createMany({
			data: [
				transaction(mine, { account: 0, type: 'expense', amountCents: 5000, date }),
				transaction(theirs, { account: 1, type: 'income', amountCents: 5000, date })
			]
		});
		for (const { userId } of [mine, theirs]) {
			expect(await listTransferProposals(userId, WINDOW_DAYS)).toEqual({
				proposed: [],
				ambiguous: []
			});
		}
	});

	it('reads no more for the matching rows of another member', async () => {
		const [mine, theirs] = [await member(), await member()];
		const date = '2031-03-10T00:00:00.000Z';
		const rows = (m: Member, type: string, account: number, from: number) =>
			Array.from({ length: 50 }, (_, i) =>
				transaction(m, { account, type, amountCents: from + i, date })
			);
		await prisma.transaction.createMany({
			data: [
				// Each side of a match, mine against theirs, and pairs of theirs alone.
				...rows(mine, 'expense', 0, 5000),
				...rows(theirs, 'income', 1, 5000),
				...rows(mine, 'income', 1, 6000),
				...rows(theirs, 'expense', 0, 6000),
				...rows(theirs, 'expense', 0, 5000),
				transaction(theirs, { account: 1, type: null, amountCents: 1, date })
			]
		});
		// The sample of the newest rows, and nothing else: none of mine has a partner of mine.
		expect(await rowsRead(() => listTransferProposals(mine.userId, WINDOW_DAYS))).toBe(100);
	});
});
