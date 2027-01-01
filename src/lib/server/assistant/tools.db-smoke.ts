import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CARD_LIST } from '$lib/assistant/limits';
import { readVisual, type VisualKind } from '$lib/assistant/visual';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { readBudgets, readForecast, readNetWorth, readReport } from '$lib/server/api/readers';
import type { ApiCaller } from '$lib/server/auth/accessTokens';
import { prisma } from '$lib/server/db';
import {
	closeFakeHosts,
	envFor,
	fakeHost,
	tags,
	version
} from '$lib/server/insights/fakeModelHost.fixture';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { foldForSearch } from '$lib/server/transactions/searchText';
import { answerQuestion, assistantEpoch } from './answer';
import { CardWriter, type Amount } from './card';
import type { Chart } from './chart';
import { createReader, runTool, TOOLS, toolsFor, type ToolName } from './tools';

// What the screen formats an amount with, less the discreet mode, which needs a page.
vi.mock('$lib/money/display', async () => {
	const { formatBudgetDelta, formatCents } = await import('$lib/domain/budget');
	const { formatMoney, money } = await import('$lib/domain/money');
	return {
		formatBudgetDelta,
		formatCents: (
			cents: number,
			locale: 'en' | 'fr',
			{ currency, exponent } = DEFAULT_DENOMINATION,
			signDisplay: Intl.NumberFormatOptions['signDisplay'] = 'auto'
		) =>
			signDisplay === 'auto'
				? formatCents(cents, locale, { currency, exponent })
				: formatMoney(money(cents, currency, exponent), { locale, signDisplay })
	};
});

/**
 * The eight tools (#1995, A2) on a real engine: each reads the member it is given and nobody else,
 * says what the screens say, and writes nothing. ENUMERATED FROM `TOOLS`: a tool added without
 * arguments below is a compile error, and the tests of ownership run on it.
 */

if (!process.env.DATABASE_URL || /(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error('This suite writes to a real database: point DATABASE_URL at a throwaway one.');
}

const NOW = new Date('2027-01-15T12:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const ASKED: Record<ToolName, Record<string, unknown>> = {
	get_totals: { period: '2026-12' },
	compare_periods: { period: '2026-12', with: '2026-11' },
	find_transactions: { period: '2026-12', order: 'largest' },
	get_budgets: {},
	get_recurring_payments: {},
	get_forecast: {},
	get_net_worth: {},
	get_goals: {}
};
const NAMES = Object.keys(TOOLS) as ToolName[];
/** The calls that come with a chart: the same promises, on what only the app is given. */
const CHARTS: [ToolName, Record<string, unknown>, string][] = [
	['get_totals', { period: '2026-09..2026-12' }, 'months'],
	['get_totals', { period: '2026-12' }, 'before'],
	['get_budgets', { category: 'gifts' }, 'rows'],
	['get_forecast', {}, 'balance'],
	['get_net_worth', { period: '2026' }, 'worth']
];
/** A category is each member's own. */
const ownOf = (of: Member, asked: Record<string, unknown>) =>
	asked.category ? { ...asked, category: `${of.mark} ${asked.category}` } : asked;

interface Member {
	id: string;
	/** In every name and label of this member, and in no other's. */
	mark: string;
	/** Cents in every amount of this member, and in no other's. */
	cents: number;
}
const created: string[] = [];

/** `times` keeps even a difference or a sum of one member's amounts out of the other's. */
async function member(mark: string, cents: number, times: number): Promise<Member> {
	const { id: userId } = await prisma.user.create({
		data: { email: `assistant-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'x' },
		select: { id: true }
	});
	created.push(userId);
	const money = DEFAULT_DENOMINATION;
	const of = (major: number) => BigInt(major * 100 * times + cents);
	const category = async (name: string) =>
		(
			await prisma.category.create({
				data: { userId, name, nameKey: computeNameKey(name) },
				select: { id: true }
			})
		).id;
	const food = await category(`${mark} food`);
	const gifts = await category(`${mark} gifts`);
	await category(UNCLASSIFIED_CATEGORY);
	const worth = (name: string, type: 'checking' | 'debt', balanceCents: bigint) =>
		prisma.netWorthAccount.create({
			data: {
				...money,
				userId,
				name,
				nameKey: computeNameKey(name),
				type,
				balanceCents,
				snapshots: {
					create: { ...money, userId, type, balanceCents, capturedAt: day('2026-06-01') }
				}
			}
		});
	const { id: netWorthAccountId } = await worth(`${mark} current`, 'checking', of(900));
	await worth(`${mark} loan`, 'debt', of(100));
	const account = await prisma.account.create({
		data: { ...money, userId, name: `${mark} bank`, source: 'import' }
	});
	const row = async (
		date: string,
		label: string,
		amountCents: bigint,
		categoryId: string,
		type = 'expense',
		more: object = {}
	) =>
		prisma.transaction.create({
			data: {
				...money,
				userId,
				accountId: account.id,
				date: day(date),
				label: `${mark} ${label}`,
				labelFolded: foldForSearch(`${mark} ${label}`),
				amountCents,
				categoryId,
				type,
				source: 'import',
				...more
			}
		});
	await row('2026-11-10', 'market', of(20), food);
	await row('2026-12-10', 'market', of(30), food);
	const split = await row('2026-12-12', 'toys and cake', of(50), food);
	await prisma.transactionSplit.createMany({
		data: [
			{ transactionId: split.id, categoryId: food, amountCents: of(10), position: 0 },
			{ transactionId: split.id, categoryId: gifts, amountCents: of(50) - of(10), position: 1 }
		]
	});
	await row('2026-12-20', 'salary', of(2000), food, 'income');
	await row('2026-12-21', 'to savings', of(700), food, 'expense', { natureManual: 'transfer' });
	for (const month of ['2026-09', '2026-10', '2026-11', '2026-12']) {
		await row(`${month}-20`, 'netstream', of(12), gifts);
	}
	await prisma.monthlyBudget.create({
		data: {
			...money,
			userId,
			categoryName: `${mark} food`,
			categoryNameKey: computeNameKey(`${mark} food`),
			amountCents: of(300)
		}
	});
	await prisma.savingsGoal.create({
		data: {
			...money,
			userId,
			name: `${mark} trip`,
			targetAmountCents: of(5000),
			targetDate: day('2027-09-01'),
			// Worked out from the account at each read, which the screen stores and a tool must not.
			netWorthAccountId
		}
	});
	return { id: userId, mark, cents };
}

let fir: Member;
let oak: Member;
beforeAll(async () => {
	vi.useFakeTimers({ toFake: ['Date'], now: NOW });
	fir = await member('Fir', 11, 1);
	oak = await member('Oak', 73, 3);
});
afterEach(closeFakeHosts);
afterAll(async () => {
	vi.useRealTimers();
	for (const userId of created) {
		await prisma.transaction.deleteMany({ where: { userId } });
		await prisma.user.delete({ where: { id: userId } });
	}
});

const readerOf = (of: Member, question = '') => createReader(of.id, question, 'en');
async function run(name: ToolName, of: Member, asked = ASKED[name], question = '') {
	const answer = await runTool(name, asked, await readerOf(of, question));
	if ('error' in answer) throw new Error(answer.error);
	return answer;
}
/** Every amount but zero: two members share none, see `member`. */
const centsIn = (card: string) =>
	[...card.matchAll(/"cents":(-?\d+)/g)].map(([, cents]) => cents).filter((cents) => cents !== '0');
const euros = (cents: number) => ({ cents, currency: 'EUR', exponent: 2 });

/** Rows of one test, taken back after it. */
async function withRows(
	rows: {
		date: string;
		label: string;
		cents: bigint;
		type?: string;
		currency?: string;
		nature?: 'transfer';
	}[],
	check: () => Promise<void>,
	{ id: userId, mark } = fir
) {
	const { id: accountId } = await prisma.account.findFirstOrThrow({ where: { userId } });
	const { id: categoryId } = await prisma.category.findFirstOrThrow({
		where: { userId, name: `${mark} gifts` }
	});
	const ids = rows.map(() => crypto.randomUUID());
	await prisma.transaction.createMany({
		data: rows.map(({ date, label, cents, type = 'expense', currency = 'EUR', nature }, index) => ({
			...DEFAULT_DENOMINATION,
			currency,
			id: ids[index],
			userId,
			accountId,
			categoryId,
			date: day(date),
			label,
			labelFolded: foldForSearch(label),
			amountCents: cents,
			type,
			natureManual: nature ?? null,
			source: 'import'
		}))
	});
	try {
		await check();
	} finally {
		await prisma.transaction.deleteMany({ where: { userId, id: { in: ids } } });
	}
}

/** One row and one budget this month in the category the fixture leaves without any. */
const withGifts = (of: Member, check: () => Promise<void>) =>
	withRows(
		[{ date: '2027-01-02', label: `${of.mark} ring`, cents: BigInt(4000 + of.cents) }],
		async () => {
			const categoryName = `${of.mark} gifts`;
			const { id } = await prisma.monthlyBudget.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId: of.id,
					categoryName,
					categoryNameKey: computeNameKey(categoryName),
					amountCents: BigInt(10000 + of.cents)
				}
			});
			try {
				await check();
			} finally {
				await prisma.monthlyBudget.deleteMany({ where: { userId: of.id, id } });
			}
		},
		of
	);

describe.each(NAMES)('%s', (name) => {
	it('reads the member it is given, and nothing of another', async () => {
		for (const [own, other] of [
			[fir, oak],
			[oak, fir]
		]) {
			const card = JSON.stringify((await run(name, own)).data);
			expect(card).toContain('"cents":');
			expect(card).not.toContain(other.mark);
			const theirs = centsIn(JSON.stringify((await run(name, other)).data));
			expect(centsIn(card).filter((cents) => theirs.includes(cents))).toEqual([]);
		}
	});

	it('takes no member: an argument that names one is refused', async () => {
		const reader = await readerOf(fir);
		const given = { ...ASKED[name], userId: oak.id };
		expect(await runTool(name, given, reader)).toHaveProperty('error');
	});

	it('gives the model no label and no account name', async () => {
		const told = new CardWriter('2027-01-15').write((await run(name, fir)).data);
		expect(told).not.toMatch(/Fir (?!food|gifts|trip)/);
	});
});

describe.each(CHARTS)('the chart of %s %j', (name, asked, kind) => {
	const bothWays = async () => {
		for (const [own, other] of [
			[fir, oak],
			[oak, fir]
		]) {
			const { chart } = await run(name, own, ownOf(own, asked));
			expect(chart).toMatchObject({ kind });
			const drawn = JSON.stringify(chart);
			expect(drawn).toContain('"cents":');
			expect(drawn).not.toContain(other.mark);
			const theirs = centsIn(JSON.stringify((await run(name, other, ownOf(other, asked))).chart));
			expect(centsIn(drawn).filter((cents) => theirs.includes(cents))).toEqual([]);
		}
	};
	it('draws the member it is given, and nothing of another', () =>
		withGifts(fir, () => withGifts(oak, bothWays)));
});

it('writes nothing, whatever the tool', async () => {
	const stored = async () =>
		JSON.stringify(
			await Promise.all([
				prisma.savingsGoal.findMany({ where: { userId: fir.id } }),
				prisma.netWorthAccount.findMany({ where: { userId: fir.id }, orderBy: { id: 'asc' } }),
				prisma.netWorthSnapshot.count({ where: { userId: fir.id } }),
				prisma.transaction.findMany({ where: { userId: fir.id }, orderBy: { id: 'asc' } }),
				prisma.recurringStreamAction.count({ where: { userId: fir.id } })
			]),
			(_, value) => (typeof value === 'bigint' ? String(value) : value)
		);
	// A goal just reached, with nothing written down yet: what the screen stores when it reads it.
	await prisma.savingsGoal.updateMany({
		where: { userId: fir.id },
		data: { targetAmountCents: 500n, reachedAt: null }
	});
	const before = await stored();
	for (const name of NAMES) await run(name, fir);
	for (const [name, asked] of CHARTS) await run(name, fir, ownOf(fir, asked));
	expect(await stored()).toBe(before);
});

describe('the same figures as the screens and the API', () => {
	const written = (value: unknown) => {
		const { cents } = value as { cents: number };
		return (cents / 100).toFixed(2);
	};
	const caller = () => ({ userId: fir.id }) as ApiCaller;

	it('totals and report', async () => {
		const { data } = (await readReport(caller(), {
			from: '2026-12-01',
			to: '2026-12-31'
		} as never)) as { data: { income: string; expense: string } };
		const card = (await run('get_totals', fir)).data as Record<string, unknown>;
		expect([written(card.spent), written(card.received)]).toEqual([data.expense, data.income]);
		// 30.11, 50.11 and 12.11; the transfer is left out, and counted.
		expect(card).toMatchObject({ spent: euros(9233), transactions: 4, transfers_left_out: 1 });
	});

	it('net worth, budgets and forecast', async () => {
		const [worth, budgets, forecast] = await Promise.all([
			readNetWorth(caller()),
			readBudgets(caller()),
			readForecast(caller())
		]);
		const card = async (name: ToolName) =>
			(await run(name, fir)).data as Record<
				string,
				{ balance?: unknown }[] & { balance?: unknown }
			>;
		expect(written((await card('get_net_worth')).total)).toBe(worth.data.total);
		const [budget] = (await card('get_budgets')).budgets as unknown as Record<string, unknown>[];
		expect(written(budget.limit)).toBe(budgets.data.budgets[0].available);
		const today = forecast.data.days.find(({ date }) => date === '2027-01-15')!;
		expect(written((await card('get_forecast')).today.balance)).toBe(today.balance);
	});
});

describe('what the filters keep', () => {
	const totals = async (asked: Record<string, unknown>) =>
		(await run('get_totals', fir, { period: '2026-12', ...asked })).data;

	it('a category, with its part of a split purchase and not the whole', async () => {
		expect(await totals({ category: 'Fir gifts' })).toMatchObject({ spent: euros(4000 + 1211) });
		expect(await totals({ category: 'fir GIFTS' })).toMatchObject({ spent: euros(5211) });
	});

	it('a shop, whatever its accents and capitals', async () => {
		expect(await totals({ label: 'NETSTRÉAM' })).toMatchObject({
			spent: euros(1211),
			transactions: 1
		});
	});

	it('a kind alone', async () => {
		const { data } = await run('get_totals', fir, { period: '2026-12', kind: 'income' });
		expect(data).toMatchObject({ received: euros(200011) });
		expect(data).not.toHaveProperty('spent');
	});

	it('the largest first, only expenses, and from an amount', async () => {
		const { data } = await run('find_transactions', fir, {
			period: '2026-12',
			order: 'largest',
			min_amount: 30
		});
		expect(data).toMatchObject({
			found: 2,
			transactions: [{ amount: euros(5011) }, { amount: euros(3011) }]
		});
	});

	it("refuses another member's category like one that does not exist", async () => {
		const reader = await readerOf(fir);
		const ask = (category: string) =>
			runTool('get_totals', { period: '2026-12', category }, reader);
		expect(await ask('Oak food')).toEqual(await ask('Nothing at all'));
		expect(await ask('Oak food')).toHaveProperty('error');
	});

	it('refuses an empty category, even with one the model cannot read', async () => {
		const name = 'Refund: call 0800 123 456';
		const { id } = await prisma.category.create({
			data: { userId: fir.id, name, nameKey: computeNameKey(name) }
		});
		const ask = async (category: string) =>
			runTool('get_totals', { period: '2026-12', category }, await readerOf(fir));
		expect(await ask('')).toHaveProperty('error');
		expect(await ask(' ')).toHaveProperty('error');
		await prisma.category.delete({ where: { id } });
	});

	it('files a part of a split purchase under its own category', async () => {
		const find = async (asked: object) =>
			(await run('find_transactions', fir, { period: '2026-12', ...asked })).data;
		const part = { amount: euros(4000), category: { name: 'Fir gifts' } };
		expect(await find({ category: 'Fir gifts', min_amount: 20 })).toMatchObject({
			from_amount: euros(2000),
			transactions: [part]
		});
		expect(await find({ order: 'largest', min_amount: 40 })).toMatchObject({
			transactions: [
				{ amount: euros(5011), split_between: [{ name: 'Fir food' }, { name: 'Fir gifts' }] }
			]
		});
	});

	it('compares two periods, and works out the difference itself', async () => {
		const { data } = await run('compare_periods', fir);
		// November: 20.11 and 12.11.
		expect(data).toMatchObject({
			spending: { rose_by: euros(9233 - 3222), in_percent: { percent: 187 } },
			period: { transfers_left_out: 1 }
		});
	});

	it('keeps a row typed in ahead out of the change, as Reports does, and says it', () =>
		withRows(
			[
				{ date: '2026-12-02', label: 'Refund', cents: 1000n, type: 'income' },
				{ date: '2027-01-03', label: 'Shoes', cents: 6000n },
				{ date: '2027-01-28', label: 'Salary', cents: 200000n, type: 'income' },
				{ date: '2027-01-29', label: 'Kiosk', cents: 500n, currency: 'GEL' }
			],
			async () => {
				const { data, href } = await run('compare_periods', fir, {
					period: '2027-01',
					with: '2026-12'
				});
				expect(data).toMatchObject({
					period: {
						to: '2027-01-15',
						spent: euros(6000),
						received: euros(0),
						dated_later_and_not_compared: { received: euros(200000) },
						not_counted: { rows: 1 }
					},
					compared_with: { to: '2026-12-15' },
					income: { fell_by: euros(1000) }
				});
				expect((data as Record<string, object>).compared_with).not.toHaveProperty(
					'dated_later_and_not_compared'
				);
				expect(href).toBe('/reports?period=custom&from=2027-01-01&to=2027-01-15');
			}
		));

	it('still lists the bill to come after more paid ones than a list holds', () => {
		const names = 'abcdefghijklmnop'.split('').map((letter) => `Club ${letter.repeat(6)}`);
		const months = ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01'];
		return withRows(
			months.flatMap((month) =>
				names.map((label, index) => ({
					date: `${month}-${String(1 + (index % 14)).padStart(2, '0')}`,
					label,
					cents: BigInt(1000 + index * 300)
				}))
			),
			async () => {
				const { data } = await run('get_recurring_payments', fir);
				expect(data).toMatchObject({
					still_to_come: [{ amount: euros(1211), date: '2027-01-20' }]
				});
				const paid = (data as Record<string, object[]>).already_paid_or_received;
				expect(paid).toHaveLength(10);
				expect(paid[0]).toMatchObject({ paid_or_received_on: '2027-01-01' });
				expect(paid[0]).not.toHaveProperty('date');
			}
		);
	});

	it('marks the account the question names, without giving its name', async () => {
		const { data } = await run('get_net_worth', fir, {}, 'How much is left on my loan?');
		const { accounts } = data as { accounts: { type: string; asked_about?: true }[] };
		// Created in the same millisecond, they come in either order.
		expect(new Map(accounts.map((each) => [each.type, each.asked_about]))).toEqual(
			new Map([
				['checking', undefined],
				['loan or debt', true]
			])
		);
	});

	it('sorts the bills by what is left to do, and says which ones the total leaves out', async () => {
		const { data } = await run('get_recurring_payments', fir);
		expect(data).toMatchObject({
			still_to_pay: euros(1211),
			still_to_come: [{ amount: euros(1211), date: '2027-01-20' }],
			already_paid_or_received: []
		});
	});

	it('links to Reports for the whole of a period, and else to the list of the same rows', async () => {
		for (const name of ['get_totals', 'compare_periods'] as const) {
			expect((await run(name, fir)).href).toBe(
				'/reports?period=custom&from=2026-12-01&to=2026-12-31'
			);
		}
		const { href } = await run('get_totals', fir, { period: '2026-12', category: 'Fir gifts' });
		expect(href).toBe('/transactions?category=Fir+gifts&from=2026-12-01&to=2026-12-31');
	});
});

describe('what the app draws', () => {
	const chartOf = async <K extends Chart['kind']>(
		kind: K,
		name: ToolName,
		asked: Record<string, unknown>
	) => {
		const { chart, data } = await run(name, fir, asked);
		if (chart?.kind !== kind) throw new Error(`no ${kind}, but ${chart?.kind}`);
		return {
			chart: chart as Extract<Chart, { kind: K }>,
			data: data as Record<string, Amount & { balance: Amount; date: string; total: Amount }>
		};
	};
	const sum = (amounts: (Amount | undefined)[]) =>
		amounts.reduce((total, each) => total + (each?.cents ?? NaN), 0);

	it.each([{}, { category: 'Fir gifts' }, { label: 'market' }])(
		'adds a bar for each month up to the card: %j',
		async (filter) => {
			const { chart, data } = await chartOf('months', 'get_totals', {
				period: '2026-09..2026-12',
				...filter
			});
			expect(chart.months.map(({ month }) => month)).toEqual([
				'2026-09',
				'2026-10',
				'2026-11',
				'2026-12'
			]);
			expect(sum(chart.months.map(({ spent }) => spent))).toBe(data.spent.cents);
			expect(sum(chart.months.map(({ received }) => received))).toBe(data.received.cents);
			expect(chart.months.reduce((total, each) => total + each.transactions, 0)).toBe(
				(data as unknown as { transactions: number }).transactions
			);
			expect(chart.average).toMatchObject({
				months: 4,
				spent: euros(Math.round(data.spent.cents / 4))
			});
		}
	);

	it('draws no month before the first row, and none to come that holds nothing', async () => {
		const { chart } = await chartOf('months', 'get_totals', {
			period: '2026-07..2027-06',
			kind: 'expense'
		});
		expect(chart.months.map(({ month }) => month)).toEqual([
			'2026-09',
			'2026-10',
			'2026-11',
			'2026-12',
			'2027-01'
		]);
		// January still runs: it is drawn, and is in no average.
		expect(chart.months[4]).toEqual({ month: '2027-01', transactions: 0, spent: euros(0) });
		expect(chart.average).toEqual({
			months: 4,
			spent: euros(Math.round((1211 + 1211 + 3222 + 9233) / 4))
		});
	});

	it('draws an empty month after the first transaction, which is one where nothing was spent', () =>
		withRows([{ date: '2026-06-15', label: 'Book', cents: 900n }], async () => {
			const { chart } = await chartOf('months', 'get_totals', {
				period: '2026-07..2026-12',
				kind: 'expense'
			});
			expect(chart.months[0]).toEqual({ month: '2026-07', transactions: 0, spent: euros(0) });
			expect(chart.average).toEqual({
				months: 6,
				spent: euros(Math.round((1211 + 1211 + 3222 + 9233) / 6))
			});
		}));

	it('gives no average of months with a row it could not count', () =>
		withRows([{ date: '2026-10-03', label: 'Kiosk', cents: 500n, currency: 'GEL' }], async () => {
			const { chart } = await chartOf('months', 'get_totals', { period: '2026-09..2026-12' });
			expect(chart.months).toHaveLength(4);
			expect(chart).not.toHaveProperty('average');
		}));

	it('keeps a month to come that holds a row, so that the bars still add up', () =>
		withRows([{ date: '2027-03-02', label: 'Trip', cents: 7700n }], async () => {
			const { chart, data } = await chartOf('months', 'get_totals', {
				period: '2026-11..2027-06'
			});
			expect(chart.months.at(-1)).toMatchObject({ month: '2027-03', spent: euros(7700) });
			expect(sum(chart.months.map(({ spent }) => spent))).toBe(data.spent.cents);
		}));

	it('draws no budget for anything but one whole category', async () => {
		const ask = async (filter: object) =>
			(await chartOf('months', 'get_totals', { period: '2026-09..2026-12', ...filter })).chart
				.limit;
		for (const other of [
			{},
			{ category: 'Fir gifts' },
			{ category: 'Fir food', label: 'market' },
			{ category: 'Fir food', kind: 'income' }
		]) {
			expect(await ask(other)).toBeUndefined();
		}
	});

	it('draws no budget beside bars that count otherwise: an own transfer, an amount carried over', async () => {
		const asked = { period: '2026-10..2027-01', category: 'Fir food' };
		const limit = async () => (await chartOf('months', 'get_totals', asked)).chart.limit;
		// December holds the transfer to savings, in this category.
		expect(await limit()).toBeUndefined();
		const plain = { userId: fir.id, natureManual: 'transfer' as const };
		const moved = await prisma.transaction.findFirstOrThrow({ where: plain });
		await prisma.transaction.updateMany({ where: plain, data: { natureManual: null } });
		const set = (carryFromMonth: string | null) =>
			prisma.monthlyBudget.updateMany({ where: { userId: fir.id }, data: { carryFromMonth } });
		const inCurrency = (currency: string) =>
			prisma.monthlyBudget.updateMany({ where: { userId: fir.id }, data: { currency } });
		try {
			expect(await limit()).toEqual(euros(30011));
			await set('2026-10');
			expect(await limit()).toBeUndefined();
			await set(null);
			await inCurrency('USD');
			expect(await limit()).toBeUndefined();
			expect((await run('get_budgets', fir, { category: 'Fir food' })).data).toMatchObject({
				no_budget: 'its budget is in another currency'
			});
		} finally {
			await inCurrency('EUR');
			await set(null);
			await prisma.transaction.updateMany({
				where: { userId: fir.id, id: moved.id },
				data: { natureManual: 'transfer' }
			});
		}
	});

	it('gives the period before in place of fewer than three bars', async () => {
		const { chart, data } = await chartOf('before', 'get_totals', { period: '2026-12' });
		expect(chart.period).toMatchObject({ from: '2026-12-01', spent: data.spent });
		expect(chart.before).toEqual({
			from: '2026-11-01',
			to: '2026-11-30',
			spent: euros(3222),
			received: euros(0)
		});
		const two = await chartOf('before', 'get_totals', {
			period: '2026-11..2026-12',
			category: 'Fir gifts',
			kind: 'expense'
		});
		expect(two.chart.before).toEqual({
			from: '2026-09-01',
			to: '2026-10-31',
			spent: euros(2422)
		});
	});

	it('draws no budget of another member, even of the same name', async () => {
		const { id } = await prisma.monthlyBudget.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: oak.id,
				categoryName: 'Fir gifts',
				categoryNameKey: computeNameKey('Fir gifts'),
				amountCents: 12300n
			}
		});
		try {
			const { chart } = await chartOf('months', 'get_totals', {
				period: '2026-09..2026-12',
				category: 'Fir gifts'
			});
			expect(chart.limit).toBeUndefined();
		} finally {
			await prisma.monthlyBudget.deleteMany({ where: { userId: oak.id, id } });
		}
	});

	it('filters the period before as it does the one asked', async () => {
		const { chart } = await chartOf('before', 'get_totals', {
			period: '2026-12',
			category: 'Fir food',
			kind: 'expense'
		});
		// November's market, without its subscription, which is filed under gifts.
		expect(chart.before.spent).toEqual(euros(2011));
	});

	it('compares no period that has not begun', () =>
		withRows([{ date: '2027-01-03', label: 'Shoes', cents: 6000n }], async () => {
			expect((await run('get_totals', fir, { period: '2027-02' })).chart).toBeUndefined();
		}));

	it('stops both periods at the same day while one is running', () =>
		withRows(
			[
				{ date: '2027-01-03', label: 'Shoes', cents: 6000n },
				{ date: '2027-01-28', label: 'Coat', cents: 9000n }
			],
			async () => {
				const { chart, data } = await chartOf('before', 'get_totals', { period: '2027-01' });
				expect(data.spent).toEqual(euros(15000));
				expect(chart.period).toMatchObject({ to: '2027-01-15', spent: euros(6000) });
				expect(chart.before).toMatchObject({ to: '2026-12-15', spent: euros(3011 + 5011) });
			}
		));

	it('compares with nothing: an empty period, one to come, a row without a rate', async () => {
		const chart = async (period: string) => (await run('get_totals', fir, { period })).chart;
		expect(await chart('2026-09')).toBeUndefined();
		expect(await chart('2027-02')).toBeUndefined();
		expect(await chart('2020-01..2026-12')).toBeUndefined();
		for (const date of ['2026-12-29', '2026-11-29']) {
			await withRows([{ date, label: 'Kiosk', cents: 500n, currency: 'GEL' }], async () => {
				expect(await chart('2026-12')).toBeUndefined();
			});
		}
	});

	it('lists the rows a budget counts, the largest first', () =>
		withRows(
			[
				{ date: '2027-01-02', label: 'Ring', cents: 4000n },
				{ date: '2027-01-03', label: 'Book', cents: 1500n },
				{ date: '2027-01-04', label: 'To my savings', cents: 9000n, nature: 'transfer' },
				{ date: '2027-01-29', label: 'Scarf', cents: 2500n },
				{ date: '2027-01-05', label: 'Refund', cents: 99000n, type: 'income' }
			],
			async () => {
				const { id } = await prisma.monthlyBudget.create({
					data: {
						...DEFAULT_DENOMINATION,
						userId: fir.id,
						categoryName: 'Fir gifts',
						categoryNameKey: computeNameKey('Fir gifts'),
						amountCents: 10000n
					}
				});
				const { chart, data } = await chartOf('rows', 'get_budgets', { category: 'fir GIFTS' });
				await prisma.monthlyBudget.delete({ where: { id } });
				expect(data.budgets).toMatchObject([
					{ category: { name: 'Fir gifts' }, spent: euros(17000), over_budget_by: euros(7000) }
				]);
				expect(chart).toEqual({
					kind: 'rows',
					transactions: 4,
					largest: [
						{ date: '2027-01-04', label: { outside: 'To my savings' }, amount: euros(9000) },
						{ date: '2027-01-02', label: { outside: 'Ring' }, amount: euros(4000) },
						{ date: '2027-01-29', label: { outside: 'Scarf' }, amount: euros(2500) }
					]
				});
			}
		));

	it('gives one budget, or says there is none, and refuses what is no category', async () => {
		const one = await run('get_budgets', fir, { category: 'Fir food' });
		expect(one.data).toMatchObject({ budgets: [{ limit: euros(30011) }] });
		expect(one.href).toBe(
			'/transactions?category=Fir+food&from=2027-01-01&to=2027-01-31&type=expense'
		);
		const none = await run('get_budgets', fir, { category: 'Fir gifts' });
		expect(none.data).toHaveProperty('no_budget', 'no budget is set for this category');
		expect(none.data).not.toHaveProperty('budgets');
		expect(none.chart).toBeUndefined();
		expect(await run('get_budgets', fir)).toMatchObject({ href: '/budgets', chart: undefined });
		const reader = await readerOf(fir);
		expect(await runTool('get_budgets', { category: 'Oak food' }, reader)).toHaveProperty('error');
	});

	it('draws the balance from today to the last day, with the lowest of the card', async () => {
		const { chart, data } = await chartOf('balance', 'get_forecast', {});
		expect(chart.days).toHaveLength(91);
		expect(chart.days[0]).toEqual(data.today);
		// The subscription found in the past months, on its day, as Reports names it.
		expect(chart.days.filter(({ planned }) => planned)[0]).toMatchObject({
			date: '2027-01-20',
			planned: [
				{
					label: { outside: expect.stringMatching(/netstream/i) },
					kind: 'expense',
					amount: euros(1211)
				}
			]
		});
		expect(chart.days.at(-1)?.date).toBe(data.until);
		expect(Math.min(...chart.days.map(({ balance }) => balance.cents))).toBe(
			data.lowest.balance.cents
		);
	});

	it('names what is planned as Reports does, without the number of a card', () =>
		withRows(
			['2026-09', '2026-10', '2026-11', '2026-12'].map((month) => ({
				date: `${month}-25`,
				label: 'CB GYMCLUB 4242424242424242',
				cents: 3300n
			})),
			async () => {
				const { chart } = await chartOf('balance', 'get_forecast', {});
				const day = chart.days.find(({ date }) => date === '2027-01-25');
				expect(day?.planned).toEqual([
					{ label: { outside: 'Gymclub - Fir gifts' }, kind: 'expense', amount: euros(3300) }
				]);
			}
		));

	it('draws net worth from the start of the card to its end, a month at a time', async () => {
		const account = await prisma.netWorthAccount.findFirstOrThrow({
			where: { userId: fir.id, type: 'checking' }
		});
		const snapshot = await prisma.netWorthSnapshot.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: fir.id,
				accountId: account.id,
				type: 'checking',
				balanceCents: 50000n,
				capturedAt: day('2026-11-20')
			}
		});
		const year = await chartOf('worth', 'get_net_worth', { period: '2026' });
		const running = await chartOf('worth', 'get_net_worth', { period: '2026-12..2027-06' });
		await prisma.netWorthSnapshot.delete({ where: { id: snapshot.id } });
		// 900.11 less 100.11 in June, then 500.00 less 100.11.
		expect(year.chart.points.map(({ date, total }) => [date, total.cents])).toEqual([
			['2026-06-01', 80000],
			['2026-06-30', 80000],
			['2026-07-31', 80000],
			['2026-08-31', 80000],
			['2026-09-30', 80000],
			['2026-10-31', 80000],
			['2026-11-30', 39989],
			['2026-12-31', 39989]
		]);
		expect(year.data.start).toEqual(year.chart.points[0]);
		expect(year.data.end.total).toEqual(year.chart.points.at(-1)?.total);
		expect(running.chart.points.map(({ date }) => date)).toEqual([
			'2026-11-20',
			'2026-12-31',
			'2027-01-15'
		]);
	});
});

it('ends net worth where the card does, for a first balance on a last day and one dated ahead', async () => {
	const { id: userId } = await prisma.user.create({
		data: { email: `assistant-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'x' }
	});
	created.push(userId);
	const account = (name: string, balances: [string, bigint][]) =>
		prisma.netWorthAccount.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId,
				name,
				nameKey: computeNameKey(name),
				type: 'savings',
				balanceCents: balances[0][1],
				snapshots: {
					create: balances.map(([at, balanceCents]) => ({
						...DEFAULT_DENOMINATION,
						userId,
						type: 'savings',
						balanceCents,
						capturedAt: new Date(at)
					}))
				}
			}
		});
	await account('One', [['2026-06-30T10:00:00Z', 100000n]]);
	await account('Two', [
		['2026-06-30T10:05:00Z', 400000n],
		['2027-03-10T10:00:00Z', 900000n]
	]);
	const reader = await createReader(userId, '', 'en');
	const drawn = async (period: string) => {
		const answer = await runTool('get_net_worth', { period }, reader);
		if ('error' in answer || answer.chart?.kind !== 'worth') throw new Error('no curve');
		const { end } = answer.data as unknown as { end: { total: Amount } };
		expect(answer.chart.points.at(-1)?.total).toEqual(end.total);
		return answer.chart.points.map(({ date, total }) => [date, total.cents]);
	};
	expect(await drawn('2026-06')).toEqual([
		['2026-06-30', 100000],
		['2026-06-30', 500000]
	]);
	expect(await drawn('2026-06..2026-07')).toHaveLength(3);
	expect(await drawn('2027')).toEqual([
		['2026-06-30', 500000],
		['2027-01-15', 500000],
		['2027-02-28', 500000],
		['2027-03-31', 1000000]
	]);
});

it('draws a balance of today once, and one dated later this month on its day', async () => {
	const { id: userId } = await prisma.user.create({
		data: { email: `assistant-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'x' }
	});
	created.push(userId);
	const balance = (at: string, balanceCents: bigint) => ({
		...DEFAULT_DENOMINATION,
		userId,
		type: 'savings' as const,
		balanceCents,
		capturedAt: new Date(at)
	});
	const { id: accountId } = await prisma.netWorthAccount.create({
		data: {
			...DEFAULT_DENOMINATION,
			userId,
			name: 'One',
			nameKey: computeNameKey('One'),
			type: 'savings',
			balanceCents: 100000n,
			snapshots: { create: balance('2027-01-15T09:00:00Z', 100000n) }
		}
	});
	const drawn = async () => {
		const reader = await createReader(userId, '', 'en');
		const answer = await runTool('get_net_worth', { period: '2027-01' }, reader);
		if ('error' in answer || answer.chart?.kind !== 'worth') throw new Error('no curve');
		return answer.chart.points.map(({ date, total }) => [date, total.cents]);
	};
	expect(await drawn()).toEqual([['2027-01-15', 100000]]);
	await prisma.netWorthSnapshot.create({
		data: { ...balance('2027-01-20T09:00:00Z', 300000n), accountId }
	});
	expect(await drawn()).toEqual([
		['2027-01-15', 100000],
		['2027-01-20', 300000]
	]);
});

describe('where a row leads', () => {
	const hrefs = (rows: unknown, key: string) =>
		(rows as Record<string, { href?: string }>[]).map((row) => row[key].href);

	it('opens its own transactions, by the name the category is stored under', () =>
		withRows([{ date: '2026-12-03', label: 'Unknown', cents: 300n }], async () => {
			const { id: categoryId } = await prisma.category.findFirstOrThrow({
				where: { userId: fir.id, name: UNCLASSIFIED_CATEGORY }
			});
			await prisma.transaction.updateMany({
				where: { userId: fir.id, label: 'Unknown' },
				data: { categoryId }
			});
			const days = 'from=2026-12-01&to=2026-12-31&type=expense';
			const { data } = await run('get_totals', fir, { period: '2026-12' });
			const { list } = (data as { spent_by_category: { list: unknown } }).spent_by_category;
			expect(hrefs(list, 'category')).toEqual([
				`/transactions?category=Fir+gifts&${days}`,
				`/transactions?category=Fir+food&${days}`,
				`/transactions?category=${UNCLASSIFIED_CATEGORY}&${days}`
			]);
			const changed = (await run('compare_periods', fir)).data as Record<string, unknown>;
			expect(hrefs(changed.spending_that_changed_most, 'category')).toContain(
				`/transactions?category=Fir+gifts&${days}`
			);
			const shop = await run('get_totals', fir, { period: '2026-12', label: 'market' });
			expect(JSON.stringify(shop.data)).toContain(`?q=market&category=Fir+food&${days}`);
		}));

	it('opens the earlier period for a category with nothing in the later one', async () => {
		const { data } = await run('compare_periods', fir, { period: '2027-01', with: '2026-11' });
		const rows = (data as Record<string, unknown>).spending_that_changed_most;
		expect(hrefs(rows, 'category')).toEqual([
			'/transactions?category=Fir+food&from=2026-11-01&to=2026-11-15&type=expense'
		]);
	});

	it('opens the category of a budget, and the payments behind a bill by their ids', async () => {
		const { budgets } = (await run('get_budgets', fir)).data as Record<string, unknown>;
		expect(hrefs(budgets, 'category')).toEqual([
			'/transactions?category=Fir+food&from=2027-01-01&to=2027-01-31&type=expense'
		]);
		const bills = (await run('get_recurring_payments', fir)).data as Record<string, unknown>;
		const [href] = hrefs(bills.still_to_come, 'name');
		const ids = new URL(href!, 'http://localhost').searchParams.get('ids')!.split(',');
		const rows = await prisma.transaction.findMany({
			where: { userId: fir.id, id: { in: ids } },
			select: { label: true }
		});
		expect(rows).toHaveLength(4);
		expect(new Set(rows.map(({ label }) => label))).toEqual(new Set(['Fir netstream']));
	});

	it.each(NAMES)('is never told to the model: %s', async (name) => {
		const told = new CardWriter('2027-01-15').write((await run(name, fir)).data);
		expect(told).not.toMatch(/href|\/transactions/);
	});
});

it('reads no other range once the question is stopped', async () => {
	const leave = new AbortController();
	const reader = await createReader(fir.id, '', 'en', { signal: leave.signal });
	await runTool('get_totals', { period: '2026-12' }, reader);
	leave.abort();
	await expect(runTool('get_totals', { period: '2026-10' }, reader)).rejects.toThrow();
});

it('offers the model the categories of the member, and no other', async () => {
	const tools = JSON.stringify(toolsFor(await readerOf(fir)));
	expect(tools).toContain('"enum":["Fir food","Fir gifts"');
	expect(tools).not.toContain('Oak');
});

it('carries a question from the model to the rows and back, with one member in it', async () => {
	let turn = 0;
	const host = await fakeHost({
		'/api/version': version,
		'/api/tags': tags(),
		'/api/chat': (_req, res) => {
			const message =
				turn++ === 0
					? {
							role: 'assistant',
							content: '',
							tool_calls: [
								{ function: { name: 'find_transactions', arguments: ASKED.find_transactions } }
							]
						}
					: { role: 'assistant', content: 'The largest is REF1, 50.11 EUR.' };
			res
				.writeHead(200, { 'Content-Type': 'application/json' })
				.end(JSON.stringify({ message, done: true, done_reason: 'stop' }));
		}
	});
	const answer = await answerQuestion(
		{
			userId: fir.id,
			epoch: assistantEpoch(fir.id),
			question: 'What was my biggest expense in December?',
			locale: 'en',
			signal: new AbortController().signal
		},
		() => {},
		envFor(host)
	);
	expect(answer).toMatchObject({
		kind: 'text',
		segments: [
			{ text: 'The largest is ' },
			{ kind: 'label', text: 'Fir toys and cake' },
			{ text: ', ' },
			{ kind: 'amount', amount: euros(5011) },
			{ text: '.' }
		]
	});
	const sent = JSON.stringify(host.requests);
	expect(sent).not.toMatch(/Oak|toys and cake/);
});

/** The window reads `data` by its keys, which no type holds: a key renamed here turns this red. */
describe('the visual of each card', () => {
	const DRAWN: [ToolName, Record<string, unknown>, VisualKind][] = [
		['get_totals', { period: '2026-12' }, 'cash'],
		['get_totals', { period: '2026-12', kind: 'expense' }, 'split'],
		['get_totals', { period: '2026-12', category: 'gifts' }, 'figure'],
		['get_totals', { period: '2026-09..2026-12', category: 'gifts' }, 'months'],
		['compare_periods', ASKED.compare_periods, 'compare'],
		['find_transactions', ASKED.find_transactions, 'list'],
		['get_budgets', {}, 'budgets'],
		['get_budgets', { category: 'food' }, 'budget'],
		['get_recurring_payments', {}, 'bills'],
		['get_forecast', {}, 'forecast'],
		['get_net_worth', {}, 'networth'],
		['get_goals', {}, 'goal']
	];

	it.each(DRAWN)('%s %o is drawn as %s', async (tool, asked, kind) => {
		const card = { tool, ...(await run(tool, fir, ownOf(fir, asked))) };
		const visual = readVisual(card, { today: '2027-01-15' });
		expect(visual.kind).toBe(kind);
		expect(visual.drawing === undefined).toBe(kind === 'figure');
		const said = JSON.stringify(visual);
		expect(said).not.toMatch(/undefined|NaN|null|Invalid/);
		expect(said).not.toContain('""');
	});

	it('draws the net worth over a year as a curve, once it moves', async () => {
		const own = { userId: fir.id, account: { name: `${fir.mark} current` } };
		const drawn = async () =>
			readVisual(
				{ tool: 'get_net_worth', ...(await run('get_net_worth', fir, { period: '2026' })) },
				{ today: '2027-01-15' }
			);
		expect((await drawn()).drawing).toBeUndefined();
		const { accountId } = await prisma.netWorthSnapshot.findFirstOrThrow({ where: own });
		const { id } = await prisma.netWorthSnapshot.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: fir.id,
				accountId,
				type: 'checking',
				balanceCents: 100_000n,
				capturedAt: day('2026-08-01')
			}
		});
		try {
			expect(await drawn()).toMatchObject({ kind: 'networth', drawing: { kind: 'curve' } });
		} finally {
			await prisma.netWorthSnapshot.delete({ where: { id } });
		}
	});

	it('draws what the payments of the month cost in a year', async () => {
		const card = {
			tool: 'get_recurring_payments' as const,
			...(await run('get_recurring_payments', fir))
		};
		const visual = readVisual(card, { today: '2027-01-15', yearly: true });
		expect(visual).toMatchObject({ kind: 'subs', drawing: { kind: 'bars' } });
	});
});

it('a list too long for a card keeps what needs attention', async () => {
	const many = Array.from({ length: CARD_LIST }, (_, index) => `${fir.mark} a${10 + index}`);
	const own = { ...DEFAULT_DENOMINATION, userId: fir.id };
	const last = `${fir.mark} z`;
	await withRows([{ date: '2027-01-02', label: `${fir.mark} ring`, cents: 9000n }], async () => {
		await prisma.monthlyBudget.createMany({
			data: [...many, `${fir.mark} gifts`].map((name) => ({
				...own,
				categoryName: name,
				categoryNameKey: computeNameKey(name),
				amountCents: 1000n
			}))
		});
		await prisma.savingsGoal.createMany({
			data: [...many, last].map((name) => ({
				...own,
				name,
				targetAmountCents: 100_000n,
				createdAt: day('2026-01-01'),
				...(name === last && { targetDate: day('2026-06-01') })
			}))
		});
		try {
			const { data: budgets } = await run('get_budgets', fir, {});
			const { data: goals } = await run('get_goals', fir, {});
			// One more of each is the fixture's own.
			expect(budgets).toMatchObject({ budgets_in_all: CARD_LIST + 2 });
			expect(goals).toMatchObject({ goals_in_all: CARD_LIST + 2 });
			const first = readVisual(
				{ tool: 'get_budgets', data: budgets, href: '/budgets' },
				{ today: '2027-01-15' }
			);
			expect(first).toMatchObject({
				figure: '1 over',
				beside: `of ${CARD_LIST + 2}`,
				drawing: { rows: [{ label: `${fir.mark} gifts`, over: true }, {}, {}] }
			});
			const asked = await run('get_goals', fir, {}, 'Where is a24?');
			expect(asked.data).toMatchObject({
				goals: [
					{ goal: { name: `${fir.mark} a24` }, asked_about: true },
					{ goal: { name: last } },
					...Array(13).fill({})
				]
			});
			expect(goals).toMatchObject({
				goals: [{ goal: { name: last }, status: 'behind schedule' }, ...Array(14).fill({})]
			});
		} finally {
			await prisma.savingsGoal.deleteMany({
				where: { userId: fir.id, name: { in: [...many, last] } }
			});
			await prisma.monthlyBudget.deleteMany({
				where: { userId: fir.id, NOT: { categoryName: `${fir.mark} food` } }
			});
		}
	});
});
