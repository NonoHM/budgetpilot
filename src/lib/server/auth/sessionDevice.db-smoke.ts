import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Cookies } from '@sveltejs/kit';
import { prisma } from '$lib/server/db';
import { deviceFromUserAgent } from '$lib/domain/sessionDevice';
import {
	SESSION_COOKIE,
	commitWithRotatedToken,
	createSession,
	hashSessionToken,
	listLiveSessions,
	revokeSession
} from '$lib/server/auth';

/**
 * #1640, `ASVS v5.0.0-7.5.2`: the sessions a member can view and end, each with the browser and
 * system it signed in from, on a real engine. What a unit spec's fake cannot say: that the column
 * round-trips, that the raw user agent is in no column, and that the `where` keeps another
 * account's sessions and ended ones out.
 */
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0';
const users: string[] = [];

async function member(): Promise<string> {
	const user = await prisma.user.create({
		data: {
			email: `device-smoke-${crypto.randomUUID()}@budgetpilot.invalid`,
			passwordHash: 'db-smoke-not-a-real-hash'
		},
		select: { id: true }
	});
	users.push(user.id);
	return user.id;
}

function browser() {
	let token: string | undefined;
	const cookies = {
		get: () => token,
		set: (name: string, value: string) => {
			if (name === SESSION_COOKIE) token = value;
		}
	} as unknown as Cookies;
	return { cookies, token: () => token ?? '' };
}

async function signIn(userId: string, userAgent: string | null) {
	const held = browser();
	await createSession(userId, held.cookies, {
		...deviceFromUserAgent(userAgent),
		network: '203.0.113.0/24'
	});
	const row = await prisma.session.findUniqueOrThrow({
		where: { tokenHash: hashSessionToken(held.token()) }
	});
	return { ...held, row };
}

let userId = '';
beforeEach(async () => {
	userId = await member();
});
afterEach(async () => {
	await prisma.user.deleteMany({ where: { id: { in: users.splice(0) } } });
});

describe('the device a session signed in from', () => {
	it('stores the browser and system, and the user agent in no column', async () => {
		expect.assertions(3);
		const { row } = await signIn(userId, FIREFOX);
		expect(row.browser).toBe('firefox');
		expect(row.os).toBe('linux');
		expect(JSON.stringify(row)).not.toContain('Gecko');
	});

	it('stores nothing for a user agent it does not know, and signs in all the same', async () => {
		expect.assertions(3);
		const { row } = await signIn(userId, '<b>x</b>');
		expect(row.browser).toBeNull();
		expect(row.os).toBeNull();
		expect(await listLiveSessions({ id: userId, sessionId: row.id })).toHaveLength(1);
	});

	it('keeps the label when a re-authenticated change replaces the token', async () => {
		expect.assertions(2);
		const { cookies, row } = await signIn(userId, FIREFOX);
		await commitWithRotatedToken({ sessionId: row.id }, cookies, async () => undefined);
		const after = await prisma.session.findUniqueOrThrow({ where: { id: row.id } });
		expect(after.tokenHash).not.toBe(row.tokenHash);
		expect([after.browser, after.os]).toEqual(['firefox', 'linux']);
	});
});

describe('listLiveSessions', () => {
	it('lists the current session first, then the last recorded use', async () => {
		expect.assertions(1);
		const current = await signIn(userId, FIREFOX);
		const old = await signIn(userId, null);
		const recent = await signIn(userId, null);
		// The current one is the LEAST recently used, so neither order alone gives this answer.
		const minutesAgo = (minutes: number) => ({
			lastSeenAt: new Date(Date.now() - minutes * 60_000)
		});
		await prisma.session.update({ where: { id: current.row.id }, data: minutesAgo(30) });
		await prisma.session.update({ where: { id: old.row.id }, data: minutesAgo(20) });
		await prisma.session.update({ where: { id: recent.row.id }, data: minutesAgo(10) });

		const listed = await listLiveSessions({ id: userId, sessionId: current.row.id });
		expect(listed.map((s) => [s.id, s.isCurrent])).toEqual([
			[current.row.id, true],
			[recent.row.id, false],
			[old.row.id, false]
		]);
	});

	it('leaves out an ended session', async () => {
		expect.assertions(2);
		const current = await signIn(userId, FIREFOX);
		const other = await signIn(userId, null);
		const user = { id: userId, sessionId: current.row.id };
		expect((await listLiveSessions(user)).map((s) => s.id)).toContain(other.row.id);
		await revokeSession(other.row.id);
		expect((await listLiveSessions(user)).map((s) => s.id)).toEqual([current.row.id]);
	});

	it('never lists another account', async () => {
		expect.assertions(2);
		const mine = await signIn(userId, FIREFOX);
		const stranger = await signIn(await member(), FIREFOX);
		const listed = await listLiveSessions({ id: userId, sessionId: mine.row.id });
		expect(listed.map((s) => s.id)).toEqual([mine.row.id]);
		expect(await prisma.session.count({ where: { id: stranger.row.id, revokedAt: null } })).toBe(1);
	});

	it('returns no token hash', async () => {
		expect.assertions(1);
		const { row } = await signIn(userId, FIREFOX);
		const listed = await listLiveSessions({ id: userId, sessionId: row.id });
		expect(Object.keys(listed[0]).sort()).toEqual([
			'browser',
			'createdAt',
			'id',
			'isCurrent',
			'lastSeenAt',
			'os'
		]);
	});
});
