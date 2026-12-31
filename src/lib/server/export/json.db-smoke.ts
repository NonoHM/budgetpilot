import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { prisma } from '$lib/server/db';
import { API_ROUTES } from '$lib/server/api/contract';
import { readAccounts, readNotes, readTransactions } from '$lib/server/api/readers';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { requestEvent } from '$lib/testing/requestEvent';
import { GET } from '../../../routes/transactions/export/+server';

// db-smoke's `$env` is an empty stub: the limiter's keys and the log's pseudonyms need this secret.
env.RATE_LIMIT_HASH_SECRET ??= 'f6'.repeat(32);

/**
 * The JSON export through its route, on a real engine, against what the API answers for the same
 * member: the two are one contract (#1725).
 */

interface Member {
	id: string;
	euros: string;
}
let mine: Member;
let theirs: Member;

async function member(name: string): Promise<Member> {
	const { id } = await prisma.user.create({
		data: { email: `${name}-${crypto.randomUUID()}@example.test`, passwordHash: 'x' }
	});
	const account = (suffix: string, currency: string, exponent: number) =>
		prisma.account.create({
			data: { userId: id, name: `${name} ${suffix}`, source: 'csv', currency, exponent }
		});
	const [euros, yen] = [await account('euros', 'EUR', 2), await account('yen', 'JPY', 0)];
	await account('unused', 'EUR', 2);
	const category = (label: string) =>
		prisma.category.create({ data: { userId: id, name: label, nameKey: computeNameKey(label) } });
	const [food, home] = [await category('Food'), await category('Home')];
	const none = await category(UNCLASSIFIED_CATEGORY);
	await prisma.categoryNatureMapping.create({
		data: { userId: id, categoryName: 'Home', categoryNameKey: 'home', nature: 'investment' }
	});
	const tag = (label: string) =>
		prisma.tag.create({
			data: { userId: id, name: label, nameKey: label, colorToken: 'sky' }
		});
	const [work, abroad] = [await tag('work'), await tag('abroad')];
	const euro = {
		userId: id,
		source: 'csv',
		type: 'expense',
		accountId: euros.id,
		currency: 'EUR',
		exponent: 2
	};
	await prisma.transaction.create({
		data: {
			...euro,
			categoryId: food.id,
			date: new Date('2026-07-03'),
			label: `=${name} "shop" é\u2028`,
			// Stored as a magnitude: the sign of the file comes from the type.
			amountCents: 1250n,
			// A bank's text: its number is shortened, as the API does.
			notes: 'card 4242 4242 4242 4242',
			tags: { create: [{ tagId: work.id }, { tagId: abroad.id }] }
		}
	});
	await prisma.transaction.create({
		data: {
			...euro,
			categoryId: home.id,
			date: new Date('2026-07-02'),
			label: `${name} split`,
			amountCents: -3000n,
			splits: {
				create: [
					{ categoryId: food.id, amountCents: -1000n, position: 0, note: 'bread' },
					{ categoryId: home.id, amountCents: -2000n, position: 1 }
				]
			}
		}
	});
	await prisma.transaction.create({
		data: {
			...euro,
			type: 'income',
			accountId: yen.id,
			categoryId: none.id,
			date: new Date('2026-07-01'),
			label: `${name} refund`,
			memberNote: 'to share',
			amountCents: 1200n,
			currency: 'JPY',
			exponent: 0
		}
	});
	return { id, euros: euros.id };
}

const ask = async (query = '') =>
	(await GET(
		requestEvent({
			locals: { user: { id: mine.id } },
			url: new URL(`http://localhost/transactions/export?format=json${query}`)
		}) as never
	)) as Response;
const read = async (query = '') => JSON.parse(await (await ask(query)).text());

const everything = { limit: 100 } as never;
const caller = () => ({ userId: mine.id }) as never;
/** As the API sends it: through the schema of its route. */
const sent = async () => ({
	accounts: API_ROUTES['/api/v1/accounts'].GET.response.parse(await readAccounts(caller())).data,
	transactions: API_ROUTES['/api/v1/transactions'].GET.response.parse(
		await readTransactions(caller(), everything)
	).data,
	notes: API_ROUTES['/api/v1/notes'].GET.response.parse(await readNotes(caller(), everything)).data
});

beforeAll(async () => {
	mine = await member('mine');
	theirs = await member('theirs');
});

describe('the JSON export', () => {
	it('holds the rows of the API, and nothing beside them', async () => {
		const api = await sent();
		const file = await read();
		expect(Object.keys(file)).toEqual([
			'schema',
			'exportedAt',
			'accounts',
			'transactions',
			'notes'
		]);
		expect(file.schema).toBe('budgetpilot-transactions/v1');
		expect(new Date(file.exportedAt).toISOString()).toBe(file.exportedAt);
		expect(file.transactions).toEqual(api.transactions);
		expect(file.notes).toEqual(api.notes);
		// Only the accounts a row belongs to.
		expect(file.accounts).toEqual(api.accounts.filter(({ name }) => name !== 'mine unused'));
	});

	it('keeps signs, currencies and characters', async () => {
		const { transactions, notes } = await read();
		expect(
			transactions.map((row: Record<string, unknown>) => [
				row.date,
				row.label,
				row.amount,
				row.currency,
				row.category,
				row.tags
			])
		).toEqual([
			['2026-07-03', '=mine "shop" é\u2028', '-12.50', 'EUR', 'Food', ['abroad', 'work']],
			['2026-07-02', 'mine split', '-30.00', 'EUR', 'Home', []],
			['2026-07-01', 'mine refund', '1200', 'JPY', null, []]
		]);
		expect(
			notes.map((row: Record<string, unknown>) => [row.note, row.ownNote, row.splits])
		).toEqual([
			['card 4242…', null, []],
			[null, null, ['bread', null]],
			// On a row with no text of the bank.
			[null, 'to share', []]
		]);
	});

	it('is named and typed as JSON', async () => {
		const { headers } = await ask();
		expect(headers.get('content-type')).toBe('application/json');
		expect(headers.get('content-disposition')).toMatch(/\d{4}-\d\d-\d\d\.json"$/);
	});

	it.each(['&category=Food', '&q=split'])('keeps a split whole under %s', async (filter) => {
		const split = (await read(filter)).transactions.find(
			({ label }: { label: string }) => label === 'mine split'
		);
		expect(split.amount).toBe('-30.00');
		expect(split.splits).toEqual([
			{ category: 'Food', amount: '-10.00', nature: 'spending' },
			{ category: 'Home', amount: '-20.00', nature: 'investment' }
		]);
	});

	it('is a whole document with no transaction in it', async () => {
		expect(await read('&q=nothing-like-this')).toMatchObject({
			accounts: [],
			transactions: [],
			notes: []
		});
	});

	it("holds nothing of another member, even with their account's id", async () => {
		expect(await read(`&account=${theirs.euros}`)).toMatchObject({
			accounts: [],
			transactions: [],
			notes: []
		});
		expect(await (await ask()).text()).not.toContain('theirs');
	});
});
