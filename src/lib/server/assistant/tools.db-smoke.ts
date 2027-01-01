import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
import { CardWriter } from './card';
import { createReader, runTool, TOOLS, toolsFor, type ToolName } from './tools';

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

	/** Rows of one test, taken back after it. */
	async function withRows(
		rows: { date: string; label: string; cents: bigint; type?: string; currency?: string }[],
		check: () => Promise<void>
	) {
		const { id: accountId } = await prisma.account.findFirstOrThrow({ where: { userId: fir.id } });
		const { id: categoryId } = await prisma.category.findFirstOrThrow({
			where: { userId: fir.id, name: 'Fir gifts' }
		});
		const ids = rows.map(() => crypto.randomUUID());
		await prisma.transaction.createMany({
			data: rows.map(({ date, label, cents, type = 'expense', currency = 'EUR' }, index) => ({
				...DEFAULT_DENOMINATION,
				currency,
				id: ids[index],
				userId: fir.id,
				accountId,
				categoryId,
				date: day(date),
				label,
				labelFolded: foldForSearch(label),
				amountCents: cents,
				type,
				source: 'import'
			}))
		});
		try {
			await check();
		} finally {
			await prisma.transaction.deleteMany({ where: { userId: fir.id, id: { in: ids } } });
		}
	}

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
		expect((data as { accounts: unknown[] }).accounts).toMatchObject([
			{ type: 'checking', asked_about: undefined },
			{ type: 'loan or debt', asked_about: true }
		]);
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
