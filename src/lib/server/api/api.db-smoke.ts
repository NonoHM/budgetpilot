import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestHandler } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { API_SCOPES, type ApiScope } from '$lib/domain/accessTokens';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import {
	createAccessToken,
	revokeAccessToken,
	revokeAllAccessTokens
} from '$lib/server/auth/accessTokens';
import { readSecurityActivity } from '$lib/server/auth/securityEvents';
import { MAX_RESTORED } from '$lib/server/backup/schema';
import * as tags from '$lib/server/tags/service';
import { setTransactionTags } from '$lib/server/tags/service';
import { mintAccessToken } from '$lib/server/auth/accessTokenFormat';
import * as m from '$lib/paraglide/messages';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { requestEvent } from '$lib/testing/requestEvent';
import { API_METHODS, API_ROUTES, operationOf, type ApiMethod, type ApiRouteId } from './contract';
import { handleApi } from './gate';

/**
 * The API (#1523) from its gate to its rows, against a real engine: each request goes through
 * `handleApi` and the route's own handler, as `hooks.server.ts` runs them.
 *
 * ENUMERATED FROM THE CONTRACT. `HANDLERS` is typed `Record<ApiRouteId, …>`, so a route added
 * without a handler here is a compile error, and every isolation test below runs on it.
 */

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly. It refuses to fall back to the default local ' +
			'SQLite file.'
	);
}

if (/(^|[/\\])dev\.db(\?|$)/.test(process.env.DATABASE_URL)) {
	throw new Error(
		'DATABASE_URL points at dev.db, the default local development database. Point it at a ' +
			'throwaway database instead.'
	);
}

const lines = vi.hoisted((): unknown[] => []);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: unknown) => {
		lines.push(event);
	}
}));

const HANDLERS: Record<ApiRouteId, () => Promise<Partial<Record<ApiMethod, unknown>>>> = {
	'/api/v1/accounts': () => import('../../../routes/api/v1/accounts/+server'),
	'/api/v1/categories': () => import('../../../routes/api/v1/categories/+server'),
	'/api/v1/transactions': () => import('../../../routes/api/v1/transactions/+server'),
	'/api/v1/transactions/[id]': () => import('../../../routes/api/v1/transactions/[id]/+server'),
	'/api/v1/budgets': () => import('../../../routes/api/v1/budgets/+server'),
	'/api/v1/net-worth': () => import('../../../routes/api/v1/net-worth/+server')
};
const ALL_ROUTES = Object.keys(API_ROUTES) as ApiRouteId[];
const ROUTES = ALL_ROUTES.filter((route) => operationOf(route, 'GET'));
const WRITES = ALL_ROUTES.flatMap((route) =>
	API_METHODS.filter((method) => operationOf(route, method)?.body).map(
		(method) => [method, route] as const
	)
);

const now = new Date();
const today = now.toISOString().slice(0, 10);
const created: string[] = [];

interface Member {
	id: string;
	/** A word in the name or label of every row of this member, and in no other's. */
	mark: string;
	token: string;
	accountId: string;
	ids: string[];
}

const mint = (userId: string, scopes: readonly ApiScope[] = API_SCOPES) =>
	prisma.$transaction((tx) => createAccessToken(tx, userId, { name: 'script', days: 90, scopes }));

/** A member holding one row of everything a route returns. */
async function member(mark: string): Promise<Member> {
	const { id: userId } = await prisma.user.create({
		data: { email: `api-smoke-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'x' },
		select: { id: true }
	});
	created.push(userId);
	const money = DEFAULT_DENOMINATION;
	const account = await prisma.account.create({
		data: { ...money, userId, name: `${mark} current`, source: 'import' }
	});
	const name = `${mark} food`;
	const category = await prisma.category.create({
		data: { userId, name, nameKey: computeNameKey(name) }
	});
	const sentinel = await prisma.category.create({
		data: {
			userId,
			name: UNCLASSIFIED_CATEGORY,
			nameKey: computeNameKey(UNCLASSIFIED_CATEGORY)
		}
	});
	const row = { ...money, userId, accountId: account.id, date: new Date(`${today}T00:00:00.000Z`) };
	const [plain, split] = [
		await prisma.transaction.create({
			data: {
				...row,
				categoryId: category.id,
				label: `${mark} market`,
				amountCents: -1250n,
				type: 'expense',
				source: 'manual',
				notes: `${mark} private note`,
				metadataJson: `{"raw":"${mark} raw metadata"}`
			}
		}),
		await prisma.transaction.create({
			data: {
				...row,
				categoryId: sentinel.id,
				label: `${mark} salary`,
				amountCents: 200_000n,
				type: 'income',
				source: 'manual'
			}
		})
	];
	const budget = await prisma.monthlyBudget.create({
		data: {
			...money,
			userId,
			categoryName: name,
			categoryNameKey: computeNameKey(name),
			amountCents: 5000n
		}
	});
	const worth = await prisma.netWorthAccount.create({
		data: {
			...money,
			userId,
			name: `${mark} savings`,
			nameKey: computeNameKey(`${mark} savings`),
			type: 'savings',
			balanceCents: 123_456n
		}
	});
	const { token } = await mint(userId);
	return {
		id: userId,
		mark,
		token,
		accountId: account.id,
		ids: [account.id, category.id, plain.id, split.id, budget.id, worth.id]
	};
}

interface Sent {
	path: string;
	routeId?: string | null;
	method?: string;
	headers?: Record<string, string>;
	cookie?: string;
	body?: BodyInit;
	params?: Record<string, string>;
	/** Runs once the gate has let the request in, before its handler. */
	meanwhile?: () => Promise<unknown>;
}

/** One request through the gate, then the route's handler, as the server runs them. */
async function send({
	path,
	routeId,
	method = 'GET',
	headers = {},
	cookie,
	body,
	params,
	meanwhile
}: Sent) {
	const url = new URL(path, 'http://localhost');
	const route = routeId === undefined ? url.pathname : routeId;
	const event = requestEvent({
		url,
		route: { id: route },
		params: params ?? {},
		request: new Request(url, { method, headers, body }),
		cookies: { get: () => cookie }
	});
	const response = await handleApi({
		event,
		resolve: async (resolved) => {
			const handlers = await HANDLERS[route as ApiRouteId]();
			await meanwhile?.();
			return (handlers[method as ApiMethod] as RequestHandler)(resolved);
		}
	});
	const text = await response.text();
	return { status: response.status, headers: response.headers, text, body: JSON.parse(text) };
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const get = (caller: Member, path: string) => send({ path, headers: bearer(caller.token) });

const logged = () => JSON.stringify(lines);
let a: Member;
let b: Member;

beforeAll(async () => {
	env.RATE_LIMIT_HASH_SECRET = 'd4'.repeat(32);
	process.env.BP_API_RATE_LIMIT_PER_MINUTE = '600';
	a = await member('Aster');
	b = await member('Birch');
});

beforeEach(() => {
	lines.length = 0;
});

afterAll(async () => {
	await prisma.transaction.deleteMany({ where: { userId: { in: created } } });
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

describe.each(ROUTES)('%s', (route) => {
	it('answers the caller with their own rows and none of another member', async () => {
		for (const [caller, other] of [
			[a, b],
			[b, a]
		]) {
			const { status, text } = await get(caller, route);
			expect(status, text).toBe(200);
			expect(text).toContain(caller.mark);
			expect(text).not.toContain(other.mark);
			for (const id of other.ids) expect(text).not.toContain(id);
		}
	});

	it('gives nothing without a valid token in the header', async () => {
		const { token: expiring } = await mint(a.id);
		const { id: revokedId, token: revoked } = await mint(a.id);
		const old = await prisma.personalAccessToken.findFirstOrThrow({
			where: { userId: a.id, NOT: { id: revokedId } },
			orderBy: { createdAt: 'desc' }
		});
		await prisma.personalAccessToken.update({
			where: { id: old.id },
			data: { expiresAt: new Date(now.getTime() - 1000) }
		});
		await prisma.personalAccessToken.update({
			where: { id: revokedId },
			data: { revokedAt: now }
		});
		const refused: Sent[] = [
			{ path: route },
			{ path: route, cookie: a.token },
			{ path: `${route}?access_token=${a.token}` },
			{ path: route, headers: { authorization: `Basic ${a.token}` } },
			{ path: route, headers: { authorization: a.token } },
			{ path: route, headers: bearer(`${a.token} x`) },
			{ path: route, headers: bearer(mintAccessToken()) },
			{ path: route, headers: bearer(expiring) },
			{ path: route, headers: bearer(revoked) }
		];
		for (const request of refused) {
			const { status, headers, text } = await send(request);
			expect(status, JSON.stringify(Object.keys(request.headers ?? {}))).toBe(401);
			expect(headers.get('www-authenticate')).toMatch(/^Bearer /);
			expect(headers.get('content-type')).toBe('application/problem+json');
			expect(text).not.toContain(a.mark);
		}
		expect(logged()).not.toContain(revoked);
		expect(logged()).not.toContain(expiring);
	});

	it('answers a token holding its one scope, and refuses one holding any or all of the others', async () => {
		const { scope } = operationOf(route, 'GET')!;
		expect(scope).toMatch(/:read$/);
		const others = API_SCOPES.filter((each) => each !== scope);
		for (const [scopes, status] of [
			[[scope], 200],
			...others.map((each) => [[each], 403] as const),
			[others, 403]
		] as const) {
			const { id, token } = await mint(a.id, scopes);
			const answer = await send({ path: route, headers: bearer(token) });
			expect(answer.status, scopes.join(' ')).toBe(status);
			if (status === 403) {
				expect(answer.text).not.toContain(a.mark);
				expect(answer.headers.get('www-authenticate')).toContain(`scope="${scope}"`);
			}
			await prisma.personalAccessToken.delete({ where: { id } });
		}
	});

	it('refuses a token without the scope, and writes nothing', async () => {
		const { id, token } = await mint(a.id);
		await prisma.personalAccessToken.update({ where: { id }, data: { scopes: 'later:scope' } });
		const forbidden = await send({ path: route, headers: bearer(token) });
		expect(forbidden.status).toBe(403);
		expect(forbidden.headers.get('www-authenticate')).toContain('insufficient_scope');
		expect(logged()).toContain('authz_fail');

		for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
			if (operationOf(route, method)) continue;
			const { status, headers } = await send({ path: route, method, headers: bearer(a.token) });
			expect(status, method).toBe(405);
			expect(headers.get('allow')).toMatch(/^GET, HEAD(, POST)?$/);
		}
	});

	it('refuses a parameter it does not know, and one given twice', async () => {
		for (const query of [`userId=${b.id}`, 'limit=1&limit=2']) {
			const { status, body } = await get(a, `${route}?${query}`);
			expect(status, query).toBe(400);
			expect(body).toMatchObject({ status: 400, title: 'Bad Request' });
		}
	});
});

describe('transactions', () => {
	const path = '/api/v1/transactions';

	it('gives each field its value, and no note, source or metadata', async () => {
		const { body, text } = await get(a, path);
		expect(body.nextCursor).toBeNull();
		expect(body.data).toHaveLength(2);
		expect(body.data).toContainEqual({
			id: a.ids[2],
			accountId: a.accountId,
			date: today,
			label: 'Aster market',
			amount: '-12.50',
			currency: 'EUR',
			type: 'expense',
			category: 'Aster food',
			tags: [],
			nature: expect.any(String),
			transfer: false,
			splits: []
		});
		expect(body.data).toContainEqual(
			expect.objectContaining({ label: 'Aster salary', amount: '2000.00', category: null })
		);
		expect(text).not.toMatch(/private note|raw metadata|manual/);
	});

	it("answers another member's account like one that does not exist, and logs it", async () => {
		const other = await get(a, `${path}?accountId=${b.accountId}`);
		expect(logged()).toContain('authz_fail');
		const none = await get(a, `${path}?accountId=cnothingofthekind00000000`);
		expect(other.status).toBe(404);
		expect(other.text).toBe(none.text);
		expect((await get(a, `${path}?accountId=${a.accountId}`)).body.data).toHaveLength(2);
	});

	it('refuses a bad date, limit or cursor', async () => {
		const forged = Buffer.from('2026-01-01|x|y').toString('base64url');
		for (const query of [
			'from=2026-02-30',
			'to=yesterday',
			'limit=0',
			'limit=201',
			'limit=1.5',
			'cursor=',
			'cursor=abc',
			`cursor=${forged}`
		]) {
			expect((await get(a, `${path}?${query}`)).status, query).toBe(400);
		}
	});

	it('pages through every row once, same-day rows included, both ends of the range counted', async () => {
		const c = await member('Cedar');
		const days = [
			'2026-01-01',
			'2026-01-02',
			'2026-01-02',
			'2026-01-02',
			'2026-01-03',
			'2026-01-04'
		];
		await prisma.transaction.createMany({
			data: days.map((day, index) => ({
				...DEFAULT_DENOMINATION,
				userId: c.id,
				accountId: c.accountId,
				categoryId: c.ids[1],
				date: new Date(`${day}T00:00:00.000Z`),
				label: `Cedar row ${index}`,
				amountCents: -100n,
				type: 'expense',
				source: 'manual'
			}))
		});
		const range = 'from=2026-01-01&to=2026-01-03&limit=2';
		const seen: { id: string; date: string }[] = [];
		let cursor: string | null = null;
		let pages = 0;
		do {
			const { body } = await get(c, `${path}?${range}${cursor ? `&cursor=${cursor}` : ''}`);
			seen.push(...body.data);
			cursor = body.nextCursor;
			pages += 1;
		} while (cursor !== null && pages < 10);
		expect(pages).toBe(3);
		expect(seen.map(({ date }) => date)).toEqual([
			'2026-01-03',
			'2026-01-02',
			'2026-01-02',
			'2026-01-02',
			'2026-01-01'
		]);
		expect(new Set(seen.map(({ id }) => id)).size).toBe(5);
	});

	it("a cursor taken from another member's list opens nothing of theirs", async () => {
		const { body } = await get(b, `${path}?limit=1`);
		const { status, text } = await get(a, `${path}?cursor=${body.nextCursor}`);
		expect(status).toBe(200);
		expect(text).not.toContain(b.mark);
	});

	// An import stores the magnitude and puts the direction in `type` (`applyKindSign`), so the rows
	// above, written with their sign, cannot see an expense that comes out positive.
	it('gives an imported expense, and its parts, as negative amounts', async () => {
		const c = await member('Hazel');
		const { id } = await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				accountId: c.accountId,
				categoryId: c.ids[1],
				date: new Date('2026-05-02T00:00:00.000Z'),
				label: 'Hazel imported',
				amountCents: 9000n,
				type: 'expense',
				source: 'import',
				splits: {
					create: [6000n, 3000n].map((amountCents, position) => ({
						categoryId: c.ids[1],
						amountCents,
						position
					}))
				}
			},
			select: { id: true }
		});
		const { body } = await get(c, path);
		const row = body.data.find((each: { id: string }) => each.id === id);
		expect(row).toMatchObject({ amount: '-90.00', type: 'expense' });
		expect(row.splits.map(({ amount }: { amount: string }) => amount)).toEqual([
			'-60.00',
			'-30.00'
		]);
	});

	it('counts the last storable day, and refuses a date no engine compares', async () => {
		const all = (await get(a, path)).body.data;
		expect((await get(a, `${path}?from=1000-01-01&to=9999-12-31`)).body.data).toEqual(all);
		for (const query of ['from=0000-01-01', 'to=0999-12-31']) {
			expect((await get(a, `${path}?${query}`)).status, query).toBe(400);
		}
		const after = async (instant: string) => {
			const cursor = Buffer.from(`${instant}|${a.ids[2]}`).toString('base64url');
			return (await get(a, `${path}?cursor=${cursor}`)).status;
		};
		expect(await after('+275760-01-01T00:00:00.000Z')).toBe(400);
		expect(await after('0000-01-01T00:00:00.000Z')).toBe(400);
		// The date of a row older than the bound, which the list still returns.
		expect(await after('0999-01-01T00:00:00.000Z')).toBe(200);
	});

	it('reads an account id with spaces around it as the id it is', async () => {
		const { body } = await get(a, `${path}?accountId=%20${a.accountId}%20`);
		expect(body.data).toHaveLength(2);
	});

	it('gives the parts of a split transaction', async () => {
		const c = await member('Dogwood');
		await prisma.transactionSplit.createMany({
			data: [-1000n, -250n].map((amountCents, position) => ({
				transactionId: c.ids[2],
				categoryId: c.ids[1],
				amountCents,
				position
			}))
		});
		const { body } = await get(c, path);
		const split = body.data.find(({ id }: { id: string }) => id === c.ids[2]);
		expect(split.splits.map(({ amount }: { amount: string }) => amount).sort()).toEqual([
			'-10.00',
			'-2.50'
		]);
	});
});

describe('writing', () => {
	const path = '/api/v1/transactions';
	const JSON_BODY = { 'content-type': 'application/json' };
	const row = { date: today, label: 'Bakery', amount: '-4.20' };
	let keys = 0;

	/** Adds one: its own key each time unless given. */
	const post = (
		token: string,
		body: unknown,
		{ key = `key-${(keys += 1)}`, ...rest }: Partial<Sent> & { key?: string | null } = {}
	) =>
		send({
			path,
			method: 'POST',
			headers: {
				...JSON_BODY,
				...bearer(token),
				...(key === null ? {} : { 'idempotency-key': key })
			},
			body: typeof body === 'string' ? body : JSON.stringify(body),
			...rest
		});
	const patch = (token: string, id: string, body: unknown, rest: Partial<Sent> = {}) =>
		send({
			path: `${path}/${encodeURIComponent(id)}`,
			routeId: '/api/v1/transactions/[id]',
			params: { id },
			method: 'PATCH',
			headers: { ...JSON_BODY, ...bearer(token) },
			body: JSON.stringify(body),
			...rest
		});
	const listed = async (who: Member, id: string) =>
		(await get(who, `${path}?limit=200`)).body.data.find((each: { id: string }) => each.id === id);

	/** Everything a write could touch for a member, to compare before and after a refusal. */
	const everything = async (userId: string) =>
		JSON.stringify(
			await Promise.all([
				prisma.transaction.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.transactionTag.findMany({ where: { transaction: { userId } } }),
				prisma.tag.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.category.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.apiCreation.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.securityEvent.findMany({ where: { userId, kind: 'api_write' } })
			]),
			(_, value) => (typeof value === 'bigint' ? String(value) : value)
		);
	const counted = async (userId: string) =>
		(await prisma.securityEvent.findMany({ where: { userId, kind: 'api_write' } })).map(
			({ count }) => count
		);

	let c: Member;
	let d: Member;
	let tokenOf: Awaited<ReturnType<typeof mint>>;
	beforeAll(async () => {
		process.env.BP_API_CONCURRENT_REQUESTS = '20';
		c = await member('Elder');
		d = await member('Fir');
	});
	beforeEach(() => {
		delete process.env.BP_API_WRITES_PER_DAY;
	});
	afterAll(() => {
		delete process.env.BP_API_CONCURRENT_REQUESTS;
		delete process.env.BP_API_WRITES_PER_DAY;
	});

	it.each(WRITES)('%s %s takes its one scope and refuses all the others', async (method, route) => {
		const { scope } = operationOf(route, method)!;
		expect(scope).toMatch(/:write$/);
		const others = API_SCOPES.filter((each) => each !== scope);
		const before = await everything(c.id);
		const at: Sent =
			route === path
				? { path, method }
				: { path: `${path}/${c.ids[2]}`, routeId: route, params: { id: c.ids[2] }, method };
		for (const scopes of [others, ...others.map((each) => [each])]) {
			const { token } = await mint(c.id, scopes);
			const answer = await send({
				...at,
				headers: { ...JSON_BODY, ...bearer(token), 'idempotency-key': 'k' },
				body: JSON.stringify({ ...row, category: null })
			});
			expect(answer.status, scopes.join(' ')).toBe(403);
			expect(answer.headers.get('www-authenticate')).toContain(`scope="${scope}"`);
		}
		expect(await everything(c.id)).toBe(before);
	});

	it('adds a row the list then gives back, and says where it came from', async () => {
		const { token } = await mint(c.id, ['transactions:write']);
		const answer = await post(token, {
			...row,
			label: '  Elder bakery ',
			category: 'ELDER FOOD',
			tags: ['Trip', 'trip', 'Elder tag'],
			note: ' two\nlines '
		});
		expect(answer.status, answer.text).toBe(201);
		const { id } = answer.body.data;
		expect(answer.body).toEqual({ data: { id } });
		expect(await listed(c, id)).toMatchObject({
			date: today,
			label: 'Elder bakery',
			amount: '-4.20',
			currency: 'EUR',
			type: 'expense',
			category: 'Elder food',
			tags: ['Elder tag', 'Trip']
		});
		const stored = await prisma.transaction.findUniqueOrThrow({
			where: { id },
			include: { apiCreation: true, account: true, category: true }
		});
		expect(stored).toMatchObject({
			userId: c.id,
			source: 'manual',
			notes: 'two\nlines',
			manualCategorySource: null,
			account: { userId: c.id, source: 'manual' },
			category: { name: UNCLASSIFIED_CATEGORY },
			apiCreation: { userId: c.id, tokenName: 'script' }
		});
		expect(stored.apiCreation?.keyHash).toMatch(/^[0-9a-f]{64}$/);
		expect(logged()).toContain('create_transaction');
		expect(logged()).not.toMatch(/bakery|Trip|lines|key-/);
	});

	it('adds an income, and a row with nothing but what is needed', async () => {
		const { body } = await post(c.token, { ...row, amount: '1200' });
		expect(await listed(c, body.data.id)).toMatchObject({
			amount: '1200.00',
			type: 'income',
			category: null,
			tags: []
		});
	});

	it('writes once for a key sent again: later, at once, and by another token', async () => {
		const { token: second } = await mint(c.id);
		const before = await prisma.transaction.count({ where: { userId: c.id } });
		const [writes] = await counted(c.id);
		const first = await post(c.token, row, { key: 'again' });
		// The same request, whatever the order of its fields and the quotes of its key.
		const reordered = { amount: '-4.20', label: 'Bakery', date: today };
		for (const answer of [
			await post(c.token, row, { key: 'again' }),
			await post(second, reordered, { key: '"again"' })
		]) {
			expect(answer.status).toBe(201);
			expect(answer.body).toEqual(first.body);
		}
		const together = await Promise.all(
			Array.from({ length: 6 }, (_, i) =>
				post(i % 2 ? c.token : second, { ...row, tags: ['At once'] }, { key: 'together' })
			)
		);
		expect(together.map(({ status }) => status)).toEqual(Array(6).fill(201));
		expect(new Set(together.map(({ body }) => body.data.id)).size).toBe(1);
		expect(await prisma.transaction.count({ where: { userId: c.id } })).toBe(before + 2);
		expect(await counted(c.id)).toEqual([writes + 2]);
	});

	it('refuses a key sent with another body, and one whose row was deleted', async () => {
		const { body } = await post(c.token, row, { key: 'reused' });
		const before = await everything(c.id);
		expect((await post(c.token, { ...row, amount: '-4.21' }, { key: 'reused' })).status).toBe(422);
		expect(await everything(c.id)).toBe(before);
		await prisma.transaction.delete({ where: { id: body.data.id } });
		const gone = await everything(c.id);
		expect((await post(c.token, row, { key: 'reused' })).status).toBe(409);
		expect(await everything(c.id)).toBe(gone);
	});

	it('keeps the keys of two members apart', async () => {
		const mine = await post(c.token, row, { key: 'shared' });
		const theirs = await post(d.token, row, { key: 'shared' });
		expect(theirs.status).toBe(201);
		expect(theirs.body.data.id).not.toBe(mine.body.data.id);
		expect(
			await prisma.transaction.findUnique({ where: { id: theirs.body.data.id } })
		).toMatchObject({ userId: d.id });
	});

	it('forgets a key a month after its creation once the row is gone, and no other', async () => {
		const old = new Date(now.getTime() - 31 * 86_400_000);
		const kept = await post(c.token, row, { key: 'old-kept' });
		const gone = await post(c.token, row, { key: 'old-gone' });
		const recent = await post(c.token, row, { key: 'new-gone' });
		await prisma.apiCreation.updateMany({
			where: { transactionId: { in: [kept.body.data.id, gone.body.data.id] } },
			data: { createdAt: old }
		});
		await prisma.transaction.deleteMany({
			where: { id: { in: [gone.body.data.id, recent.body.data.id] } }
		});
		await post(c.token, row);
		expect((await post(c.token, row, { key: 'old-kept' })).body).toEqual(kept.body);
		expect((await post(c.token, row, { key: 'new-gone' })).status).toBe(409);
		expect(
			await prisma.apiCreation.count({
				where: { userId: c.id, createdAt: old, transactionId: null }
			})
		).toBe(0);
	});

	it('refuses what it does not take, and writes nothing', async () => {
		await post(c.token, row); // the manual account exists from here on
		const before = await everything(c.id);
		const bodies: [string, unknown][] = [
			...['userId', 'accountId', 'currency', 'id', 'source', 'type', 'nature', 'constructor'].map(
				(field): [string, unknown] => [field, { ...row, [field]: d.id }]
			),
			['__proto__', `{"date":"${today}","label":"x","amount":"1","__proto__":{"userId":"x"}}`],
			['no date', { label: 'x', amount: '1' }],
			['bad day', { ...row, date: '2026-02-30' }],
			['old day', { ...row, date: '0999-01-01' }],
			['far day', { ...row, date: `${now.getUTCFullYear() + 2}-06-01` }],
			['empty label', { ...row, label: '  ' }],
			['long label', { ...row, label: 'x'.repeat(121) }],
			['NUL', { ...row, label: 'a\u0000b' }],
			['half an emoji', `{"date":"${today}","amount":"1","label":"\\ud83d"}`],
			...[12.5, '0', '0.00', '4,20', '+1', '1e3', ' 1', '0x10', '-4.205', '99999999999', ''].map(
				(amount): [string, unknown] => [`amount ${amount}`, { ...row, amount }]
			),
			['unknown category', { ...row, category: 'Nowhere', tags: ['left behind'] }],
			["another member's category", { ...row, category: 'Fir food', tags: ['left behind'] }],
			['the stored name of none', { ...row, category: UNCLASSIFIED_CATEGORY }],
			['11 tags', { ...row, tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }],
			['empty tag', { ...row, tags: ['\u200b'] }],
			['long note', { ...row, note: 'x'.repeat(501) }],
			['note with NUL', { ...row, note: 'a\u0000' }],
			['not JSON', '{'],
			['no body', ''],
			['a list', [row]],
			['null', 'null'],
			['deep', '['.repeat(16_000)]
		];
		for (const [name, body] of bodies) {
			const answer = await post(c.token, body);
			expect(answer.status, `${name}: ${answer.text}`).toBe(400);
			expect(answer.headers.get('content-type')).toBe('application/problem+json');
			expect(answer.text).not.toContain(d.mark);
		}
		const badBytes = new Uint8Array(
			Buffer.from(JSON.stringify({ ...row, label: 'caf\u00e9' }), 'latin1')
		);
		expect((await post(c.token, row, { body: badBytes })).status).toBe(400);
		expect(
			(await post(c.token, row, { path: `${path}?userId=${d.id}`, routeId: path })).status
		).toBe(400);
		for (const type of ['text/plain', 'application/jsonp', 'application/x-www-form-urlencoded']) {
			const headers = { ...bearer(c.token), 'content-type': type, 'idempotency-key': 'type' };
			expect((await post(c.token, row, { headers })).status, type).toBe(415);
		}
		for (const key of [null, '', 'a b', 'x'.repeat(256), 'é', '"', 'a, b']) {
			expect((await post(c.token, row, { key })).status, `key ${key}`).toBe(400);
		}
		expect(await everything(c.id)).toBe(before);
	});

	it('reads the amount in the currency of the account it lands in', async () => {
		const e = await member('Gorse');
		await prisma.user.update({ where: { id: e.id }, data: { baseCurrency: 'JPY' } });
		expect((await post(e.token, { ...row, amount: '-10.5' })).status).toBe(400);
		const { body } = await post(e.token, { ...row, amount: '-1000' });
		expect(await listed(e, body.data.id)).toMatchObject({ amount: '-1000', currency: 'JPY' });
	});

	it("answers another member's row like one that does not exist, and changes neither", async () => {
		const [mine, theirs] = [await everything(c.id), await everything(d.id)];
		const body = { category: null, tags: ['Taken'], note: 'taken' };
		const other = await patch(c.token, d.ids[2], body);
		expect(logged()).toContain('authz_fail');
		const none = await patch(c.token, 'cnothingofthekind00000000', body);
		expect(other.status).toBe(404);
		expect(other.text).toBe(none.text);
		for (const id of ['', ' ', '%', `${d.ids[2]}' OR 1=1`]) {
			expect((await patch(c.token, id, body, { path: `${path}/x` })).status, id).toBe(404);
		}
		expect(await everything(c.id)).toBe(mine);
		expect(await everything(d.id)).toBe(theirs);
	});

	it('changes only what is named, and null goes back to what the row came with', async () => {
		const id = c.ids[2];
		await prisma.category.create({
			data: { userId: c.id, name: 'Elder fun', nameKey: computeNameKey('Elder fun') }
		});
		await patch(c.token, id, { tags: ['One', 'Two'], note: 'mine' });
		await patch(c.token, id, { category: 'elder FUN' });
		expect(await listed(c, id)).toMatchObject({ category: 'Elder fun', tags: ['One', 'Two'] });
		const stored = () => prisma.transaction.findUniqueOrThrow({ where: { id } });
		expect(await stored()).toMatchObject({ notes: 'mine', manualCategorySource: null });

		expect((await patch(c.token, id, { category: null, tags: ['Two', 'Three'] })).body).toEqual({
			data: { id }
		});
		expect(await listed(c, id)).toMatchObject({ category: 'Elder food', tags: ['Three', 'Two'] });
		// A tag that loses its last use goes, as on the page.
		expect(await prisma.tag.count({ where: { userId: c.id, name: 'One' } })).toBe(0);
		await patch(c.token, id, { tags: [], note: null });
		expect(await listed(c, id)).toMatchObject({ tags: [] });
		expect(await stored()).toMatchObject({ notes: null });
		expect(logged()).toContain('update_transaction');
		for (const body of [{}, { amount: '1' }, { userId: d.id, note: 'x' }, { note: 1 }]) {
			expect((await patch(c.token, id, body)).status, JSON.stringify(body)).toBe(400);
		}
	});

	it('refuses a change whole when one part of it cannot be made', async () => {
		const bank = await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				accountId: c.accountId,
				categoryId: c.ids[1],
				date: new Date(`${today}T00:00:00.000Z`),
				label: 'Elder bank row',
				amountCents: 900n,
				type: 'expense',
				source: 'import',
				notes: 'text of the bank'
			}
		});
		const split = c.ids[3];
		await prisma.transactionSplit.createMany({
			data: [100_000n, 100_000n].map((amountCents, position) => ({
				transactionId: split,
				categoryId: c.ids[1],
				amountCents,
				position
			}))
		});
		const before = await everything(c.id);
		const onBank = { category: null, tags: ['Half'], note: 'mine' };
		expect((await patch(c.token, bank.id, onBank)).status).toBe(409);
		expect((await patch(c.token, bank.id, { category: 'Elder fun', note: '' })).status).toBe(409);
		const onSplit = { category: 'Elder fun', tags: ['Half'], note: 'mine' };
		expect((await patch(c.token, split, onSplit)).status).toBe(409);
		expect(await everything(c.id)).toBe(before);
		// What each of them does take.
		expect((await patch(c.token, bank.id, { category: 'Elder fun', tags: ['Half'] })).status).toBe(
			200
		);
		expect((await patch(c.token, split, { tags: ['Half'], note: 'mine' })).status).toBe(200);
	});

	it('stops at the changes a day allows, all tokens together, and still answers a replay', async () => {
		const e = await member('Holly');
		const { token: second } = await mint(e.id);
		process.env.BP_API_WRITES_PER_DAY = '3';
		const first = await post(e.token, row, { key: 'first' });
		expect(first.status).toBe(201);
		// A refused request is not a change.
		expect((await post(e.token, { ...row, category: 'Nowhere' })).status).toBe(400);
		const together = await Promise.all(
			Array.from({ length: 6 }, (_, i) =>
				i % 2 ? post(second, row) : patch(e.token, e.ids[2], { tags: [`T${i}`] })
			)
		);
		expect(together.filter(({ status }) => status < 300)).toHaveLength(2);
		const refused = together.filter(({ status }) => status === 429);
		expect(refused).toHaveLength(4);
		expect(Number(refused[0].headers.get('retry-after'))).toBeGreaterThan(86_000);
		expect(logged()).toContain('rate_limit');
		expect(await counted(e.id)).toEqual([3]);
		expect((await post(second, row, { key: 'first' })).body).toEqual(first.body);

		const { rows } = await readSecurityActivity(e.id);
		expect(rows.find(({ kind }) => kind === 'api_write')).toMatchObject({
			count: 3,
			origin: { network: expect.any(String) }
		});
		await prisma.securityEvent.updateMany({
			where: { userId: e.id, kind: 'api_write' },
			data: { occurredAt: new Date(Date.now() - 86_400_001) }
		});
		expect((await post(e.token, row)).status).toBe(201);
	});

	it('writes nothing for a token revoked once the request was let in', async () => {
		const before = await everything(c.id);
		for (const write of [
			(token: string, rest: Partial<Sent>) => post(token, row, rest),
			(token: string, rest: Partial<Sent>) => patch(token, c.ids[2], { note: 'late' }, rest)
		]) {
			const { id, token } = await mint(c.id);
			const answer = await write(token, {
				meanwhile: () => revokeAccessToken(c.id, id, null)
			});
			expect(answer.status).toBe(401);
			expect(answer.headers.get('www-authenticate')).toContain('invalid_token');
		}
		expect(await everything(c.id)).toBe(before);
	});

	it('refuses a new tag past half of what a backup holds, and still takes one that exists', async () => {
		const e = await member('Iris');
		await prisma.tag.createMany({
			data: Array.from({ length: MAX_RESTORED.tags / 2 }, (_, i) => ({
				userId: e.id,
				name: `n${i}`,
				nameKey: computeNameKey(`n${i}`),
				colorToken: 'clay'
			}))
		});
		expect((await patch(e.token, e.ids[2], { tags: ['new'] })).status).toBe(409);
		expect((await patch(e.token, e.ids[2], { tags: ['N7'] })).status).toBe(200);
	});

	it('names the access token behind a change in the log, and never its value', async () => {
		const { id, token } = await mint(c.id);
		expect((await post(token, row)).status).toBe(201);
		expect((await patch(token, c.ids[2], { note: 'x' })).status).toBe(200);
		const named = lines.filter((line) =>
			JSON.stringify(line).includes(`"budgetpilot.token.id":"${id}"`)
		);
		expect(named).toHaveLength(2);
		expect(logged()).not.toContain(token);
	});

	it.each([
		['one', (id: string) => revokeAccessToken(id, tokenOf.id, null)],
		['all', (id: string) => prisma.$transaction((tx) => revokeAllAccessTokens(tx, id))]
	])('answers a revocation of %s only once a write under way has ended', async (_, revoke) => {
		const e = await member('Laurel');
		tokenOf = await mint(e.id);
		const count = () => prisma.transaction.count({ where: { userId: e.id } });
		const before = await count();
		// Holds the write between its look at the token and its end: it waits for this tag.
		let adding: ReturnType<typeof post> | undefined;
		let revoked: Promise<number> | undefined;
		await prisma
			.$transaction(async (tx) => {
				await tx.tag.create({
					data: { userId: e.id, name: 'Held', nameKey: computeNameKey('Held'), colorToken: 'clay' }
				});
				adding = post(tokenOf.token, { ...row, tags: ['Held'] });
				await new Promise((resolve) => setTimeout(resolve, 400));
				revoked = revoke(e.id).then(count);
				await new Promise((resolve) => setTimeout(resolve, 400));
				throw new Error('undo the tag');
			})
			.catch(() => undefined);
		const seen = await revoked!;
		await adding!;
		expect(await count(), 'rows after the revocation answered').toBe(seen);
		expect((await post(tokenOf.token, row)).status).toBe(401);
		expect(await count()).toBeLessThanOrEqual(before + 1);
	});

	it('writes nothing when the token was being revoked as it arrived', async () => {
		const e = await member('Larch');
		const { token } = await mint(e.id);
		let adding: ReturnType<typeof post> | undefined;
		await prisma.$transaction(async (tx) => {
			await revokeAllAccessTokens(tx, e.id);
			adding = post(token, row);
			await new Promise((resolve) => setTimeout(resolve, 400));
		});
		expect((await adding!).status).toBe(401);
		expect(await prisma.apiCreation.count({ where: { userId: e.id } })).toBe(0);
	});

	it('takes a category as long as the app allows, and a note typed on Windows', async () => {
		const e = await member('Linden');
		const name = 'L'.repeat(80);
		await prisma.category.create({ data: { userId: e.id, name, nameKey: computeNameKey(name) } });
		const answer = await post(e.token, { ...row, category: name, note: 'two\r\n\tlines' });
		expect(answer.status, answer.text).toBe(201);
	});

	it('changes nothing when the tag left with no transaction cannot be removed', async () => {
		const e = await member('Laburnum');
		expect((await patch(e.token, e.ids[2], { tags: ['Last'] })).status).toBe(200);
		const before = await everything(e.id);
		const blocked = vi.spyOn(tags, 'pruneOrphanTagsWithin').mockRejectedValue(new Error('cut'));
		const answer = await patch(e.token, e.ids[2], { tags: [] });
		blocked.mockRestore();
		expect(answer.status).toBe(500);
		expect(await everything(e.id)).toBe(before);
		expect((await patch(e.token, e.ids[2], { tags: [] })).status).toBe(200);
		expect(await prisma.tag.count({ where: { userId: e.id, name: 'Last' } })).toBe(0);
	});

	it('takes a tag the page is creating at that moment', async () => {
		const e = await member('Juniper');
		const name = 'Held';
		// Not committed until the request has looked for it, found nothing and tried to create it.
		let adding: ReturnType<typeof post> | undefined;
		await prisma.$transaction(async (tx) => {
			await tx.tag.create({
				data: { userId: e.id, name, nameKey: computeNameKey(name), colorToken: 'clay' }
			});
			adding = post(e.token, { ...row, tags: [name] });
			await new Promise((resolve) => setTimeout(resolve, 500));
		});
		const answer = await adding!;
		expect(answer.status, answer.text).toBe(201);
		expect(await prisma.tag.count({ where: { userId: e.id } })).toBe(1);
	});

	it('survives a tag created and pruned by the page at the same moment', async () => {
		const e = await member('Jasmine');
		for (let round = 0; round < 8; round += 1) {
			const name = `Race ${round}`;
			const answers = await Promise.all([
				post(e.token, { ...row, tags: [name] }),
				setTransactionTags(e.id, e.ids[3], [name]),
				patch(e.token, e.ids[2], { tags: [name] }),
				setTransactionTags(e.id, e.ids[3], [])
			]);
			for (const answer of answers) {
				if (typeof answer === 'object') expect(answer.status, answer.text).toBeLessThan(300);
			}
		}
	});
});

describe('the figures are the ones on the pages', () => {
	it('budgets', async () => {
		const { body } = await get(a, '/api/v1/budgets');
		expect(body.data).toMatchObject({
			month: today.slice(0, 7),
			currency: 'EUR',
			budgets: [{ category: 'Aster food', limit: '50.00', spent: '12.50' }],
			conversion: { leftOut: { count: 0 } }
		});
	});

	it('net worth', async () => {
		const { body } = await get(a, '/api/v1/net-worth');
		expect(body.data).toMatchObject({
			total: '1234.56',
			currency: 'EUR',
			accounts: [{ name: 'Aster savings', type: 'savings', balance: '1234.56' }]
		});
	});

	it('leaves the name given to « not categorized » out of the categories', async () => {
		const { body } = await get(a, '/api/v1/categories');
		expect(body.data).toEqual([{ id: a.ids[1], name: 'Aster food' }]);
	});
});

describe('the page', () => {
	it("answers another member's token like one that does not exist, and leaves it working", async () => {
		const { actions, load } = await import('../../../routes/settings/api/+page.server');
		const { id } = await prisma.personalAccessToken.findFirstOrThrow({
			where: { userId: b.id, revokedAt: null }
		});
		const revoke = async (tokenId: string) => {
			const body = new FormData();
			body.set('id', tokenId);
			const request = new Request('http://localhost/settings/api', { method: 'POST', body });
			const event = requestEvent({ request, locals: { user: { id: a.id } } });
			return actions.revokeAccessToken(event as Parameters<typeof actions.revokeAccessToken>[0]);
		};
		const other = await revoke(id);
		expect(logged()).toContain('authz_fail');
		expect(other).toMatchObject({ status: 404 });
		expect(other).toEqual(await revoke('cnothingofthekind00000000'));
		expect((await get(b, '/api/v1/accounts')).status).toBe(200);

		const page = await load(
			requestEvent({ locals: { user: { id: a.id } } }) as Parameters<typeof load>[0]
		);
		expect(JSON.stringify(page)).not.toContain(id);
		expect(JSON.stringify(page)).not.toMatch(/bp_pat_|[0-9a-f]{64}/);
	});
});

describe('the gate', () => {
	it('answers a path no route matches in JSON, and only to a valid token', async () => {
		const path = '/api/v1/users';
		expect((await send({ path, routeId: null })).status).toBe(401);
		const { status, body } = await send({ path, routeId: null, headers: bearer(a.token) });
		expect(status).toBe(404);
		expect(body.detail).toBe('No such API route.');
	});

	it('is closed whole when the instance turns it off: every route, its page and its tokens', async () => {
		const { actions, load } = await import('../../../routes/settings/api/+page.server');
		const event = () => requestEvent({ locals: { user: { id: a.id } } });
		vi.stubEnv('BP_API', 'off');
		try {
			for (const path of ROUTES) {
				const { status, body } = await get(a, path);
				expect([path, status, body.data]).toEqual([path, 404, undefined]);
			}
			await expect(load(event() as Parameters<typeof load>[0])).rejects.toMatchObject({
				status: 404
			});
			const create = actions.createAccessToken;
			const request = new Request('http://localhost/settings/api', {
				method: 'POST',
				body: new FormData()
			});
			await expect(
				create({ ...event(), request } as Parameters<typeof create>[0])
			).rejects.toMatchObject({ status: 404 });
		} finally {
			vi.unstubAllEnvs();
		}
		expect((await get(a, '/api/v1/accounts')).status).toBe(200);
	});

	it('refuses a life the instance does not allow before asking for the password', async () => {
		const { actions } = await import('../../../routes/settings/api/+page.server');
		const create = async (days: string) => {
			const body = new FormData();
			body.set('name', 'script');
			body.set('days', days);
			body.set('scope', 'accounts:read');
			const request = new Request('http://localhost/settings/api', { method: 'POST', body });
			const event = requestEvent({ request, locals: { user: { id: a.id } } });
			return actions.createAccessToken(event as Parameters<typeof actions.createAccessToken>[0]);
		};
		vi.stubEnv('BP_API_TOKEN_MIN_DAYS', '7');
		vi.stubEnv('BP_API_TOKEN_MAX_DAYS', '30');
		try {
			for (const days of ['6', '31', '365']) {
				expect(await create(days)).toMatchObject({
					status: 400,
					data: { tokenError: m.api_error_expiry() }
				});
			}
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('leaves every other request alone', async () => {
		const answer = new Response('page');
		const event = requestEvent({
			url: new URL('http://localhost/settings/api'),
			route: { id: '/settings/api' }
		});
		expect(await handleApi({ event, resolve: async () => answer })).toBe(answer);
	});

	it('stops a member past the limit, whichever token they use, and nobody else', async () => {
		const c = await member('Elder');
		const { token: second } = await mint(c.id);
		process.env.BP_API_RATE_LIMIT_PER_MINUTE = '2';
		try {
			const path = '/api/v1/accounts';
			expect((await get(c, path)).status).toBe(200);
			expect((await send({ path, headers: bearer(second) })).status).toBe(200);
			const { status, headers } = await get(c, path);
			expect(status).toBe(429);
			expect(Number(headers.get('retry-after'))).toBeGreaterThan(0);
			const d = await member('Fir');
			expect((await get(d, path)).status).toBe(200);
		} finally {
			process.env.BP_API_RATE_LIMIT_PER_MINUTE = '600';
		}
	});

	it('writes nothing for a use already recorded this hour', async () => {
		const update = vi.spyOn(prisma.personalAccessToken, 'updateMany');
		await get(a, '/api/v1/accounts');
		expect(update).not.toHaveBeenCalled();
		update.mockRestore();
	});

	it('reads for a member three times at once at most, and counts again once answered', async () => {
		const c = await member('Ginkgo');
		// Held open, because how many overlap by themselves depends on the engine.
		let answer = () => {};
		const held = new Promise<void>((done) => (answer = done));
		const url = new URL('/api/v1/accounts', 'http://localhost');
		let running = 0;
		const three = [1, 2, 3].map(() =>
			handleApi({
				event: requestEvent({
					url,
					route: { id: url.pathname },
					request: new Request(url, { headers: bearer(c.token) })
				}),
				resolve: async () => {
					running += 1;
					await held;
					return new Response();
				}
			})
		);
		await vi.waitFor(() => expect(running).toBe(3));
		const fourth = await get(c, '/api/v1/accounts');
		expect([fourth.status, fourth.headers.get('retry-after')]).toEqual([429, '1']);
		expect((await get(b, '/api/v1/accounts')).status).toBe(200);
		answer();
		await Promise.all(three);
		expect((await get(c, '/api/v1/accounts')).status).toBe(200);
	});

	it('logs a revoked token used again as the replay it is', async () => {
		const { id, token } = await mint(a.id);
		await prisma.personalAccessToken.update({ where: { id }, data: { revokedAt: now } });
		await send({ path: '/api/v1/accounts', headers: bearer(token) });
		expect(logged()).toContain('authn_token_reuse');
		expect(logged()).not.toContain(token);
	});
});
