import { env } from '$env/dynamic/private';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBackupExport } from '$lib/server/backup/export';
import { restoreBackup } from '$lib/server/backup/import';
import { parseBackupExport } from '$lib/server/backup/schema';
import { prisma } from '$lib/server/db';
import { changePositions, readPositions } from '$lib/server/net-worth/positions';
import { createNetWorthAccount } from '$lib/server/net-worth/service';
import { readDuePrices } from './refresh';
import type { PriceSource } from '$lib/domain/priceSources';
import { CODES_PER_REQUEST, type QuoteAnswer, type QuotesAnswer } from './sources';

// A refused reference writes `authz_fail`, whose user pseudonym is keyed by this secret.
env.RATE_LIMIT_HASH_SECRET = 'c7'.repeat(32);

/**
 * The prices read once a day (#1955), against a real engine and a fake source: what is asked, what
 * is written on the balance and its curve, and what is left alone.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('Set DATABASE_URL to a throwaway database: this suite writes to it.');
}

const TODAY = new Date().toISOString().slice(0, 10);
const HOUR_MS = 3_600_000;
/** So many hours after midnight, at 1 the next day for 25: a run a day, whatever the time is now. */
const later = (hours: number) => new Date(Date.parse(TODAY) + hours * HOUR_MS);
const dayOf = (at: Date) => at.toISOString().slice(0, 10);

let userId: string;
let accountId: string;

const member = async () =>
	(
		await prisma.user.create({
			data: {
				email: `prices-${crypto.randomUUID()}@budgetpilot.invalid`,
				passwordHash: 'db-smoke-not-a-real-hash'
			},
			select: { id: true }
		})
	).id;

const open = async (owner: string) =>
	(
		await createNetWorthAccount(owner, {
			name: 'PEA',
			type: 'investment',
			balance: '1000',
			currency: 'EUR'
		})
	).id;

interface Held {
	name?: string;
	code?: string | null;
	price?: string;
	currency?: string | null;
	quantity?: string;
	owner?: string;
	account?: string;
	source?: PriceSource;
}

/** Ten at 50 € and 500 € in cash, unless told otherwise. */
async function hold({
	name = 'World ETF',
	code = 'CW8.PA',
	price = '50',
	currency = null,
	quantity = '10',
	owner = userId,
	account = accountId,
	source = 'yahoo'
}: Held = {}) {
	const { seen } = await readPositions(owner, account);
	const found = code ? { source, code, day: TODAY } : null;
	await changePositions(
		owner,
		account,
		{
			change: { kind: 'save', id: null, name, quantity, price, currency, paid: '', found },
			cash: '500',
			seen,
			worth: null
		},
		'en'
	);
}

const quote = (price: string, over: object = {}): QuoteAnswer => ({
	quote: { price, currency: 'EUR', day: '2999-01-01', ...over }
});

/** A run a day and an hour later, with a source that answers this. */
async function run(
	answers: Record<string, QuoteAnswer> | ((code: string) => QuoteAnswer),
	at = later(25),
	setting = 'yahoo',
	source: PriceSource = 'yahoo'
) {
	const read = vi.fn(async (_: string, codes: string[]): Promise<QuotesAnswer> => {
		const found = new Map<string, Exclude<QuoteAnswer, { down: unknown }>>();
		for (const code of codes) {
			const answer =
				typeof answers === 'function'
					? answers(code)
					: (answers[code] ?? { issue: 'not_found' as const });
			if ('down' in answer) return answer;
			found.set(code, answer);
		}
		return { answers: found };
	});
	const result = await readDuePrices(source, {
		env: { BP_SECURITY_PRICES: setting, BP_EODHD_API_KEY: '', BP_CRYPTO_PRICES: 'coingecko' },
		now: () => at,
		read,
		pause: async () => {}
	});
	return {
		...result,
		asked: read.mock.calls.flatMap(([, codes]) => codes),
		calls: read.mock.calls
	};
}

const stored = async (account = accountId) => {
	const { balanceCents, cashCents, positions } = await prisma.netWorthAccount.findUniqueOrThrow({
		where: { id: account },
		select: {
			balanceCents: true,
			cashCents: true,
			positions: {
				orderBy: { name: 'asc' },
				select: {
					price: true,
					pricedOn: true,
					quotedPrice: true,
					quotedCurrency: true,
					priceIssue: true
				}
			}
		}
	});
	const curve = await prisma.netWorthSnapshot.findMany({
		where: { accountId: account },
		orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
		select: { balanceCents: true }
	});
	return {
		balance: Number(balanceCents),
		cash: Number(cashCents),
		positions,
		curve: curve.map((point) => Number(point.balanceCents))
	};
};

beforeEach(async () => {
	// The runs read every member's positions, those another suite left in this database included.
	await prisma.investmentPosition.updateMany({ data: { priceSource: null, priceCode: null } });
	userId = await member();
	accountId = await open(userId);
});
afterEach(async () => {
	await prisma.user.deleteMany({ where: { email: { startsWith: 'prices-' } } });
	await prisma.referenceRate.deleteMany({});
});

describe('a price read', () => {
	it('moves the balance and its curve by one point, and leaves the cash', async () => {
		await hold();
		await hold({ name: 'Bonds', code: 'BND.PA', price: '10' });
		const { curve } = await stored();
		const at = later(25);
		expect(await run({ 'CW8.PA': quote('55'), 'BND.PA': quote('11') }, at)).toMatchObject({
			outcome: 'done',
			taken: 2,
			refused: 0
		});
		const after = await stored();
		expect(after).toMatchObject({ balance: 116_000, cash: 50_000 });
		expect(after.positions.map(({ price, pricedOn }) => [price, pricedOn])).toEqual([
			['11', dayOf(at)],
			['55', dayOf(at)]
		]);
		expect(after.curve).toEqual([...curve, 116_000]);
	});

	it('is asked once a day, and the same answer writes nothing', async () => {
		await hold();
		const answers = { 'CW8.PA': quote('55', { day: TODAY }) };
		expect((await run(answers, later(25))).asked).toEqual(['CW8.PA']);
		const once = await stored();
		expect((await run(answers, later(26))).outcome).toBe('not_needed');
		expect((await run(answers, later(49))).asked).toEqual(['CW8.PA']);
		expect(await stored()).toEqual(once);
	});

	it('is asked once for two members, and written to each', async () => {
		const other = await member();
		const theirs = await open(other);
		await hold();
		await hold({ owner: other, account: theirs, quantity: '1' });
		expect((await run({ 'CW8.PA': quote('60') })).asked).toEqual(['CW8.PA']);
		expect((await stored()).balance).toBe(110_000);
		expect((await stored(theirs)).balance).toBe(56_000);
	});

	it('is not asked again the same day for a member who takes it later', async () => {
		await hold();
		await run({ 'CW8.PA': quote('60') });
		const other = await member();
		await hold({ owner: other, account: await open(other) });
		expect((await run({}, later(26))).outcome).toBe('not_needed');
		expect((await run({ 'CW8.PA': quote('60') }, later(49))).asked).toEqual(['CW8.PA']);
	});

	it('leaves the closed account that holds the same code', async () => {
		await hold();
		const other = await member();
		const theirs = await open(other);
		await hold({ owner: other, account: theirs });
		await prisma.netWorthAccount.update({
			where: { id: theirs },
			data: { deletedAt: new Date() }
		});
		await run({ 'CW8.PA': quote('60') });
		expect((await stored()).balance).toBe(110_000);
		expect((await stored(theirs)).balance).toBe(100_000);
	});

	it('is one code in either case, and written to both', async () => {
		const other = await member();
		const theirs = await open(other);
		await hold();
		await hold({ owner: other, account: theirs, code: 'cw8.pa' });
		expect((await run({ 'CW8.PA': quote('60') })).asked).toEqual(['CW8.PA']);
		expect((await stored(theirs)).balance).toBe(110_000);
	});

	it('is asked for each member in turn', async () => {
		for (const name of ['A', 'B', 'C']) await hold({ name, code: `${name}.PA` });
		const other = await member();
		await hold({ owner: other, account: await open(other), code: 'Z.PA' });
		const { asked } = await run(() => quote('55'));
		expect(asked.indexOf('Z.PA')).toBeLessThan(2);
	});

	it('in another currency is converted at the rate of that day', async () => {
		await prisma.referenceRate.create({
			data: { date: new Date(`${TODAY}T00:00:00Z`), currency: 'USD', rate: '1.25' }
		});
		await hold({ code: 'AAPL', price: '100', currency: 'USD' });
		expect((await stored()).balance).toBe(130_000);
		await run({ AAPL: quote('110', { currency: 'USD' }) });
		expect(await stored()).toMatchObject({
			balance: 138_000,
			positions: [{ price: '88', quotedPrice: '110', quotedCurrency: 'USD', priceIssue: null }]
		});

		await prisma.referenceRate.deleteMany({});
		await run({ AAPL: quote('120', { currency: 'USD' }) }, later(50));
		expect(await stored()).toMatchObject({
			balance: 138_000,
			positions: [{ quotedPrice: '110', priceIssue: 'rate' }]
		});
	});

	it('leaves a difference of the account as it was, for its member to see', async () => {
		await hold();
		await prisma.netWorthAccount.update({
			where: { id: accountId },
			data: { balanceCents: 107_000n }
		});
		await run({ 'CW8.PA': quote('55') });
		expect((await stored()).balance).toBe(112_000);
		expect((await readPositions(userId, accountId)).gapCents).toBe(7_000);
	});
});

describe('the last price and its day stay', () => {
	it.each([
		['a split', quote('25'), 'jump'],
		['another currency', quote('51', { currency: 'USD' }), 'currency'],
		['a code nobody knows', { issue: 'not_found' } as const, 'not_found'],
		['a price older than the one there', quote('55', { day: '2020-01-01' }), null]
	])('on %s', async (_, answer, priceIssue) => {
		await hold();
		const before = await stored();
		await run({ 'CW8.PA': answer });
		expect(await stored()).toEqual({
			...before,
			positions: [{ ...before.positions[0], priceIssue }]
		});
	});

	it('and the reason goes with the next price taken', async () => {
		await hold();
		await run({ 'CW8.PA': quote('25') });
		await run({ 'CW8.PA': quote('51') }, later(50));
		expect((await stored()).positions).toMatchObject([{ price: '51', priceIssue: null }]);
	});
});

describe('nothing is asked', () => {
	it('while no source is on, or another one is', async () => {
		await hold();
		expect(await run({}, later(25), 'off')).toMatchObject({ outcome: 'off', asked: [] });
		expect(await run({}, later(25), 'eodhd')).toMatchObject({ outcome: 'off', asked: [] });
	});

	it('for a position typed by hand, a closed account or one of another type', async () => {
		await hold({ code: null });
		expect((await run({})).outcome).toBe('not_needed');
		await hold({ name: 'Bonds' });
		await prisma.netWorthAccount.update({ where: { id: accountId }, data: { type: 'debt' } });
		expect((await run({})).outcome).toBe('not_needed');
		await prisma.netWorthAccount.update({
			where: { id: accountId },
			data: { type: 'investment', deletedAt: new Date() }
		});
		expect((await run({})).outcome).toBe('not_needed');
	});
});

describe('a source that does not answer', () => {
	const three = async () => {
		for (const name of ['A', 'B', 'C', 'D']) await hold({ name, code: `${name}.PA` });
	};

	it('at its limit stops the run, writes what it had, and goes on at the next check', async () => {
		await three();
		const first = await run((code) => (code > 'B.PA' ? { down: 'limit' } : quote('55')));
		expect(first).toMatchObject({ outcome: 'limit', taken: 2 });
		expect(first.asked).toHaveLength(4);
		const second = await run(() => quote('55'), later(26));
		expect(second.asked.sort()).toEqual(['C.PA', 'D.PA']);
		expect((await stored()).positions.map(({ price }) => price)).toEqual(['55', '55', '55', '55']);
	});

	it('for one code, always, never holds back the others', async () => {
		await three();
		for (const day of [25, 49, 73]) {
			const { asked } = await run(
				(code) => (code === 'A.PA' ? { down: 'refused' } : quote('55')),
				later(day)
			);
			expect(asked.sort()).toEqual(['A.PA', 'B.PA', 'C.PA', 'D.PA']);
		}
	});

	it.each(['status', 'refused'] as const)(
		'for three codes, %s, never ends the runs before the others',
		async (down) => {
			await three();
			const answer = (code: string): QuoteAnswer => (code === 'D.PA' ? quote('55') : { down });
			for (const day of [24, 48, 72]) {
				await run(answer, later(day + 1));
				await run(answer, later(day + 2));
				const last = await prisma.investmentPosition.findFirstOrThrow({
					where: { userId, priceCode: 'D.PA' }
				});
				expect(last.priceAskedAt!.getTime()).toBeGreaterThan(later(day).getTime());
			}
		}
	);

	it.each(['limit', 'status'] as const)(
		'for more codes than it answers in a day, %s, leaves none out day after day',
		async (down) => {
			const codes = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((name) => `${name}.PA`);
			for (const code of codes) await hold({ name: code, code });
			const read = new Set<string>();
			for (const day of [24, 48, 72]) {
				let left = 4;
				for (const hour of [1, 2, 3]) {
					await run(
						(code) => {
							if (left-- <= 0) return { down };
							read.add(code);
							return quote('55');
						},
						later(day + hour)
					);
				}
				if (day === 24) expect(read.size).toBe(4);
			}
			expect([...read].sort()).toEqual(codes);
		}
	);

	it('at the end of a run is asked again an hour later', async () => {
		await three();
		await run((code) => (code > 'B.PA' ? { down: 'network' } : quote('55')));
		const { asked } = await run(() => quote('55'), later(26));
		expect(asked.sort()).toEqual(['C.PA', 'D.PA']);
	});

	it('for the only code is asked again at the next check', async () => {
		await hold();
		await run(() => ({ down: 'network' }));
		expect((await run({ 'CW8.PA': quote('55') }, later(26))).asked).toEqual(['CW8.PA']);
	});

	it('stops when the source is turned off meanwhile', async () => {
		await three();
		const env = { BP_SECURITY_PRICES: 'yahoo' } as unknown as NodeJS.ProcessEnv;
		const read = vi.fn(async () => {
			env.BP_SECURITY_PRICES = 'off';
			return { answers: new Map() };
		});
		await readDuePrices('yahoo', { env, now: () => later(25), read, pause: async () => {} });
		expect(read).toHaveBeenCalledTimes(1);
	});

	it('for one code goes on to the others, and past three in a row stops', async () => {
		await three();
		const one = await run((code) => (code === 'A.PA' ? { down: 'status' } : quote('55')));
		expect(one).toMatchObject({ outcome: 'status', taken: 3 });
		const all = await run(() => ({ down: 'unreadable' }), later(50));
		expect(all.asked).toHaveLength(3);
	});
});

describe('the prices of cryptocurrencies', () => {
	const coin = (name: string, code: string) => hold({ name, code, source: 'coingecko' });
	const crypto = (
		answers: Record<string, QuoteAnswer> | ((code: string) => QuoteAnswer),
		at: Date
	) => run(answers, at, 'yahoo', 'coingecko');

	it('are asked for in one request, twice a day, whatever becomes of the securities', async () => {
		await hold();
		await coin('Bitcoin', 'BITCOIN');
		await coin('Ether', 'ETHEREUM');
		const answers = { BITCOIN: quote('55'), ETHEREUM: quote('52') };
		const midnight = later(24).getTime() - (later(24).getTime() % (24 * HOUR_MS));
		const at = (hour: number) => new Date(midnight + hour * HOUR_MS);
		const first = await crypto(answers, at(1));
		expect(first.calls.map(([source, codes]) => [source, codes.toSorted()])).toEqual([
			['coingecko', ['BITCOIN', 'ETHEREUM']]
		]);
		expect(first).toMatchObject({ outcome: 'done', taken: 2 });
		expect((await crypto(answers, at(11))).outcome).toBe('not_needed');
		expect((await crypto(answers, at(13))).asked).toHaveLength(2);
		// Those of securities are asked once, by their own run.
		expect((await run({ 'CW8.PA': quote('51') }, at(13))).asked).toEqual(['CW8.PA']);
		expect((await run({}, at(14))).outcome).toBe('not_needed');
		expect((await stored()).positions.map(({ price }) => price).sort()).toEqual(['51', '52', '55']);
	});

	it('past one request, are asked for again when only the first one failed', async () => {
		const batch = CODES_PER_REQUEST.coingecko;
		CODES_PER_REQUEST.coingecko = 1;
		try {
			await coin('Bitcoin', 'BITCOIN');
			await coin('Ether', 'ETHEREUM');
			let calls = 0;
			await crypto(() => (calls++ === 0 ? { down: 'limit' } : quote('55')), later(25));
			expect((await crypto(() => quote('55'), later(26))).asked).toHaveLength(1);
		} finally {
			CODES_PER_REQUEST.coingecko = batch;
		}
	});

	it('take a move that would be a split for a share', async () => {
		await coin('Bitcoin', 'BITCOIN');
		await crypto({ BITCOIN: quote('90') }, later(25));
		expect((await stored()).positions).toMatchObject([{ price: '90', priceIssue: null }]);
	});

	it('are all asked for again an hour after a request with no answer', async () => {
		await coin('Bitcoin', 'BITCOIN');
		await coin('Ether', 'ETHEREUM');
		expect(await crypto(() => ({ down: 'limit' }), later(25))).toMatchObject({ outcome: 'limit' });
		expect((await crypto(() => quote('55'), later(26))).asked).toHaveLength(2);
	});
});

it('goes with a backup, and is asked from the source it was found in', async () => {
	await hold();
	const file = JSON.parse(JSON.stringify(await buildBackupExport(userId)));
	expect(file.netWorthAccounts[0].positions[0]).toMatchObject({
		priceSource: 'yahoo',
		priceCode: 'CW8.PA'
	});
	const { priceCode: _, ...alone } = file.netWorthAccounts[0].positions[0];
	const broken = structuredClone(file);
	broken.netWorthAccounts[0].positions = [alone];
	expect(parseBackupExport(broken).success).toBe(false);

	await restoreBackup(userId, parseBackupExport(file).data!);
	expect((await run({ 'CW8.PA': quote('55') })).asked).toEqual(['CW8.PA']);
});
