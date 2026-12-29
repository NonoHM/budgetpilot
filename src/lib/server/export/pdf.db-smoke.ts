import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { formatMoney, money } from '$lib/domain/money';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { readPdf, type ReadPdf } from '$lib/testing/pdf';
import { requestEvent } from '$lib/testing/requestEvent';
import { load as reportsLoad } from '../../../routes/reports/+page.server';
import { load as transactionsLoad } from '../../../routes/transactions/+page.server';
import { GET } from '../../../routes/transactions/export/+server';

// db-smoke's `$env` is an empty stub: the limiter's keys and the log's pseudonyms need this secret.
env.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);

/**
 * The PDF against the screens, through their routes on a real engine (#1722): its totals are those of
 * the Transactions list for the same address, whatever the currency, the split or the transfer.
 */
const createdUserIds: string[] = [];
let mine: Awaited<ReturnType<typeof member>>;
let theirs: Awaited<ReturnType<typeof member>>;

async function member(name: string) {
	const { id: userId } = await prisma.user.create({
		data: { email: `${name}-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
	});
	createdUserIds.push(userId);
	const account = async (label: string, currency = 'EUR', exponent = 2) =>
		(
			await prisma.account.create({
				data: { userId, name: `${name} ${label}`, source: 'csv', currency, exponent }
			})
		).id;
	const category = async (label: string) =>
		(
			await prisma.category.create({
				data: { userId, name: label, nameKey: computeNameKey(label) }
			})
		).id;
	const accounts = {
		euros: await account('euros'),
		savings: await account('savings'),
		yen: await account('yen', 'JPY', 0),
		lira: await account('lira', 'TRY', 2)
	};
	const [food, home, pay] = [await category('Food'), await category('Home'), await category('Pay')];
	const { id: tag } = await prisma.tag.create({
		data: { userId, name: 'work', nameKey: 'work', colorToken: 'sky' }
	});
	// Yen convert at this rate; nothing says what a lira is worth, so its row is left out.
	await prisma.memberRate.create({
		data: { userId, currency: 'JPY', date: new Date('2026-07-01T00:00:00.000Z'), rate: '160' }
	});
	const row = (day: string, label: string, amountCents: bigint, over: object = {}) =>
		prisma.transaction.create({
			data: {
				userId,
				accountId: accounts.euros,
				categoryId: food,
				source: 'csv',
				type: amountCents < 0n ? 'expense' : 'income',
				date: new Date(`2026-07-${day}T00:00:00.000Z`),
				label,
				amountCents,
				currency: 'EUR',
				exponent: 2,
				...over
			}
		});
	await row('02', `${name} market`, -1250n, { tags: { create: [{ tagId: tag }] } });
	// Stored as a magnitude, as an import does: the type makes it an expense.
	await row('03', `${name} imported`, 990n, { type: 'expense' });
	await row('04', `${name} split`, -3000n, {
		splits: {
			create: [
				{ categoryId: food, amountCents: -1000n, position: 0 },
				{ categoryId: home, amountCents: -2000n, position: 1 }
			]
		}
	});
	await row('05', `${name} refund`, 400n);
	await row('06', `${name} pay`, 200000n, { categoryId: pay });
	await row('07', `${name} to savings`, -50000n, { natureManual: 'transfer', categoryId: home });
	await row('08', `${name} hotel`, -16000n, {
		accountId: accounts.yen,
		categoryId: home,
		currency: 'JPY',
		exponent: 0
	});
	await row('09', `${name} bazaar`, -7700n, {
		accountId: accounts.lira,
		currency: 'TRY'
	});
	return { userId, ...accounts, tag };
}

const event = (path: string) =>
	requestEvent({
		locals: { user: { id: mine.userId } },
		url: new URL(`http://localhost${path}`)
	}) as never;

async function exported(search = ''): Promise<ReadPdf> {
	const response = await GET(event(`/transactions/export?format=pdf${search}`));
	expect(response.headers.get('content-type')).toBe('application/pdf');
	return readPdf(new Uint8Array(await response.arrayBuffer()));
}

const euros = (cents: number) =>
	formatMoney(money(cents, 'EUR', 2), { locale: 'en', signDisplay: 'exceptZero' });
const figuresOf = ({ text }: ReadPdf) =>
	['Expenses', 'Income'].map((label) => text[text.indexOf(`P ${label}`) + 1].slice(2));
const cents = (text: string) => Math.round(Number(text.replace(/[€,+]/g, '') || 0) * 100);

beforeAll(async () => {
	mine = await member('mine');
	theirs = await member('theirs');
});
afterAll(async () => {
	await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
	await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
});

describe('the PDF export', () => {
	it('holds the totals, where they went, then each line in its own currency', async () => {
		const read = await exported();
		expect(read.text).toEqual([
			'H1 Transactions',
			'P Jul 2 – 9, 2026',
			'P Expenses',
			'P -€652.40',
			'P Income',
			'P +€2,004.00',
			'P ≈ 1 item in JPY is converted at the rate of its date.',
			'P 1 item in TRY is not in these totals.',
			'H2 By category',
			'H2 8 transactions'
		]);
		const [categories, lines] = read.tables;
		expect(categories).toEqual([
			['Category', 'Expenses', 'Income'],
			['Home', '-€120.00', ''],
			['Food', '-€32.40', '+€4.00'],
			['Pay', '', '+€2,000.00'],
			['Transfers between accounts', '-€500.00', '']
		]);
		expect(lines.slice(0, 3)).toEqual([
			['Date', 'Label', 'Category', 'Account', 'Amount'],
			['07/09/2026', 'mine bazaar', 'Food', 'mine lira', '-TRY 77.00'],
			['07/08/2026', 'mine hotel', 'Home', 'mine yen', '-¥16,000']
		]);
		expect(lines).toContainEqual([
			'07/04/2026',
			'mine split',
			'Home (2/2)',
			'mine euros',
			'-€20.00'
		]);
		expect(lines).toHaveLength(10);
	});

	it.each([
		'',
		'&type=expense',
		'&type=income',
		'&category=Food',
		'&category=Home',
		'&split=split',
		'&q=mine',
		'&q=hotel',
		'&q=split&category=Home',
		'&from=2026-07-03&to=2026-07-08',
		'&tag=TAG',
		'&account=YEN',
		'&account=LIRA'
	])('has the totals of the screen, and columns that add up to them, for « %s »', async (given) => {
		const search = given
			.replace('TAG', mine.tag)
			.replace('YEN', mine.yen)
			.replace('LIRA', mine.lira);
		const screen = (await transactionsLoad(event(`/transactions?${search.slice(1)}`))) as {
			filteredTotals: { expenseCents: number; incomeCents: number };
			pagination: { totalTransactions: number };
		};
		const read = await exported(search);
		const { expenseCents, incomeCents } = screen.filteredTotals;
		expect(screen.pagination.totalTransactions).toBeGreaterThan(0);
		expect(figuresOf(read)).toEqual([euros(-expenseCents), euros(incomeCents)]);
		if (read.tables.length > 1) {
			const sums = [1, 2].map((column) =>
				read.tables[0].slice(1).reduce((sum, row) => sum + cents(row[column]), 0)
			);
			expect(sums).toEqual([-expenseCents, incomeCents].map((value) => value || 0));
		}
	});

	// The list counts a transfer, the reports do not: its own row is the difference, over one period.
	it('has the totals of the reports once its transfers are taken out', async () => {
		const period = 'from=2026-07-01&to=2026-07-31';
		const { report } = (await reportsLoad(event(`/reports?period=custom&${period}`))) as {
			report: { expenseCents: number; incomeCents: number };
		};
		const rows = (await exported(`&${period}`)).tables[0].slice(1);
		const others = rows.filter(([name]) => name !== 'Transfers between accounts');
		expect(others).toHaveLength(rows.length - 1);
		const sum = (column: number) => others.reduce((total, row) => total + cents(row[column]), 0);
		expect([-sum(1), sum(2)]).toEqual([report.expenseCents, report.incomeCents]);
	});

	it('names the one account and leaves its column out', async () => {
		const read = await exported(`&account=${mine.yen}`);
		expect(read.text[1]).toBe('P Jul 8, 2026 · mine yen');
		expect(read.tables.at(-1)?.[0]).toEqual(['Date', 'Label', 'Category', 'Amount']);
	});

	it("gives nothing for another member's account or tag, and says so without its name", async () => {
		for (const search of [`&account=${theirs.euros}`, `&tag=${theirs.tag}`]) {
			const read = await exported(search);
			expect(read.tables).toEqual([]);
			expect(read.text).toContain('P No transaction to export');
			expect(read.text[1]).toContain('?');
			expect(read.text.join(' ')).not.toMatch(/theirs|work/);
		}
	});
});
