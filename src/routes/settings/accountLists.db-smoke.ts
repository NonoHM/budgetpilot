import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { requestEvent } from '$lib/testing/requestEvent';
import { rowsRead } from '$lib/testing/rowsRead';

if (!process.env.DATABASE_URL) {
	throw new Error(
		'This suite writes to a real database. Set DATABASE_URL (and DATABASE_PROVIDER for a server ' +
			'engine) to a throwaway database explicitly.'
	);
}

/**
 * #1911: the two lists of « Account and security ». 42 sessions were drawn whole, and nothing showed
 * the security activity past its twentieth row. Three of each there, all of them on their own page,
 * counted in rows on a real engine through each route's `load`.
 */

env.TOTP_ENCRYPTION_KEY = 'c1'.repeat(32);
env.RATE_LIMIT_HASH_SECRET = 'b8'.repeat(32);
(globalThis as Record<string, unknown>).__APP_VERSION__ = 'db-smoke';

const SESSIONS = 60;
const SIGN_INS = 70;
const FAILURES = 20;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const now = Date.now();
const stamp = `${now}`;

type Paging = { page: number; total: number; totalPages: number };
type Session = { id: string; isCurrent: boolean; lastSeenAt: Date };
type Event = { id: string; kind: string; occurredAt: Date };
type Tab = {
	sessions: Session[];
	sessionCount: number;
	securityActivity: Event[];
	securityActivityCount: number;
};

const PAGES = {
	'': () => import('./+page.server'),
	'/sessions': () => import('./sessions/+page.server'),
	'/security-activity': () => import('./security-activity/+page.server')
};

const actionsOf = (route: object) => (route as { actions: Record<string, unknown> }).actions;

let alice: { id: string; sessionId: string };
let bob: { id: string; sessionId: string };

async function open<T>(route: keyof typeof PAGES, user: typeof alice, search = '') {
	const { load } = await PAGES[route]();
	return (await (load as (event: unknown) => Promise<unknown>)(
		requestEvent({
			cookies: { get: () => undefined },
			locals: { user: { ...user, email: 'x@budgetpilot.invalid', role: 'USER' } },
			url: new URL(`http://localhost/settings${route}${search}`)
		})
	)) as T & { paging: Paging };
}

async function member(name: string, sessions: number, share: number) {
	const { id: userId } = await prisma.user.create({
		data: { email: `account-lists-${name}-${stamp}@example.test`, passwordHash: 'x', role: 'USER' }
	});
	const session = (i: number, over: object = {}) => ({
		userId,
		tokenHash: `${name}-${stamp}-${i}`,
		createdAt: new Date(now - DAY),
		lastSeenAt: new Date(now - i * MINUTE),
		expiresAt: new Date(now + DAY),
		browser: i % 2 ? 'firefox' : 'safari',
		os: i % 2 ? 'linux' : 'ios',
		...over
	});
	await prisma.session.createMany({
		data: [
			...Array.from({ length: sessions }, (_, i) => session(i)),
			session(1_000, { revokedAt: new Date(now) }),
			session(1_001, { expiresAt: new Date(now - MINUTE) })
		]
	});
	const event = (kind: string, minutes: number) => ({
		userId,
		kind,
		occurredAt: new Date(now - minutes * MINUTE)
	});
	await prisma.securityEvent.createMany({
		data: [
			...Array.from({ length: SIGN_INS * share }, (_, i) => event('sign_in', i * 2)),
			...Array.from({ length: FAILURES * share }, (_, i) =>
				event(i % 2 ? 'second_factor_failed' : 'sign_in_failed', i * 2 + 1)
			),
			event('password_changed', 5_000),
			// A later version's, read after a downgrade: never shown, so never counted.
			event('kind_of_tomorrow', 3),
			// Past the 180 days the row is kept.
			event('sign_in', 181 * 24 * 60)
		]
	});
	// The least recently used of all: only « this one » puts it first.
	const current = await prisma.session.findFirstOrThrow({
		where: { tokenHash: `${name}-${stamp}-${sessions - 1}` }
	});
	return { id: userId, sessionId: current.id };
}

beforeAll(async () => {
	alice = await member('alice', SESSIONS, 1);
	bob = await member('bob', 2, 0.1);
});
afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: [alice.id, bob.id] } } });
});

const ordered = (sessions: Session[]) => sessions.map(({ lastSeenAt }) => lastSeenAt.getTime());

describe('« Account and security »', () => {
	it('shows this session, the two used last, and how many there are', async () => {
		const { answer, rows } = await rowsRead([prisma.session], () =>
			open<Tab>('', alice, '?view=account')
		);
		expect(answer.sessions.map(({ isCurrent }) => isCurrent)).toEqual([true, false, false]);
		expect(ordered(answer.sessions.slice(1))).toEqual([now, now - MINUTE]);
		expect(answer.sessionCount).toBe(SESSIONS);
		// And « Last session », one row whatever the number of sessions.
		expect(rows).toBe(4);
	});

	it('shows the last three events, and how many are kept', async () => {
		const { answer, rows } = await rowsRead([prisma.securityEvent], () =>
			open<Tab>('', alice, '?view=account')
		);
		expect(answer.securityActivity.map(({ kind }) => kind)).toEqual([
			'sign_in',
			'sign_in_failed',
			'sign_in'
		]);
		expect(answer.securityActivityCount).toBe(SIGN_INS + FAILURES + 1);
		expect(rows).toBe(3);
	});
});

describe('/settings/sessions', () => {
	type Listed = { sessions: Session[] };

	it('has every live session once over its pages, this one first, then the last used', async () => {
		const one = await rowsRead([prisma.session], () => open<Listed>('/sessions', alice));
		const two = await open<Listed>('/sessions', alice, '?page=2');
		expect([one.answer.sessions.length, one.rows]).toEqual([50, 50]);
		const all = [...one.answer.sessions, ...two.sessions];
		expect(all[0].id).toBe(alice.sessionId);
		expect(new Set(all.map(({ id }) => id)).size).toBe(SESSIONS);
		expect(all.filter(({ isCurrent }) => isCurrent)).toHaveLength(1);
		const others = ordered(all.slice(1));
		expect(others).toEqual([...others].sort((a, b) => b - a));
		expect(
			await prisma.session.count({
				where: { userId: alice.id, id: { in: all.map(({ id }) => id) } }
			})
		).toBe(SESSIONS);
	});

	it('finds a device by the name on screen, in the same order', async () => {
		// The current one is the sixtieth, a Firefox like every odd one.
		const found = await open<Listed>('/sessions', alice, '?q=FIREFOX');
		expect(found.paging.total).toBe(SESSIONS / 2);
		expect(found.sessions[0].id).toBe(alice.sessionId);
		expect(ordered(found.sessions.slice(1, 3))).toEqual([now - MINUTE, now - 3 * MINUTE]);
		const others = await open<Listed>('/sessions', alice, '?q=safari');
		expect(others.sessions.some(({ isCurrent }) => isCurrent)).toBe(false);
	});

	it('puts this one first and shows each once when a search fills more than a page', async () => {
		const one = await open<Listed>('/sessions', alice, '?q=i');
		const two = await open<Listed>('/sessions', alice, '?q=i&page=2');
		expect(one.sessions[0].isCurrent).toBe(true);
		const ids = [...one.sessions, ...two.sessions].map(({ id }) => id);
		expect([ids.length, new Set(ids).size]).toEqual([SESSIONS, SESSIONS]);
	});
});

describe('ending a session', () => {
	// `page.server.spec.ts` proves what they ask for and `idor-two-account` whose rows they end.
	it('is the same pair of actions on both screens', async () => {
		const [tab, all] = await Promise.all([
			PAGES['']().then(actionsOf),
			PAGES['/sessions']().then(actionsOf)
		]);
		expect(Object.keys(all).sort()).toEqual(['revokeOtherSessions', 'revokeSession']);
		expect(tab).toMatchObject(all);
	});
});

describe('/settings/security-activity', () => {
	type Listed = { events: Event[]; retentionDays: number };

	it('has the whole retention period, the newest first, and nothing of another member', async () => {
		const one = await rowsRead([prisma.securityEvent], () =>
			open<Listed>('/security-activity', alice)
		);
		const two = await open<Listed>('/security-activity', alice, '?page=2');
		expect([one.answer.events.length, one.rows]).toEqual([50, 50]);
		const all = [...one.answer.events, ...two.events];
		expect(all).toHaveLength(SIGN_INS + FAILURES + 1);
		expect(one.answer.paging.total).toBe(all.length);
		expect(one.answer.retentionDays).toBe(180);
		const times = all.map(({ occurredAt }) => occurredAt.getTime());
		expect(times).toEqual([...times].sort((a, b) => b - a));
		expect(
			await prisma.securityEvent.count({
				where: { userId: alice.id, id: { in: all.map(({ id }) => id) } }
			})
		).toBe(all.length);
	});

	it('keeps the kinds asked for, and everything when the address asks for none it knows', async () => {
		const kinds = async (search: string) => {
			const { events, paging } = await open<Listed>('/security-activity', alice, search);
			return { kinds: [...new Set(events.map(({ kind }) => kind))].sort(), total: paging.total };
		};
		expect(await kinds('?kind=failed')).toEqual({
			kinds: ['second_factor_failed', 'sign_in_failed'],
			total: FAILURES
		});
		expect(await kinds('?kind=sign_in')).toEqual({ kinds: ['sign_in'], total: SIGN_INS });
		expect(await kinds('?kind=other')).toEqual({ kinds: ['password_changed'], total: 1 });
		expect((await kinds('?kind=toString')).total).toBe(SIGN_INS + FAILURES + 1);
	});
});
