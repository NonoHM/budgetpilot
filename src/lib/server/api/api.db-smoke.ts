import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestHandler } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { API_SCOPES, type ApiScope } from '$lib/domain/accessTokens';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { createAccessToken } from '$lib/server/auth/accessTokens';
import { mintAccessToken } from '$lib/server/auth/accessTokenFormat';
import * as m from '$lib/paraglide/messages';
import { prisma } from '$lib/server/db';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { requestEvent } from '$lib/testing/requestEvent';
import { API_ROUTES, type ApiRouteId } from './contract';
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

const HANDLERS: Record<ApiRouteId, () => Promise<{ GET: unknown }>> = {
	'/api/v1/accounts': () => import('../../../routes/api/v1/accounts/+server'),
	'/api/v1/categories': () => import('../../../routes/api/v1/categories/+server'),
	'/api/v1/transactions': () => import('../../../routes/api/v1/transactions/+server'),
	'/api/v1/budgets': () => import('../../../routes/api/v1/budgets/+server'),
	'/api/v1/net-worth': () => import('../../../routes/api/v1/net-worth/+server')
};
const ROUTES = Object.keys(API_ROUTES) as ApiRouteId[];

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
}

/** One request through the gate, then the route's handler, as the server runs them. */
async function send({ path, routeId, method = 'GET', headers = {}, cookie }: Sent) {
	const url = new URL(path, 'http://localhost');
	const route = routeId === undefined ? url.pathname : routeId;
	const event = requestEvent({
		url,
		route: { id: route },
		request: new Request(url, { method, headers }),
		cookies: { get: () => cookie }
	});
	const response = await handleApi({
		event,
		resolve: async (resolved) => {
			const { GET } = await HANDLERS[route as ApiRouteId]();
			return (GET as RequestHandler)(resolved);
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
		const { scope } = API_ROUTES[route];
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
			const { status, headers } = await send({ path: route, method, headers: bearer(a.token) });
			expect(status, method).toBe(405);
			expect(headers.get('allow')).toBe('GET, HEAD');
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
