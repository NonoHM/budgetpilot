import { accountlessKeyHash } from '$lib/server/import/dedupeRecompute';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestHandler } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { API_SCOPES, ASSISTANT_CLIENT, type ApiScope } from '$lib/domain/accessTokens';
import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { REAUTH_FIELDS } from '$lib/domain/reauthFields';
import { ROWS_PER_PAGE } from '$lib/domain/paging';
import { createAccessToken, revokeAccessToken } from '$lib/server/auth/accessTokens';
import { revokeAllAccessTokens } from '$lib/server/auth/endAccess';
import { readSecurityActivity } from '$lib/server/auth/securityEvents';
import { MAX_RESTORED } from '$lib/server/backup/schema';
import { ensureManualAccount } from '$lib/server/budget/dashboard';
import * as tags from '$lib/server/tags/service';
import { setTransactionTags } from '$lib/server/tags/service';
import { mintAccessToken } from '$lib/server/auth/accessTokenFormat';
import * as m from '$lib/paraglide/messages';
import { createNetWorthAccount, updateNetWorthAccount } from '$lib/server/net-worth/service';
import { digestWeek } from '$lib/domain/alerts';
import { markAlertsSeen, readInbox } from '$lib/server/alerts/inbox';
import { load as reportsLoad } from '../../../routes/reports/+page.server';
import { readBillsMonth } from '$lib/server/upcoming-bills/service';
import {
	join as bytesOf,
	ascii,
	jpeg,
	pdf,
	pdfNumber,
	PLANTED
} from '$lib/domain/receipts/fixtures.testing';
import { attachReceipt, keepReceipt, readReceipt } from '$lib/server/receipts/service';
import { lockMember } from '$lib/server/receipts/removals';
import { MAX_RECEIPTS_PER_TRANSACTION } from '$lib/domain/receipts/limits';
import { clearSplits, replaceSplits, replaceSplitsWithin } from '$lib/server/transactions/splits';
import {
	confirmTransferPair,
	confirmTransferPairWithin
} from '$lib/server/transactions/transferPairs';
import { readSavingsGoals } from '$lib/server/savings-goals/service';
import { prisma } from '$lib/server/db';
import { underlyingClient } from '$lib/server/database/plainRows';
import { computeNameKey } from '$lib/server/naming/nameKey';
import { UNCLASSIFIED_CATEGORY } from '$lib/domain/categories';
import { requestEvent } from '$lib/testing/requestEvent';
import {
	API_METHODS,
	API_ROUTES,
	operationOf,
	scopesOf,
	type ApiMethod,
	type ApiRouteId
} from './contract';
import {
	carryOutDeletions,
	keepDeletions,
	listWaitingDeletions,
	MAX_WAITING,
	waitingByToken,
	waitingKinds
} from './deletions';
import { handleApi } from './gate';
import { API_MAX_PATTERN_COST, API_MAX_RULES } from './ruleWriters';
import { API_MAX_BALANCES } from './writers';
import { applyCategoryRules, applyRuleToPast } from '$lib/server/categorization/rules';
import { actions as categoryPage } from '../../../routes/categories/+page.server';
import {
	createStatementAccount,
	linkNetWorthAccount,
	renameStatementAccount
} from '$lib/server/accounts/service';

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
	'/api/v1/token': () => import('../../../routes/api/v1/token/+server'),
	'/api/v1/accounts': () => import('../../../routes/api/v1/accounts/+server'),
	'/api/v1/accounts/[id]': () => import('../../../routes/api/v1/accounts/[id]/+server'),
	'/api/v1/categories': () => import('../../../routes/api/v1/categories/+server'),
	'/api/v1/categories/[id]': () => import('../../../routes/api/v1/categories/[id]/+server'),
	'/api/v1/transactions': () => import('../../../routes/api/v1/transactions/+server'),
	'/api/v1/transactions/[id]': () => import('../../../routes/api/v1/transactions/[id]/+server'),
	'/api/v1/transactions/[id]/details': () =>
		import('../../../routes/api/v1/transactions/[id]/details/+server'),
	'/api/v1/transactions/[id]/receipts': () =>
		import('../../../routes/api/v1/transactions/[id]/receipts/+server'),
	'/api/v1/budgets': () => import('../../../routes/api/v1/budgets/+server'),
	'/api/v1/budgets/[id]': () => import('../../../routes/api/v1/budgets/[id]/+server'),
	'/api/v1/net-worth': () => import('../../../routes/api/v1/net-worth/+server'),
	'/api/v1/net-worth/accounts': () => import('../../../routes/api/v1/net-worth/accounts/+server'),
	'/api/v1/net-worth/accounts/[id]': () =>
		import('../../../routes/api/v1/net-worth/accounts/[id]/+server'),
	'/api/v1/net-worth/history': () => import('../../../routes/api/v1/net-worth/history/+server'),
	'/api/v1/tags': () => import('../../../routes/api/v1/tags/+server'),
	'/api/v1/tags/[id]': () => import('../../../routes/api/v1/tags/[id]/+server'),
	'/api/v1/goals': () => import('../../../routes/api/v1/goals/+server'),
	'/api/v1/goals/[id]': () => import('../../../routes/api/v1/goals/[id]/+server'),
	'/api/v1/rules': () => import('../../../routes/api/v1/rules/+server'),
	'/api/v1/rules/[id]': () => import('../../../routes/api/v1/rules/[id]/+server'),
	'/api/v1/rules/apply': () => import('../../../routes/api/v1/rules/apply/+server'),
	'/api/v1/notes': () => import('../../../routes/api/v1/notes/+server'),
	'/api/v1/recurring': () => import('../../../routes/api/v1/recurring/+server'),
	'/api/v1/recurring/[id]': () => import('../../../routes/api/v1/recurring/[id]/+server'),
	'/api/v1/recurring/schedules': () => import('../../../routes/api/v1/recurring/schedules/+server'),
	'/api/v1/recurring/schedules/[id]': () =>
		import('../../../routes/api/v1/recurring/schedules/[id]/+server'),
	'/api/v1/alerts': () => import('../../../routes/api/v1/alerts/+server'),
	'/api/v1/alerts/settings': () => import('../../../routes/api/v1/alerts/settings/+server'),
	'/api/v1/exchange-rates': () => import('../../../routes/api/v1/exchange-rates/+server'),
	'/api/v1/exchange-rates/[id]': () => import('../../../routes/api/v1/exchange-rates/[id]/+server'),
	'/api/v1/reports': () => import('../../../routes/api/v1/reports/+server'),
	'/api/v1/reports/monthly': () => import('../../../routes/api/v1/reports/monthly/+server'),
	'/api/v1/reports/forecast': () => import('../../../routes/api/v1/reports/forecast/+server'),
	'/api/v1/imports': () => import('../../../routes/api/v1/imports/+server'),
	'/api/v1/bank-connections': () => import('../../../routes/api/v1/bank-connections/+server'),
	'/api/v1/statement-balances': () => import('../../../routes/api/v1/statement-balances/+server'),
	'/api/v1/statement-balances/[id]': () =>
		import('../../../routes/api/v1/statement-balances/[id]/+server'),
	'/api/v1/receipts': () => import('../../../routes/api/v1/receipts/+server'),
	'/api/v1/receipts/[id]': () => import('../../../routes/api/v1/receipts/[id]/+server'),
	'/api/v1/receipts/[id]/file': () => import('../../../routes/api/v1/receipts/[id]/file/+server')
};
const ALL_ROUTES = Object.keys(API_ROUTES) as ApiRouteId[];
/** Every read that gives data of the member, so that needs a permission. `/token` gives none. */
const ROUTES = ALL_ROUTES.filter((route) => operationOf(route, 'GET')?.scope);
const WRITES = ALL_ROUTES.flatMap((route) =>
	API_METHODS.filter((method) => method !== 'GET' && operationOf(route, method)).map(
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
	/** What their one net worth account holds: the curve carries no name, so this tells it apart. */
	worth: string;
	/** Their amount for a large expense, for the settings, which carry no name either. */
	threshold: string;
	/** Their one income, their balance the day before it, and the rate they typed. */
	salary: string;
	before: string;
	rate: string;
	/** What the last statement of their account says it held. */
	stated: string;
	receiptId: string;
	token: string;
	accountId: string;
	ids: string[];
}

/** What only this member's answer holds. */
const ownText = (route: ApiRouteId, of: Member) => {
	switch (route) {
		case '/api/v1/net-worth/history':
			return of.worth;
		case '/api/v1/alerts/settings':
			return of.threshold;
		case '/api/v1/exchange-rates':
			return of.rate;
		case '/api/v1/reports/monthly':
			return of.salary;
		case '/api/v1/reports/forecast':
			return of.before;
		case '/api/v1/statement-balances':
			return of.stated;
		default:
			return of.mark;
	}
};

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
	const salaryCents = 200_000n + BigInt(created.length);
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
				amountCents: salaryCents,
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
	const balanceCents = 123_456n + BigInt(created.length - 1);
	const worth = await prisma.netWorthAccount.create({
		data: {
			...money,
			userId,
			name: `${mark} savings`,
			nameKey: computeNameKey(`${mark} savings`),
			type: 'savings',
			balanceCents,
			snapshots: {
				create: { ...money, userId, type: 'savings', balanceCents, capturedAt: now }
			}
		}
	});
	const goal = await prisma.savingsGoal.create({
		data: { ...money, userId, name: `${mark} trip`, targetAmountCents: 500_000n }
	});
	const tag = await prisma.tag.create({
		data: {
			userId,
			name: `${mark} holiday`,
			nameKey: computeNameKey(`${mark} holiday`),
			colorToken: 'azure'
		}
	});
	const rule = await prisma.categoryRule.create({
		data: {
			userId,
			name: `${mark} rule`,
			matchText: `${mark} market`,
			targetCategory: name,
			tags: { create: { tagId: tag.id } }
		}
	});
	const schedule = await prisma.scheduledTransaction.create({
		data: {
			...money,
			userId,
			label: `${mark} rent`,
			direction: 'expense',
			amountCents: 70_000n,
			cadence: 'monthly',
			firstDate: row.date
		}
	});
	// Under the 12.50 of the market, so each member has one large expense.
	const largeChargeCents = 500n + BigInt(created.length);
	await prisma.alertSettings.create({
		data: {
			...money,
			userId,
			consentExpiry: true,
			weeklyDigest: true,
			budgetLimit: false,
			largeChargeCents
		}
	});
	const typedRate = `1.${1000 + created.length}`;
	const typed = await prisma.memberRate.create({
		data: { userId, currency: 'CHF', date: new Date('2026-01-05T00:00:00.000Z'), rate: typedRate }
	});
	const statedCents = 770_000n + BigInt(created.length);
	await prisma.account.update({
		where: { id: account.id },
		data: {
			openingDate: new Date('2020-01-01T00:00:00.000Z'),
			openingBalanceCents: 0n,
			statementDate: new Date('2020-01-31T00:00:00.000Z'),
			statementBalanceCents: statedCents
		}
	});
	const batch = await prisma.importBatch.create({
		data: { userId, accountId: account.id, fileName: `${mark}.csv`, rowCount: 3 }
	});
	const connection = await prisma.bankConnection.create({
		data: {
			userId,
			provider: 'enablebanking',
			aspspName: `${mark} bank`,
			providerSessionId: `${mark}-session-secret`,
			credentialsEncrypted: `${mark}-credentials-secret`,
			lastSyncError: `${mark}-error-secret`
		}
	});
	const receipt = await attachReceipt(userId, plain.id, {
		name: `${mark} ticket.pdf`,
		bytes: bytesOf(pdf(), ascii(`% ${mark}\n%%EOF\n`))
	});
	if (!receipt.ok) throw new Error(receipt.reason);
	const { token } = await mint(userId);
	return {
		id: userId,
		mark,
		worth: (Number(balanceCents) / 100).toFixed(2),
		threshold: (Number(largeChargeCents) / 100).toFixed(2),
		salary: (Number(salaryCents) / 100).toFixed(2),
		before: (-Number(salaryCents - 1250n) / 100).toFixed(2),
		rate: typedRate,
		stated: (Number(statedCents) / 100).toFixed(2),
		receiptId: receipt.id,
		token,
		accountId: account.id,
		ids: [
			account.id,
			category.id,
			plain.id,
			split.id,
			budget.id,
			worth.id,
			goal.id,
			tag.id,
			rule.id,
			schedule.id,
			typed.id,
			batch.id,
			connection.id,
			receipt.id
		]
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

/** How the MCP server names itself (#1636), at any version. */
const ASSISTANT = { 'user-agent': `${ASSISTANT_CLIENT}/1.7.0` };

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
	const json = /json/.test(response.headers.get('content-type') ?? '');
	return {
		status: response.status,
		headers: response.headers,
		text,
		body: json ? JSON.parse(text) : undefined
	};
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const get = (caller: Member, path: string) => send({ path, headers: bearer(caller.token) });
/** A route as its caller asks for it: the one that names a row names one of `of`. */
const at = (route: ApiRouteId, of: Member) => ({
	path: route.replace('[id]', of.receiptId),
	routeId: route,
	params: { id: of.receiptId }
});
const open = (caller: Member, route: ApiRouteId, query = '') => {
	const { path, ...rest } = at(route, caller);
	return send({ path: `${path}${query}`, ...rest, headers: bearer(caller.token) });
};

const logged = () => JSON.stringify(lines);
let a: Member;
let b: Member;

const receiptsRoot = mkdtempSync(join(tmpdir(), 'bp-api-receipts-'));

beforeAll(async () => {
	process.env.BP_RECEIPTS_DIR = receiptsRoot;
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
	rmSync(receiptsRoot, { recursive: true, force: true });
});

describe.each(ROUTES)('%s', (route) => {
	it('answers the caller with their own rows and none of another member', async () => {
		for (const [caller, other] of [
			[a, b],
			[b, a]
		]) {
			const { status, text } = await open(caller, route);
			expect(status, text).toBe(200);
			expect(text).toContain(ownText(route, caller));
			expect(text).not.toContain(ownText(route, other));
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
			{ ...at(route, a) },
			{ ...at(route, a), cookie: a.token },
			{ path: `${at(route, a).path}?access_token=${a.token}`, routeId: route },
			{ ...at(route, a), headers: { authorization: `Basic ${a.token}` } },
			{ ...at(route, a), headers: { authorization: a.token } },
			{ ...at(route, a), headers: bearer(`${a.token} x`) },
			{ ...at(route, a), headers: bearer(mintAccessToken()) },
			{ ...at(route, a), headers: bearer(expiring) },
			{ ...at(route, a), headers: bearer(revoked) }
		];
		for (const request of refused) {
			const { status, headers, text } = await send(request);
			expect(status, JSON.stringify(Object.keys(request.headers ?? {}))).toBe(401);
			expect(headers.get('www-authenticate')).toMatch(/^Bearer /);
			expect(headers.get('content-type')).toBe('application/problem+json');
			expect(text).not.toContain(ownText(route, a));
		}
		expect(logged()).not.toContain(revoked);
		expect(logged()).not.toContain(expiring);
	});

	it('answers a token holding its one scope, and refuses one holding any or all of the others', async () => {
		// Their own member: a request for each permission and route is more than a minute allows one.
		const c = await member('Cedar');
		const scope = operationOf(route, 'GET')!.scope!;
		expect(scope).toMatch(/:read$/);
		const others = API_SCOPES.filter((each) => each !== scope);
		for (const [scopes, status] of [
			[[scope], 200],
			...others.map((each) => [[each], 403] as const),
			[others, 403]
		] as const) {
			const { id, token } = await mint(c.id, scopes);
			const answer = await send({ ...at(route, c), headers: bearer(token) });
			expect(answer.status, scopes.join(' ')).toBe(status);
			if (status === 403) {
				expect(answer.text).not.toContain(ownText(route, c));
				expect(answer.headers.get('www-authenticate')).toContain(`scope="${scope}"`);
			}
			await prisma.personalAccessToken.delete({ where: { id } });
		}
	});

	it('refuses a token without the scope, and writes nothing', async () => {
		const { id, token } = await mint(a.id);
		await prisma.personalAccessToken.update({ where: { id }, data: { scopes: 'later:scope' } });
		const forbidden = await send({ ...at(route, a), headers: bearer(token) });
		expect(forbidden.status).toBe(403);
		expect(forbidden.headers.get('www-authenticate')).toContain('insufficient_scope');
		expect(logged()).toContain('authz_fail');
		await prisma.personalAccessToken.delete({ where: { id } });

		for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
			if (operationOf(route, method)) continue;
			const { status, headers } = await send({ ...at(route, a), method, headers: bearer(a.token) });
			expect(status, method).toBe(405);
			expect(headers.get('allow')).toMatch(/^GET, HEAD(, (POST|PATCH|DELETE))*$/);
		}
	});

	it('refuses a parameter it does not know, and one given twice', async () => {
		for (const query of [`userId=${b.id}`, 'limit=1&limit=2']) {
			const { status, body } = await open(a, route, `?${query}`);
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
			transferPairId: null,
			splits: []
		});
		expect(body.data).toContainEqual(
			expect.objectContaining({ label: 'Aster salary', amount: a.salary, category: null })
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

/** Every page of a list, one row at a time. */
async function everyPage<Row>(caller: Member, path: string): Promise<Row[]> {
	const rows: Row[] = [];
	let cursor: string | null = null;
	do {
		const query = new URLSearchParams({ limit: '1', ...(cursor && { cursor }) });
		const { status, body, text } = await get(
			caller,
			`${path}${path.includes('?') ? '&' : '?'}${query}`
		);
		expect(status, text).toBe(200);
		expect(body.data).toHaveLength(1);
		rows.push(body.data[0]);
		cursor = body.nextCursor;
	} while (cursor !== null && rows.length < 20);
	return rows;
}

describe('what a token can do (#1636)', () => {
	const PATH = '/api/v1/token';
	const ask = (token: string, query = '') =>
		send({ path: `${PATH}${query}`, routeId: PATH, headers: bearer(token) });

	it('is the only route that takes any token', () => {
		const open = ALL_ROUTES.flatMap((route) =>
			API_METHODS.filter((method) => operationOf(route, method)?.scope === null).map((method) => [
				method,
				route
			])
		);
		expect(open).toEqual([['GET', PATH]]);
	});

	it('answers its own permissions and nothing else, whichever it has', async () => {
		for (const scopes of [['tags:write'], ['accounts:read', 'rules:delete']] as const) {
			const { id, token } = await mint(a.id, scopes);
			const { status, body } = await ask(token);
			expect([status, body]).toEqual([200, { data: { scopes: [...scopes], changes: true } }]);
			await prisma.personalAccessToken.delete({ where: { id } });
		}
	});

	it('leaves out a permission this version does not know', async () => {
		const { id, token } = await mint(a.id);
		await prisma.personalAccessToken.update({
			where: { id },
			data: { scopes: 'tags:write later:scope' }
		});
		expect((await ask(token)).body).toEqual({ data: { scopes: ['tags:write'], changes: true } });
		await prisma.personalAccessToken.delete({ where: { id } });
	});

	it('says when the instance takes no change', async () => {
		vi.stubEnv('BP_API', 'read_only');
		try {
			expect((await ask(a.token)).body.data.changes).toBe(false);
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('says to an assistant what it may change, and to a script what the API takes', async () => {
		vi.stubEnv('BP_API_ASSISTANT', 'read_only');
		try {
			const headers = { ...bearer(a.token), ...ASSISTANT };
			const answer = await send({ path: PATH, routeId: PATH, headers });
			expect(answer.body.data.changes).toBe(false);
			expect((await ask(a.token)).body.data.changes).toBe(true);
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('gives nothing without a valid token, takes no parameter and no other method', async () => {
		const { id, token } = await mint(a.id);
		await prisma.personalAccessToken.update({ where: { id }, data: { revokedAt: now } });
		for (const headers of [{}, bearer(mintAccessToken()), bearer(token)]) {
			const { status, text } = await send({ path: PATH, routeId: PATH, headers });
			expect(status).toBe(401);
			expect(text).not.toContain('accounts:read');
		}
		expect((await ask(a.token, `?userId=${b.id}`)).status).toBe(400);
		for (const method of ['POST', 'PATCH', 'DELETE']) {
			const answer = await send({ path: PATH, routeId: PATH, method, headers: bearer(a.token) });
			expect([method, answer.status]).toEqual([method, 405]);
		}
		await prisma.personalAccessToken.delete({ where: { id } });
	});
});

describe('a token made before the reads of 1.7', () => {
	it('reads none of the data that has a permission of its own', async () => {
		const { token } = await mint(a.id, [
			'accounts:read',
			'transactions:read',
			'budgets:read',
			'net-worth:read',
			'transactions:write',
			'budgets:write',
			'net-worth:write'
		]);
		const open = [];
		for (const route of ROUTES) {
			const { status } = await send({ ...at(route, a), headers: bearer(token) });
			if (status === 200) open.push(route);
			else expect(status, route).toBe(403);
		}
		expect(open).toEqual([
			'/api/v1/accounts',
			'/api/v1/transactions',
			'/api/v1/categories',
			'/api/v1/tags',
			'/api/v1/budgets',
			'/api/v1/net-worth'
		]);
	});
});

describe('lists', () => {
	it.each(['/api/v1/tags', '/api/v1/goals', '/api/v1/rules'])(
		'%s gives each row once, newest first, two made at the same instant included',
		async (path) => {
			const c = await member('Elder');
			const at = [
				new Date('2026-01-01T00:00:00.000Z'),
				new Date('2026-01-02T00:00:00.000Z'),
				new Date('2026-01-02T00:00:00.000Z')
			];
			for (const [index, createdAt] of at.entries()) {
				const name = `Elder ${index}`;
				await prisma.tag.create({
					data: { userId: c.id, name, nameKey: name, colorToken: 'clay', createdAt }
				});
				await prisma.savingsGoal.create({
					data: { ...DEFAULT_DENOMINATION, userId: c.id, name, targetAmountCents: 1n, createdAt }
				});
				await prisma.categoryRule.create({
					data: { userId: c.id, name, matchText: 'x', targetCategory: 'x', createdAt }
				});
			}
			const rows = await everyPage<{ id: string; name: string }>(c, path);
			expect(new Set(rows.map(({ id }) => id)).size).toBe(4);
			expect(
				rows
					.slice(1, 3)
					.map(({ name }) => name)
					.sort()
			).toEqual(['Elder 1', 'Elder 2']);
			expect(rows[3].name).toBe('Elder 0');
			expect((await get(c, path)).body.data).toEqual(rows);
			expect((await get(c, `${path}?limit=201`)).status).toBe(400);
			expect((await get(c, `${path}?cursor=abc`)).status).toBe(400);
		}
	);
});

describe('categories and tags', () => {
	it('give the nature set for a category, null when none is, and the color of a tag', async () => {
		const c = await member('Fern');
		const name = 'Fern food';
		expect((await get(c, '/api/v1/categories')).body.data).toEqual([
			{ id: c.ids[1], name, nature: null }
		]);
		await prisma.categoryNatureMapping.create({
			data: {
				userId: c.id,
				categoryName: name,
				categoryNameKey: computeNameKey(name),
				nature: 'investment'
			}
		});
		expect((await get(c, '/api/v1/categories')).body.data).toEqual([
			{ id: c.ids[1], name, nature: 'investment' }
		]);
		expect((await get(c, '/api/v1/tags')).body.data).toEqual([
			{ id: c.ids[7], name: 'Fern holiday', color: 'azure' }
		]);
	});
});

describe('a linked transfer', () => {
	it('names its other side on both', async () => {
		const c = await member('Gorse');
		const [out, into] = c.ids.slice(2, 4);
		await prisma.transaction.update({ where: { id: out }, data: { transferPairId: into } });
		await prisma.transaction.update({ where: { id: into }, data: { transferPairId: out } });
		const { body } = await get(c, '/api/v1/transactions');
		const pairs = body.data.map((row: Record<string, unknown>) => [
			row.id,
			row.transfer,
			row.transferPairId
		]);
		expect(pairs).toHaveLength(2);
		expect(pairs).toContainEqual([out, true, into]);
		expect(pairs).toContainEqual([into, true, out]);
	});
});

describe('savings goals', () => {
	it('give the amounts and the progress the page shows, and no deleted goal', async () => {
		const c = await member('Heath');
		await prisma.savingsGoal.update({
			where: { id: c.ids[6] },
			data: { currentAmountCents: 125_000n, targetDate: new Date('2030-06-30T12:00:00.000Z') }
		});
		await prisma.savingsGoal.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				name: 'Heath gone',
				targetAmountCents: 1n,
				deletedAt: now
			}
		});
		expect((await get(c, '/api/v1/goals')).body).toEqual({
			data: [
				{
					id: c.ids[6],
					name: 'Heath trip',
					target: '5000.00',
					current: '1250.00',
					currency: 'EUR',
					progress: 25,
					status: 'in_progress',
					targetDate: '2030-06-30',
					netWorthAccountId: null,
					frozen: false
				}
			],
			nextCursor: null
		});
	});

	it('follow the net worth account they are linked to, then freeze once it is removed', async () => {
		const c = await member('Iris');
		const [worthId, goalId] = c.ids.slice(5, 7);
		await prisma.savingsGoal.update({
			where: { id: goalId },
			data: { netWorthAccountId: worthId }
		});
		const read = async () => (await get(c, '/api/v1/goals')).body.data[0];
		expect(await read()).toMatchObject({
			current: c.worth,
			netWorthAccountId: worthId,
			frozen: false
		});
		// The page stores what it shows: that is what stays.
		await readSavingsGoals(c.id);
		await prisma.netWorthAccount.update({
			where: { id: worthId },
			data: { deletedAt: now, balanceCents: 1n }
		});
		expect(await read()).toMatchObject({ current: c.worth, netWorthAccountId: null, frozen: true });
	});
});

describe('reading a goal', () => {
	it('stores nothing: the token only reads', async () => {
		const c = await member('Laurel');
		const [worthId, goalId] = c.ids.slice(5, 7);
		await prisma.savingsGoal.update({
			where: { id: goalId },
			data: { netWorthAccountId: worthId, targetAmountCents: 1n }
		});
		const stored = () => prisma.savingsGoal.findUniqueOrThrow({ where: { id: goalId } });
		const before = await stored();
		expect((await get(c, '/api/v1/goals')).body.data[0]).toMatchObject({
			current: c.worth,
			status: 'reached'
		});
		const after = await stored();
		expect(after.updatedAt).toEqual(before.updatedAt);
		expect(after.reachedAt).toBeNull();
	});
});

describe('rules', () => {
	it('give what they match and what they do', async () => {
		const c = await member('Juniper');
		await prisma.categoryRule.update({
			where: { id: c.ids[8] },
			data: {
				isRegex: true,
				targetNature: 'spending',
				accountId: c.accountId,
				direction: 'debit',
				amountMinMinor: 1000n,
				amountCurrency: 'EUR',
				amountExponent: 2
			}
		});
		expect((await get(c, '/api/v1/rules')).body).toEqual({
			data: [
				{
					id: c.ids[8],
					name: 'Juniper rule',
					match: 'Juniper market',
					regex: true,
					type: 'expense',
					accountId: c.accountId,
					minAmount: '10.00',
					maxAmount: null,
					currency: 'EUR',
					category: 'Juniper food',
					nature: 'spending',
					tags: ['Juniper holiday'],
					enabled: true,
					paused: false
				}
			],
			nextCursor: null
		});
	});

	it('give the upper amount, and the income ones', async () => {
		const c = await member('Medlar');
		await prisma.categoryRule.update({
			where: { id: c.ids[8] },
			data: { direction: 'credit', amountMaxMinor: 2550n, amountCurrency: 'EUR', amountExponent: 2 }
		});
		const [rule] = (await get(c, '/api/v1/rules')).body.data;
		expect(rule).toMatchObject({ type: 'income', minAmount: null, maxAmount: '25.50' });
	});

	it.each([
		['its category is gone', { targetCategory: 'Nowhere' }],
		['its direction is a word this version does not know', { direction: 'sideways' }]
	])('say they are paused when %s', async (_, data) => {
		const c = await member('Kelp');
		await prisma.categoryRule.update({ where: { id: c.ids[8] }, data });
		const [rule] = (await get(c, '/api/v1/rules')).body.data;
		expect(rule).toMatchObject({ enabled: true, paused: true, type: null });
	});
});

describe('notes', () => {
	const path = '/api/v1/notes';

	it('give the words of the member as written, and those of the bank with its numbers shortened', async () => {
		const c = await member('Mallow');
		const [, categoryId, plain, split] = c.ids;
		const note = 'Order 1234567890,  paid to 0612345678';
		await prisma.transaction.update({ where: { id: plain }, data: { notes: note } });
		await prisma.transactionSplit.createMany({
			data: [
				{ position: 1, note: 'second' },
				{ position: 0, note: null }
			].map((part) => ({
				...part,
				transactionId: split,
				categoryId,
				amountCents: 100_000n
			}))
		});
		const bank = await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				accountId: c.accountId,
				date: new Date('2026-01-05T00:00:00.000Z'),
				categoryId,
				label: 'Transfer',
				amountCents: 100n,
				type: 'income',
				source: 'csv',
				notes: `${'long '.repeat(40)}account 1234567890 or fr76 3000 6000 0112 3456 7890 189`
			}
		});
		const answer = (await get(c, path)).body;
		expect(answer.nextCursor).toBeNull();
		expect(answer.data).toHaveLength(3);
		expect(answer.data).toEqual(
			expect.arrayContaining([
				{ transactionId: plain, date: today, note, ownNote: note, splits: [] },
				{ transactionId: split, date: today, note: null, ownNote: null, splits: [null, 'second'] },
				{
					transactionId: bank.id,
					date: '2026-01-05',
					note: expect.stringMatching(/^(long ){40}account 123… or FR76…$/),
					ownNote: null,
					splits: []
				}
			])
		);
		expect(
			(await everyPage<{ transactionId: string }>(c, path)).map((row) => row.transactionId)
		).toEqual(answer.data.map((row: { transactionId: string }) => row.transactionId));
		const january = await get(c, `${path}?from=2026-01-05&to=2026-01-05`);
		expect(january.body.data).toHaveLength(1);
	});

	it('are named by no other permission', async () => {
		const { token } = await mint(
			a.id,
			API_SCOPES.filter((scope) => scope !== 'notes:read')
		);
		for (const route of ROUTES.filter((each) => each !== path)) {
			const { text } = await send({ ...at(route, a), headers: bearer(token) });
			expect(text, route).not.toContain('private note');
		}
	});
});

describe('recurring payments', () => {
	const path = '/api/v1/recurring';

	it('give the month of the page, last first, one page at a time', async () => {
		const c = await member('Nettle');
		await prisma.scheduledTransaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				label: 'Nettle weekly',
				direction: 'income',
				amountCents: 2_500n,
				cadence: 'weekly',
				firstDate: new Date(`${today}T00:00:00.000Z`)
			}
		});
		const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
			.toISOString()
			.slice(0, 7);
		const { bills } = await readBillsMonth(c.id, next);
		const { body } = await get(c, `${path}?month=${next}`);
		expect(body).toMatchObject({
			month: next,
			currency: 'EUR',
			toPay: (bills.remainingExpenseCents / 100).toFixed(2),
			toReceive: (bills.expectedIncomeCents / 100).toFixed(2),
			nextCursor: null
		});
		const days = body.data.map((row: { date: string }) => row.date);
		expect(days).toHaveLength(bills.rows.length);
		expect(days.length).toBeGreaterThan(4);
		expect(days).toEqual([...days].sort().reverse());
		expect(body.data.find((row: { name: string }) => row.name === 'Nettle rent')).toEqual({
			id: expect.stringMatching(/^\d{4}-\d\d-\d\d-[\w-]+$/),
			name: 'Nettle rent',
			type: 'expense',
			category: null,
			nature: null,
			date: expect.stringContaining(next),
			amount: '-700.00',
			status: 'upcoming',
			daysLate: null,
			confidence: 'confirmed',
			cadence: 'monthly',
			scheduleId: c.ids[9]
		});
		expect(await everyPage(c, `${path}?month=${next}`)).toEqual(body.data);
	});

	it('sign what an import paid, which it stores without a sign', async () => {
		const c = await member('Tansy');
		const month = (back: number) =>
			new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 5));
		await prisma.transaction.createMany({
			data: [1, 2, 3, 4].map((back) => ({
				...DEFAULT_DENOMINATION,
				userId: c.id,
				accountId: c.ids[0],
				categoryId: c.ids[1],
				label: 'Tansy gym',
				amountCents: 1_299n,
				type: 'expense',
				source: 'csv',
				date: month(back)
			}))
		});
		const { body } = await get(c, `${path}?month=${month(1).toISOString().slice(0, 7)}`);
		expect(body.data.filter((row: { name: string }) => row.name === 'Tansy Gym')).toMatchObject([
			{ type: 'expense', amount: '-12.99', status: 'settled' }
		]);
	});

	it('count what another currency left out', async () => {
		const c = await member('Oleander');
		await prisma.scheduledTransaction.create({
			data: {
				userId: c.id,
				currency: 'JPY',
				exponent: 0,
				label: 'Abroad',
				direction: 'expense',
				amountCents: 900n,
				cadence: 'yearly',
				firstDate: new Date('2026-03-01T00:00:00.000Z')
			}
		});
		expect((await get(c, path)).body.conversion.leftOut).toEqual({
			count: 1,
			currencies: ['JPY']
		});
		const planned = (await get(c, `${path}/schedules`)).body.data;
		expect(planned).toHaveLength(2);
		expect(planned).toContainEqual({
			id: expect.any(String),
			name: 'Abroad',
			type: 'expense',
			amount: '900',
			currency: 'JPY',
			cadence: 'yearly',
			firstDate: '2026-03-01'
		});
	});

	it.each(['2026-13', '2026', '2026-1', '1999-01', ''])(
		'refuse the month « %s »',
		async (month) => {
			const { status, body } = await get(a, `${path}?month=${month}`);
			expect(status).toBe(400);
			expect(body.detail).toMatch(/^month: /);
		}
	);
});

describe('alerts', () => {
	it('are the ones of the page, each with what it says', async () => {
		const c = await member('Peony');
		await prisma.alertSettings.update({
			where: { userId: c.id },
			data: { budgetLimit: true, lowBalanceCents: 10_000n }
		});
		await prisma.monthlyBudget.update({
			where: { id: c.ids[4] },
			data: { amountCents: 1_000n }
		});
		const checking = await prisma.netWorthAccount.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				name: 'Peony checking',
				nameKey: 'peony checking',
				type: 'checking',
				balanceCents: 5_000n
			}
		});
		const week = digestWeek(now);
		// Its own category: the week can be in the month of the budget, or not.
		const other = await prisma.category.create({
			data: { userId: c.id, name: 'Shop', nameKey: 'shop' }
		});
		await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				accountId: c.accountId,
				date: new Date(`${week.from}T00:00:00.000Z`),
				categoryId: other.id,
				label: 'Peony shop',
				amountCents: -300n,
				type: 'expense',
				source: 'manual'
			}
		});
		const inbox = await readInbox(c.id);
		await markAlertsSeen(c.id, [`charge:${c.ids[2]}`]);
		const { body } = await get(c, '/api/v1/alerts');
		expect(body.data.map((each: { id: string }) => each.id)).toEqual(
			inbox.alerts.map(({ alert }) => alert.key)
		);
		const of = (kind: string) => body.data.filter((each: { kind: string }) => each.kind === kind);
		expect(of('balance')).toEqual([
			{
				id: expect.stringContaining(checking.id),
				kind: 'balance',
				seen: false,
				account: 'Peony checking',
				balance: '50.00',
				currency: 'EUR'
			}
		]);
		expect(of('budget')).toEqual([
			{
				id: expect.any(String),
				kind: 'budget',
				seen: false,
				category: 'Peony food',
				status: 'over_budget',
				spent: '12.50',
				limit: '10.00',
				currency: 'EUR'
			}
		]);
		expect(of('charge')).toEqual([
			{
				id: `charge:${c.ids[2]}`,
				kind: 'charge',
				seen: true,
				transactionId: c.ids[2],
				label: 'Peony market',
				date: today,
				amount: '12.50',
				currency: 'EUR'
			}
		]);
		expect(of('digest')).toEqual([
			{
				id: `digest:${week.from}`,
				kind: 'digest',
				seen: false,
				...week,
				income: '0.00',
				expense: '3.00',
				currency: 'EUR',
				leftOut: { count: 0, currencies: [] }
			}
		]);
	});

	it('give the choices, and those of a member who never made one', async () => {
		const c = await member('Quince');
		const read = async () => (await get(c, '/api/v1/alerts/settings')).body.data;
		expect(await read()).toEqual({
			consentExpiry: true,
			weeklyDigest: true,
			budgetLimit: false,
			largeCharge: c.threshold,
			lowBalance: null,
			unusualSpending: { percent: 30, from: '20.00' },
			currency: 'EUR'
		});
		await prisma.alertSettings.update({
			where: { userId: c.id },
			data: { budgetLimit: true, weeklyDigest: false, largeChargeCents: null, lowBalanceCents: 0n }
		});
		expect(await read()).toMatchObject({
			weeklyDigest: false,
			budgetLimit: true,
			largeCharge: null,
			lowBalance: '0.00'
		});
		await prisma.alertSettings.delete({ where: { userId: c.id } });
		expect(await read()).toMatchObject({ weeklyDigest: true, budgetLimit: false });
	});

	it('mark nothing as seen: the token only reads', async () => {
		const c = await member('Rowan');
		await get(c, '/api/v1/alerts');
		expect(await prisma.alertRead.count({ where: { userId: c.id } })).toBe(0);
	});
});

describe('the net worth curve', () => {
	const path = '/api/v1/net-worth/history';

	it('gives the total at each change, newest first, between two days', async () => {
		const c = await member('Lotus');
		const at = (day: string) => new Date(`${day}T12:00:00.000Z`);
		for (const [day, balanceCents] of [
			['2026-01-01', 10_000n],
			['2026-01-02', 20_000n],
			['2026-01-03', 30_000n]
		] as const) {
			await prisma.netWorthSnapshot.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId: c.id,
					accountId: c.ids[5],
					type: 'savings',
					balanceCents,
					capturedAt: at(day)
				}
			});
		}
		const totals = [
			{ at: now.toISOString(), total: c.worth },
			{ at: '2026-01-03T12:00:00.000Z', total: '300.00' },
			{ at: '2026-01-02T12:00:00.000Z', total: '200.00' },
			{ at: '2026-01-01T12:00:00.000Z', total: '100.00' }
		];
		expect((await get(c, path)).body).toEqual({
			data: totals,
			nextCursor: null,
			currency: 'EUR',
			leftOut: { count: 0, currencies: [] }
		});
		expect(await everyPage(c, path)).toEqual(totals);
		const between = await get(c, `${path}?from=2026-01-02&to=2026-01-02`);
		expect(between.body.data).toEqual(totals.slice(2, 3));
	});

	it('names an account it could not convert instead of adding it one for one', async () => {
		const c = await member('Moss');
		await prisma.netWorthAccount.create({
			data: {
				userId: c.id,
				currency: 'GBP',
				exponent: 2,
				name: 'Moss pounds',
				type: 'savings',
				balanceCents: 999n,
				snapshots: {
					create: {
						userId: c.id,
						currency: 'GBP',
						exponent: 2,
						type: 'savings',
						balanceCents: 999n,
						capturedAt: now
					}
				}
			}
		});
		const { body } = await get(c, path);
		expect(body.leftOut).toEqual({ count: 1, currencies: ['GBP'] });
		for (const { total } of body.data) expect(total).toBe(c.worth);
	});
});

describe('exchange rates', () => {
	it('gives each typed rate once, newest first', async () => {
		const c = await member('Yarrow');
		await prisma.memberRate.createMany({
			data: ['2026-01-01', '2026-01-02', '2026-01-03'].map((day) => ({
				userId: c.id,
				currency: 'USD',
				date: new Date(`${day}T00:00:00.000Z`),
				rate: '1.0832',
				createdAt: new Date('2026-01-04T00:00:00.000Z')
			}))
		});
		const rows = await everyPage<{ id: string; from: string }>(c, '/api/v1/exchange-rates');
		expect(rows[0]).toEqual({ id: c.ids[10], currency: 'CHF', from: '2026-01-05', rate: c.rate });
		expect(rows.slice(1)).toHaveLength(3);
		expect(rows.slice(1).map(({ from }) => from)).toEqual(
			expect.arrayContaining(['2026-01-01', '2026-01-02', '2026-01-03'])
		);
		expect(rows[1]).toMatchObject({ currency: 'USD', rate: '1.0832' });
	});
});

describe('reports', () => {
	const path = '/api/v1/reports';
	const spend = async (c: Member, day: string, more: object = {}) =>
		prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				accountId: c.accountId,
				categoryId: c.ids[1],
				date: new Date(`${day}T00:00:00.000Z`),
				label: 'Shop',
				amountCents: 700n,
				type: 'expense',
				source: 'csv',
				...more
			}
		});
	const page = async (c: Member, query: string) =>
		(await reportsLoad(
			requestEvent({
				url: new URL(`http://localhost/reports?${query}`),
				locals: { user: { id: c.id } }
			}) as never
		)) as Exclude<Awaited<ReturnType<typeof reportsLoad>>, void>;

	it('add up a period, both days included, transfers left out, every category named', async () => {
		const c = await member('Zinnia');
		await spend(c, '2025-02-28');
		await spend(c, '2025-03-01');
		await spend(c, '2025-03-31');
		await spend(c, '2025-04-01');
		await spend(c, '2025-03-10', { natureManual: 'transfer', amountCents: 5_000n });
		await spend(c, '2025-03-11', { type: 'income', amountCents: 3_000n });
		for (let index = 0; index < 6; index += 1) {
			const name = `Zinnia ${index}`;
			const { id } = await prisma.category.create({ data: { userId: c.id, name, nameKey: name } });
			await spend(c, '2025-03-12', { categoryId: id, amountCents: 100n });
		}
		const { body } = await get(c, `${path}?from=2025-03-01&to=2025-03-31`);
		expect(body.data).toMatchObject({
			from: '2025-03-01',
			to: '2025-03-31',
			currency: 'EUR',
			income: '30.00',
			expense: '20.00',
			balance: '10.00',
			incomeByCategory: [{ category: 'Zinnia food', amount: '30.00' }],
			transactions: 10,
			transfersLeftOut: 1,
			conversion: { leftOut: { count: 0 } }
		});
		expect(body.data.expenseByCategory).toHaveLength(7);
		expect(body.data.expenseByCategory[0]).toEqual({ category: 'Zinnia food', amount: '14.00' });
		const { report } = await page(c, 'period=custom&from=2025-03-01&to=2025-03-31');
		expect([report.incomeCents, report.expenseCents, report.transactionCount]).toEqual([
			3_000, 2_000, 10
		]);
	});

	it('give this month without a period, and refuse half of one or one backwards', async () => {
		const { data } = (await get(a, path)).body;
		expect(data).toMatchObject({
			from: `${today.slice(0, 7)}-01`,
			income: a.salary,
			expense: '12.50',
			incomeByCategory: [{ category: null, amount: a.salary }]
		});
		for (const query of [
			'from=2025-03-01',
			'to=2025-03-01',
			'from=2025-03-02&to=2025-03-01',
			'from=0999-01-01&to=2025-03-01',
			'from=2025-02-30&to=2025-03-01'
		]) {
			expect((await get(a, `${path}?${query}`)).status, query).toBe(400);
		}
		expect((await get(a, `${path}?from=1000-01-01&to=9999-12-31`)).body.data).toMatchObject({
			income: a.salary,
			to: '9999-12-31'
		});
	});

	it('count what has no rate, and give the months and the forecast of the page', async () => {
		const c = await member('Aconite');
		await spend(c, today, { currency: 'JPY', exponent: 0 });
		await spend(c, '2020-01-01', { currency: 'JPY', exponent: 0 });
		await prisma.netWorthAccount.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				name: 'Aconite checking',
				type: 'checking',
				balanceCents: 10_000n
			}
		});
		const leftOut = { count: 1, currencies: ['JPY'] };
		const [monthly, forecast, shownMonths, shownForecast] = [
			(await get(c, `${path}/monthly`)).body.data,
			(await get(c, `${path}/forecast`)).body.data,
			await page(c, 'view=monthly'),
			await page(c, 'view=forecast')
		];
		expect((await get(c, path)).body.data.conversion.leftOut).toEqual(leftOut);
		expect(monthly.conversion.leftOut).toEqual(leftOut);
		expect(forecast.conversion.leftOut).toEqual(leftOut);

		expect(monthly.months).toHaveLength(13);
		expect(monthly.months.map((each: { income: string }) => each.income)).toEqual(
			shownMonths.incomeExpenseByMonth.map(({ incomeCents }: { incomeCents: number }) =>
				(incomeCents / 100).toFixed(2)
			)
		);
		expect(monthly.months[12]).toEqual({
			month: today.slice(0, 7),
			income: c.salary,
			expense: '12.50',
			partial: true
		});
		expect(monthly.months[11].partial).toBe(false);

		expect(forecast.fromBalance).toBe(true);
		expect(forecast.days.map((day: { balance: string }) => day.balance)).toEqual(
			shownForecast.cashFlowForecast.days.map(({ balanceCents }: { balanceCents: number }) =>
				(balanceCents / 100).toFixed(2)
			)
		);
		const at = forecast.days.findIndex((day: { date: string }) => day.date === today);
		expect(forecast.days[at]).toEqual({ date: today, balance: '100.00', projected: false });
		expect(forecast.days[at + 1].projected).toBe(true);
		expect((await get(a, `${path}/forecast`)).body.data.fromBalance).toBe(false);
	});
});

describe('imports', () => {
	const path = '/api/v1/imports';

	it('give what each brought and left out, a file name with its long numbers shortened', async () => {
		const c = await member('Clover');
		const file = await prisma.importBatch.create({
			data: {
				userId: c.id,
				accountId: c.accountId,
				fileName: 'export_00012345678_20260105.csv',
				rowCount: 9,
				// What the batch stored on the day: not what is left of it, and not what is given.
				importedRows: 7,
				duplicateRows: 2,
				invalidRows: 1,
				periodStart: new Date('2026-01-01T00:00:00.000Z'),
				periodEnd: new Date('2026-01-05T00:00:00.000Z'),
				createdAt: new Date('2026-01-06T10:00:00.000Z')
			}
		});
		await prisma.transaction.update({
			where: { id: c.ids[2] },
			data: { importBatchId: file.id }
		});
		const bank = await prisma.importBatch.create({
			data: {
				userId: c.id,
				source: 'enablebanking',
				profile: 'enablebanking',
				fileName: 'Clover Bank 12345678901',
				rowCount: 4,
				createdAt: new Date('2026-01-05T10:00:00.000Z')
			}
		});
		const rows = await everyPage<{ id: string }>(c, path);
		expect(rows.map(({ id }) => id)).toEqual([c.ids[11], file.id, bank.id]);
		expect(rows.slice(1)).toEqual([
			{
				id: file.id,
				importedAt: '2026-01-06T10:00:00.000Z',
				origin: 'file',
				name: 'export_0001…_20260105.csv',
				accountId: c.accountId,
				from: '2026-01-01',
				to: '2026-01-05',
				rows: 9,
				transactions: 1,
				duplicates: 2,
				invalid: 1
			},
			{
				id: bank.id,
				importedAt: '2026-01-05T10:00:00.000Z',
				origin: 'bank',
				name: 'Clover Bank 12345678901',
				accountId: null,
				from: null,
				to: null,
				rows: 4,
				transactions: 0,
				duplicates: 0,
				invalid: 0
			}
		]);
	});
});

describe('bank connections', () => {
	const path = '/api/v1/bank-connections';
	const DAY = 86_400_000;

	it('give their state and last sync, and nothing of the consent or of what the bank answered', async () => {
		const c = await member('Fennel');
		const inDays = (days: number) => new Date(now.getTime() + days * DAY);
		const synced = new Date('2026-01-06T10:00:00.000Z');
		const make = async (data: object, day: number) =>
			prisma.bankConnection.create({
				data: {
					userId: c.id,
					provider: 'enablebanking',
					createdAt: new Date(Date.UTC(2026, 0, day)),
					...data
				}
			});
		const good = await make(
			{ consentExpiresAt: inDays(90), lastSyncAt: synced, lastSyncStatus: 'ok' },
			9
		);
		await make({ consentExpiresAt: inDays(5), lastSyncAt: synced, lastSyncStatus: 'error' }, 8);
		await make({ consentExpiresAt: inDays(-1), lastSyncAt: synced }, 7);
		await make({ consentExpiresAt: inDays(10) }, 5);
		await make({ status: 'error', consentExpiresAt: inDays(90) }, 6);
		await prisma.account.update({
			where: { id: c.accountId },
			data: { bankConnectionId: good.id }
		});
		const rows = await everyPage<{ state: string; lastSyncOk: boolean | null }>(c, path);
		expect(rows.map(({ state, lastSyncOk }) => [state, lastSyncOk])).toEqual([
			['active', null],
			['active', true],
			['soon', false],
			['ended', null],
			['ended', null],
			// As the alerts say it: a week before the end, and not ten days.
			['active', null]
		]);
		expect(rows[1]).toEqual({
			id: good.id,
			bank: null,
			state: 'active',
			expiresOn: inDays(90).toISOString().slice(0, 10),
			lastSyncAt: synced.toISOString(),
			lastSyncOk: true,
			accountIds: [c.accountId]
		});
		expect((await get(c, path)).text).not.toMatch(/secret|enablebanking/);
	});
});

describe('statement balances', () => {
	const path = '/api/v1/statement-balances';

	it('give the last one of each account and how far its transactions are from it', async () => {
		const c = await member('Hazel');
		const early = new Date('2020-01-10T00:00:00.000Z');
		await prisma.transaction.create({
			data: {
				...DEFAULT_DENOMINATION,
				userId: c.id,
				accountId: c.accountId,
				date: early,
				categoryId: c.ids[1],
				label: 'Hazel shop',
				// As an import stores an expense: without its sign.
				amountCents: 1_000n,
				type: 'expense',
				source: 'csv'
			}
		});
		const yen = await prisma.account.create({
			data: {
				userId: c.id,
				name: 'Hazel yen',
				source: 'import',
				currency: 'JPY',
				exponent: 0,
				openingDate: early,
				openingBalanceCents: 500n,
				statementDate: early,
				statementBalanceCents: 500n,
				createdAt: new Date('2026-01-01T00:00:00.000Z')
			}
		});
		await prisma.account.create({
			data: { ...DEFAULT_DENOMINATION, userId: c.id, name: 'Hazel none', source: 'import' }
		});
		const rows = await everyPage(c, path);
		expect(rows).toEqual([
			{
				accountId: c.accountId,
				date: '2020-01-31',
				balance: c.stated,
				difference: (Number(c.stated) + 10).toFixed(2),
				currency: 'EUR'
			},
			{ accountId: yen.id, date: '2020-01-10', balance: '500', difference: '0', currency: 'JPY' }
		]);
	});
});

describe('receipts', () => {
	const path = '/api/v1/receipts';
	const FILE = '/api/v1/receipts/[id]/file';
	const file = (caller: Member, id: string) =>
		send({
			path: FILE.replace('[id]', encodeURIComponent(id)),
			routeId: FILE,
			params: { id },
			headers: bearer(caller.token)
		});

	it('are listed with what the page shows, and downloaded as the app gives them', async () => {
		const c = await member('Juniper');
		// One with no transaction yet is not in this list, whose rows all name theirs.
		const waiting = await keepReceipt(c.id, { name: 'waiting.pdf', bytes: pdf() });
		expect(waiting.ok).toBe(true);
		const attached = await attachReceipt(c.id, c.ids[2], {
			name: 'reçu "café".jpg',
			bytes: jpeg()
		});
		if (!attached.ok) throw new Error(attached.reason);
		await prisma.receipt.update({
			where: { id: attached.id },
			data: { createdAt: new Date('2026-01-06T10:00:00.000Z') }
		});
		const rows = await everyPage<Record<string, unknown>>(c, path);
		expect(rows.map(({ id }) => id)).toEqual([c.receiptId, attached.id]);
		const stored = await readReceipt(c.id, attached.id);
		expect(rows[1]).toEqual({
			id: attached.id,
			transactionId: c.ids[2],
			fileName: stored!.fileName,
			mediaType: 'image/jpeg',
			size: stored!.file!.size,
			addedAt: '2026-01-06T10:00:00.000Z',
			available: true
		});

		const { status, headers, text } = await file(c, attached.id);
		expect(status).toBe(200);
		expect(text).not.toContain(PLANTED);
		expect(Object.fromEntries(headers)).toMatchObject({
			'content-type': 'image/jpeg',
			'content-length': String(stored!.file!.size),
			'content-disposition': expect.stringMatching(
				/^attachment; filename="re_u .*filename\*=UTF-8''re%C3%A7u/
			),
			'x-content-type-options': 'nosniff',
			'content-security-policy': "default-src 'none'; sandbox"
		});
	});

	it("answer another member's like one that does not exist, and log it", async () => {
		const [others, none] = [await file(a, b.receiptId), await file(a, 'nothing')];
		expect(others.status).toBe(404);
		expect(others.body).toEqual(none.body);
		expect(logged()).toContain('receipt');
		expect((await file(a, '../../etc/passwd')).status).toBe(404);
	});

	it('say when a restored backup has not brought the file back', async () => {
		const c = await member('Laurel');
		await prisma.receipt.update({ where: { id: c.receiptId }, data: { fileId: null } });
		expect((await get(c, path)).body.data[0].available).toBe(false);
		lines.length = 0;
		const { status, body } = await file(c, c.receiptId);
		expect([status, body.detail]).toEqual([404, 'The file of this receipt is not on the server.']);
		expect(logged()).not.toContain('receipt');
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
				prisma.transactionTag.findMany({
					where: { transaction: { userId } },
					orderBy: [{ transactionId: 'asc' }, { tagId: 'asc' }]
				}),
				prisma.tag.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.category.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.monthlyBudget.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.netWorthAccount.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.netWorthSnapshot.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.account.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.categoryNatureMapping.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.categoryRule.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.categorizationRule.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.categoryRuleTag.findMany({
					where: { rule: { userId } },
					orderBy: [{ ruleId: 'asc' }, { tagId: 'asc' }]
				}),
				prisma.savingsGoal.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.scheduledTransaction.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.recurringStreamAction.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.memberRate.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.alertSettings.findMany({ where: { userId } }),
				prisma.transactionSplit.findMany({
					where: { transaction: { userId } },
					orderBy: { id: 'asc' }
				}),
				prisma.receipt.findMany({ where: { transaction: { userId } }, orderBy: { id: 'asc' } }),
				prisma.receiptFileRemoval.findMany({ where: { userId }, orderBy: { fileId: 'asc' } }),
				prisma.apiCreation.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.apiDeletion.findMany({ where: { userId }, orderBy: { id: 'asc' } }),
				prisma.securityEvent.findMany({
					where: { userId, kind: 'api_write' },
					orderBy: { id: 'asc' }
				})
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

	/** Where `member` puts the id of each kind. */
	const ID_OF: Record<string, number> = {
		accounts: 0,
		categories: 1,
		transactions: 2,
		budgets: 4,
		'net-worth': 5,
		goals: 6,
		tags: 7,
		rules: 8,
		recurring: 9,
		alerts: 0,
		'exchange-rates': 10,
		'statement-balances': 0,
		receipts: 13
	};
	it.each(WRITES)(
		'%s %s takes its own scopes and refuses all the others',
		async (method, route) => {
			const needed = scopesOf(operationOf(route, method)!);
			for (const scope of needed)
				expect(scope).toMatch(method === 'DELETE' ? /:delete$/ : /:write$/);
			const others = API_SCOPES.filter((each) => !needed.includes(each));
			// One of two is not enough either.
			const partial = needed.length > 1 ? needed.map((each) => [each]) : [];
			// Of its own, or these requests would use up the minute of the member below.
			const e = await member('Alder');
			const before = await everything(e.id);
			const id = e.ids[ID_OF[route.split('/')[3]]];
			const at: Sent = { path: route.replace('[id]', id), routeId: route, params: { id }, method };
			for (const scopes of [others, ...others.map((each) => [each]), ...partial]) {
				const { id: tokenId, token } = await mint(e.id, scopes);
				const answer = await send({
					...at,
					headers: { ...JSON_BODY, ...bearer(token), 'idempotency-key': 'k' },
					body: JSON.stringify({ ...row, category: null })
				});
				expect(answer.status, scopes.join(' ')).toBe(403);
				expect(answer.headers.get('www-authenticate')).toContain(`scope="${needed.join(' ')}"`);
				await prisma.personalAccessToken.delete({ where: { id: tokenId } });
			}
			expect(await everything(e.id)).toBe(before);
		}
	);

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

		const rows = await readSecurityActivity(e.id);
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
			(token: string, rest: Partial<Sent>) => patch(token, c.ids[2], { note: 'late' }, rest),
			(token: string, rest: Partial<Sent>) =>
				change(BUDGETS, token, c.ids[4], { limit: '1' }, rest),
			(token: string, rest: Partial<Sent>) =>
				change(WORTH, token, c.ids[5], { balance: '1' }, rest),
			...FILING.flatMap((route) => [
				(token: string, rest: Partial<Sent>) => add(route, token, { name: 'late' }, rest),
				(token: string, rest: Partial<Sent>) =>
					change(route, token, c.ids[ID_OF[route.split('/')[3]]], { name: 'late' }, rest)
			])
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
		expect((await change(BUDGETS, token, c.ids[4], { limit: '51' })).status).toBe(200);
		expect((await change(WORTH, token, c.ids[5], { balance: '51' })).status).toBe(200);
		const named = lines.filter((line) =>
			JSON.stringify(line).includes(`"budgetpilot.token.id":"${id}"`)
		);
		// The four changes, and the first use of the token.
		expect(named).toHaveLength(5);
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

	type Listed = typeof BUDGETS | typeof WORTH | (typeof FILING)[number] | (typeof PLANS)[number];
	/** Adds anything but a transaction: its own key each time unless given. */
	const add = (
		route: Listed,
		token: string,
		body: unknown,
		options: Parameters<typeof post>[2] = {}
	) => post(token, body, { path: route, routeId: route, ...options });
	const change = (
		route: Listed,
		token: string,
		id: string,
		body: unknown,
		rest: Partial<Sent> = {}
	) =>
		patch(token, id, body, {
			path: `${route}/${encodeURIComponent(id)}`,
			routeId: `${route}/[id]`,
			...rest
		});
	const BUDGETS = '/api/v1/budgets';
	const WORTH = '/api/v1/net-worth/accounts';
	const CATEGORIES = '/api/v1/categories';
	const TAGS = '/api/v1/tags';
	const ACCOUNTS = '/api/v1/accounts';
	const FILING = [CATEGORIES, TAGS, ACCOUNTS] as const;
	const GOALS = '/api/v1/goals';
	const RULES = '/api/v1/rules';
	const SCHEDULES = '/api/v1/recurring/schedules';
	const RATES = '/api/v1/exchange-rates';
	const PLANS = [GOALS, RULES, SCHEDULES, RATES] as const;
	const addCategory = (who: Member, name: string) =>
		prisma.category.create({ data: { userId: who.id, name, nameKey: computeNameKey(name) } });
	const points = (accountId: string) =>
		prisma.netWorthSnapshot.findMany({
			where: { accountId },
			orderBy: [{ capturedAt: 'asc' }, { id: 'asc' }],
			select: { balanceCents: true, capturedAt: true }
		});
	const dayBefore = (days: number) =>
		new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);

	describe('budgets', () => {
		it('adds one the list then gives back, once for its key, one per category', async () => {
			const e = await member('Maple');
			await addCategory(e, 'Maple fun');
			const { id: tokenId, token } = await mint(e.id, ['budgets:write']);
			const body = { category: 'MAPLE FUN', limit: '250.5', carry: true };
			const first = await add(BUDGETS, token, body, { key: 'fun' });
			expect(first.status, first.text).toBe(201);
			expect(first.body).toEqual({ data: { id: first.body.data.id } });
			const together = await Promise.all(
				Array.from({ length: 4 }, () => add(BUDGETS, token, body, { key: 'fun' }))
			);
			for (const answer of together) expect(answer.body).toEqual(first.body);
			expect(await counted(e.id)).toEqual([1]);

			const { budgets } = (await get(e, BUDGETS)).body.data;
			expect(budgets).toContainEqual(
				expect.objectContaining({ id: first.body.data.id, category: 'Maple fun', limit: '250.50' })
			);
			const stored = await prisma.monthlyBudget.findUniqueOrThrow({
				where: { id: first.body.data.id }
			});
			expect(stored).toMatchObject({
				userId: e.id,
				currency: 'EUR',
				categoryNameKey: computeNameKey('Maple fun'),
				carryFromMonth: today.slice(0, 7)
			});
			expect(logged()).toContain('save_budget');
			expect(logged()).toContain(`"budgetpilot.token.id":"${tokenId}"`);

			await ensureManualAccount(e.id); // a transaction's, there for good once one was asked for
			const before = await everything(e.id);
			expect((await add(BUDGETS, token, body)).status).toBe(409);
			// The same key means one request, whatever it was for.
			expect((await post(e.token, row, { key: 'fun' })).status).toBe(422);
			expect(await everything(e.id)).toBe(before);
			await prisma.monthlyBudget.delete({ where: { id: first.body.data.id } });
			expect((await add(BUDGETS, token, body, { key: 'fun' })).status).toBe(409);
			expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(1);
		});

		it('refuses what it does not take, and writes nothing', async () => {
			const e = await member('Myrtle');
			const long = 'M'.repeat(81);
			for (const name of ['Myrtle fun', long, 'Myrtle <b>']) await addCategory(e, name);
			const good = { category: 'Myrtle fun', limit: '10' };
			// As an edited backup can hold it: the same name to every reader, one space more.
			await prisma.category.updateMany({
				where: { userId: e.id, name: UNCLASSIFIED_CATEGORY },
				data: { name: ` ${UNCLASSIFIED_CATEGORY}` }
			});
			const before = await everything(e.id);
			for (const body of [
				{ ...good, userId: d.id },
				{ ...good, currency: 'USD' },
				{ ...good, category: null },
				{ ...good, category: 'Nowhere' },
				{ ...good, category: 'Fir food' },
				{ ...good, category: UNCLASSIFIED_CATEGORY },
				{ ...good, category: long },
				{ ...good, category: 'Myrtle <b>' },
				{ ...good, carry: 'true' },
				...['0', '-1', '1.005', '1.000', '99999999999', '1,5', 5].map((limit) => ({
					...good,
					limit
				}))
			]) {
				const answer = await add(BUDGETS, e.token, body);
				expect(answer.status, `${JSON.stringify(body)} ${answer.text}`).toBe(400);
			}
			expect((await add(BUDGETS, e.token, good, { key: null })).status).toBe(400);
			expect(await everything(e.id)).toBe(before);
		});

		it('changes the limit or the carry, and keeps the other', async () => {
			const e = await member('Oak');
			const id = e.ids[4];
			const stored = () => prisma.monthlyBudget.findUniqueOrThrow({ where: { id } });
			expect((await change(BUDGETS, e.token, id, { carry: true })).body).toEqual({ data: { id } });
			expect(await stored()).toMatchObject({
				amountCents: 5000,
				carryFromMonth: today.slice(0, 7)
			});
			await prisma.monthlyBudget.update({ where: { id }, data: { carryFromMonth: '2026-01' } });
			await change(BUDGETS, e.token, id, { limit: '50.00' });
			expect(await stored()).toMatchObject({ amountCents: 5000, carryFromMonth: '2026-01' });
			// As on the page: another limit starts the carry again.
			await change(BUDGETS, e.token, id, { limit: '60' });
			expect(await stored()).toMatchObject({
				amountCents: 6000,
				carryFromMonth: today.slice(0, 7)
			});
			await change(BUDGETS, e.token, id, { carry: false });
			expect(await stored()).toMatchObject({ amountCents: 6000, carryFromMonth: null });
			expect(logged()).toContain('update_budget');

			const before = await everything(e.id);
			for (const body of [{}, { category: 'Oak food' }, { limit: '0' }, { limit: null }]) {
				expect((await change(BUDGETS, e.token, id, body)).status).toBe(400);
			}
			expect(await everything(e.id)).toBe(before);
		});

		it('takes a limit in the base currency, and no carry alone from another', async () => {
			const e = await member('Olive');
			const id = e.ids[4];
			await prisma.user.update({ where: { id: e.id }, data: { baseCurrency: 'JPY' } });
			const before = await everything(e.id);
			expect((await change(BUDGETS, e.token, id, { carry: true })).status).toBe(409);
			expect((await change(BUDGETS, e.token, id, { limit: '10.5' })).status).toBe(400);
			expect(await everything(e.id)).toBe(before);
			expect((await change(BUDGETS, e.token, id, { limit: '3000' })).status).toBe(200);
			expect((await get(e, BUDGETS)).body.data).toMatchObject({
				currency: 'JPY',
				budgets: [{ id, limit: '3000' }]
			});
		});
	});

	describe('net worth', () => {
		const savings = { name: 'Boat', type: 'other', balance: '1500' };

		it('adds one the list then gives back, once for its key, one per name', async () => {
			const e = await member('Pine');
			const { id: tokenId, token } = await mint(e.id, ['net-worth:write']);
			const body = { ...savings, name: ' Boat ', currency: 'USD', date: dayBefore(40) };
			const first = await add(WORTH, token, body, { key: 'boat' });
			expect(first.status, first.text).toBe(201);
			const together = await Promise.all(
				Array.from({ length: 4 }, () => add(WORTH, token, body, { key: 'boat' }))
			);
			for (const answer of together) expect(answer.body).toEqual(first.body);
			const { id } = first.body.data;
			expect((await get(e, '/api/v1/net-worth')).body.data.accounts).toContainEqual({
				id,
				name: 'Boat',
				type: 'other',
				balance: '1500.00',
				currency: 'USD'
			});
			const [point, ...others] = await points(id);
			expect(others).toEqual([]);
			expect(point.balanceCents).toBe(150_000);
			expect(point.capturedAt.toISOString()).toBe(`${dayBefore(40)}T12:00:00.000Z`);
			expect(logged()).toContain('create_net_worth_account');
			expect(logged()).toContain(`"budgetpilot.token.id":"${tokenId}"`);
			expect(logged()).not.toMatch(/Boat|1500/);

			const before = await everything(e.id);
			expect((await add(WORTH, token, { ...savings, name: 'BOAT' })).status).toBe(409);
			expect(await everything(e.id)).toBe(before);
			// Removed in the app: its row stays for the curve, and a retry does not bring it back.
			await prisma.netWorthAccount.update({ where: { id }, data: { deletedAt: new Date() } });
			expect((await add(WORTH, token, body, { key: 'boat' })).status).toBe(409);
			expect((await change(WORTH, token, id, { balance: '1' })).status).toBe(404);
		});

		it('refuses what it does not take, and writes nothing', async () => {
			const e = await member('Poplar');
			const before = await everything(e.id);
			for (const body of [
				{ ...savings, userId: d.id },
				{ ...savings, deletedAt: null },
				{ ...savings, type: 'boat' },
				{ ...savings, name: ' ' },
				{ ...savings, name: 'x'.repeat(121) },
				{ ...savings, name: 'a\u0000' },
				{ ...savings, currency: 'eur' },
				{ ...savings, currency: 'XXQ' },
				{ ...savings, date: today },
				{ ...savings, date: dayBefore(-2) },
				{ ...savings, type: 'debt', balance: '-5' },
				...['1234.500', '1.005', '1 000', '1,5', '1000000000000', 5].map((balance) => ({
					...savings,
					balance
				}))
			]) {
				const answer = await add(WORTH, e.token, body);
				expect(answer.status, `${JSON.stringify(body)} ${answer.text}`).toBe(400);
			}
			expect((await add(WORTH, e.token, savings, { key: null })).status).toBe(400);
			const id = e.ids[5];
			for (const body of [
				{},
				{ type: 'debt' },
				{ currency: 'USD' },
				{ date: dayBefore(3) },
				{ balance: '1', date: today },
				{ name: 'New', balance: '1.005' }
			]) {
				expect((await change(WORTH, e.token, id, body)).status, JSON.stringify(body)).toBe(400);
			}
			expect(await everything(e.id)).toBe(before);
		});

		it('changes a balance now or for a past day, and the total follows the newest', async () => {
			const e = await member('Rowan');
			const { body } = await add(WORTH, e.token, savings);
			const { id } = body.data;
			const balance = async () =>
				(await get(e, '/api/v1/net-worth')).body.data.accounts.find(
					(each: { id: string }) => each.id === id
				).balance;
			// The amount it still has, for a day before: a point of the curve.
			const past = { balance: '1500', date: dayBefore(10) };
			await change(WORTH, e.token, id, past);
			await change(WORTH, e.token, id, past);
			expect(
				(await points(id)).map(({ balanceCents }: { balanceCents: number }) => balanceCents)
			).toEqual([150_000, 150_000]);
			// Corrected, then corrected back: what was said last stands.
			await change(WORTH, e.token, id, { ...past, balance: '900' });
			await change(WORTH, e.token, id, past);
			expect(
				(await points(id)).map(({ balanceCents }: { balanceCents: number }) => balanceCents)
			).toEqual([150_000, 90_000, 150_000, 150_000]);
			expect(await balance()).toBe('1500.00');
			await change(WORTH, e.token, id, { balance: '1600.25', name: 'Big boat' });
			await change(WORTH, e.token, id, { balance: '1600.25' });
			expect(await points(id)).toHaveLength(5);
			expect(await balance()).toBe('1600.25');
			await change(WORTH, e.token, id, { balance: '10', date: dayBefore(5) });
			expect(await balance()).toBe('1600.25');
			expect(logged()).toContain('update_net_worth_account');
		});

		it('leaves the balance of an account to its positions, but for a past day (#1460)', async () => {
			const e = await member('Willow');
			const { body } = await add(WORTH, e.token, { ...savings, type: 'investment' });
			const { id } = body.data;
			await prisma.investmentPosition.create({
				data: {
					userId: e.id,
					accountId: id,
					name: 'World ETF',
					nameKey: computeNameKey('World ETF'),
					quantity: '10',
					price: '150',
					pricedOn: today
				}
			});
			expect((await change(WORTH, e.token, id, { balance: '1600' })).status).toBe(409);
			expect(await points(id)).toHaveLength(1);
			const past = await change(WORTH, e.token, id, { balance: '900', date: dayBefore(3) });
			expect(past.status, past.text).toBe(200);
			expect((await change(WORTH, e.token, id, { name: 'Shares' })).status).toBe(200);
			const stored = await prisma.netWorthAccount.findUniqueOrThrow({ where: { id } });
			expect(stored).toMatchObject({ balanceCents: 150_000, name: 'Shares' });
		});

		it('keeps what was said last for a day, whatever the hour and the order', async () => {
			const e = await member('Rue');
			const token = e.token;
			const shown = async (id: string) =>
				(await get(e, '/api/v1/net-worth')).body.data.accounts.find(
					(each: { id: string }) => each.id === id
				).balance;
			const { body } = await add(WORTH, token, { ...savings, date: dayBefore(40) });
			const { id } = body.data;
			// Still the same today: said, so a balance for yesterday does not become the one shown.
			await change(WORTH, token, id, { balance: '1500' });
			await change(WORTH, token, id, { balance: '1500' });
			expect(await points(id)).toHaveLength(2);
			await change(WORTH, token, id, { balance: '1400', date: dayBefore(1) });
			expect(await shown(id)).toBe('1500.00');

			// A balance that arrived yesterday evening, corrected today: once, and again the same.
			const late = e.ids[5];
			await prisma.netWorthSnapshot.deleteMany({ where: { userId: e.id, accountId: late } });
			await prisma.netWorthSnapshot.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId: e.id,
					accountId: late,
					type: 'savings',
					balanceCents: 160_000n,
					capturedAt: new Date(`${dayBefore(1)}T18:00:00.000Z`)
				}
			});
			await change(WORTH, token, late, { balance: '1600', date: dayBefore(1) });
			expect(await points(late)).toHaveLength(1);
			await change(WORTH, token, late, { balance: '1700', date: dayBefore(1) });
			await change(WORTH, token, late, { balance: '1700', date: dayBefore(1) });
			expect(await points(late)).toHaveLength(2);
			expect(await shown(late)).toBe('1700.00');
		});

		it('adds no point for a balance the page left as it was', async () => {
			const e = await member('Rush');
			const { body } = await add(WORTH, e.token, { ...savings, date: dayBefore(3) });
			const { id } = body.data;
			await updateNetWorthAccount(e.id, id, { ...savings, name: 'Renamed' });
			expect(await points(id)).toHaveLength(1);
			await updateNetWorthAccount(e.id, id, { ...savings, asOfDate: dayBefore(9) });
			expect(await points(id)).toHaveLength(2);
		});

		it('stores no balance past the most the page can draw', async () => {
			const e = await member('Rye');
			const balances = Array.from({ length: API_MAX_BALANCES }, (_, i) => ({
				...DEFAULT_DENOMINATION,
				userId: e.id,
				accountId: e.ids[5],
				type: 'savings' as const,
				balanceCents: 1n,
				capturedAt: new Date(now.getTime() - (i + 1) * 60_000)
			}));
			for (let i = 0; i < balances.length; i += 2_000) {
				await prisma.netWorthSnapshot.createMany({ data: balances.slice(i, i + 2_000) });
			}
			expect((await change(WORTH, e.token, e.ids[5], { balance: '2' })).status).toBe(409);
			expect((await add(WORTH, e.token, savings)).status).toBe(409);
			expect((await change(WORTH, e.token, e.ids[5], { name: 'Rye two' })).status).toBe(200);
		});

		it('leaves alone an account a bank updates, and a name another one has', async () => {
			const e = await member('Rose');
			const id = e.ids[5];
			await add(WORTH, e.token, savings);
			const before = await everything(e.id);
			expect((await change(WORTH, e.token, id, { name: 'boat', balance: '1' })).status).toBe(409);
			expect(await everything(e.id)).toBe(before);
			const bank = await prisma.bankConnection.create({
				data: { userId: e.id, provider: 'mock', status: 'active' }
			});
			await prisma.account.update({
				where: { id: e.accountId },
				data: { bankConnectionId: bank.id, netWorthAccountId: id }
			});
			const linked = await everything(e.id);
			expect((await change(WORTH, e.token, id, { balance: '1' })).status).toBe(409);
			expect(await everything(e.id)).toBe(linked);
		});

		it('stops at half of what a backup holds, removed ones included', async () => {
			const e = await member('Sage');
			await prisma.netWorthAccount.createMany({
				data: Array.from({ length: MAX_RESTORED.netWorthAccounts / 2 - 1 }, (_, i) => ({
					...DEFAULT_DENOMINATION,
					userId: e.id,
					name: `n${i}`,
					nameKey: computeNameKey(`n${i}`),
					type: 'other' as const,
					balanceCents: 0n,
					deletedAt: now
				}))
			});
			expect((await add(WORTH, e.token, savings)).status).toBe(409);
			expect((await change(WORTH, e.token, e.ids[5], { balance: '2' })).status).toBe(200);
		});

		it('keeps one name for one account when the page writes while a request does', async () => {
			const e = await member('Spruce');
			const page = { type: 'savings', balance: '1' };
			for (const [name, onPage] of [
				['Held one', () => createNetWorthAccount(e.id, { ...page, name: 'held ONE' })],
				['Held two', () => updateNetWorthAccount(e.id, e.ids[5], { ...page, name: 'held TWO' })]
			] as const) {
				// Holds the member as a request does, its account not committed when the page starts.
				let writing: Promise<unknown> | undefined;
				await prisma.$transaction(async (tx) => {
					await lockMember(tx, e.id);
					await tx.netWorthAccount.create({
						data: {
							...DEFAULT_DENOMINATION,
							userId: e.id,
							name,
							nameKey: computeNameKey(name),
							type: 'other',
							balanceCents: 1n
						}
					});
					writing = onPage().catch((caught: unknown) => caught);
					await new Promise((resolve) => setTimeout(resolve, 400));
				});
				expect(await writing).toMatchObject({ status: 400 });
			}
		});
	});

	describe('categories, tags and accounts', () => {
		const rowOf = async (who: Member, route: Listed, id: string) =>
			(await get(who, route)).body.data.find((each: { id: string }) => each.id === id);
		const idFor = (who: Member, route: Listed) => who.ids[ID_OF[route.split('/')[3]]];

		it.each([
			[CATEGORIES, 'categories:write', { name: '  Fun   stuff ', nature: 'investment' }, { name: 'Fun stuff', nature: 'investment' }, 'create_category'], // prettier-ignore
			[TAGS, 'tags:write', { name: ' Trip ', color: 'azure' }, { name: 'Trip', color: 'azure' }, 'create_tag'], // prettier-ignore
			[ACCOUNTS, 'accounts:write', { name: ' Joint ', currency: 'USD' }, { name: 'Joint', currency: 'USD', archived: false }, 'create_statement_account'] // prettier-ignore
		] as const)(
			'%s adds one the list then gives back, once for its key, one per name',
			async (route, scope, body, shown, operation) => {
				const e = await member('Alder');
				const { id: tokenId, token } = await mint(e.id, [scope]);
				const together = await Promise.all(
					Array.from({ length: 5 }, () => add(route, token, body, { key: 'once' }))
				);
				expect(together.map(({ status }) => status)).toEqual(Array(5).fill(201));
				const { id } = together[0].body.data;
				expect(new Set(together.map(({ text }) => text)).size).toBe(1);
				expect(together[0].body).toEqual({ data: { id } });
				expect(await rowOf(e, route, id)).toEqual({ id, ...shown });
				expect(await counted(e.id)).toEqual([1]);
				expect(await prisma.apiCreation.findMany({ where: { userId: e.id } })).toMatchObject([
					{ tokenName: 'script' }
				]);
				const line = lines.find((each) => JSON.stringify(each).includes(operation));
				expect(JSON.stringify(line)).toContain(tokenId);
				expect(logged()).not.toMatch(/Fun|Trip|Joint/);

				const before = await everything(e.id);
				expect((await add(route, token, body)).status).toBe(409);
				expect((await add(route, token, { name: body.name.toUpperCase() })).status).toBe(409);
				expect((await add(route, token, { name: 'Other' }, { key: 'once' })).status).toBe(422);
				expect(await everything(e.id)).toBe(before);
				// The same key and body on another route is another request.
				const other = route === TAGS ? CATEGORIES : TAGS;
				const elsewhere = { name: 'Once' };
				await add(route, token, elsewhere, { key: 'moved' });
				expect((await add(other, e.token, elsewhere, { key: 'moved' })).status).toBe(422);

				await prisma.$transaction([
					prisma.category.deleteMany({ where: { id } }),
					prisma.tag.deleteMany({ where: { id } }),
					prisma.account.deleteMany({ where: { id } })
				]);
				const gone = await everything(e.id);
				expect((await add(route, token, body, { key: 'once' })).status).toBe(409);
				expect(await everything(e.id)).toBe(gone);
			}
		);

		it('keeps their keys as long as they exist, and a month once they are gone', async () => {
			const e = await member('Acacia');
			const added: string[] = [];
			for (const route of FILING) {
				added.push((await add(route, e.token, { name: 'Kept' }, { key: route })).text);
				await add(route, e.token, { name: 'Gone' }, { key: `${route} gone`.replace(' ', '-') });
			}
			for (const table of [prisma.category, prisma.tag, prisma.account]) {
				await (table as typeof prisma.tag).deleteMany({ where: { userId: e.id, name: 'Gone' } });
			}
			const old = new Date(now.getTime() - 31 * 86_400_000);
			await prisma.apiCreation.updateMany({ where: { userId: e.id }, data: { createdAt: old } });
			await add(TAGS, e.token, { name: 'Next' });
			expect(await prisma.apiCreation.count({ where: { userId: e.id, createdAt: old } })).toBe(3);
			for (const [i, route] of FILING.entries()) {
				expect((await add(route, e.token, { name: 'Kept' }, { key: route })).text).toBe(added[i]);
			}
		});

		it('gives two members who send the same key a row each', async () => {
			for (const route of FILING) {
				const mine = await add(route, c.token, { name: 'Same key' }, { key: `same-${route}` });
				const theirs = await add(route, d.token, { name: 'Same key' }, { key: `same-${route}` });
				expect([mine.status, theirs.status]).toEqual([201, 201]);
				expect(theirs.body.data.id).not.toBe(mine.body.data.id);
				expect(await rowOf(d, route, theirs.body.data.id)).toMatchObject({ name: 'Same key' });
				expect(await rowOf(d, route, mine.body.data.id)).toBeUndefined();
			}
		});

		it('refuses what it does not take, and writes nothing', async () => {
			const e = await member('Aspen');
			await addCategory(e, 'Aspen <b>');
			const before = await everything(e.id);
			const both: [string, object | string][] = [
				...['userId', 'id', 'nameKey', 'source', 'createdAt', 'constructor'].map(
					(field): [string, object] => [field, { name: 'x', [field]: d.id }]
				),
				['proto', '{"name":"x","__proto__":{"userId":"x"}}'],
				['empty', { name: ' ' }],
				['long', { name: 'x'.repeat(300) }],
				['NUL', { name: 'a\u0000b' }],
				['half an emoji', '{"name":"\\ud83d"}'],
				['number', { name: 1 }],
				['null name', { name: null }],
				['no field', {}],
				['a list', []]
			];
			const only: Record<(typeof FILING)[number], [string, object][]> = {
				[CATEGORIES]: [
					['81', { name: 'x'.repeat(81) }],
					['reserved', { name: UNCLASSIFIED_CATEGORY }],
					['reserved in French', { name: 'non CATÉGORISÉ' }],
					['reserved in English', { name: 'Uncategorized' }],
					['nature', { name: 'x', nature: 'gift' }],
					['nature of a name with a sign', { name: 'a<b', nature: 'fee' }],
					['its key', { name: 'x', defaultKey: 'food' }]
				],
				[TAGS]: [
					['61', { name: 'x'.repeat(61) }],
					['invisible', { name: '\u200b' }],
					['color', { name: 'x', color: 'red' }],
					['color as CSS', { name: 'x', color: 'azure;}' }]
				],
				[ACCOUNTS]: [
					['121', { name: 'x'.repeat(121) }],
					['currency', { name: 'x', currency: 'XYZ' }],
					['bank', { name: 'x', bankConnectionId: d.ids[12] }],
					['discriminant', { name: 'x', discriminant: '1234' }]
				]
			};
			for (const route of FILING) {
				for (const [name, body] of [...both, ...only[route]]) {
					const text = typeof body === 'string' ? body : JSON.stringify(body);
					const added = await add(route, e.token, text);
					expect(added.status, `POST ${route} ${name}: ${added.text}`).toBe(400);
					if (name === 'currency') continue;
					const id = name.startsWith('nature of') ? e.ids[1] : idFor(e, route);
					const changed = await change(route, e.token, id, null, { body: text });
					expect(changed.status, `PATCH ${route} ${name}: ${changed.text}`).toBe(400);
					expect(changed.text + added.text).not.toContain(d.mark);
				}
				expect((await add(route, e.token, { name: 'x' }, { key: null })).status).toBe(400);
			}
			expect(await everything(e.id)).toBe(before);
		});

		it('renames a category everywhere it is used, and says how much that is', async () => {
			const e = await member('Bamboo');
			const id = e.ids[1];
			const other = await addCategory(e, 'Bamboo fun');
			await prisma.transaction.update({
				where: { id: e.ids[3] },
				data: {
					manualCategory: 'bamboo FOOD',
					manualCategoryKey: computeNameKey('Bamboo food'),
					splits: { create: [{ categoryId: id, amountCents: 1n, position: 0 }] }
				}
			});
			await prisma.categorizationRule.create({
				data: { userId: e.id, pattern: 'x', targetCategory: 'BAMBOO food' }
			});
			await change(CATEGORIES, e.token, id, { nature: 'fee' });
			const token = (await mint(e.id, ['categories:write'])).token;
			const affected = { transactions: 2, splits: 1, rules: 2, budgets: 1 };
			for (const name of ['  Café   crème ', 'Café crème']) {
				const answer = await change(CATEGORIES, token, id, { name });
				expect(answer.status, answer.text).toBe(200);
				expect(answer.body).toEqual({ data: { id, affected } });
			}
			expect(logged()).toContain('update_category');
			expect(logged()).not.toMatch(/Caf|Bamboo/);
			const named = 'Café crème';
			expect(await rowOf(e, CATEGORIES, id)).toEqual({ id, name: named, nature: 'fee' });
			expect((await get(e, BUDGETS)).body.data.budgets[0]).toMatchObject({ category: named });
			expect((await get(e, '/api/v1/rules')).body.data[0]).toMatchObject({
				category: named,
				paused: false
			});
			expect(await prisma.categorizationRule.findFirst({ where: { userId: e.id } })).toMatchObject({
				targetCategory: named
			});
			expect(await listed(e, e.ids[3])).toMatchObject({ category: named });

			// Another spelling of its own name, then the name of another one.
			expect((await change(CATEGORIES, token, id, { name: 'CAFE creme' })).status).toBe(200);
			const before = await everything(e.id);
			expect(
				(await change(CATEGORIES, token, id, { name: 'bamboo FUN', nature: null })).status
			).toBe(409);
			expect((await change(CATEGORIES, token, id, { name: 'a<b', nature: 'fee' })).status).toBe(
				400
			);
			expect(await everything(e.id)).toBe(before);
			expect((await change(CATEGORIES, token, id, { nature: null })).body.data.affected).toEqual(
				affected
			);
			expect(await rowOf(e, CATEGORIES, id)).toMatchObject({ nature: null });
			expect(logged()).toContain('delete_nature_mapping');
			expect((await change(CATEGORIES, token, other.id, { nature: null })).body.data).toEqual({
				id: other.id,
				affected: { transactions: 0, splits: 0, rules: 0, budgets: 0 }
			});
		});

		it('leaves the pile of what is not categorized alone', async () => {
			const pile = await prisma.category.findFirstOrThrow({
				where: { userId: c.id, name: UNCLASSIFIED_CATEGORY }
			});
			const before = await everything(c.id);
			for (const body of [{ name: 'Mine' }, { nature: 'fee' }]) {
				expect((await change(CATEGORIES, c.token, pile.id, body)).status).toBe(404);
			}
			expect(await everything(c.id)).toBe(before);
		});

		it('renames and recolors a tag, and changes nothing else of it', async () => {
			const e = await member('Cedar');
			const id = e.ids[7];
			const { token } = await mint(e.id, ['tags:write']);
			await add(TAGS, e.token, { name: 'Taken' });
			expect((await change(TAGS, token, id, { name: 'Été' })).body).toEqual({ data: { id } });
			expect(await rowOf(e, TAGS, id)).toEqual({ id, name: 'Été', color: 'azure' });
			expect((await change(TAGS, token, id, { color: 'clay' })).status).toBe(200);
			const before = await everything(e.id);
			expect((await change(TAGS, token, id, { name: 'TAKEN', color: 'azure' })).status).toBe(409);
			expect(await everything(e.id)).toBe(before);
			expect(await rowOf(e, TAGS, id)).toEqual({ id, name: 'Été', color: 'clay' });
			expect(logged()).toContain('update_tag');
			expect((await get(e, '/api/v1/rules')).body.data[0].tags).toEqual(['Été']);
		});

		it('renames, archives, links and brings back an account, and keeps its transactions', async () => {
			const e = await member('Cherry');
			const { accountId: id } = e;
			const { token } = await mint(e.id, ['accounts:write']);
			const stored = () => prisma.account.findUniqueOrThrow({ where: { id } });
			const rows = await prisma.transaction.count({ where: { accountId: id } });
			const all = { name: ' Joint ', archived: true, netWorthAccountId: e.ids[5] };
			expect((await change(ACCOUNTS, token, id, all)).body).toEqual({ data: { id } });
			const first = await stored();
			expect(first).toMatchObject({
				name: 'Joint',
				nameKey: computeNameKey('Joint'),
				netWorthAccountId: e.ids[5]
			});
			await change(ACCOUNTS, token, id, all);
			expect((await stored()).archivedAt).toEqual(first.archivedAt);
			expect(await rowOf(e, ACCOUNTS, id)).toMatchObject({ archived: true });
			expect(
				(await change(ACCOUNTS, token, id, { archived: false, netWorthAccountId: null })).status
			).toBe(200);
			expect(await stored()).toMatchObject({ archivedAt: null, netWorthAccountId: null });
			expect(await prisma.transaction.count({ where: { accountId: id } })).toBe(rows);
			expect(logged()).toContain('update_statement_account');
			expect(logged()).not.toMatch(/Joint/);
		});

		it('refuses a link the page refuses, and undoes the rest of the change', async () => {
			const e = await member('Clover');
			const [house, removed] = await Promise.all(
				[{ type: 'real_estate' as const }, { type: 'savings' as const, deletedAt: now }].map(
					(of, i) =>
						prisma.netWorthAccount.create({
							data: {
								...DEFAULT_DENOMINATION,
								userId: e.id,
								name: `w${i}`,
								nameKey: `w${i}`,
								balanceCents: 0n,
								...of
							}
						})
				)
			);
			const before = await everything(e.id);
			const answers = new Set<string>();
			for (const netWorthAccountId of [
				d.ids[5],
				house.id,
				removed.id,
				'cnothing000',
				'',
				e.ids[1]
			]) {
				const answer = await change(ACCOUNTS, e.token, e.accountId, {
					name: 'Half',
					archived: true,
					netWorthAccountId
				});
				expect(answer.status, netWorthAccountId).toBe(400);
				answers.add(answer.text);
			}
			expect(answers.size).toBe(1);
			expect(await everything(e.id)).toBe(before);

			// Two accounts of a bank on one line would write over each other's balance (D4).
			const banks = await Promise.all(
				['one', 'two'].map((name) =>
					prisma.account.create({
						data: {
							...DEFAULT_DENOMINATION,
							userId: e.id,
							name,
							nameKey: name,
							source: 'enablebanking',
							bankConnectionId: e.ids[12]
						}
					})
				)
			);
			const link = { netWorthAccountId: e.ids[5] };
			const linked = await Promise.all(
				banks.flatMap(({ id }) => [
					change(ACCOUNTS, e.token, id, link).then(({ status }) => status),
					linkNetWorthAccount({ userId: e.id, accountId: id, ...link }).catch(() => 409)
				])
			);
			expect(linked).toContain(409);
			expect(await prisma.account.count({ where: { userId: e.id, ...link } })).toBe(1);
		});

		it('keeps the account of the transactions added by hand under its name', async () => {
			const e = await member('Cypress');
			const { body } = await post(e.token, row);
			const { accountId } = await prisma.transaction.findUniqueOrThrow({
				where: { id: body.data.id }
			});
			const before = await everything(e.id);
			for (const change_ of [{ name: 'Cash' }, { archived: true }]) {
				const answer = await change(ACCOUNTS, e.token, accountId, change_);
				expect(answer.status).toBe(409);
			}
			expect(await everything(e.id)).toBe(before);
			const link = { netWorthAccountId: e.ids[5] };
			expect((await change(ACCOUNTS, e.token, accountId, link)).status).toBe(200);
		});

		it('adds an account in the base currency, with a name of 120 emoji as on the page', async () => {
			const e = await member('Dahlia');
			await prisma.user.update({ where: { id: e.id }, data: { baseCurrency: 'JPY' } });
			const name = '🏦'.repeat(120);
			const { body } = await add(ACCOUNTS, e.token, { name });
			expect(await rowOf(e, ACCOUNTS, body.data.id)).toMatchObject({ name, currency: 'JPY' });
			expect((await add(ACCOUNTS, e.token, { name: `${name}🏦` })).status).toBe(400);
		});

		it("answers another member's like ones that do not exist, and changes neither", async () => {
			const [mine, theirs] = [await everything(c.id), await everything(d.id)];
			for (const route of FILING) {
				lines.length = 0;
				const other = await change(route, c.token, idFor(d, route), { name: 'Taken' });
				expect(logged()).toContain('authz_fail');
				const none = await change(route, c.token, 'cnothingofthekind00000000', { name: 'Taken' });
				expect(other.status).toBe(404);
				expect(other.text).toBe(none.text);
			}
			// What it already is: nothing to write, so only the lookup stands in the way.
			expect((await change(ACCOUNTS, c.token, d.accountId, { archived: false })).status).toBe(404);
			expect(await everything(c.id)).toBe(mine);
			expect(await everything(d.id)).toBe(theirs);
		});

		it('counts each of them in the day, and stops at half of what a backup holds', async () => {
			const e = await member('Fennel');
			process.env.BP_API_WRITES_PER_DAY = '6';
			for (const route of FILING) {
				expect((await add(route, e.token, { name: 'One' })).status).toBe(201);
				expect((await change(route, e.token, idFor(e, route), { name: 'Two' })).status).toBe(200);
			}
			const spent = await everything(e.id);
			for (const route of FILING) {
				expect((await add(route, e.token, { name: 'Three' })).status).toBe(429);
				expect((await change(route, e.token, idFor(e, route), { name: 'Four' })).status).toBe(429);
			}
			expect(await everything(e.id)).toBe(spent);

			delete process.env.BP_API_WRITES_PER_DAY;
			const many = (count: number) =>
				Array.from({ length: count }, (_, i) => ({
					userId: e.id,
					name: `n${i}`,
					nameKey: `n${i}`
				}));
			await prisma.category.createMany({ data: many(MAX_RESTORED.categories / 2 - 3) });
			await prisma.tag.createMany({
				data: many(MAX_RESTORED.tags / 2 - 2).map((tag) => ({ ...tag, colorToken: 'clay' }))
			});
			await prisma.account.createMany({
				data: many(MAX_RESTORED.accounts / 2 - 2).map((account) => ({
					...DEFAULT_DENOMINATION,
					...account,
					source: 'csv'
				}))
			});
			const full = await everything(e.id);
			for (const route of FILING) {
				expect((await add(route, e.token, { name: 'Past' })).status, route).toBe(409);
			}
			expect(await everything(e.id)).toBe(full);
			expect((await change(TAGS, e.token, e.ids[7], { name: 'Last' })).status).toBe(200);
			// Every key old, every row there: the reading of what to forget at its largest.
			await prisma.apiCreation.createMany({
				data: Array.from({ length: 5_000 }, (_, i) => ({
					userId: e.id,
					keyHash: `h${i}`,
					requestHash: 'r',
					tokenName: 'script',
					createdAt: new Date(now.getTime() - 31 * 86_400_000)
				}))
			});
			expect((await post(e.token, row)).status).toBe(201);
			expect(await prisma.apiCreation.count({ where: { userId: e.id } })).toBe(4);
		});

		/** Holds the member as a request does, its change not committed when the page starts. */
		const whileHeld = async <T>(
			who: Member,
			write: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<unknown>,
			onPage: () => Promise<T>
		) => {
			let writing: Promise<T> | undefined;
			await prisma.$transaction(async (tx) => {
				await lockMember(tx, who.id);
				await write(tx);
				writing = onPage();
				writing.catch(() => undefined);
				await new Promise((resolve) => setTimeout(resolve, 400));
			});
			return writing!;
		};

		it('keeps one name for one account when the page writes while a request does', async () => {
			const e = await member('Hazel');
			for (const [name, onPage] of [
				['Held one', () => createStatementAccount({ userId: e.id, name: 'held ONE' })],
				['Held two', () => renameStatementAccount({ userId: e.id, accountId: e.accountId, name: 'held TWO' })] // prettier-ignore
			] as const) {
				const held = whileHeld<unknown>(
					e,
					(tx) =>
						tx.account.create({
							data: {
								...DEFAULT_DENOMINATION,
								userId: e.id,
								name,
								nameKey: computeNameKey(name),
								source: 'csv'
							}
						}),
					onPage
				);
				await expect(held).rejects.toMatchObject({ reason: 'name-taken' });
			}
		});

		it.each(['renameCategory', 'deleteCategory', 'adoptDefaultNames'] as const)(
			'leaves nothing on a name no category has when the page does %s meanwhile',
			async (action) => {
				const e = await member('Heather');
				const id = e.ids[1];
				// A name the app seeded, so that `adoptDefaultNames` has one to replace.
				const seeded = { name: 'Alimentation', nameKey: computeNameKey('Alimentation') };
				await prisma.category.update({ where: { id }, data: seeded });
				await prisma.monthlyBudget.updateMany({
					where: { userId: e.id },
					data: { categoryName: seeded.name, categoryNameKey: seeded.nameKey }
				});
				const sentBy = (fields: Record<string, string>) => {
					const form = new FormData();
					for (const [name, value] of Object.entries(fields)) form.set(name, value);
					return requestEvent({
						locals: { user: { id: e.id } } as App.Locals,
						request: new Request('http://localhost/categories', { method: 'POST', body: form })
					});
				};
				await whileHeld(
					e,
					(tx) =>
						Promise.all([
							tx.category.update({
								where: { id },
								data: { name: 'By request', nameKey: computeNameKey('By request') }
							}),
							tx.monthlyBudget.updateMany({
								where: { userId: e.id },
								data: {
									categoryName: 'By request',
									categoryNameKey: computeNameKey('By request')
								}
							})
						]),
					async () => categoryPage[action]!(sentBy({ id, newName: 'By page' }) as never)
				);
				const budgets = await prisma.monthlyBudget.findMany({ where: { userId: e.id } });
				const names = (await prisma.category.findMany({ where: { userId: e.id } })).map(
					(c) => c.name
				);
				for (const { categoryName } of budgets) expect(names).toContain(categoryName);
				expect(budgets.map(({ categoryName }) => categoryName)).toEqual(
					{ renameCategory: ['By page'], deleteCategory: [], adoptDefaultNames: ['By request'] }[
						action
					]
				);
			}
		);

		it('refuses a new name that a budget without a category has, and changes nothing', async () => {
			const e = await member('Rowan');
			const { token } = await mint(e.id, ['categories:write']);
			const budget = await prisma.monthlyBudget.findFirstOrThrow({ where: { userId: e.id } });
			await prisma.monthlyBudget.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId: e.id,
					categoryName: 'Left over',
					categoryNameKey: computeNameKey('Left over'),
					amountCents: 100
				}
			});
			const { id } = await prisma.category.findFirstOrThrow({
				where: { userId: e.id, nameKey: budget.categoryNameKey }
			});
			const before = await everything(e.id);
			expect((await change(CATEGORIES, token, id, { name: 'left OVER' })).status).toBe(409);
			expect(await everything(e.id)).toBe(before);
			// Without a budget of its own it takes that one, as on the page.
			await prisma.monthlyBudget.delete({ where: { id: budget.id } });
			expect((await change(CATEGORIES, token, id, { name: 'left OVER' })).status).toBe(200);
		});

		it('does not say whether a name is taken to a request it refuses for its link', async () => {
			const e = await member('Alder');
			const { token } = await mint(e.id, ['accounts:write']);
			const name = 'Alder taken';
			await createStatementAccount({ userId: e.id, name });
			const other = await createStatementAccount({ userId: e.id, name: 'Alder other' });
			const [taken, free] = await Promise.all(
				[name, 'Nobody has it'].map((name) =>
					change(ACCOUNTS, token, other.id, {
						name,
						netWorthAccountId: 'cnothingofthekind00000000'
					})
				)
			);
			expect([taken.status, free.status]).toEqual([400, 400]);
			expect(taken.text).toBe(free.text);
		});
	});

	describe('goals, rules, planned payments and rates', () => {
		const rowOf = async (who: Member, route: Listed, id: string) =>
			(await get(who, `${route}?limit=200`)).body.data.find(
				(each: { id: string }) => each.id === id
			);
		const idFor = (who: Member, route: Listed) =>
			who.ids[{ [GOALS]: 6, [RULES]: 8, [SCHEDULES]: 9, [RATES]: 10 }[route as string]!];
		const table = (route: Listed) =>
			({
				[GOALS]: prisma.savingsGoal,
				[RULES]: prisma.categoryRule,
				[SCHEDULES]: prisma.scheduledTransaction,
				[RATES]: prisma.memberRate
			})[route as string] as typeof prisma.memberRate;
		const NEW = {
			[GOALS]: { name: ' Bike ', target: '900' },
			[RULES]: { name: ' My  shop ', match: 'corner shop', category: 'Groceries' },
			[SCHEDULES]: {
				name: ' Gym ',
				type: 'expense',
				amount: '30',
				cadence: 'monthly',
				firstDate: today
			},
			[RATES]: { currency: 'SEK', from: '2026-02-03', rate: '11.25' }
		} as const;
		const CHANGE = {
			[GOALS]: { name: 'Car' },
			[RULES]: { name: 'Car' },
			[SCHEDULES]: { name: 'Car' },
			[RATES]: { rate: '1.5' }
		} as const;
		const apply = (token: string, body: unknown = {}, options: Parameters<typeof post>[2] = {}) =>
			post(token, body, {
				path: '/api/v1/rules/apply',
				routeId: '/api/v1/rules/apply',
				...options
			});

		it.each([
			[GOALS, 'goals:write', { name: 'Bike', target: '900.00', current: '0.00', currency: 'EUR', targetDate: null, netWorthAccountId: null }, 'create_savings_goal'], // prettier-ignore
			[RULES, 'rules:write', { name: 'My shop', match: 'corner shop', category: 'Groceries', regex: false, type: null, minAmount: null, currency: null, nature: null, tags: [], enabled: true, paused: false }, 'create_rule'], // prettier-ignore
			[SCHEDULES, 'recurring:write', { name: 'Gym', type: 'expense', amount: '30.00', currency: 'EUR', cadence: 'monthly', firstDate: today }, 'create_scheduled_transaction'], // prettier-ignore
			[RATES, 'exchange-rates:write', { currency: 'SEK', from: '2026-02-03', rate: '11.25' }, 'create_member_rate'] // prettier-ignore
		] as const)(
			'%s adds one the list then gives back, once for its key',
			async (route, scope, shown, operation) => {
				const e = await member('Alder');
				await addCategory(e, 'Groceries');
				const { id: tokenId, token } = await mint(e.id, [scope]);
				const together = await Promise.all(
					Array.from({ length: 5 }, () => add(route, token, NEW[route], { key: 'once' }))
				);
				expect(
					together.map(({ status }) => status),
					together[0].text
				).toEqual(Array(5).fill(201));
				expect(new Set(together.map(({ text }) => text)).size).toBe(1);
				const { id } = together[0].body.data;
				expect(await rowOf(e, route, id)).toMatchObject(shown);
				expect(await counted(e.id)).toEqual([1]);
				const line = lines.find((each) => JSON.stringify(each).includes(operation));
				expect(JSON.stringify(line)).toContain(tokenId);
				expect(logged()).not.toMatch(/Bike|shop|Gym|11\.25/);

				// A key outlives its month as long as what it added is there, and no longer.
				const old = new Date(now.getTime() - 31 * 86_400_000);
				await prisma.apiCreation.updateMany({ where: { userId: e.id }, data: { createdAt: old } });
				await add(TAGS, e.token, { name: 'Next' });
				const again = await add(route, token, NEW[route], { key: 'once' });
				expect(again.text).toBe(together[0].text);

				if (route === GOALS) {
					await prisma.savingsGoal.update({ where: { id }, data: { deletedAt: now } });
				} else {
					await table(route).delete({ where: { id } });
				}
				const gone = await everything(e.id);
				expect((await add(route, token, NEW[route], { key: 'once' })).status).toBe(409);
				expect(await everything(e.id)).toBe(gone);
				await add(TAGS, e.token, { name: 'Later' });
				expect(await prisma.apiCreation.count({ where: { userId: e.id, createdAt: old } })).toBe(0);
			}
		);

		it('keeps its last savings, and is not reached by the debt once it follows nothing (#1836)', async () => {
			const c = await member('Juniper');
			const { token } = await mint(c.id, ['goals:write']);
			const [worthId, goalId] = c.ids.slice(5, 7);
			await prisma.savingsGoal.update({
				where: { id: goalId },
				data: {
					netWorthAccountId: worthId,
					targetAmountCents: 100_000_000n,
					currentAmountCents: 200_000_000n,
					reachedAt: new Date(Date.now() + 60_000)
				}
			});
			await prisma.netWorthSnapshot.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId: c.id,
					accountId: worthId,
					type: 'debt',
					balanceCents: 200_000_000n,
					capturedAt: new Date(Date.now() + 30_000)
				}
			});
			await prisma.netWorthAccount.update({
				where: { id: worthId },
				data: { type: 'debt', balanceCents: 200_000_000n }
			});
			expect((await get(c, '/api/v1/goals')).body.data[0]).toMatchObject({
				current: c.worth,
				netWorthAccountId: null,
				frozen: true
			});
			const answer = await change(GOALS, token, goalId, { netWorthAccountId: null });
			expect(answer.status).toBe(200);
			expect((await get(c, '/api/v1/goals')).body.data[0]).toMatchObject({
				current: c.worth,
				frozen: false
			});
			expect(await prisma.savingsGoal.findUniqueOrThrow({ where: { id: goalId } })).toMatchObject({
				netWorthAccountId: null,
				reachedAt: null
			});
		});

		it("answers another member's like ones that do not exist, and changes neither", async () => {
			const [mine, theirs] = [await everything(c.id), await everything(d.id)];
			for (const route of PLANS) {
				lines.length = 0;
				const other = await change(route, c.token, idFor(d, route), CHANGE[route]);
				expect(logged()).toContain('authz_fail');
				const none = await change(route, c.token, 'cnothingofthekind00000000', CHANGE[route]);
				expect(other.status).toBe(404);
				expect(other.text).toBe(none.text);
			}
			// Theirs named inside a body.
			const named = [
				[GOALS, { ...NEW[GOALS], netWorthAccountId: d.ids[5] }],
				[RULES, { ...NEW[RULES], category: 'Elder food', accountId: d.accountId }],
				[RULES, { ...NEW[RULES], category: 'Fir food' }]
			] as const;
			for (const [route, body] of named) {
				lines.length = 0;
				const answer = await add(route, c.token, body);
				expect(answer.status, answer.text).toBe(400);
				expect(logged()).toContain('authz_fail');
			}
			const inPlace = [
				[GOALS, { netWorthAccountId: d.ids[5] }],
				[RULES, { accountId: d.accountId }],
				[RULES, { category: 'Fir food' }]
			] as const;
			for (const [route, body] of inPlace) {
				expect((await change(route, c.token, idFor(c, route), body)).status).toBe(400);
			}
			expect((await apply(c.token, { ruleId: d.ids[8] })).status).toBe(400);
			expect(await everything(c.id)).toBe(mine);
			expect(await everything(d.id)).toBe(theirs);
		});

		it('refuses what it does not take, and writes nothing', async () => {
			const e = await member('Aspen');
			await addCategory(e, 'Groceries');
			await prisma.account.create({
				data: { userId: e.id, name: 'Yen', source: 'csv', currency: 'JPY', exponent: 0 }
			});
			const debt = await prisma.netWorthAccount.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId: e.id,
					name: 'Loan',
					nameKey: 'loan',
					type: 'debt',
					balanceCents: 1n
				}
			});
			const rule = await add(RULES, e.token, { ...NEW[RULES], match: 'a{1000}' });
			expect(rule.status).toBe(201);
			const before = await everything(e.id);
			const tomorrow = new Date(now.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
			const refused: [Listed, object][] = [
				[GOALS, { target: '0' }],
				[GOALS, { target: '1234.500' }],
				[GOALS, { target: '-5' }],
				[GOALS, { target: '100000000001' }],
				[GOALS, { current: '1234.500' }],
				[GOALS, { targetDate: '0026-01-01' }],
				[GOALS, { current: '5', netWorthAccountId: e.ids[5] }],
				[GOALS, { netWorthAccountId: debt.id }],
				[GOALS, { netWorthAccountId: '' }],
				[GOALS, { startingBalanceCents: 1 }],
				[GOALS, { currency: 'USD' }],
				[GOALS, { userId: d.id }],
				[RULES, { match: '' }],
				[RULES, { match: '<b>' }],
				[RULES, { name: 'x'.repeat(81) }],
				[RULES, { category: 'Nothing' }],
				[RULES, { category: UNCLASSIFIED_CATEGORY }],
				[RULES, { match: '(a', regex: true }],
				[RULES, { match: 'a{1000}', regex: true }],
				[RULES, { minAmount: '0' }],
				[RULES, { minAmount: '1234.500' }],
				[RULES, { minAmount: '5', maxAmount: '4' }],
				[RULES, { type: 'debit' }],
				[RULES, { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }],
				[RULES, { defaultRuleKey: 'x' }],
				[SCHEDULES, { amount: '-3' }],
				[SCHEDULES, { amount: '1234.500' }],
				[SCHEDULES, { name: '<i>' }],
				[SCHEDULES, { cadence: 'daily' }],
				[SCHEDULES, { firstDate: '2090-01-01' }],
				[SCHEDULES, { currency: 'USD' }],
				[RATES, { currency: 'EUR' }],
				[RATES, { currency: 'ZZZ' }],
				[RATES, { from: tomorrow }],
				[RATES, { rate: '0' }],
				[RATES, { rate: '1e3' }],
				[RATES, { rate: '1,5' }]
			];
			for (const [route, wrong] of refused) {
				const answer = await add(route, e.token, { ...NEW[route as typeof GOALS], ...wrong });
				expect(answer.status, `${route} ${JSON.stringify(wrong)}`).toBe(400);
			}
			// The cost of a pattern is checked on the rule as it will be, not on the field sent.
			const turned = await change(RULES, e.token, rule.body.data.id, { regex: true });
			expect(turned.status).toBe(400);
			for (const route of PLANS) {
				expect((await change(route, e.token, idFor(e, route), {})).status).toBe(400);
			}
			const unset = { netWorthAccountId: '', current: '5' };
			expect((await change(GOALS, e.token, idFor(e, GOALS), unset)).status).toBe(400);
			expect((await apply(e.token, { ruleId: '' })).status).toBe(400);
			// A guess at a category is not told right for free: the account is refused first.
			const guess = { ...NEW[RULES], category: 'Nothing', accountId: 'cnothing' };
			expect((await add(RULES, e.token, guess)).body.detail).toMatch(/^accountId/);
			// Taken already: the page would replace the rate, a script is told.
			expect(
				(await add(RATES, e.token, { currency: 'CHF', from: '2026-01-05', rate: '9' })).status
			).toBe(409);
			expect(await everything(e.id)).toBe(before);
		});

		it('changes a goal and nothing it does not name, and lets it follow an account or not', async () => {
			const e = await member('Hawthorn');
			const id = idFor(e, GOALS);
			const set = async (body: object) => {
				const answer = await change(GOALS, e.token, id, body);
				expect(answer.status, answer.text).toBe(200);
				return rowOf(e, GOALS, id);
			};
			expect(await set({ current: '12.5', targetDate: '2030-01-02' })).toMatchObject({
				name: 'Hawthorn trip',
				target: '5000.00',
				current: '12.50',
				targetDate: '2030-01-02'
			});
			expect(await set({ name: 'Boat', target: '10', targetDate: null })).toMatchObject({
				name: 'Boat',
				target: '10.00',
				current: '12.50',
				targetDate: null
			});
			expect(await set({ netWorthAccountId: e.ids[5] })).toMatchObject({
				current: e.worth,
				netWorthAccountId: e.ids[5]
			});
			expect((await change(GOALS, e.token, id, { current: '1' })).status).toBe(409);
			// Its live balance, not the one copied when it began to follow.
			await prisma.netWorthAccount.update({
				where: { id: e.ids[5] },
				data: { balanceCents: 777n }
			});
			expect(await set({ netWorthAccountId: null })).toMatchObject({
				current: '7.77',
				netWorthAccountId: null
			});
			expect(await set({ netWorthAccountId: null, current: '8' })).toMatchObject({
				current: '8.00'
			});
			await prisma.savingsGoal.update({ where: { id }, data: { deletedAt: now } });
			expect((await change(GOALS, e.token, id, { name: 'Back' })).status).toBe(404);
		});

		it('changes a rule field by field, and its tags, the unused one leaving', async () => {
			const e = await member('Sorrel');
			const id = idFor(e, RULES);
			const set = async (body: object) => {
				const answer = await change(RULES, e.token, id, body);
				expect(answer.status, answer.text).toBe(200);
				return rowOf(e, RULES, id);
			};
			await prisma.categoryRule.update({ where: { id }, data: { defaultRuleKey: 'shop' } });
			const kept = await rowOf(e, RULES, id);
			expect(await set({ enabled: false })).toEqual({ ...kept, enabled: false });
			const key = async () =>
				(await prisma.categoryRule.findUniqueOrThrow({ where: { id } })).defaultRuleKey;
			expect(await key()).toBe('shop');

			expect(
				await set({
					match: 'a|b',
					regex: true,
					type: 'expense',
					minAmount: '5',
					tags: ['New', 'Two']
				})
			).toEqual({
				...kept,
				enabled: false,
				match: 'a|b',
				regex: true,
				type: 'expense',
				minAmount: '5.00',
				currency: 'EUR',
				tags: ['New', 'Two']
			});
			expect(await key()).toBeNull();
			expect(await prisma.tag.count({ where: { id: e.ids[7] } })).toBe(0);
			expect(await set({ maxAmount: '9', nature: 'transfer' })).toMatchObject({
				minAmount: '5.00',
				maxAmount: '9.00',
				nature: 'transfer',
				tags: ['New', 'Two']
			});

			// Five euros are not five yen.
			const yen = await prisma.account.create({
				data: { userId: e.id, name: 'Yen', source: 'csv', currency: 'JPY', exponent: 0 }
			});
			const before = await everything(e.id);
			const moved = await change(RULES, e.token, id, { accountId: yen.id, minAmount: '700' });
			expect(moved.status, moved.text).toBe(409);
			expect(await everything(e.id)).toBe(before);
			expect(
				await set({ accountId: yen.id, minAmount: '700', maxAmount: null, type: null })
			).toMatchObject({ minAmount: '700', maxAmount: null, currency: 'JPY', type: null });
			// Nor is a yen of a hundredth, as an old backup can hold.
			const old = await prisma.account.create({
				data: { userId: e.id, name: 'Old yen', source: 'csv', currency: 'JPY', exponent: 2 }
			});
			expect((await change(RULES, e.token, id, { accountId: old.id })).status).toBe(409);
			expect(await set({ minAmount: null, accountId: null, tags: [] })).toMatchObject({
				minAmount: null,
				currency: null,
				accountId: null,
				tags: []
			});
		});

		it('changes a planned payment, refuses the same one twice, and calls nothing old overdue', async () => {
			const e = await member('Teasel');
			const id = idFor(e, SCHEDULES);
			const first = await rowOf(e, SCHEDULES, id);
			await change(SCHEDULES, e.token, id, { name: 'Flat', amount: '710.5' });
			expect(await rowOf(e, SCHEDULES, id)).toEqual({ ...first, name: 'Flat', amount: '710.50' });
			const twin = await add(SCHEDULES, e.token, { ...NEW[SCHEDULES] });
			expect((await add(SCHEDULES, e.token, { ...NEW[SCHEDULES] })).status).toBe(409);
			const same = { name: 'gym', type: 'expense', amount: '30', cadence: 'monthly', firstDate: today }; // prettier-ignore
			expect((await change(SCHEDULES, e.token, id, same)).status).toBe(409);
			expect((await change(SCHEDULES, e.token, twin.body.data.id, same)).status).toBe(200);

			// Declared long ago; its dates move to three days before today, this month or the last.
			await prisma.scheduledTransaction.update({
				where: { id },
				data: { createdAt: new Date(now.getTime() - 200 * 86_400_000) }
			});
			const moved = dayBefore(200 - (200 % 7) + 3);
			await change(SCHEDULES, e.token, id, { firstDate: moved, cadence: 'weekly' });
			const months = new Set([dayBefore(3).slice(0, 7), today.slice(0, 7)]);
			for (const month of months) {
				const { data } = (await get(e, `/api/v1/recurring?limit=200&month=${month}`)).body;
				const late = data.filter(
					(each: { scheduleId: string; status: string }) =>
						each.scheduleId === id && each.status === 'overdue'
				);
				expect(late).toEqual([]);
			}

			// Sent again as they are, the dates do not make one that is overdue forgotten.
			await prisma.scheduledTransaction.update({
				where: { id },
				data: { createdAt: new Date(now.getTime() - 200 * 86_400_000) }
			});
			const seen = async () => {
				const pages = [];
				for (const month of months) {
					pages.push((await get(e, `/api/v1/recurring?limit=200&month=${month}`)).body);
				}
				return pages;
			};
			const before = await seen();
			expect(JSON.stringify(before)).toContain('"overdue"');
			await change(SCHEDULES, e.token, id, { firstDate: moved, cadence: 'weekly' });
			expect(await seen()).toEqual(before);
		});

		it('changes a rate, and stops each kind at its share of the room', async () => {
			const e = await member('Vetch');
			expect((await change(RATES, e.token, idFor(e, RATES), { rate: '0.9' })).status).toBe(200);
			expect(await rowOf(e, RATES, idFor(e, RATES))).toMatchObject({
				rate: '0.9',
				currency: 'CHF'
			});
			expect((await change(RATES, e.token, idFor(e, RATES), { rate: 'x' })).status).toBe(400);

			await addCategory(e, 'Groceries');
			const many = (count: number) => Array.from({ length: count }, (_, i) => i);
			const day = (i: number) => new Date(Date.UTC(2000, 0, 1 + i));
			await prisma.savingsGoal.createMany({
				data: many(499).map((i) => ({
					...DEFAULT_DENOMINATION,
					userId: e.id,
					name: `g${i}`,
					targetAmountCents: 1n,
					deletedAt: now
				}))
			});
			await prisma.categoryRule.createMany({
				data: many(API_MAX_RULES - 1).map((i) => ({
					userId: e.id,
					name: `r${i}`,
					matchText: `m${i}`,
					targetCategory: 'Groceries'
				}))
			});
			await prisma.scheduledTransaction.createMany({
				data: many(49).map((i) => ({
					...DEFAULT_DENOMINATION,
					userId: e.id,
					label: `s${i}`,
					direction: 'expense',
					amountCents: 1n,
					cadence: 'monthly',
					firstDate: day(i)
				}))
			});
			await prisma.memberRate.createMany({
				data: many(4_999).map((i) => ({ userId: e.id, currency: 'NOK', date: day(i), rate: '1' }))
			});
			const full = await everything(e.id);
			for (const route of PLANS) {
				expect((await add(route, e.token, NEW[route])).status, route).toBe(409);
			}
			expect(await everything(e.id)).toBe(full);
			for (const route of PLANS) {
				expect((await change(route, e.token, idFor(e, route), CHANGE[route])).status).toBe(200);
			}
			process.env.BP_API_WRITES_PER_DAY = '1';
			for (const route of PLANS) {
				expect((await add(route, e.token, NEW[route])).status, route).toBe(429);
				expect((await change(route, e.token, idFor(e, route), CHANGE[route])).status).toBe(429);
			}
			expect((await apply(e.token)).status).toBe(429);
		});

		it('forgets old keys however many there are', async () => {
			const e = await member('Orris');
			const sha = (text: string) => createHash('sha256').update(text).digest('hex');
			const old = new Date(now.getTime() - 31 * 86_400_000);
			const hashes = Array.from({ length: 1_100 }, (_, i) => sha(`old ${i}`));
			await prisma.apiCreation.createMany({
				data: hashes.map((keyHash) => ({
					userId: e.id,
					keyHash,
					requestHash: '',
					tokenName: 't',
					createdAt: old
				}))
			});
			await prisma.memberRate.createMany({
				data: hashes.slice(1_050).map((keyHash, i) => ({
					id: `api${sha(`${e.id}\n${keyHash}`).slice(0, 32)}`,
					userId: e.id,
					currency: 'NOK',
					date: new Date(Date.UTC(2010, 0, 1 + i)),
					rate: '1'
				}))
			});
			const answer = await add(RATES, e.token, NEW[RATES]);
			expect(answer.status, answer.text).toBe(201);
			expect(await prisma.apiCreation.count({ where: { userId: e.id } })).toBe(51);
		});

		it('takes regular expressions up to what they cost together', async () => {
			const e = await member('Yarrow');
			await addCategory(e, 'Groceries');
			const costly = { ...NEW[RULES], match: 'a.{150}c', regex: true };
			const last: number[] = [];
			for (let i = 0; i < 14; i += 1) last.push((await add(RULES, e.token, costly)).status);
			const taken = last.filter((status) => status === 201).length;
			expect(taken).toBe(Math.floor(API_MAX_PATTERN_COST / 154));
			expect(last.slice(taken)).toEqual(Array(14 - taken).fill(409));
			// Neither through a rule that becomes one. Its own cost is not counted twice.
			const plain = await add(RULES, e.token, { ...costly, regex: false });
			const { id } = plain.body.data;
			expect((await change(RULES, e.token, id, { regex: true })).status).toBe(409);
			const one = await prisma.categoryRule.findFirstOrThrow({
				where: { userId: e.id, isRegex: true }
			});
			expect((await change(RULES, e.token, one.id, { match: 'b.{150}c' })).status).toBe(200);
			expect((await add(RULES, e.token, { ...costly, match: 'a|b' })).status).toBe(201);
		});

		describe('applying the rules', () => {
			/** Rows of every kind a rule meets, the same for each member that calls it. */
			const filed = async (mark: string) => {
				const e = await member(mark);
				await addCategory(e, 'Groceries');
				const row = {
					...DEFAULT_DENOMINATION,
					userId: e.id,
					accountId: e.accountId,
					categoryId: e.ids[1],
					type: 'expense' as const,
					source: 'import',
					date: new Date('2026-03-04T00:00:00.000Z'),
					amountCents: 500n
				};
				const texts = ['shop open', 'shop checked', 'shop by hand', 'shop by rule', 'shop split', 'shop nature', 'other']; // prettier-ignore
				for (const label of texts) await prisma.transaction.create({ data: { ...row, label } });
				const by = (label: string) =>
					prisma.transaction.findFirstOrThrow({ where: { userId: e.id, label } });
				await prisma.transaction.update({
					where: { id: (await by('shop checked')).id },
					data: { date: new Date('2020-01-15T00:00:00.000Z') }
				});
				const pinned = { manualCategory: 'Mine', manualCategoryKey: computeNameKey('Mine') };
				await prisma.transaction.update({
					where: { id: (await by('shop by hand')).id },
					data: { ...pinned, manualCategorySource: 'member', manualCategorySourceKey: computeNameKey('Mine') } // prettier-ignore
				});
				await prisma.transaction.update({
					where: { id: (await by('shop by rule')).id },
					data: { ...pinned, manualCategorySource: 'rule', manualCategorySourceKey: computeNameKey('Mine') } // prettier-ignore
				});
				await prisma.transaction.update({
					where: { id: (await by('shop nature')).id },
					data: { natureManual: 'spending' }
				});
				await prisma.transactionSplit.create({
					data: {
						transactionId: (await by('shop split')).id,
						categoryId: e.ids[1],
						amountCents: 500n,
						position: 0
					}
				});
				const { body } = await add(RULES, e.token, {
					name: 'Shop',
					match: 'shop',
					category: 'Groceries',
					nature: 'investment',
					tags: ['Food', 'Weekly']
				});
				return { ...e, ruleId: body.data.id as string };
			};
			/** What the rules can touch, and the amounts and dates they never do. */
			const seen = async (who: Member) =>
				(
					await prisma.transaction.findMany({
						where: { userId: who.id },
						include: { tags: { include: { tag: true } } }
					})
				)
					.map((row) => ({
						label: row.label.replace(who.mark, ''),
						category: row.manualCategory?.replace(who.mark, ''),
						by: row.manualCategorySource,
						nature: row.natureManual,
						tags: row.tags.map(({ tag }) => tag.name.replace(who.mark, '')).sort(),
						date: row.date.toISOString(),
						amount: row.type === 'income' ? 'theirs' : String(row.amountCents)
					}))
					.sort((one, other) => (one.label < other.label ? -1 : 1));

			it('files the rows each button files, and no other', async () => {
				for (const only of [false, true]) {
					const page = await filed('Rowan');
					const script = await filed('Maple');
					const before = await seen(script);
					expect(await seen(page)).toEqual(before);
					const byButton = only
						? await applyRuleToPast(page.id, page.ruleId)
						: await applyCategoryRules(page.id);
					const answer = await apply(script.token, only ? { ruleId: script.ruleId } : {});
					expect(answer.status, answer.text).toBe(200);
					expect(answer.body).toEqual({ data: { changed: byButton, repeated: false } });
					const after = await seen(script);
					expect(after).toEqual(await seen(page));
					expect(after).not.toEqual(before);

					// The checked one too, as on the page: a statement holds amounts and dates.
					const facts = (rows: typeof after) => rows.map(({ date, amount }) => ({ date, amount }));
					expect(facts(after)).toEqual(facts(before));
					const of = (label: string) => after.find((each) => each.label === label);
					expect(of('shop checked')).toMatchObject({ category: 'Groceries', by: 'rule' });
					expect(of('shop by hand')).toMatchObject({ category: 'Mine', by: 'member' });
					expect(of('shop by rule')).toMatchObject({ category: only ? 'Groceries' : 'Mine' });
					expect(of('shop split')?.category).toBeUndefined();
					expect(of('shop nature')?.category).toBeUndefined();
				}
			});

			it('writes once for a key sent again, and touches no other member', async () => {
				const e = await filed('Bryony');
				const other = await everything(d.id);
				lines.length = 0;
				const { id: tokenId, token } = await mint(e.id, ['rules:write', 'transactions:write']);
				const together = await Promise.all(
					Array.from({ length: 4 }, () => apply(token, {}, { key: 'run' }))
				);
				const ran = together.filter(({ body }) => body.data?.repeated === false);
				expect(ran).toHaveLength(1);
				expect(together.every(({ status }) => status === 200 || status === 429)).toBe(true);
				const line = lines.find((each) => JSON.stringify(each).includes('apply_rules'));
				expect(JSON.stringify(line)).toContain(tokenId);
				await prisma.transaction.updateMany({
					where: { userId: e.id, label: 'shop open' },
					data: {
						manualCategory: null,
						manualCategoryKey: null,
						manualCategorySource: null,
						natureManual: null
					}
				});
				const before = await everything(e.id);
				const again = await apply(token, {}, { key: 'run' });
				expect(again.body).toEqual({ data: { changed: 0, repeated: true } });
				expect((await apply(token, { ruleId: e.ruleId }, { key: 'run' })).status).toBe(422);
				expect(await everything(e.id)).toBe(before);
				expect(await everything(d.id)).toBe(other);
				expect((await apply(token)).body.data.changed).toBe(1);
			});

			it('runs once at a time for a member, whatever the key', async () => {
				const e = await filed('Tarragon');
				const answers = await Promise.all(Array.from({ length: 4 }, () => apply(e.token)));
				const refused = answers.filter(({ status }) => status === 429);
				expect(refused.length).toBeGreaterThan(0);
				expect(answers.length - refused.length).toBeGreaterThan(0);
				expect(refused[0].headers.get('retry-after')).toBe('5');
				expect((await apply(e.token)).status).toBe(200);
			});

			it('undoes the whole when a rule that had won nothing starts to run meanwhile', async () => {
				const e = await filed('Sedge');
				const older = await prisma.categoryRule.create({
					data: {
						userId: e.id,
						name: 'Older',
						matchText: 'shop',
						targetCategory: 'Sedge food',
						enabled: false,
						createdAt: new Date(0)
					}
				});
				const before = await seen(e);
				const { transaction } = underlyingClient(prisma);
				const real = transaction.findMany.bind(transaction);
				const spy = vi.spyOn(transaction, 'findMany');
				spy.mockImplementationOnce(((args: Parameters<typeof real>[0]) =>
					real(args).then(async (rows) => {
						await prisma.categoryRule.update({
							where: { id: older.id },
							data: { enabled: true }
						});
						return rows;
					})) as never);
				const answer = await apply(e.token);
				spy.mockRestore();
				expect(answer.status, answer.text).toBe(409);
				expect(await seen(e)).toEqual(before);
			});

			it('undoes the whole when a rule changed since it was matched', async () => {
				const e = await filed('Clover');
				const before = await seen(e);
				// Held at its count: the rules are matched only once this ends.
				const real = prisma.categoryRule.findMany.bind(prisma.categoryRule);
				const spy = vi.spyOn(prisma.categoryRule, 'findMany');
				spy.mockImplementationOnce(((args: Parameters<typeof real>[0]) =>
					real(args).then(async (rules) => {
						await prisma.categoryRule.update({
							where: { id: e.ruleId },
							data: { targetCategory: 'Gone', updatedAt: new Date(Date.now() + 5) }
						});
						return rules;
					})) as never);
				const answer = await apply(e.token, {}, { key: 'raced' });
				spy.mockRestore();
				expect(answer.status, answer.text).toBe(409);
				expect(await seen(e)).toEqual(before);
				await prisma.categoryRule.update({
					where: { id: e.ruleId },
					data: { targetCategory: 'Groceries' }
				});
				expect((await apply(e.token, {}, { key: 'raced' })).body.data.changed).toBeGreaterThan(0);
			});

			it('writes nothing for a token revoked while the rules are matched', async () => {
				const e = await filed('Mallow');
				const { id: tokenId, token } = await mint(e.id);
				const before = await seen(e);
				const { transaction } = underlyingClient(prisma);
				const real = transaction.findMany.bind(transaction);
				const spy = vi.spyOn(transaction, 'findMany');
				spy.mockImplementationOnce(((args: Parameters<typeof real>[0]) =>
					real(args).then(async (rows) => {
						await revokeAccessToken(e.id, tokenId, null);
						return rows;
					})) as never);
				const answer = await apply(token);
				spy.mockRestore();
				expect(answer.status, answer.text).toBe(401);
				expect(await seen(e)).toEqual(before);
			});
		});

		describe('recurring payments', () => {
			const RECURRING = '/api/v1/recurring';
			/** Four monthly charges of one label, the last a month ago: one is due about today. */
			const subscribed = async (mark: string, label = 'STREAMFLIX', days = 30) => {
				const e = await member(mark);
				await charge(e, label, 999n, days);
				return e;
			};
			const charge = (e: Member, label: string, amountCents: bigint, last: number) =>
				prisma.transaction.createMany({
					data: [3, 2, 1, 0].map((n) => ({
						...DEFAULT_DENOMINATION,
						userId: e.id,
						accountId: e.accountId,
						categoryId: e.ids[1],
						label,
						type: 'expense' as const,
						source: 'import',
						amountCents,
						date: new Date(`${dayBefore(last + 30 * n)}T00:00:00.000Z`)
					}))
				});
			type Payment = { id: string; name: string; status: string; date: string; scheduleId: string };
			/** What is still to come, over the month of today and the next. */
			const payments = async (e: Member): Promise<Payment[]> => {
				const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
				const months = [
					dayBefore(30).slice(0, 7),
					dayBefore(20).slice(0, 7),
					today.slice(0, 7),
					next.toISOString().slice(0, 7)
				];
				const pages = [];
				for (const month of new Set(months)) {
					pages.push((await get(e, `${RECURRING}?limit=200&month=${month}`)).body.data);
				}
				return pages.flat();
			};
			const openOne = async (e: Member) =>
				(await payments(e)).find(
					({ status, scheduleId }) => !scheduleId && (status === 'upcoming' || status === 'overdue')
				)!;
			const decide = (token: string, id: string, status: unknown) =>
				change(RECURRING as Listed, token, id, { status });

			it.each([
				['paid', 'settled', 'mark_bill_paid'],
				['ignored', 'ignored', 'ignore_bill_occurrence']
			])('marks one as %s, once, as the page does', async (status, shown, operation) => {
				const e = await subscribed('Nettle');
				const { id: tokenId, token } = await mint(e.id, ['recurring:write']);
				const one = await openOne(e);
				const { length } = await payments(e);
				lines.length = 0;
				const answer = await decide(token, one.id, status);
				expect(answer.status, answer.text).toBe(200);
				const line = lines.find((each) => JSON.stringify(each).includes(operation));
				expect(JSON.stringify(line)).toContain(tokenId);
				expect(logged()).not.toMatch(/streamflix/i);
				const after = await payments(e);
				expect(after).toHaveLength(length);
				expect(after.find(({ id }) => id === one.id)).toEqual({ ...one, daysLate: null, status: shown }); // prettier-ignore

				const before = await everything(e.id);
				expect((await decide(token, one.id, status)).status).toBe(200);
				const other = status === 'paid' ? 'ignored' : 'paid';
				expect((await decide(token, one.id, other)).status).toBe(409);
				expect(await everything(e.id)).toBe(before);
			});

			it('changes none but an open one of the member, and nothing it is told about it', async () => {
				const [e, f] = [await subscribed('Betony'), await subscribed('Tansy')];
				const [mine, theirs] = [await everything(e.id), await everything(f.id)];
				const [one, other] = [await openOne(e), await openOne(f)];
				expect(one.date).toBe(other.date);
				expect(one.id).not.toBe(other.id);
				lines.length = 0;
				const refused = await decide(e.token, other.id, 'paid');
				expect(refused.status).toBe(404);
				expect(logged()).toContain('authz_fail');
				for (const id of ['x', `${one.date}-${'0'.repeat(24)}`, one.id.replace(/^\d{4}/, '1999')]) {
					expect((await decide(e.token, id, 'paid')).text, id).toBe(refused.text);
				}
				const done = (await payments(e)).find(({ status }) => status === 'settled')!;
				expect((await decide(e.token, done.id, 'ignored')).status).toBe(409);
				expect((await decide(e.token, one.id, 'settled')).status).toBe(400);
				const forged = { status: 'paid', label: 'x', anchorTransactionIds: [f.ids[2]] };
				expect((await change(RECURRING as Listed, e.token, one.id, forged)).status).toBe(400);
				// Planned, and never seen among the transactions: the page offers nothing either.
				const planned = (await payments(e)).find(({ scheduleId }) => scheduleId === e.ids[9])!;
				expect((await decide(e.token, planned.id, 'paid')).status).toBe(409);
				expect(await everything(e.id)).toBe(mine);
				expect(await everything(f.id)).toBe(theirs);
			});

			it('decides one of two payments of one label, then the other otherwise', async () => {
				const e = await subscribed('Borage', 'INSURER PREMIUM');
				await charge(e, 'INSURER PREMIUM', 5_000n, 28);
				const open = async () =>
					(await payments(e)).filter(
						(row) => row.name === one.name && (row.date === one.date || row.date === other.date)
					);
				const found = (await payments(e)).filter(
					({ status, scheduleId }) => !scheduleId && (status === 'upcoming' || status === 'overdue')
				);
				const one = found[0];
				const other = found.find(({ date }) => date !== one.date)!;
				expect((await decide(e.token, one.id, 'paid')).status).toBe(200);
				expect((await open()).map(({ status }) => status).sort()).toEqual(['settled', other.status].sort()); // prettier-ignore
				expect((await decide(e.token, other.id, 'ignored')).status).toBe(200);
				expect((await open()).map(({ status }) => status).sort()).toEqual(['ignored', 'settled']);
			});

			it('keeps one of two opposite decisions sent together', async () => {
				const e = await subscribed('Yew');
				const { id } = await openOne(e);
				const sent = ['paid', 'ignored', 'paid', 'ignored'];
				const answers = await Promise.all(sent.map((status) => decide(e.token, id, status)));
				const kept = await prisma.recurringStreamAction.findMany({ where: { userId: e.id } });
				expect(kept).toHaveLength(1);
				const won = kept[0].kind === 'PAID' ? 'paid' : 'ignored';
				expect(answers.map(({ status }) => status)).toEqual(
					sent.map((status) => (status === won ? 200 : 409))
				);
			});

			it('decides one week and leaves the next open', async () => {
				const e = await member('Clary');
				const gym = await add(SCHEDULES, e.token, {
					...NEW[SCHEDULES],
					cadence: 'weekly',
					firstDate: dayBefore(14)
				});
				const scheduleId = gym.body.data.id;
				await prisma.scheduledTransaction.update({
					where: { id: scheduleId },
					data: { createdAt: new Date(`${dayBefore(15)}T00:00:00.000Z`) }
				});
				await prisma.transaction.create({
					data: {
						...DEFAULT_DENOMINATION,
						userId: e.id,
						accountId: e.accountId,
						categoryId: e.ids[1],
						label: 'GYM',
						type: 'expense',
						source: 'import',
						amountCents: 3_000n,
						date: new Date(`${dayBefore(14)}T00:00:00.000Z`)
					}
				});
				const weeks = async () =>
					(await payments(e))
						.filter((each) => each.scheduleId === scheduleId)
						.sort((one, other) => (one.date < other.date ? -1 : 1));
				const [first, second, third] = (await weeks()).filter(({ status }) => status !== 'settled');
				expect((await decide(e.token, first.id, 'paid')).status).toBe(200);
				expect((await decide(e.token, second.id, 'ignored')).status).toBe(200);
				expect((await decide(e.token, third.id, 'ignored')).status).toBe(200);
				const after = await weeks();
				const statusOf = (date: string) => after.find((each) => each.date === date)?.status;
				expect([first, second, third].map(({ date }) => statusOf(date))).toEqual([
					'settled',
					'ignored',
					'ignored'
				]);
			});

			it('stops at half of the decisions a member holds', async () => {
				const e = await subscribed('Comfrey');
				await prisma.recurringStreamAction.createMany({
					data: Array.from({ length: 250 }, (_, i) => ({
						userId: e.id,
						kind: 'EXCLUDE' as const,
						direction: 'income',
						normalizedLabel: `x${i}`,
						label: `x${i}`,
						anchorTransactionIds: '[]'
					}))
				});
				const before = await everything(e.id);
				expect((await decide(e.token, (await openOne(e)).id, 'paid')).status).toBe(409);
				expect(await everything(e.id)).toBe(before);
			});
		});

		describe('alert settings', () => {
			const SETTINGS = '/api/v1/alerts/settings';
			const choose = (token: string, body: unknown) =>
				patch(token, 'x', body, { path: SETTINGS, routeId: SETTINGS, params: {} });

			it('changes what it names and answers nothing of the rest', async () => {
				const e = await member('Burdock');
				const { token } = await mint(e.id, ['alerts:write']);
				const read = async () => (await get(e, SETTINGS)).body.data;
				const first = await read();
				const answer = await choose(token, { budgetLimit: true });
				expect(answer.status, answer.text).toBe(200);
				expect(answer.body).toEqual({ data: {} });
				expect(await read()).toEqual({ ...first, budgetLimit: true });
				await choose(token, { largeCharge: null, lowBalance: '-20', currency: 'EUR' });
				expect(await read()).toEqual({
					...first,
					budgetLimit: true,
					largeCharge: null,
					lowBalance: '-20.00'
				});
				const unusualSpending = { percent: 50, from: '75.50' };
				await choose(token, { unusualSpending, currency: 'EUR' });
				await choose(token, { weeklyDigest: true });
				expect(await read()).toMatchObject({ unusualSpending, lowBalance: '-20.00' });
				await choose(token, { unusualSpending: null });
				expect((await read()).unusualSpending).toBeNull();

				const before = await everything(e.id);
				for (const [body, status] of [
					[{ lowBalance: '1234.500', currency: 'EUR' }, 400],
					[{ largeCharge: '0', currency: 'EUR' }, 400],
					[{ largeCharge: '5' }, 400],
					[{ largeCharge: '5', currency: 'JPY' }, 409],
					[{ unusualSpending }, 400],
					[{ unusualSpending: { percent: 31, from: '20' }, currency: 'EUR' }, 400],
					[{ unusualSpending: { percent: 30 }, currency: 'EUR' }, 400],
					[{ unusualSpending: { percent: 30, from: '0' }, currency: 'EUR' }, 400],
					[{ currency: 'EUR' }, 400],
					[{}, 400],
					[{ address: 'https://example.com' }, 400],
					[{ weeklyDigest: 'no' }, 400]
				] as const) {
					expect((await choose(token, body)).status, JSON.stringify(body)).toBe(status);
				}
				expect(await everything(e.id)).toBe(before);

				await prisma.alertSettings.delete({ where: { userId: e.id } });
				await choose(token, { weeklyDigest: false });
				expect(await read()).toMatchObject({ consentExpiry: true, weeklyDigest: false });
			});
		});
	});

	describe('splits, natures, transfers, receipts and statements', () => {
		const DETAILS = '/api/v1/transactions/[id]/details';
		const RECEIPTS = '/api/v1/transactions/[id]/receipts';
		const STATEMENTS = '/api/v1/statement-balances/[id]';
		const details = (token: string, id: string, body: unknown, rest: Partial<Sent> = {}) =>
			patch(token, id, body, {
				path: DETAILS.replace('[id]', encodeURIComponent(id)),
				routeId: DETAILS,
				...rest
			});
		const state = (token: string, id: string, body: unknown, rest: Partial<Sent> = {}) =>
			patch(token, id, body, {
				path: STATEMENTS.replace('[id]', encodeURIComponent(id)),
				routeId: STATEMENTS,
				...rest
			});
		const attach = (
			token: string,
			id: string,
			bytes: Uint8Array,
			{ headers, ...rest }: Partial<Sent> = {},
			key: string | null = `file-${(keys += 1)}`
		) =>
			send({
				path: RECEIPTS.replace('[id]', encodeURIComponent(id)),
				routeId: RECEIPTS,
				params: { id },
				method: 'POST',
				headers: {
					'content-type': 'application/octet-stream',
					...bearer(token),
					...(key === null ? {} : { 'idempotency-key': key }),
					...headers
				},
				body: bytes as BodyInit,
				...rest
			});
		/** Everything but the day's count, which a refused try adds to on purpose. */
		const uncounted = async (userId: string) => {
			const all = JSON.parse(await everything(userId)) as unknown[];
			return JSON.stringify(all.slice(0, -1));
		};
		const wood = (who: Member) => `${who.mark} food`;
		const halves = (who: Member) => [
			{ category: wood(who), amount: '-10.00', note: 'bread' },
			{ category: wood(who), amount: '-2.50' }
		];
		/** The other side of the 12.50 that left: the same amount, in another account. */
		const arrival = async (who: Member, amountCents = 1250n) => {
			const account = await prisma.account.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId: who.id,
					name: `${who.mark} ${crypto.randomUUID()}`,
					source: 'import'
				}
			});
			const { id } = await prisma.transaction.create({
				data: {
					...DEFAULT_DENOMINATION,
					userId: who.id,
					accountId: account.id,
					categoryId: who.ids[1],
					date: now,
					label: `${who.mark} arrival`,
					amountCents,
					type: 'income',
					source: 'csv'
				}
			});
			return id;
		};
		const pairOf = async (id: string) =>
			(await prisma.transaction.findUniqueOrThrow({ where: { id } })).transferPairId;

		it('splits a transaction as the list then shows it, replaces the parts, and undoes them', async () => {
			const e = await member('Rowan');
			const id = e.ids[2];
			expect((await details(e.token, id, { splits: halves(e) })).body).toEqual({ data: { id } });
			expect((await listed(e, id)).splits).toMatchObject([
				{ category: wood(e), amount: '-10.00' },
				{ category: wood(e), amount: '-2.50' }
			]);
			// Sent again, as it is.
			expect((await details(e.token, id, { splits: halves(e) })).status).toBe(200);
			expect(await prisma.transactionSplit.count({ where: { transactionId: id } })).toBe(2);
			// What the list gives can be sent back.
			const { splits } = await listed(e, id);
			const given = splits.map(({ category, amount }: Record<string, string>) => ({ category, amount })); // prettier-ignore
			expect((await details(e.token, id, { splits: given })).status).toBe(200);
			expect((await details(e.token, id, { splits: [] })).status).toBe(200);
			expect((await listed(e, id)).splits).toEqual([]);
			expect((await details(e.token, id, { splits: [] })).status).toBe(200);
		});

		it('takes the parts of an imported expense with the sign it shows, not the one it stores', async () => {
			const e = await member('Sorrel');
			const id = e.ids[2];
			await prisma.transaction.update({ where: { id }, data: { amountCents: 1250n } });
			expect((await listed(e, id)).amount).toBe('-12.50');
			expect((await details(e.token, id, { splits: halves(e) })).status).toBe(200);
			expect(
				(await prisma.transactionSplit.findMany({ where: { transactionId: id }, orderBy: { position: 'asc' } })).map(({ amountCents }) => Number(amountCents)) // prettier-ignore
			).toEqual([1000, 250]);
			expect((await listed(e, id)).splits[0].amount).toBe('-10.00');
			const positive = halves(e).map((part) => ({ ...part, amount: part.amount.slice(1) }));
			expect((await details(e.token, id, { splits: positive })).status).toBe(400);
		});

		it('reads the parts at the precision the transaction is stored with', async () => {
			const e = await member('Tamarind');
			await prisma.transaction.update({
				where: { id: e.ids[2] },
				data: { currency: 'JPY', exponent: 0, amountCents: -1250n }
			});
			const parts = (amounts: string[]) => amounts.map((amount) => ({ category: wood(e), amount }));
			expect((await details(e.token, e.ids[2], { splits: parts(['-1000', '-250']) })).status).toBe(
				200
			);
			const answer = await details(e.token, e.ids[2], { splits: parts(['-1000.5', '-249.5']) });
			expect([answer.status, answer.body.detail]).toEqual([
				400,
				expect.stringContaining('splits.0.amount')
			]);
		});

		it('refuses what it does not take, writes nothing, and never says the amount', async () => {
			const e = await member('Teak');
			const id = e.ids[2];
			const before = await uncounted(e.id);
			const [one, two] = halves(e);
			for (const [body, says] of [
				[{}, 'Name at least one'],
				[{ splits: [one] }, 'parts'],
				[{ splits: Array(21).fill(one) }, 'splits'],
				[{ splits: [one, { ...two, amount: '-2.49' }] }, 'add up'],
				[{ splits: [one, { ...two, amount: '-2.51' }] }, 'add up'],
				[
					{
						splits: [
							{ ...one, amount: '-15.00' },
							{ ...two, amount: '2.50' }
						]
					},
					'splits.1.amount'
				],
				[
					{
						splits: [
							{ ...one, amount: '-12.50' },
							{ ...two, amount: '0' }
						]
					},
					'splits.1.amount'
				],
				[{ splits: [{ ...one, amount: '-10.001' }, two] }, 'splits.0.amount'],
				[{ splits: [{ ...one, amount: '-1e1' }, two] }, 'splits.0.amount'],
				[{ splits: [one, { ...two, category: 'Nowhere' }] }, 'splits.1.category'],
				[{ splits: [one, { ...two, category: `${d.mark} food` }] }, 'splits.1.category'],
				[{ splits: [one, { ...two, category: UNCLASSIFIED_CATEGORY }] }, 'splits.1.category'],
				[{ splits: [one, { ...two, note: 'n'.repeat(81) }] }, 'splits.1.note'],
				[{ splits: [one, { ...two, categoryId: e.ids[1] }] }, 'categoryId'],
				[{ nature: 'Gift' }, 'nature'],
				[{ nature: 'investment', userId: d.id }, 'userId'],
				[{ nature: 'investment', amount: '-1' }, 'amount'],
				[{ splits: halves(e), transferPairId: 'x' }, 'transferPairId'],
				[{ transferPairId: id }, 'itself'],
				[{ transferPairId: 'nothing' }, 'no transaction'],
				[{ transferPairId: ' ' }, 'no transaction'],
				[{ transferPairId: '' }, 'no transaction'],
				[{ nature: 'investment', transferPairId: d.ids[2] }, 'no transaction'],
				[{ splits: [], nature: 'investment', transferPairId: e.ids[3] }, 'same account']
			] as const) {
				const answer = await details(e.token, id, body);
				expect(answer.status, JSON.stringify(body)).toBeGreaterThanOrEqual(400);
				expect(answer.status, JSON.stringify(body)).toBeLessThan(500);
				expect(answer.body.detail, JSON.stringify(body)).toContain(says);
				expect(answer.text.replace('such as -12.50', '')).not.toMatch(/12[.,]?50/);
			}
			expect(await uncounted(e.id)).toBe(before);
		});

		it('sets the nature, and null goes back to the one of the category', async () => {
			const e = await member('Thuja');
			const id = e.ids[2];
			const automatic = (await listed(e, id)).nature;
			const other = automatic === 'investment' ? 'transfer' : 'investment';
			expect((await details(e.token, id, { nature: other })).status).toBe(200);
			expect((await listed(e, id)).nature).toBe(other);
			expect((await details(e.token, id, { nature: null })).status).toBe(200);
			expect((await listed(e, id)).nature).toBe(automatic);
		});

		it('links the two sides of a transfer, again without harm, and unlinks both', async () => {
			const e = await member('Tulip');
			const id = e.ids[2];
			const other = await arrival(e);
			for (const [from, to] of [
				[id, other],
				[id, other],
				[other, id]
			]) {
				expect((await details(e.token, from, { transferPairId: to })).status).toBe(200);
				expect([await pairOf(id), await pairOf(other)]).toEqual([other, id]);
			}
			// Another one is refused while it is linked, from either side.
			const third = await arrival(e);
			expect((await details(e.token, id, { transferPairId: third })).status).toBe(409);
			expect((await details(e.token, third, { transferPairId: id })).status).toBe(409);
			expect([await pairOf(id), await pairOf(other), await pairOf(third)]).toEqual([
				other,
				id,
				null
			]);
			for (let twice = 0; twice < 2; twice += 1) {
				expect((await details(e.token, other, { transferPairId: null })).status).toBe(200);
				expect([await pairOf(id), await pairOf(other)]).toEqual([null, null]);
			}
			const unequal = await arrival(e, 1249n);
			expect((await details(e.token, id, { transferPairId: unequal })).status).toBe(409);
		});

		it('unlinks both sides when one is split, and links one whose split it undoes', async () => {
			const e = await member('Upas');
			const id = e.ids[2];
			const other = await arrival(e);
			await details(e.token, id, { transferPairId: other });
			expect((await details(e.token, id, { splits: halves(e) })).status).toBe(200);
			expect([await pairOf(id), await pairOf(other)]).toEqual([null, null]);
			expect((await details(e.token, id, { transferPairId: other })).status).toBe(409);
			expect((await details(e.token, id, { splits: [], transferPairId: other })).status).toBe(200);
			expect([await pairOf(id), await pairOf(other)]).toEqual([other, id]);
			expect((await details(e.token, id, { splits: halves(e), transferPairId: null })).status).toBe(
				200
			);
			expect([await pairOf(id), await pairOf(other)]).toEqual([null, null]);
		});

		it('keeps the parts equal to the transaction, and one link per row, when the page writes at once', async () => {
			const e = await member('Viburnum');
			const id = e.ids[2];
			const others = [await arrival(e), await arrival(e)];
			const parts = (first: number) =>
				[first, 1250 - first].map((cents) => ({
					category: wood(e),
					amount: (-cents / 100).toFixed(2)
				}));
			const statuses = new Set<number>();
			for (let round = 0; round < 6; round += 1) {
				const answers = await Promise.all([
					details(e.token, id, { splits: parts(100 + round) }),
					details(e.token, id, { splits: parts(700 + round) }),
					details(e.token, others[0], { transferPairId: id }),
					// The page retries nothing: a write it loses is no failure of the data.
					replaceSplits(e.id, id, [
						{ categoryId: e.ids[1], amountCents: -300 },
						{ categoryId: e.ids[1], amountCents: -950 }
					]).catch(() => null),
					confirmTransferPair(e.id, id, others[1]).catch(() => null),
					clearSplits(e.id, id).catch(() => null)
				]);
				for (const answer of answers.slice(0, 3) as Awaited<ReturnType<typeof details>>[]) {
					expect(answer.status, answer.text).toBeLessThan(500);
					statuses.add(answer.status);
				}
				const kept = await prisma.transactionSplit.findMany({ where: { transactionId: id } });
				const sum = kept.reduce((total, { amountCents }) => total + Number(amountCents), 0);
				expect(kept.length === 0 ? -1250 : sum).toBe(-1250);
				const pair = await pairOf(id);
				if (pair) {
					expect(kept).toHaveLength(0);
					expect(await pairOf(pair)).toBe(id);
				}
				for (const other of others) if (other !== pair) expect(await pairOf(other)).toBeNull();
			}
			expect(statuses.has(200)).toBe(true);
		});

		it.each(['a split', 'a link'])(
			'sees %s the page commits while a link waits for the row',
			async (what) => {
				const e = await member('Walnut');
				const id = e.ids[2];
				const [mine, theirs] = [await arrival(e), await arrival(e)];
				let linking: ReturnType<typeof details> | undefined;
				await prisma.$transaction(async (tx) => {
					if (what === 'a split') {
						await replaceSplitsWithin(tx, e.id, id, [
							{ categoryId: e.ids[1], amountCents: -300 },
							{ categoryId: e.ids[1], amountCents: -950 }
						]);
					} else {
						expect(await confirmTransferPairWithin(tx, e.id, id, theirs)).toEqual({ ok: true });
					}
					linking = details(e.token, id, { transferPairId: mine });
					await new Promise((resolve) => setTimeout(resolve, 400));
				});
				expect((await linking!).status).toBe(409);
				expect(await pairOf(mine)).toBeNull();
				expect(await pairOf(id)).toBe(what === 'a split' ? null : theirs);
			}
		);

		it('links no statement adjustment as the side of a transfer', async () => {
			const e = await member('Wahoo');
			const adjustment = await arrival(e);
			await prisma.transaction.update({
				where: { id: adjustment },
				data: { source: 'adjustment' }
			});
			for (const [id, transferPairId] of [
				[e.ids[2], adjustment],
				[adjustment, e.ids[2]]
			]) {
				const answer = await details(e.token, id, { transferPairId });
				expect([answer.status, answer.text]).toEqual([409, expect.stringContaining('adjustment')]);
			}
			expect(await pairOf(adjustment)).toBeNull();
		});

		it('leaves half the room for receipts to the page', async () => {
			const e = await member('Waratah');
			process.env.BP_RECEIPTS_MEMBER_QUOTA_MB = '100';
			try {
				const kept = await attach(e.token, e.ids[2], pdf());
				await prisma.receipt.update({
					where: { id: kept.body.data.id },
					data: { sizeBytes: 50_000_000 - pdf().length + 1 }
				});
				expect((await attach(e.token, e.ids[2], pdfNumber(1))).status).toBe(409);
				const file = { name: 'a.pdf', bytes: pdfNumber(1) };
				expect(await attachReceipt(e.id, e.ids[2], file)).toMatchObject({ ok: true });
			} finally {
				delete process.env.BP_RECEIPTS_MEMBER_QUOTA_MB;
			}
		});

		it('attaches a file as the page does: cleaned, named, listed, once for its key', async () => {
			const e = await member('Willowherb');
			const id = e.ids[3];
			const named = { headers: { 'content-type': 'image/jpeg', 'file-name': 're%C3%A7u.png' } };
			const [first, ...again] = await Promise.all(
				Array.from({ length: 4 }, () => attach(e.token, id, jpeg(), named, 'ticket'))
			);
			expect(first.status, first.text).toBe(201);
			for (const answer of again) expect(answer.body).toEqual(first.body);
			const rows = await prisma.receipt.findMany({ where: { transactionId: id } });
			expect(rows).toMatchObject([{ id: first.body.data.id, fileName: 'reçu.jpg' }]);
			const { body } = await get(e, '/api/v1/receipts');
			expect(body.data[0]).toMatchObject({ transactionId: id, mediaType: 'image/jpeg' });
			const stored = await readReceipt(e.id, rows[0].id);
			expect(stored!.file!.size).toBeLessThan(jpeg().length);
			// Nothing waits to be removed: no other file was written.
			expect(await prisma.receiptFileRemoval.count({ where: { userId: e.id } })).toBe(0);
			expect(await counted(e.id)).toEqual([1]);
			expect(lines.filter((line) => JSON.stringify(line).includes('attach_receipt'))).toHaveLength(1); // prettier-ignore

			// The same key for another file, name or transaction is another request.
			expect((await attach(e.token, id, pdf(), named, 'ticket')).status).toBe(422);
			expect((await attach(e.token, id, jpeg(), {}, 'ticket')).status).toBe(422);
			expect((await attach(e.token, e.ids[2], jpeg(), named, 'ticket')).status).toBe(422);
			expect(await prisma.receipt.count({ where: { transactionId: id } })).toBe(1);

			await prisma.receipt.delete({ where: { id: rows[0].id } });
			expect((await attach(e.token, id, jpeg(), named, 'ticket')).status).toBe(409);
		});

		it('keeps the key of a receipt as long as it exists', async () => {
			const e = await member('Wisteria');
			const first = await attach(e.token, e.ids[2], pdf(), {}, 'old');
			await prisma.apiCreation.updateMany({
				where: { userId: e.id },
				data: { createdAt: new Date(now.getTime() - 31 * 86_400_000) }
			});
			expect((await post(e.token, row)).status).toBe(201);
			expect((await attach(e.token, e.ids[2], pdf(), {}, 'old')).body).toEqual(first.body);
		});

		it('refuses a file the page refuses, and leaves none on the disk', async () => {
			const e = await member('Yucca');
			const id = e.ids[2];
			const before = await uncounted(e.id);
			const folder = () => readdirSync(receiptsRoot, { recursive: true }).length;
			const files = folder();
			for (const [bytes, status, options] of [
				[new Uint8Array(), 400],
				[ascii('<svg onload="alert(1)"/>'), 415],
				[ascii('%PDF-1.7 cut'), 400],
				[jpeg().slice(0, 30), 400],
				[pdf(), 415, { headers: { 'content-type': 'application/json' } }],
				[pdf(), 415, { headers: { 'content-type': 'image/svg+xml' } }],
				[pdf(), 400, { headers: { 'file-name': '%E9' } }],
				[pdf(), 400, { headers: { 'file-name': 'caf\u00e9.pdf' } }]
			] as [Uint8Array, number, Partial<Sent>?][]) {
				const answer = await attach(e.token, id, bytes, options);
				expect(answer.status, answer.text).toBe(status);
			}
			expect((await attach(e.token, id, pdf(), {}, null)).status).toBe(400);
			process.env.BP_RECEIPT_MAX_MB = '1';
			const large = bytesOf(pdf(), new Uint8Array(1_000_000), ascii('%%EOF'));
			expect((await attach(e.token, id, large)).status).toBe(413);
			delete process.env.BP_RECEIPT_MAX_MB;
			expect(await uncounted(e.id)).toBe(before);

			for (let more = 1; more < MAX_RECEIPTS_PER_TRANSACTION; more += 1) {
				expect((await attach(e.token, id, pdfNumber(more))).status).toBe(201);
			}
			expect((await attach(e.token, id, pdfNumber(0))).status).toBe(409);
			const same = await attach(e.token, id, pdfNumber(1));
			expect([same.status, same.text]).toEqual([409, expect.stringContaining('this very file')]);
			expect(folder()).toBe(files + MAX_RECEIPTS_PER_TRANSACTION - 1);
		});

		it('names a file by its last part only, whatever path the header holds', async () => {
			const e = await member('Zelkova');
			const answer = await attach(e.token, e.ids[2], pdf(), {
				headers: { 'file-name': '..%2F..%2Fetc%2Fpass%0D%0Awd%E2%80%AE.exe' }
			});
			const kept = await prisma.receipt.findUniqueOrThrow({ where: { id: answer.body.data.id } });
			expect(kept.fileName).toBe('passwd.exe.pdf');
		});

		it('records a first statement, then one that agrees, and refuses one that does not', async () => {
			const e = await member('Zinnia');
			const account = await prisma.account.create({
				data: { ...DEFAULT_DENOMINATION, userId: e.id, name: 'Zinnia joint', source: 'import' }
			});
			const spend = (date: string, amountCents: bigint) =>
				prisma.transaction.create({
					data: {
						...DEFAULT_DENOMINATION,
						userId: e.id,
						accountId: account.id,
						categoryId: e.ids[1],
						date: new Date(`${date}T00:00:00.000Z`),
						label: 'Zinnia shop',
						amountCents,
						type: 'expense',
						source: 'csv'
					}
				});
			await spend('2026-01-10', 1000n);
			const first = await state(e.token, account.id, { date: '2026-01-31', balance: '90.00' });
			expect(first.body).toEqual({ data: { id: account.id, compared: false } });
			expect(await prisma.account.findUniqueOrThrow({ where: { id: account.id } })).toMatchObject({
				openingBalanceCents: 10_000,
				statementBalanceCents: 9_000
			});

			await spend('2026-02-10', 500n);
			const before = await uncounted(e.id);
			const count = Number((await counted(e.id))[0]);
			const gap = await state(e.token, account.id, { date: '2026-02-28', balance: '84.99' });
			expect(gap.status).toBe(409);
			expect(gap.text).not.toMatch(/0[.,]01|85/);
			const refusals: [unknown, number][] = [
				[{ date: '2026-01-30', balance: '90.00' }, 409],
				[{ date: '2026-02-28', balance: '85.001' }, 400],
				[{ date: '2026-02-30', balance: '85.00' }, 400],
				[{ date: '9998-01-01', balance: '85.00' }, 400],
				[{ date: '2026-02-28' }, 400],
				[{ date: '2026-02-28', balance: '85.00', adjust: true }, 400]
			];
			for (const [body, status] of refusals) {
				expect((await state(e.token, account.id, body)).status, JSON.stringify(body)).toBe(status);
			}
			expect(await uncounted(e.id)).toBe(before);
			// Each guess of the balance or of the day costs a change; a body that is none does not.
			expect(await counted(e.id)).toEqual([count + 4]);

			for (let twice = 0; twice < 2; twice += 1) {
				const answer = await state(e.token, account.id, { date: '2026-02-28', balance: '85.00' });
				expect(answer.body).toEqual({ data: { id: account.id, compared: true } });
			}
		});

		it("answers another member's like ones that do not exist, and changes neither", async () => {
			const e = await member('Acacia');
			const [mine, theirs] = [await uncounted(e.id), await everything(d.id)];
			for (const request of [
				(id: string) => details(e.token, id, { nature: 'investment' }),
				(id: string) => details(e.token, id, { splits: halves(d) }),
				(id: string) => details(e.token, id, { splits: [], transferPairId: null }),
				(id: string) => details(e.token, id, { transferPairId: e.ids[2] }),
				(id: string) => attach(e.token, id, pdf()),
				(id: string) =>
					state(e.token, id === d.ids[2] ? d.accountId : id, { date: today, balance: '1' })
			]) {
				lines.length = 0;
				const other = await request(d.ids[2]);
				expect(logged()).toContain('authz_fail');
				const none = await request('cnothingofthekind00000000');
				expect([other.status, other.text]).toEqual([404, none.text]);
				expect((await request(' ')).status).toBe(404);
			}
			expect(await uncounted(e.id)).toBe(mine);
			expect(await everything(d.id)).toBe(theirs);
		});

		it('counts every try in the day, refused ones too, before a file is written', async () => {
			const e = await member('Banksia');
			process.env.BP_API_WRITES_PER_DAY = '3';
			const wrong = { splits: [halves(e)[0], { ...halves(e)[1], amount: '-2.49' }] };
			expect((await details(e.token, e.ids[2], wrong)).status).toBe(400);
			expect((await state(e.token, e.accountId, { date: today, balance: '1' })).status).toBe(409);
			expect((await attach(e.token, e.ids[2], ascii('no file'), {}, 'b')).status).toBe(415);
			expect(await counted(e.id)).toEqual([3]);
			const before = await everything(e.id);
			expect((await details(e.token, e.ids[2], wrong)).status).toBe(429);
			expect((await details(e.token, e.ids[2], { nature: 'investment' })).status).toBe(429);
			expect((await state(e.token, e.accountId, { date: today, balance: '1' })).status).toBe(429);
			expect((await attach(e.token, e.ids[2], pdf())).status).toBe(429);
			expect(await everything(e.id)).toBe(before);
		});

		it('writes nothing for a token revoked meanwhile, and names the token in the log', async () => {
			const e = await member('Cassia');
			const before = await everything(e.id);
			const requests = [
				(token: string, rest: Partial<Sent>) =>
					details(token, e.ids[2], { nature: 'investment' }, rest),
				(token: string, rest: Partial<Sent>) => attach(token, e.ids[2], pdf(), rest),
				(token: string, rest: Partial<Sent>) =>
					state(token, e.accountId, { date: today, balance: '1' }, rest)
			];
			for (const request of requests) {
				const { id, token } = await mint(e.id);
				const answer = await request(token, {
					meanwhile: () => revokeAccessToken(e.id, id, null)
				});
				expect(answer.status).toBe(401);
			}
			expect(await everything(e.id)).toBe(before);

			await prisma.account.update({
				where: { id: e.accountId },
				data: {
					openingDate: null,
					openingBalanceCents: null,
					statementDate: null,
					statementBalanceCents: null
				}
			});
			lines.length = 0;
			const { id, token } = await mint(e.id);
			for (const request of requests) expect((await request(token, {})).status).toBeLessThan(300);
			const named = lines.filter((line) =>
				JSON.stringify(line).includes(`"budgetpilot.token.id":"${id}"`)
			);
			// The three changes, and the first use of the token.
			expect(named).toHaveLength(4);
			expect(logged()).not.toContain(token);
		});
	});

	it("answers another member's budget and net worth account like ones that do not exist", async () => {
		const [mine, theirs] = [await everything(c.id), await everything(d.id)];
		for (const [route, theirId, body] of [
			[BUDGETS, d.ids[4], { limit: '1' }],
			[WORTH, d.ids[5], { balance: '1', name: 'Taken' }]
		] as const) {
			lines.length = 0;
			const other = await change(route, c.token, theirId, body);
			expect(logged()).toContain('authz_fail');
			const none = await change(route, c.token, 'cnothingofthekind00000000', body);
			expect(other.status).toBe(404);
			expect(other.text).toBe(none.text);
		}
		expect(await everything(c.id)).toBe(mine);
		expect(await everything(d.id)).toBe(theirs);
	});

	it('counts each change of a budget and of a net worth account in the day', async () => {
		const e = await member('Yew');
		await addCategory(e, 'Yew fun');
		process.env.BP_API_WRITES_PER_DAY = '4';
		const all = () => [
			() => add(BUDGETS, e.token, { category: 'Yew fun', limit: '1' }),
			() => add(WORTH, e.token, { name: 'Boat', type: 'other', balance: '1' }),
			() => change(BUDGETS, e.token, e.ids[4], { limit: '1' }),
			() => change(WORTH, e.token, e.ids[5], { balance: '1' })
		];
		for (const request of all()) expect((await request()).status).toBeLessThan(300);
		expect(await counted(e.id)).toEqual([4]);
		const before = await everything(e.id);
		for (const request of all()) expect((await request()).status).toBe(429);
		expect(await everything(e.id)).toBe(before);
	});

	it('keeps the key of a budget or a net worth account as long as it exists', async () => {
		const e = await member('Willow');
		await addCategory(e, 'Willow fun');
		const requests = [
			[BUDGETS, { category: 'Willow fun', limit: '10' }],
			[WORTH, { name: 'Boat', type: 'other', balance: '1' }]
		] as const;
		const added: unknown[] = [];
		for (const [route, body] of requests) {
			added.push((await add(route, e.token, body, { key: route })).body);
		}
		await prisma.apiCreation.updateMany({
			where: { userId: e.id },
			data: { createdAt: new Date(now.getTime() - 31 * 86_400_000) }
		});
		expect((await post(e.token, row)).status).toBe(201);
		for (const [i, [route, body]] of requests.entries()) {
			expect((await add(route, e.token, body, { key: route })).body).toEqual(added[i]);
		}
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
		expect(await prisma.tag.count({ where: { userId: e.id, nameKey: computeNameKey(name) } })).toBe(
			1
		);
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
		expect(body.data).toEqual([{ id: a.ids[1], name: 'Aster food', nature: null }]);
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
		const own = await mint(a.id);
		expect(await revoke(own.id)).toEqual({ revoked: true });
		expect(lines).toContainEqual({
			event: 'authn_token_revoked',
			attributes: expect.objectContaining({ 'budgetpilot.token.id': own.id })
		});
		expect((await get(b, '/api/v1/accounts')).status).toBe(200);

		const page = await load(
			requestEvent({ locals: { user: { id: a.id } } }) as Parameters<typeof load>[0]
		);
		expect(JSON.stringify(page)).not.toContain(id);
		expect(JSON.stringify(page)).not.toMatch(/bp_pat_|[0-9a-f]{64}/);
	});

	it('names the token it creates in the log, and neither its value nor the name given', async () => {
		const { actions } = await import('../../../routes/settings/api/+page.server');
		const { createSession, hashPassword, readSessionUser } = await import('$lib/server/auth');
		const c = await member('Hawthorn');
		const password = 'a password of the page';
		await prisma.user.update({
			where: { id: c.id },
			data: { passwordHash: await hashPassword(password) }
		});
		let session = '';
		const cookies = {
			get: () => session,
			set: (_: string, value: string) => void (session = value)
		} as unknown as Parameters<typeof createSession>[1];
		await createSession(c.id, cookies, null);
		const body = new FormData();
		body.set('name', 'Hawthorn at home');
		body.set('days', '30');
		body.set('scope', 'accounts:read');
		body.set(REAUTH_FIELDS.password, password);
		const answer = await actions.createAccessToken(
			requestEvent({
				cookies,
				request: new Request('http://localhost/settings/api', { method: 'POST', body }),
				locals: { user: await readSessionUser(session) }
			}) as Parameters<typeof actions.createAccessToken>[0]
		);
		const { token } = answer as { token: string };
		expect(token).toMatch(/^bp_pat_/);
		const { id } = await prisma.personalAccessToken.findFirstOrThrow({
			where: { userId: c.id, name: 'Hawthorn at home' }
		});
		expect(lines).toContainEqual({
			event: 'authn_token_created',
			attributes: expect.objectContaining({ 'budgetpilot.token.id': id })
		});
		expect(JSON.stringify(lines)).not.toContain(token);
		expect(JSON.stringify(lines)).not.toContain('Hawthorn');
	});

	it("keeps what is asked of the member's own deletions, and answers another member's like none", async () => {
		const { actions, load } = await import('../../../routes/settings/api/deletions/+page.server');
		const { id: tokenId } = await prisma.personalAccessToken.findFirstOrThrow({
			where: { userId: b.id, revokedAt: null }
		});
		const day = new Date('2099-01-01T00:00:00.000Z');
		const note = (n: number) =>
			prisma.apiDeletion.create({
				data: {
					userId: b.id,
					tokenId,
					kind: 'budgets',
					targetId: `cnobudgethasthisid00000${n}`,
					label: 'Food',
					requestedAt: day,
					dueAt: day
				}
			});
		const [first] = [await note(1), await note(2), await note(3)];
		const at = (query: string) => new URL(`http://localhost/settings/api/deletions${query}`);
		const keep = async (userId: string, query: string, id?: string) => {
			const body = new FormData();
			if (id) body.set('id', id);
			const url = at(query);
			const request = new Request(url, { method: 'POST', body });
			const event = requestEvent({ request, url, locals: { user: { id: userId } } });
			return actions.keep(event as Parameters<typeof actions.keep>[0]);
		};
		const left = () => prisma.apiDeletion.count({ where: { userId: b.id } });

		const other = await keep(a.id, '', first.id);
		expect(other).toMatchObject({ status: 404 });
		expect(await keep(a.id, `?token=${tokenId}`)).toEqual(other);
		expect(await keep(a.id, '')).toEqual(other);
		expect(await keep(b.id, '?q=nothing')).toEqual(other);
		expect(await left()).toBe(3);
		for (const query of ['', `?token=${tokenId}`]) {
			const page = await load(
				requestEvent({ url: at(query), locals: { user: { id: a.id } } }) as Parameters<
					typeof load
				>[0]
			);
			expect(page).toMatchObject({ deletions: [], tokens: [], kinds: [] });
		}

		expect(await keep(b.id, '', first.id)).toEqual({ kept: true });
		expect(await left()).toBe(2);
		expect(await keep(b.id, `?token=${tokenId}&kind=budgets`)).toEqual({ kept: true });
		expect(await left()).toBe(0);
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
				const { status, body } = await open(a, path);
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

	it('holds an assistant to its own setting, and a script to none of it (#1636)', async () => {
		const path = '/api/v1/tags';
		const ask = (method: string, headers: Record<string, string>) =>
			send({
				path,
				routeId: path,
				method,
				headers: {
					...bearer(a.token),
					'content-type': 'application/json',
					'idempotency-key': randomUUID(),
					...headers
				},
				body: method === 'GET' ? undefined : JSON.stringify({ name: `Tag ${randomUUID()}` })
			});
		const answers = async (setting: string, headers: Record<string, string>) => {
			vi.stubEnv('BP_API_ASSISTANT', setting);
			const [read, change] = [await ask('GET', headers), await ask('POST', headers)];
			return [read.status, read.body.detail, change.status, change.body.detail];
		};
		try {
			const off = 'AI assistants are turned off on this server.';
			const readOnly = 'This server only lets AI assistants read: changes are turned off.';
			expect(await answers('on', ASSISTANT)).toEqual([200, undefined, 201, undefined]);
			expect(await answers('read_only', ASSISTANT)).toEqual([200, undefined, 403, readOnly]);
			expect(await answers('off', ASSISTANT)).toEqual([403, off, 403, off]);
			for (const setting of ['read_only', 'off']) {
				for (const name of [undefined, 'curl/8.0', `x ${ASSISTANT_CLIENT}/1`]) {
					const headers: Record<string, string> = name ? { 'user-agent': name } : {};
					expect([name, ...(await answers(setting, headers))]).toEqual([
						name,
						200,
						undefined,
						201,
						undefined
					]);
				}
			}
			// Before anything else is looked at: the route, its methods, the file it gives.
			vi.stubEnv('BP_API_ASSISTANT', 'off');
			const headers = { ...bearer(a.token), ...ASSISTANT };
			for (const [route, method] of [
				[null, 'GET'],
				['/api/v1/tags', 'HEAD'],
				['/api/v1/tags', 'PUT'],
				['/api/v1/receipts/[id]', 'GET'],
				['/api/v1/token', 'GET']
			] as const) {
				const { status } = await send({ path: '/api/v1/tags', routeId: route, method, headers });
				expect([route, method, status]).toEqual([route, method, 403]);
			}
			// Every change of the API, by its method: a route added later is held too.
			vi.stubEnv('BP_API_ASSISTANT', 'read_only');
			for (const route of ALL_ROUTES) {
				for (const method of API_METHODS) {
					if (method === 'GET' || !operationOf(route, method)) continue;
					const { status, body } = await send({ path: route, routeId: route, method, headers });
					expect([method, route, status, body.detail]).toEqual([method, route, 403, readOnly]);
				}
			}
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('answers every read and refuses every change while the instance is read-only (#1738)', async () => {
		const { actions, load } = await import('../../../routes/settings/api/+page.server');
		vi.stubEnv('BP_API', 'read_only');
		try {
			expect((await get(a, '/api/v1/accounts')).status).toBe(200);
			const stored = await prisma.transaction.count();
			let changes = 0;
			for (const route of ALL_ROUTES) {
				for (const method of API_METHODS) {
					const operation = operationOf(route, method);
					if (!operation || method === 'GET') continue;
					changes++;
					const { status, body } = await send({
						path: route,
						routeId: route,
						method,
						headers: bearer(a.token),
						body: '{}'
					});
					expect([method, route, status, body.detail]).toEqual([
						method,
						route,
						403,
						'This server only lets the API read: changes are turned off.'
					]);
				}
			}
			expect(changes).toBeGreaterThan(10);
			expect(await prisma.transaction.count()).toBe(stored);

			const event = (body?: FormData) =>
				requestEvent({
					locals: { user: { id: a.id } },
					request: new Request(
						'http://localhost/settings/api',
						body ? { method: 'POST', body } : undefined
					)
				});
			expect(await load(event() as Parameters<typeof load>[0])).toMatchObject({ readOnly: true });
			const form = new FormData();
			form.set('name', 'script');
			form.set('days', '30');
			for (const scope of ['accounts:read', 'transactions:write']) form.append('scope', scope);
			const create = actions.createAccessToken;
			expect(await create(event(form) as Parameters<typeof create>[0])).toMatchObject({
				status: 400,
				data: { field: 'scope' }
			});
		} finally {
			vi.unstubAllEnvs();
		}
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

	it('counts a file as running until it is read or dropped', async () => {
		const c = await member('Rowan');
		const { path, routeId, params } = at('/api/v1/receipts/[id]/file', c);
		const url = new URL(path, 'http://localhost');
		const ask = async () => {
			const { GET } = await import('../../../routes/api/v1/receipts/[id]/file/+server');
			return handleApi({
				event: requestEvent({
					url,
					route: { id: routeId },
					params,
					request: new Request(url, { headers: bearer(c.token) })
				}),
				resolve: async (event) => (GET as RequestHandler)(event)
			});
		};
		const three = [await ask(), await ask(), await ask()];
		expect(three.map(({ status }) => status)).toEqual([200, 200, 200]);
		expect((await ask()).status).toBe(429);
		expect(await three[0].text()).toContain('Rowan');
		await three[1].body!.cancel();
		const [again, last] = [await ask(), await ask()];
		expect([again.status, last.status]).toEqual([200, 200]);
		for (const { body } of [three[2], again, last]) await body!.cancel();
	});

	it('logs a revoked token used again as the replay it is', async () => {
		const { id, token } = await mint(a.id);
		await prisma.personalAccessToken.update({ where: { id }, data: { revokedAt: now } });
		await send({ path: '/api/v1/accounts', headers: bearer(token) });
		expect(logged()).toContain('authn_token_reuse');
		expect(logged()).toContain(id);
		expect(logged()).not.toContain(token);
	});

	/** #1951: from a line of the log to the token behind it, and to an assistant or not. */
	describe('in the log', () => {
		type Line = { event: string; attributes: Record<string, unknown> };
		const those = (name: string) =>
			(lines as Line[])
				.filter(({ event }) => event === name)
				.map(({ attributes }) => [
					attributes['budgetpilot.token.id'],
					attributes['budgetpilot.api.client'] ?? attributes['budgetpilot.api.reason']
				]);
		const tag = (token: string, headers: Record<string, string>) =>
			send({
				path: '/api/v1/tags',
				method: 'POST',
				headers: {
					...bearer(token),
					'content-type': 'application/json',
					'idempotency-key': randomUUID(),
					...headers
				},
				body: JSON.stringify({ name: `Tag ${randomUUID()}` })
			});

		it('names the token and who holds it on its use and on a change', async () => {
			for (const [headers, client] of [
				[{}, 'other'],
				[ASSISTANT, 'assistant']
			] as const) {
				lines.length = 0;
				const { id, token } = await mint(a.id);
				expect((await tag(token, headers)).status).toBe(201);
				expect(those('budgetpilot.authn.token_used')).toEqual([[id, client]]);
				expect(those('sensitive_create')).toEqual([[id, client]]);
				expect(logged()).not.toContain(token);
			}
		});

		it('names the token of a refusal', async () => {
			const { id, token } = await mint(a.id, ['accounts:read']);
			expect((await tag(token, {})).status).toBe(403);
			expect(those('authz_fail')).toEqual([[id, undefined]]);
			await prisma.personalAccessToken.update({
				where: { id },
				data: { expiresAt: new Date(now.getTime() - 1000) }
			});
			expect((await tag(token, {})).status).toBe(401);
			expect(those('budgetpilot.authn.token_refused')).toEqual([[id, undefined]]);
		});

		it('says which setting turned a request away', async () => {
			const { id, token } = await mint(a.id);
			try {
				for (const [setting, value, headers, status, known, reason] of [
					['BP_API', 'off', {}, 404, undefined, 'api_off'],
					['BP_API', 'read_only', {}, 403, id, 'api_read_only'],
					['BP_API', 'read_only', ASSISTANT, 403, id, 'api_read_only'],
					['BP_API_ASSISTANT', 'off', ASSISTANT, 403, undefined, 'assistants_off'],
					['BP_API_ASSISTANT', 'read_only', ASSISTANT, 403, id, 'assistants_read_only']
				] as const) {
					lines.length = 0;
					vi.stubEnv(setting, value);
					expect((await tag(token, headers)).status).toBe(status);
					expect(those('budgetpilot.api.refused')).toEqual([[known, reason]]);
					vi.unstubAllEnvs();
				}
			} finally {
				vi.unstubAllEnvs();
			}
		});
	});
});

/** #1804. A deletion waits, the member can keep the thing, and only then does it go. */
describe('deleting', () => {
	const DAY_MS = 86_400_000;
	const DELETES = ALL_ROUTES.filter((route) => operationOf(route, 'DELETE'));
	/** Where `member` puts the id of each kind. */
	const AT: Record<string, number> = {
		'/api/v1/transactions/[id]': 2,
		'/api/v1/categories/[id]': 1,
		'/api/v1/tags/[id]': 7,
		'/api/v1/budgets/[id]': 4,
		'/api/v1/net-worth/accounts/[id]': 5,
		'/api/v1/goals/[id]': 6,
		'/api/v1/rules/[id]': 8,
		'/api/v1/recurring/schedules/[id]': 9,
		'/api/v1/exchange-rates/[id]': 10,
		'/api/v1/receipts/[id]': 13
	};
	const idOf = (route: ApiRouteId, of: Member) => of.ids[AT[route]];
	const ask = (
		route: ApiRouteId,
		id: string,
		token: string,
		query = '',
		rest: Partial<Sent> = {}
	) =>
		send({
			path: `${route.replace('[id]', encodeURIComponent(id))}${query}`,
			routeId: route,
			params: { id },
			method: 'DELETE',
			headers: { 'content-type': 'application/json', ...bearer(token) },
			...rest
		});
	/** The rows of a member that something could delete, without the waiting deletions themselves. */
	const rows = async (userId: string) => {
		const where = { userId };
		const orderBy = { id: 'asc' } as const;
		return JSON.stringify(
			[
				await prisma.transaction.findMany({ where, orderBy }),
				await prisma.transactionTag.findMany({ where: { transaction: where } }),
				await prisma.tag.findMany({ where, orderBy }),
				await prisma.category.findMany({ where, orderBy }),
				await prisma.monthlyBudget.findMany({ where, orderBy }),
				await prisma.netWorthAccount.findMany({ where, orderBy }),
				await prisma.account.findMany({ where, orderBy }),
				await prisma.categoryRule.findMany({ where, orderBy }),
				await prisma.savingsGoal.findMany({ where, orderBy }),
				await prisma.scheduledTransaction.findMany({ where, orderBy }),
				await prisma.memberRate.findMany({ where, orderBy }),
				await prisma.receipt.findMany({ where: { transaction: where }, orderBy })
			],
			(_, value) => (typeof value === 'bigint' ? String(value) : value)
		);
	};
	const exists: Record<string, (id: string) => Promise<unknown>> = {
		'/api/v1/transactions/[id]': (id) => prisma.transaction.findUnique({ where: { id } }),
		'/api/v1/categories/[id]': (id) => prisma.category.findUnique({ where: { id } }),
		'/api/v1/tags/[id]': (id) => prisma.tag.findUnique({ where: { id } }),
		'/api/v1/budgets/[id]': (id) => prisma.monthlyBudget.findUnique({ where: { id } }),
		'/api/v1/net-worth/accounts/[id]': (id) =>
			prisma.netWorthAccount.findFirst({ where: { id, deletedAt: null } }),
		'/api/v1/goals/[id]': (id) => prisma.savingsGoal.findFirst({ where: { id, deletedAt: null } }),
		'/api/v1/rules/[id]': (id) => prisma.categoryRule.findUnique({ where: { id } }),
		'/api/v1/recurring/schedules/[id]': (id) =>
			prisma.scheduledTransaction.findUnique({ where: { id } }),
		'/api/v1/exchange-rates/[id]': (id) => prisma.memberRate.findUnique({ where: { id } }),
		'/api/v1/receipts/[id]': (id) => prisma.receipt.findUnique({ where: { id } })
	};
	const waiting = (userId: string) => prisma.apiDeletion.count({ where: { userId } });
	const deletionsCounted = async (userId: string) =>
		(await prisma.securityEvent.findMany({ where: { userId, kind: 'api_delete' } })).map(
			({ count }) => count
		);
	/** The member opens the app at `at`. */
	const visit = (userId: string, at: Date) =>
		prisma.session.create({
			data: {
				userId,
				tokenHash: crypto.randomUUID(),
				createdAt: at,
				lastSeenAt: at,
				expiresAt: new Date(at.getTime() + 60 * DAY_MS)
			}
		});
	const inDays = (days: number) => new Date(Date.now() + days * DAY_MS);
	/** A visit tomorrow, the pass that sees it, and the one of the day after the wait. */
	const afterTheWait = async (userId: string) => {
		await visit(userId, inDays(1));
		await carryOutDeletions(inDays(2));
		await carryOutDeletions(inDays(8));
	};
	const noForce = API_SCOPES.filter((scope) => scope !== 'deletions:force');

	beforeAll(() => {
		process.env.BP_API_CONCURRENT_REQUESTS = '20';
	});
	afterEach(() => {
		delete process.env.BP_API_DELETIONS_PER_DAY;
		delete process.env.BP_API_DELETE_DELAY_DAYS;
		delete process.env.BP_API;
	});
	afterAll(() => {
		delete process.env.BP_API_CONCURRENT_REQUESTS;
	});

	it('knows where each deletion finds its row', () => {
		expect(DELETES.toSorted()).toEqual(Object.keys(AT).toSorted());
	});

	describe.each(DELETES)('%s', (route) => {
		it('changes nothing until the day it gives, then deletes that one thing', async () => {
			const [e, other] = [await member('Hazel'), await member('Holly')];
			const [before, others] = [await rows(e.id), await rows(other.id)];
			const id = idOf(route, e);
			const { token } = await mint(e.id, noForce);

			const answer = await ask(route, id, token);
			expect(answer.status, answer.text).toBe(202);
			expect(answer.body.data).toMatchObject({
				id,
				deleted: false,
				deletesOn: inDays(7).toISOString().slice(0, 10)
			});
			expect(await rows(e.id)).toBe(before);

			// Sent again, by this token or another: the same answer, and one deletion.
			const again = await ask(route, id, (await mint(e.id, noForce)).token);
			expect([again.status, again.body]).toEqual([202, answer.body]);
			expect(await waiting(e.id)).toBe(1);
			expect(await deletionsCounted(e.id)).toEqual([1]);

			await visit(e.id, inDays(1));
			await carryOutDeletions(inDays(2));
			await carryOutDeletions(inDays(6.99));
			expect(await rows(e.id)).toBe(before);

			await carryOutDeletions(inDays(8));
			expect(await exists[route](id)).toBeNull();
			expect(await waiting(e.id)).toBe(0);
			expect(await rows(other.id)).toBe(others);
			expect(logged()).toContain('sensitive_delete');
			expect(logged()).not.toContain('Hazel');
			expect((await ask(route, id, token)).status).toBe(404);
		});

		it('answers another member as if nothing had this id, and keeps nothing of it', async () => {
			const [e, other] = [await member('Laurel'), await member('Lime')];
			const { token } = await mint(e.id);
			const before = await rows(other.id);
			for (const query of ['', '?force=true']) {
				const foreign = await ask(route, idOf(route, other), token, query);
				const unknown = await ask(route, 'cnothinghasthisidatall000', token, query);
				expect(foreign.status).toBe(404);
				expect(foreign.text).toBe(unknown.text);
			}
			await afterTheWait(e.id);
			expect(await rows(other.id)).toBe(before);
			expect([await waiting(e.id), await waiting(other.id)]).toEqual([0, 0]);
			expect(await deletionsCounted(e.id)).toEqual([]);
		});

		it('skips the wait only for a token made to, that says so', async () => {
			const e = await member('Maple');
			const id = idOf(route, e);
			const before = await rows(e.id);
			const own = operationOf(route, 'DELETE')!.scope!;
			const refused = await ask(route, id, (await mint(e.id, [own])).token, '?force=true');
			expect(refused.status).toBe(403);
			expect(refused.headers.get('www-authenticate')).toContain('deletions:force');
			// On its own the right to skip deletes nothing.
			const alone = await mint(e.id, ['deletions:force']);
			expect((await ask(route, id, alone.token, '?force=true')).status).toBe(403);
			expect(await rows(e.id)).toBe(before);
			expect(await waiting(e.id)).toBe(0);

			const { token } = await mint(e.id, [own, 'deletions:force']);
			expect((await ask(route, id, token)).status).toBe(202);
			expect(await rows(e.id)).toBe(before);
			const forced = await ask(route, id, token, '?force=true');
			expect(forced.status, forced.text).toBe(200);
			expect(forced.body.data).toMatchObject({ id, deleted: true, deletesOn: today });
			expect(await exists[route](id)).toBeNull();
			expect(await waiting(e.id)).toBe(0);
		});
	});

	it('writes nothing for a category nobody has, not even the one its rows would move to', async () => {
		const e = await member('Mulberry');
		await prisma.category.updateMany({
			where: { userId: e.id, name: UNCLASSIFIED_CATEGORY },
			data: { name: 'Mulberry rest', nameKey: 'mulberry rest' }
		});
		const before = await rows(e.id);
		const unknown = 'cnothinghasthisidatall000';
		expect((await ask('/api/v1/categories/[id]', unknown, e.token, '?force=true')).status).toBe(
			404
		);
		expect(await rows(e.id)).toBe(before);

		// Nor for one it refuses: a part of a split transaction is filed there.
		await prisma.transactionSplit.create({
			data: {
				transactionId: e.ids[2],
				categoryId: idOf('/api/v1/categories/[id]', e),
				amountCents: 100n,
				position: 0
			}
		});
		const split = await rows(e.id);
		const refused = await ask(
			'/api/v1/categories/[id]',
			idOf('/api/v1/categories/[id]', e),
			e.token,
			'?force=true'
		);
		expect(refused.status, refused.text).toBe(409);
		expect(await rows(e.id)).toBe(split);
	});

	it('refuses a value of `force` it does not know', async () => {
		const e = await member('Myrtle');
		for (const query of ['?force=1', '?force=', '?force=true&force=true', '?now=true']) {
			expect((await ask('/api/v1/budgets/[id]', e.ids[4], e.token, query)).status, query).toBe(400);
		}
		expect(await waiting(e.id)).toBe(0);
	});

	it('names what goes along', async () => {
		const e = await member('Nutmeg');
		const affected = async (route: ApiRouteId) =>
			(await ask(route, idOf(route, e), e.token)).body.data.affected;
		expect(await affected('/api/v1/transactions/[id]')).toEqual({ splits: 0, receipts: 1 });
		expect(await affected('/api/v1/categories/[id]')).toEqual({
			transactions: 1,
			rules: 1,
			budgets: 1
		});
		expect(await affected('/api/v1/tags/[id]')).toEqual({ transactions: 0, rules: 1 });
		expect(await affected('/api/v1/net-worth/accounts/[id]')).toEqual({ accounts: 0, goals: 0 });
		expect(await affected('/api/v1/goals/[id]')).toEqual({});
	});

	it('does not delete what nobody came to see', async () => {
		const e = await member('Oak');
		const before = await rows(e.id);
		await visit(e.id, inDays(-1));
		await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		for (const day of [58, 60]) await carryOutDeletions(inDays(day));
		expect(await rows(e.id)).toBe(before);
		// Back after the day has come: a whole day is left to keep it.
		await visit(e.id, inDays(60));
		await carryOutDeletions(inDays(60));
		await carryOutDeletions(inDays(60.99));
		expect(await rows(e.id)).toBe(before);
		await carryOutDeletions(inDays(61));
		expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(0);
	});

	it.each([
		['choose a password', { forcePasswordChange: true }, { forcePasswordChange: false }],
		['turn on two-factor', { role: 'ADMIN' as const }, { totpEnabled: true }]
	])('does not count the visit of a member held until they %s', async (_, held, free) => {
		process.env.BP_REQUIRE_TWO_FACTOR = 'admins';
		try {
			const e = await member('Osier');
			await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
			await prisma.user.update({ where: { id: e.id }, data: held });
			await visit(e.id, inDays(8));
			for (const day of [8, 20]) await carryOutDeletions(inDays(day));
			expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(1);
			await prisma.user.update({ where: { id: e.id }, data: free });
			for (const day of [21, 22]) await carryOutDeletions(inDays(day));
			expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(0);
		} finally {
			delete process.env.BP_REQUIRE_TWO_FACTOR;
		}
	});

	it('shows the name a thing had when it was asked, and which transaction it is', async () => {
		const e = await member('Osage');
		await ask('/api/v1/tags/[id]', e.ids[7], e.token);
		await ask('/api/v1/transactions/[id]', e.ids[2], e.token);
		await ask('/api/v1/receipts/[id]', e.ids[13], e.token);
		await prisma.tag.update({ where: { id: e.ids[7] }, data: { name: 'nothing much' } });
		// As an import stores an expense: its amount without a sign.
		await prisma.transaction.update({
			where: { id: e.ids[2] },
			data: { amountCents: 12_34n, type: 'expense' }
		});
		const { deletions } = await listWaitingDeletions(e.id);
		const of = (kind: string) => deletions.find((deletion) => deletion.kind === kind)!;
		expect(of('tags')).toMatchObject({ label: 'Osage holiday' });
		expect(of('tags')).not.toHaveProperty('transaction');
		const row = await prisma.transaction.findUniqueOrThrow({ where: { id: e.ids[2] } });
		expect(of('transactions').transaction).toEqual({
			date: row.date,
			amountCents: -12_34,
			currency: row.currency,
			exponent: row.exponent
		});
		expect(of('receipts').transaction?.date).toEqual(row.date);
	});

	it('leaves a goal at the last amount of the account it followed, which no page has read', async () => {
		const e = await member('Oleander');
		await prisma.savingsGoal.update({
			where: { id: e.ids[6] },
			data: { netWorthAccountId: e.ids[5], currentAmountCents: 1_00n }
		});
		await prisma.netWorthAccount.update({
			where: { id: e.ids[5] },
			data: { balanceCents: 777_00n }
		});
		const answer = await ask('/api/v1/net-worth/accounts/[id]', e.ids[5], e.token, '?force=true');
		expect(answer.body.data.affected).toEqual({ accounts: 0, goals: 1 });
		const { currentAmountCents } = await prisma.savingsGoal.findUniqueOrThrow({
			where: { id: e.ids[6] }
		});
		expect(Number(currentAmountCents)).toBe(777_00);
	});

	it('names each request and each « Keep » in the log, once', async () => {
		const e = await member('Osmanthus');
		const { id: tokenId, token } = await mint(e.id);
		lines.length = 0;
		await ask('/api/v1/budgets/[id]', e.ids[4], token);
		await ask('/api/v1/budgets/[id]', e.ids[4], token);
		expect(logged().split('ask_deletion').length - 1).toBe(1);
		expect(logged()).toContain(tokenId);
		await keepDeletions(e.id, { tokenId });
		await keepDeletions(e.id, { tokenId });
		expect(logged().split('keep_deletion').length - 1).toBe(1);
		expect(logged()).not.toContain('Osmanthus');
	});

	it('keeps what the member keeps, one or all of a token, and nothing of another member', async () => {
		const [e, other] = [await member('Olive'), await member('Palm')];
		const before = await rows(e.id);
		await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		await ask('/api/v1/goals/[id]', e.ids[6], e.token);
		await ask('/api/v1/tags/[id]', e.ids[7], e.token);
		const { deletions } = await listWaitingDeletions(e.id);
		expect(deletions.map(({ label }) => label).toSorted()).toEqual([
			'Olive food',
			'Olive holiday',
			'Olive trip'
		]);
		const [{ tokenId, tokenName, count }] = await waitingByToken(e.id);
		expect([tokenName, count]).toEqual(['script', 3]);
		expect((await listWaitingDeletions(other.id)).deletions).toEqual([]);
		expect((await listWaitingDeletions(other.id, { tokenId })).deletions).toEqual([]);
		expect(await waitingByToken(other.id)).toEqual([]);

		expect(await keepDeletions(other.id, { id: deletions[0].id })).toBe(0);
		expect(await keepDeletions(other.id, { tokenId })).toBe(0);
		expect(await waiting(e.id)).toBe(3);
		expect(await keepDeletions(e.id, { id: deletions[0].id })).toBe(1);
		expect(await keepDeletions(e.id, { id: deletions[0].id })).toBe(0);
		expect(await keepDeletions(e.id, { tokenId })).toBe(2);
		await afterTheWait(e.id);
		expect(await rows(e.id)).toBe(before);
	});

	it('leaves out, and forgets, what the member has deleted meanwhile', async () => {
		const e = await member('Peach');
		await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		await ask('/api/v1/goals/[id]', e.ids[6], e.token);
		await prisma.monthlyBudget.delete({ where: { id: e.ids[4] } });
		expect(await listWaitingDeletions(e.id)).toEqual({
			paging: expect.objectContaining({ total: 1 }),
			deletions: [expect.objectContaining({ kind: 'goals', label: 'Peach trip' })]
		});
		expect(await waiting(e.id)).toBe(1);
	});

	/** So many waiting deletions of tags, in the order they go, with their tags or without. */
	const fill = async (of: Member, tokenId: string, names: string[], { real = true } = {}) => {
		const at = (n: number) => new Date(now.getTime() + n * 1000);
		const id = (n: number) => `${tokenId}${n}`;
		if (real) {
			await prisma.tag.createMany({
				data: names.map((name, n) => ({
					id: id(n),
					userId: of.id,
					name,
					nameKey: `${tokenId}${n}`,
					colorToken: 'azure'
				}))
			});
		}
		await prisma.apiDeletion.createMany({
			data: names.map((label, n) => ({
				userId: of.id,
				tokenId,
				kind: 'tags',
				targetId: id(n),
				label,
				requestedAt: now,
				dueAt: at(n)
			}))
		});
	};
	const numbered = (name: string, count: number) =>
		Array.from({ length: count }, (_, n) => `${name} ${n}`);

	it('shows a long list a page at a time, the first to go first', async () => {
		const e = await member('Peony');
		const { id: tokenId } = await mint(e.id);
		await fill(e, tokenId, numbered('Peony', ROWS_PER_PAGE + 3));
		const first = await listWaitingDeletions(e.id);
		expect(first.deletions).toHaveLength(ROWS_PER_PAGE);
		expect(first.deletions[0].label).toBe('Peony 0');
		expect(first.paging).toMatchObject({ total: ROWS_PER_PAGE + 3, totalPages: 2, hasNext: true });
		const second = await listWaitingDeletions(e.id, {}, '2');
		expect(second.deletions.map(({ label }) => label)).toEqual(
			[0, 1, 2].map((n) => `Peony ${ROWS_PER_PAGE + n}`)
		);
	});

	it('finds by name, by kind and by token, and keeps only what was found', async () => {
		const [e, other] = [await member('Pansy'), await member('Petunia')];
		const { id: tokenId } = await mint(e.id);
		await fill(e, tokenId, ['Été à la mer', 'Hiver', 'Un ete ailleurs', '100%', '100 euros']);
		await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		await fill(other, (await mint(other.id)).id, ['Été voisin']);
		const found = async (filter: Parameters<typeof listWaitingDeletions>[1]) =>
			(await listWaitingDeletions(e.id, filter)).deletions.map(({ label }) => label);
		expect(await found({ search: ' ÉTÉ ' })).toEqual(['Été à la mer', 'Un ete ailleurs']);
		expect(await found({ search: '%' })).toEqual(['100%']);
		expect(await found({ search: 'nothing' })).toEqual([]);
		expect(await found({ kind: 'budgets' })).toEqual(['Pansy food']);
		expect(await found({ kind: 'budgets', tokenId })).toEqual([]);
		expect(await found({ tokenId })).toHaveLength(5);
		expect(await waitingKinds(e.id)).toEqual(['tags', 'budgets']);

		expect(await keepDeletions(e.id, { search: 'été' })).toBe(2);
		expect(await keepDeletions(e.id, { search: 'été' })).toBe(0);
		expect(await found({ tokenId })).toEqual(['Hiver', '100%', '100 euros']);
		expect(await keepDeletions(e.id, { tokenId })).toBe(3);
		expect(await found({})).toEqual(['Pansy food']);
		expect(await waiting(other.id)).toBe(1);
	});

	it('lets so many wait and no more, which costs nothing of the day, and keeps them all at once', async () => {
		const e = await member('Phlox');
		const { id: tokenId } = await mint(e.id);
		await fill(e, tokenId, numbered('Phlox', MAX_WAITING - 1), { real: false });
		expect((await ask('/api/v1/budgets/[id]', e.ids[4], e.token)).status).toBe(202);
		const full = await ask('/api/v1/goals/[id]', e.ids[6], e.token);
		expect([full.status, full.body.detail]).toEqual([409, expect.stringContaining('10000')]);
		expect(await deletionsCounted(e.id)).toEqual([1]);
		// Already noted, and at once, both need no more room.
		expect((await ask('/api/v1/budgets/[id]', e.ids[4], e.token)).status).toBe(202);
		expect((await ask('/api/v1/tags/[id]', e.ids[7], e.token, '?force=true')).status).toBe(200);
		expect(await keepDeletions(e.id, { search: 'phlox' })).toBe(MAX_WAITING);
		expect((await ask('/api/v1/goals/[id]', e.ids[6], e.token)).status).toBe(202);
	});

	it('goes through more than one batch, past what it cannot do', async () => {
		const e = await member('Privet');
		const { id: tokenId } = await mint(e.id);
		await fill(e, tokenId, numbered('Privet', 1100), { real: false });
		const seen = { userId: e.id };
		await prisma.apiDeletion.updateMany({ where: seen, data: { dueAt: now, seenAt: now } });
		// What a later version asked for: it stays, and hides nothing behind it.
		const first = await prisma.apiDeletion.findMany({
			where: seen,
			orderBy: { id: 'asc' },
			take: 600,
			select: { id: true }
		});
		for (const half of [first.slice(0, 300), first.slice(300)]) {
			await prisma.apiDeletion.updateMany({
				where: { id: { in: half.map(({ id }) => id) } },
				data: { kind: 'later' }
			});
		}
		await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		await afterTheWait(e.id);
		expect(await waiting(e.id)).toBe(600);
		expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(0);
	});

	it.each([
		['revoked by the member', (e: Member, id: string) => revokeAccessToken(e.id, id, null)],
		[
			'ended with every other access',
			(e: Member) => prisma.$transaction((tx) => revokeAllAccessTokens(tx, e.id))
		]
	])('drops what a token asked for once it is %s', async (_, end) => {
		const e = await member('Pear');
		const before = await rows(e.id);
		const { id, token } = await mint(e.id);
		await ask('/api/v1/budgets/[id]', e.ids[4], token);
		await end(e, id);
		expect(await waitingByToken(e.id)).toEqual([]);
		await afterTheWait(e.id);
		expect(await rows(e.id)).toBe(before);
		expect(await waiting(e.id)).toBe(0);
	});

	it('drops what a token asked for when a version that knows no deletions revoked it', async () => {
		const e = await member('Persimmon');
		const before = await rows(e.id);
		const { id, token } = await mint(e.id);
		await ask('/api/v1/budgets/[id]', e.ids[4], token);
		await prisma.personalAccessToken.update({ where: { id }, data: { revokedAt: now } });
		await afterTheWait(e.id);
		expect(await rows(e.id)).toBe(before);
		expect(await waiting(e.id)).toBe(0);
	});

	it('lets another token ask for what a revoked one had asked for', async () => {
		const e = await member('Pecan');
		const { id, token } = await mint(e.id);
		await ask('/api/v1/budgets/[id]', e.ids[4], token);
		await revokeAccessToken(e.id, id, null);
		expect((await ask('/api/v1/budgets/[id]', e.ids[4], e.token)).status).toBe(202);
		expect((await listWaitingDeletions(e.id)).deletions).toHaveLength(1);
		await afterTheWait(e.id);
		expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(0);
	});

	it('still carries out what a token that has since expired asked for', async () => {
		const e = await member('Pine');
		const { id, token } = await mint(e.id);
		await ask('/api/v1/budgets/[id]', e.ids[4], token);
		await prisma.personalAccessToken.update({ where: { id }, data: { expiresAt: now } });
		await afterTheWait(e.id);
		expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(0);
	});

	it.each(['off', 'read_only'])('drops every deletion once the API is %s', async (value) => {
		const e = await member(`Plum ${value}`);
		const before = await rows(e.id);
		await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		process.env.BP_API = value;
		expect(await waitingByToken(e.id)).toEqual([]);
		expect((await listWaitingDeletions(e.id)).deletions).toEqual([]);
		await afterTheWait(e.id);
		expect(await rows(e.id)).toBe(before);
		expect(await waiting(e.id)).toBe(0);
	});

	it('knows no receipt that waits for its transaction, as in the list (#1759)', async () => {
		const e = await member('Pomelo');
		const kept = await keepReceipt(e.id, { name: 'waiting.pdf', bytes: pdf() });
		if (!kept.ok) throw new Error(kept.reason);
		for (const query of ['', '?force=true']) {
			expect((await ask('/api/v1/receipts/[id]', kept.id, e.token, query)).status).toBe(404);
		}
		expect(await prisma.receipt.count({ where: { userId: e.id, transactionId: null } })).toBe(1);
	});

	const coverByStatement = async (e: Member) => {
		await prisma.account.update({
			where: { id: e.accountId },
			data: {
				openingDate: new Date('2020-01-01T00:00:00.000Z'),
				statementDate: new Date(`${today}T00:00:00.000Z`)
			}
		});
		// An adjustment, the one row a person adds to an account that has statements.
		await prisma.transaction.update({
			where: { id: e.ids[2] },
			data: { source: 'adjustment' }
		});
	};

	it.each([
		['forced', '?force=true'],
		['after its days', '']
	])('deletes what a bank or a file brought, %s, and remembers it (#1870)', async (_, query) => {
		const e = await member('Rowan');
		const dedupeKey = `v3|${today}|Rowan market|-1250|expense|${e.accountId}|EUR|2|0`;
		await prisma.transaction.update({
			where: { id: e.ids[2] },
			data: { source: 'csv', dedupeKey }
		});
		await ask('/api/v1/transactions/[id]', e.ids[2], e.token, query);
		if (!query) await afterTheWait(e.id);
		expect(await exists['/api/v1/transactions/[id]'](e.ids[2])).toBeNull();
		expect(await prisma.deletedTransaction.findMany({ where: { userId: e.id } })).toMatchObject([
			{ accountId: e.accountId, keyHash: accountlessKeyHash(dedupeKey) }
		]);
	});

	describe('what it refuses, forced or not', () => {
		const refused = async (e: Member, route: ApiRouteId, id: string, because: RegExp) => {
			const before = await rows(e.id);
			for (const query of ['', '?force=true']) {
				const answer = await ask(route, id, e.token, query);
				expect(answer.status, answer.text).toBe(409);
				expect(answer.body.detail).toMatch(because);
			}
			expect(await rows(e.id)).toBe(before);
			expect(await waiting(e.id)).toBe(0);
		};

		it('a transaction that a checked statement covers', async () => {
			const e = await member('Sage');
			await coverByStatement(e);
			await refused(e, '/api/v1/transactions/[id]', e.ids[2], /statement/);
		});

		it('a category that a split uses', async () => {
			const e = await member('Spruce');
			await prisma.transactionSplit.create({
				data: { transactionId: e.ids[3], categoryId: e.ids[1], amountCents: 100n, position: 9 }
			});
			await refused(e, '/api/v1/categories/[id]', e.ids[1], /split/);
		});

		it('the category of what has none, which no request can name', async () => {
			const e = await member('Teak');
			const { id } = await prisma.category.findFirstOrThrow({
				where: { userId: e.id, name: UNCLASSIFIED_CATEGORY }
			});
			expect((await ask('/api/v1/categories/[id]', id, e.token)).status).toBe(404);
			expect((await ask('/api/v1/categories/[id]', id, e.token, '?force=true')).status).toBe(404);
		});
	});

	it('gives up on what has become refused, or is gone, and carries out the rest', async () => {
		const e = await member('Walnut');
		await ask('/api/v1/transactions/[id]', e.ids[2], e.token);
		await ask('/api/v1/tags/[id]', e.ids[7], e.token);
		await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		await coverByStatement(e);
		await prisma.tag.delete({ where: { id: e.ids[7] } });
		await afterTheWait(e.id);
		expect(await exists['/api/v1/transactions/[id]'](e.ids[2])).not.toBeNull();
		expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(0);
		expect(await waiting(e.id)).toBe(0);
	});

	it('allows so many a day, forced ones included, whatever the number of tokens', async () => {
		process.env.BP_API_DELETIONS_PER_DAY = '2';
		const e = await member('Willow');
		const { token } = await mint(e.id);
		expect((await ask('/api/v1/budgets/[id]', e.ids[4], e.token)).status).toBe(202);
		expect((await ask('/api/v1/goals/[id]', e.ids[6], token, '?force=true')).status).toBe(200);
		const before = await rows(e.id);
		for (const query of ['', '?force=true']) {
			const answer = await ask('/api/v1/tags/[id]', e.ids[7], token, query);
			expect(answer.status).toBe(429);
			expect(Number(answer.headers.get('retry-after'))).toBeGreaterThan(86_000);
		}
		expect(await rows(e.id)).toBe(before);
		expect(await deletionsCounted(e.id)).toEqual([2]);
		// One already waiting is known, so asking again costs nothing.
		expect((await ask('/api/v1/budgets/[id]', e.ids[4], token)).status).toBe(202);
	});

	it('takes the last place of the day once when several ask at the same moment', async () => {
		process.env.BP_API_DELETIONS_PER_DAY = '1';
		const e = await member('Yew');
		const answers = await Promise.all([
			ask('/api/v1/budgets/[id]', e.ids[4], e.token),
			ask('/api/v1/goals/[id]', e.ids[6], e.token),
			ask('/api/v1/tags/[id]', e.ids[7], e.token)
		]);
		expect(answers.map(({ status }) => status).toSorted()).toEqual([202, 429, 429]);
		expect(await waiting(e.id)).toBe(1);
	});

	it('stores one deletion for the same request sent six times at once', async () => {
		const e = await member('Zelkova');
		const answers = await Promise.all(
			Array.from({ length: 6 }, () => ask('/api/v1/budgets/[id]', e.ids[4], e.token))
		);
		expect(new Set(answers.map(({ status, text }) => `${status} ${text}`)).size).toBe(1);
		expect(await waiting(e.id)).toBe(1);
		expect(await deletionsCounted(e.id)).toEqual([1]);
	});

	it('is carried out once by two passes at the same moment', async () => {
		const e = await member('Acacia');
		await ask('/api/v1/transactions/[id]', e.ids[2], e.token);
		await visit(e.id, inDays(1));
		await carryOutDeletions(inDays(2));
		lines.length = 0;
		await Promise.all([carryOutDeletions(inDays(8)), carryOutDeletions(inDays(8))]);
		expect(await waiting(e.id)).toBe(0);
		expect(logged().split('delete_transaction').length - 1).toBe(1);
		expect(await prisma.receiptFileRemoval.count({ where: { userId: e.id } })).toBe(0);
	});

	it('keeps what the member keeps while a pass is about to delete it', async () => {
		const e = await member('Alder');
		const before = await rows(e.id);
		await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		await visit(e.id, inDays(1));
		await carryOutDeletions(inDays(2));
		const read = prisma.apiDeletion.findMany.bind(prisma.apiDeletion);
		const spy = vi.spyOn(prisma.apiDeletion, 'findMany').mockImplementation((async (
			args: Parameters<typeof read>[0]
		) => {
			const due = await read(args);
			if (!args?.where?.dueAt || due.length === 0) return due;
			expect(due.map(({ userId }) => userId)).toContain(e.id);
			await prisma.apiDeletion.deleteMany({ where: { userId: e.id } });
			return due;
		}) as never);
		await carryOutDeletions(inDays(8));
		spy.mockRestore();
		expect(await rows(e.id)).toBe(before);
	});

	it('writes nothing for a token revoked between the gate and the handler', async () => {
		const e = await member('Almond');
		const before = await rows(e.id);
		const { id, token } = await mint(e.id);
		for (const query of ['', '?force=true']) {
			await prisma.personalAccessToken.update({ where: { id }, data: { revokedAt: null } });
			const answer = await ask('/api/v1/budgets/[id]', e.ids[4], token, query, {
				meanwhile: () => revokeAccessToken(e.id, id, null)
			});
			expect(answer.status).toBe(401);
		}
		expect(await rows(e.id)).toBe(before);
		expect(await waiting(e.id)).toBe(0);
	});

	it('is told by an alert that no setting turns off, one for each token', async () => {
		const e = await member('Apple');
		await prisma.alertSettings.update({
			where: { userId: e.id },
			data: {
				consentExpiry: false,
				weeklyDigest: false,
				budgetLimit: false,
				largeChargeCents: null
			}
		});
		await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		await ask('/api/v1/goals/[id]', e.ids[6], e.token);
		const { alerts } = await readInbox(e.id);
		expect(alerts.map(({ alert }) => alert)).toEqual([
			expect.objectContaining({ kind: 'deletions', token: 'script', count: 2 })
		]);
		await keepDeletions(e.id, { tokenId: (await waitingByToken(e.id))[0].tokenId });
		expect((await readInbox(e.id)).alerts).toEqual([]);
	});

	it('waits as long as the server says', async () => {
		process.env.BP_API_DELETE_DELAY_DAYS = '30';
		const e = await member('Aspen');
		const { body } = await ask('/api/v1/budgets/[id]', e.ids[4], e.token);
		expect(body.data.deletesOn).toBe(inDays(30).toISOString().slice(0, 10));
		await visit(e.id, inDays(1));
		for (const day of [2, 29]) await carryOutDeletions(inDays(day));
		expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(1);
		await carryOutDeletions(inDays(31));
		expect(await prisma.monthlyBudget.count({ where: { userId: e.id } })).toBe(0);
	});
});
