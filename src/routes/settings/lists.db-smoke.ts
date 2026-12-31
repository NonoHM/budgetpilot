import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { TAG_COLOR_TOKENS } from '$lib/domain/tags';
import * as m from '$lib/paraglide/messages';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { requestEvent } from '$lib/testing/requestEvent';
import { rowsRead } from '$lib/testing/rowsRead';

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly.'
	);
}

/**
 * #1909: the four lists of the « Data » tab, each on its own page. 200 tags, 50 mappings, 40
 * remembered accounts and 30 accounts made the tab 43 screens high at 1280, all of it read by every
 * tab. Counted in rows, on a real engine, through each route's own `load`.
 */

env.TOTP_ENCRYPTION_KEY = 'c1'.repeat(32);
env.RATE_LIMIT_HASH_SECRET = 'b8'.repeat(32);
(globalThis as Record<string, unknown>).__APP_VERSION__ = 'db-smoke';

const TAGS = 120;
const ACTIVE = 48;
const ARCHIVED = 12;
const MAPPINGS = 60;
const REMEMBERED = 60;
const stamp = `${Date.now()}`;
const pad = (n: number) => String(n).padStart(3, '0');

let alice: string;
let bob: string;

const LISTED = [prisma.tag, prisma.account, prisma.columnMapping, prisma.rememberedAccount];

type Paged = { paging: { page: number; total: number; totalPages: number } };
const PAGES = {
	'': () => import('./+page.server'),
	'/tags': () => import('./tags/+page.server'),
	'/accounts': () => import('./accounts/+page.server'),
	'/remembered-columns': () => import('./remembered-columns/+page.server'),
	'/remembered-accounts': () => import('./remembered-accounts/+page.server')
};
type Route = keyof typeof PAGES;

async function open<T>(route: Route, userId: string, search = ''): Promise<T & Paged> {
	const { load } = await PAGES[route]();
	return (await (load as (event: unknown) => Promise<unknown>)(
		requestEvent({
			cookies: { get: () => undefined },
			locals: { user: { id: userId, email: 'x@budgetpilot.invalid', role: 'USER' } },
			url: new URL(`http://localhost/settings${route}${search}`)
		})
	)) as T & Paged;
}

async function newMember(name: string): Promise<string> {
	const { id } = await prisma.user.create({
		data: { email: `lists-${name}-${stamp}@example.test`, passwordHash: 'x', role: 'USER' },
		select: { id: true }
	});
	return id;
}

const account = (userId: string, name: string, archivedAt: Date | null = null) => ({
	userId,
	name,
	nameKey: computeNameKey(name),
	source: 'csv',
	currency: 'EUR',
	exponent: 2,
	archivedAt
});

async function seed(userId: string, owner: string, share: number) {
	const upTo = (n: number) => Array.from({ length: Math.ceil(n * share) }, (_, i) => i);
	const tag = (name: string, i: number) => ({
		userId,
		name,
		nameKey: computeNameKey(name),
		colorToken: TAG_COLOR_TOKENS[i % TAG_COLOR_TOKENS.length]
	});
	await prisma.tag.createMany({
		data: [
			...upTo(TAGS - 1).map((i) => tag(`Tag ${owner} ${pad(i)}`, i)),
			tag(`Écharpe ${owner}`, 0)
		]
	});
	await prisma.account.createMany({
		data: [
			...upTo(ACTIVE).map((i) => account(userId, `Account ${owner} ${pad(i)}`)),
			// Names that sort before every active one: only « archived » puts them last.
			...upTo(ARCHIVED).map((i) =>
				account(userId, `AAA closed ${owner} ${pad(i)}`, new Date('2026-05-01'))
			),
			{ ...account(userId, 'Compte manuel'), source: 'manual' }
		]
	});
	await prisma.columnMapping.createMany({
		data: upTo(MAPPINGS).map((i) => ({
			userId,
			fingerprint: `${owner}-${pad(i)}`.padEnd(64, '0'),
			matchBy: 'name',
			dateColumn: 'date',
			labelColumn: `Libellé ${owner} ${pad(i)}`,
			amountColumn: 'montant',
			columnCount: 4,
			createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000)
		}))
	});
	const first = await prisma.account.findFirstOrThrow({
		where: { userId, name: `Account ${owner} 000` },
		select: { id: true }
	});
	await prisma.rememberedAccount.createMany({
		data: upTo(REMEMBERED).map((i) => ({
			userId,
			identifierKey: `${owner}-${stamp}-${pad(i)}`.padEnd(64, '0'),
			fragment: `0${pad(i)}`,
			accountId: first.id,
			rememberedAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000)
		}))
	});
	return first.id;
}

beforeAll(async () => {
	alice = await newMember('alice');
	bob = await newMember('bob');
	const aliceAccount = await seed(alice, 'alice', 1);
	await seed(bob, 'bob', 0.1);
	const category = await prisma.category.create({
		data: { userId: alice, name: 'Food', nameKey: computeNameKey('Food') },
		select: { id: true }
	});
	const tagged = await prisma.tag.findFirstOrThrow({
		where: { userId: alice, name: 'Tag alice 001' }
	});
	for (const day of [1, 2, 3]) {
		await prisma.transaction.create({
			data: {
				userId: alice,
				accountId: aliceAccount,
				categoryId: category.id,
				currency: 'EUR',
				exponent: 2,
				date: new Date(Date.UTC(2026, 3, day)),
				label: `WALK ${day}`,
				amountCents: -100n,
				type: 'expense',
				source: 'csv',
				tags: { create: { tagId: tagged.id } }
			}
		});
	}
});

afterAll(async () => {
	await prisma.transaction.deleteMany({ where: { userId: alice } });
	await prisma.user.deleteMany({ where: { id: { in: [alice, bob] } } });
});

describe('the « Data » tab', () => {
	it('says how many rows each list holds, and reads none of them', async () => {
		const { answer, rows } = await rowsRead(LISTED, () =>
			open<{ lists: unknown }>('', alice, '?view=data')
		);
		expect(answer.lists).toEqual({
			tags: TAGS,
			accounts: ACTIVE + ARCHIVED,
			columnMappings: MAPPINGS,
			rememberedAccounts: REMEMBERED
		});
		// The one account with transactions, which the export dialog of this tab offers.
		expect(rows).toBe(1);
	});

	it('counts nothing on the other tabs', async () => {
		const { answer, rows } = await rowsRead(LISTED, () => open<{ lists: unknown }>('', alice));
		expect({ lists: answer.lists, rows }).toEqual({ lists: null, rows: 0 });
	});
});

describe.each([
	{ route: '/tags', list: 'tags', total: TAGS },
	{ route: '/remembered-columns', list: 'columnMappings', total: MAPPINGS },
	{ route: '/remembered-accounts', list: 'rememberedAccounts', total: REMEMBERED },
	{ route: '/accounts', list: 'accounts', total: ACTIVE + ARCHIVED }
] as const)('/settings$route', ({ route, list, total }) => {
	type Listed = Record<string, { id: string }[]>;

	it('reads the fifty rows of its page and no other', async () => {
		const { answer, rows } = await rowsRead(LISTED, () => open<Listed>(route, alice));
		expect(answer[list]).toHaveLength(50);
		expect(answer.paging.total).toBe(total);
		expect(rows).toBe(50);
	});

	it('shows every row once over its pages, and only the member own rows', async () => {
		const [one, two, three] = await Promise.all(
			['?page=1', '?page=2', '?page=3'].map((page) => open<Listed>(route, alice, page))
		);
		const pages = total > 100 ? [one, two, three] : [one, two];
		const ids = pages.flatMap((page) => page[list].map(({ id }) => id));
		expect(new Set(ids).size).toBe(total);
		const mine = await Promise.all(
			LISTED.map((delegate) =>
				(delegate as typeof prisma.tag).count({ where: { userId: alice, id: { in: ids } } })
			)
		);
		expect(Math.max(...mine)).toBe(total);
	});

	it('finds nothing of another member', async () => {
		const found = await open<Listed>(route, alice, '?q=bob');
		expect({ rows: found[list], total: found.paging.total }).toEqual({ rows: [], total: 0 });
	});
});

describe('what a search finds', () => {
	it('a tag whatever its capitals and accents, with its transactions counted', async () => {
		type Tags = { tags: { name: string; transactionCount: number }[] };
		expect((await open<Tags>('/tags', alice, '?q=echarpe')).tags).toMatchObject([
			{ name: 'Écharpe alice', transactionCount: 0 }
		]);
		expect((await open<Tags>('/tags', alice, '?q=TAG+ALICE+001')).tags).toMatchObject([
			{ name: 'Tag alice 001', transactionCount: 3 }
		]);
	});

	it('columns by the name of any of them', async () => {
		const found = await open<{ columnMappings: { columns: { label: string } }[] }>(
			'/remembered-columns',
			alice,
			'?q=libelle+alice+007'
		);
		expect(found.columnMappings.map(({ columns }) => columns.label)).toEqual(['Libellé alice 007']);
	});

	it('a remembered account by its last four or by the account it goes to', async () => {
		type Remembered = { rememberedAccounts: { fragment: string }[] };
		const byNumber = await open<Remembered>('/remembered-accounts', alice, '?q=0007');
		expect(byNumber.rememberedAccounts.map(({ fragment }) => fragment)).toEqual(['0007']);
		const byName = await open<Remembered>('/remembered-accounts', alice, '?q=account+alice+000');
		expect(byName.paging.total).toBe(REMEMBERED);
	});
});

describe('/settings/accounts', () => {
	type Accounts = {
		accounts: { displayName: string; archived: boolean; generic: boolean }[];
		invitation: boolean;
	};

	it('keeps the archived ones last on every engine, across the pages', async () => {
		const first = await open<Accounts>('/accounts', alice);
		const second = await open<Accounts>('/accounts', alice, '?page=2');
		const archived = [...first.accounts, ...second.accounts].map((row) => row.archived);
		expect(archived).toEqual([...Array(ACTIVE).fill(false), ...Array(ARCHIVED).fill(true)]);
		// The page turns in the middle of them, by name.
		expect(first.accounts.at(-1)?.displayName).toBe('AAA closed alice 001');
		expect(second.accounts[0].displayName).toBe('AAA closed alice 002');
		const searched = await open<Accounts>('/accounts', alice, '?q=alice+000');
		expect(searched.accounts.map(({ displayName }) => displayName)).toEqual([
			'Account alice 000',
			'AAA closed alice 000'
		]);
	});

	it('finds an account by the digits its row shows', async () => {
		await prisma.account.create({
			data: { ...account(bob, 'Livret numbered'), discriminant: '8642' }
		});
		const found = await open<Accounts>('/accounts', bob, '?q=8642');
		expect(found.accounts.map(({ displayName }) => displayName)).toEqual(['Livret numbered']);
	});

	it('finds the account of an import by the name shown, and invites to rename it wherever it is', async () => {
		expect((await open<Accounts>('/accounts', bob)).invitation).toBe(false);
		// No key: a bucket older than the column.
		await prisma.account.create({
			data: { ...account(bob, 'Compte import CSV'), nameKey: null }
		});
		const found = await open<Accounts>(
			'/accounts',
			bob,
			`?q=${encodeURIComponent(m.accounts_generic_bucket())}`
		);
		expect(found.invitation).toBe(true);
		expect(found.accounts).toMatchObject([
			{ displayName: m.accounts_generic_bucket(), generic: true }
		]);
	});
});

describe('editing a tag', () => {
	async function edit(userId: string, input: Record<string, string>) {
		const { actions } = await import('./tags/+page.server');
		const body = new FormData();
		for (const [name, value] of Object.entries(input)) body.set(name, value);
		return (await actions.editTag!(
			requestEvent({
				locals: { user: { id: userId } },
				request: new Request('http://localhost/settings/tags?/editTag', { method: 'POST', body })
			})
		)) as { status?: number; data?: { tagsError: string }; tagsSuccess?: string };
	}
	const stored = (id: string) =>
		prisma.tag.findUniqueOrThrow({
			where: { id },
			select: { name: true, nameKey: true, colorToken: true }
		});

	it('writes the name, its key and the colour together', async () => {
		const { id } = await prisma.tag.findFirstOrThrow({
			where: { userId: alice, name: 'Tag alice 010' }
		});
		const answer = await edit(alice, { id, newName: ' Été 2026 ', colorToken: 'plum' });
		expect(answer.tagsSuccess).toBe(m.tags_success_edited());
		expect(await stored(id)).toEqual({
			name: 'Été 2026',
			nameKey: computeNameKey('Été 2026'),
			colorToken: 'plum'
		});
	});

	it('changes nothing when the name is taken, the colour included', async () => {
		const { id } = await prisma.tag.findFirstOrThrow({
			where: { userId: alice, name: 'Tag alice 011' }
		});
		const before = await stored(id);
		const answer = await edit(alice, { id, newName: 'TAG ALICE 012', colorToken: 'plum' });
		expect(answer).toMatchObject({ status: 400, data: { tagsError: m.tags_error_duplicate() } });
		expect(await stored(id)).toEqual(before);
	});

	it('answers for the tag of another member as for one that never was', async () => {
		const { id } = await prisma.tag.findFirstOrThrow({ where: { userId: bob } });
		const before = await stored(id);
		const input = { newName: 'Taken over', colorToken: 'plum' };
		const foreign = await edit(alice, { id, ...input });
		expect(foreign).toMatchObject({ status: 404 });
		expect(foreign).toEqual(await edit(alice, { id: 'never-existed-01', ...input }));
		expect(await stored(id)).toEqual(before);
	});
});
