import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import {
	commitWithRotatedToken,
	createSession,
	hashSessionToken,
	revokeSessionsOtherThan,
	SESSION_COOKIE
} from '$lib/server/auth';
import { API_SCOPES } from '$lib/domain/accessTokens';
import { prisma } from '$lib/server/db';
import { SETTINGS } from '$lib/server/env/settings';
import {
	AccessTokenLimitReached,
	countLiveAccessTokens,
	createAccessToken,
	listAccessTokens,
	revokeAccessToken,
	verifyAccessToken
} from './accessTokens';
import { revokeAllAccessTokens } from './endAccess';
import { mintAccessToken } from './accessTokenFormat';

/**
 * Access tokens (#1523) against a real engine: who a token resolves to, when it stops, and that every
 * change that ends the account's other sessions ends its tokens too, a creation racing it included.
 * A unit spec's fake would decide each of these answers for itself.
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

const DAY = 86_400_000;
const created: string[] = [];

async function member(): Promise<string> {
	const user = await prisma.user.create({
		data: { email: `pat-smoke-${crypto.randomUUID()}@budgetpilot.invalid`, passwordHash: 'x' },
		select: { id: true }
	});
	created.push(user.id);
	return user.id;
}

const mint = (userId: string, name = 'script', days = 90) =>
	prisma.$transaction((tx) => createAccessToken(tx, userId, { name, days, scopes: API_SCOPES }));

/** One signed-in browser: its session row, and a cookie jar that follows the rotations. */
async function browser(userId: string) {
	let value = '';
	const cookies = {
		get: () => value,
		set: (name: string, next: string) => {
			if (name === SESSION_COOKIE) value = next;
		}
	} as unknown as Cookies;
	await createSession(userId, cookies, null);
	const { id } = await prisma.session.findUniqueOrThrow({
		where: { tokenHash: hashSessionToken(value) },
		select: { id: true }
	});
	return { user: { id: userId, sessionId: id }, cookies };
}

beforeAll(() => {
	env.RATE_LIMIT_HASH_SECRET = 'c3'.repeat(32);
});

afterAll(async () => {
	await prisma.user.deleteMany({ where: { id: { in: created } } });
});

describe('a token resolves to its member, and only while it is live', () => {
	it('stores the hash, never the token, and resolves to its owner', async () => {
		const [a, b] = [await member(), await member()];
		const { token } = await mint(a);
		await mint(b);
		const row = await prisma.personalAccessToken.findFirstOrThrow({ where: { userId: a } });
		expect(JSON.stringify(row)).not.toContain(token);
		expect(await verifyAccessToken(token)).toMatchObject({
			ok: true,
			token: {
				userId: a,
				tokenId: expect.any(String),
				tokenName: 'script',
				scopes: [...API_SCOPES]
			}
		});
	});

	it('refuses an unknown, an expired, a revoked one, and one whose member must change password', async () => {
		const a = await member();
		const [live, revoked] = [await mint(a), await mint(a)];
		await revokeAccessToken(a, revoked.id, null);
		const answers = {
			unknown: await verifyAccessToken(mintAccessToken()),
			malformed: await verifyAccessToken('bp_pat_nope'),
			// The instant itself is already over.
			expired: await verifyAccessToken(live.token, live.expiresAt),
			lastMoment: (await verifyAccessToken(live.token, new Date(live.expiresAt.getTime() - 1))).ok,
			revoked: await verifyAccessToken(revoked.token)
		};
		await prisma.user.update({ where: { id: a }, data: { forcePasswordChange: true } });
		expect({ ...answers, forced: await verifyAccessToken(live.token) }).toStrictEqual({
			unknown: { ok: false, reason: 'unknown' },
			malformed: { ok: false, reason: 'malformed' },
			expired: { ok: false, reason: 'expired', userId: a, tokenId: live.id },
			lastMoment: true,
			revoked: { ok: false, reason: 'revoked', userId: a, tokenId: revoked.id },
			forced: {
				ok: false,
				reason: 'password_change_required',
				userId: a,
				tokenId: live.id
			}
		});
	});

	it('ends after the days chosen', async () => {
		const a = await member();
		const { id, expiresAt } = await mint(a, 'short', 30);
		const row = await prisma.personalAccessToken.findUniqueOrThrow({ where: { id } });
		expect(row.expiresAt).toStrictEqual(expiresAt);
		expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(30 * DAY);
	});

	it('ends once older than the longest life the instance allows, and says so in the list', async () => {
		const a = await member();
		const [old, young] = [await mint(a, 'old', 300), await mint(a, 'young', 300)];
		const createdAt = new Date(Date.now() - 61 * DAY);
		await prisma.personalAccessToken.update({ where: { id: old.id }, data: { createdAt } });
		const answers = async () =>
			(await Promise.all([old, young].map(({ token }) => verifyAccessToken(token)))).map(
				({ ok }) => ok
			);
		expect(await answers()).toEqual([true, true]);
		vi.stubEnv('BP_API_TOKEN_MAX_DAYS', '60');
		try {
			expect(await answers()).toEqual([false, true]);
			expect(await countLiveAccessTokens(a)).toBe(1);
			const list = await listAccessTokens(a);
			expect(list.map(({ name, expired, daysLeft }) => [name, expired, daysLeft])).toEqual([
				['young', false, 60],
				['old', true, -1]
			]);
			expect(list[1].expiresAt).toEqual(new Date(createdAt.getTime() + 60 * DAY));
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('is revoked with all the others also when only the longest life had ended it', async () => {
		const a = await member();
		const { id, token } = await mint(a, 'old', 300);
		await prisma.personalAccessToken.update({
			where: { id },
			data: { createdAt: new Date(Date.now() - 61 * DAY) }
		});
		vi.stubEnv('BP_API_TOKEN_MAX_DAYS', '60');
		try {
			expect(await prisma.$transaction((tx) => revokeAllAccessTokens(tx, a))).toBe(1);
		} finally {
			vi.unstubAllEnvs();
		}
		expect(await verifyAccessToken(token)).toMatchObject({ ok: false, reason: 'revoked' });
	});

	it('records a use at most once an hour', async () => {
		const a = await member();
		const { id, token } = await mint(a);
		const read = async () =>
			(await prisma.personalAccessToken.findUniqueOrThrow({ where: { id } })).lastUsedAt?.getTime();
		const first = new Date();
		const seen: (number | undefined)[] = [await read()];
		for (const later of [0, 59 * 60_000, 60 * 60_000]) {
			await verifyAccessToken(token, new Date(first.getTime() + later));
			seen.push(await read());
		}
		expect(seen).toStrictEqual([
			undefined,
			first.getTime(),
			first.getTime(),
			first.getTime() + 3_600_000
		]);
	});
});

describe('revoking', () => {
	it("leaves another member's token alone, and answers as for a missing one", async () => {
		const [a, b] = [await member(), await member()];
		const { id, token } = await mint(a);
		const answers = {
			foreign: await revokeAccessToken(b, id, null),
			missing: await revokeAccessToken(b, 'cmissing00000000000000000', null),
			stillLive: (await verifyAccessToken(token)).ok,
			// The calibration: the same call by the owner works, once.
			owner: await revokeAccessToken(a, id, null),
			again: await revokeAccessToken(a, id, null)
		};
		expect(answers).toStrictEqual({
			foreign: false,
			missing: false,
			stillLive: true,
			owner: true,
			again: false
		});
		expect(
			await prisma.securityEvent.findMany({
				where: { userId: { in: [a, b] } },
				select: { userId: true, kind: true }
			})
		).toStrictEqual([{ userId: a, kind: 'access_token_revoked' }]);
	});

	it("follows the end of the member's other sessions, and touches no other member", async () => {
		const [a, b] = [await member(), await member()];
		const [mine, theirs] = [await mint(a), await mint(b)];
		const ended = await prisma.$transaction((tx) =>
			revokeSessionsOtherThan(tx, { id: a, sessionId: 'none' })
		);
		expect({
			tokens: ended.tokens,
			mine: (await verifyAccessToken(mine.token)).ok,
			theirs: (await verifyAccessToken(theirs.token)).ok
		}).toStrictEqual({ tokens: 1, mine: false, theirs: true });
	});

	// Ten rounds, both starting together: whichever commits first, no token outlives the other
	// browser's « log out others ». Without the token update AFTER the session one, a creation that
	// had rotated but not committed would keep its token.
	it('leaves no live token behind when a creation races it', async () => {
		const outcomes: string[] = [];
		for (let round = 0; round < 10; round++) {
			const userId = await member();
			const [phone, laptop] = [await browser(userId), await browser(userId)];
			let minted = '';
			const [creation, revocation] = await Promise.allSettled([
				commitWithRotatedToken(phone.user, phone.cookies, async (tx) => {
					minted = (
						await createAccessToken(tx, userId, {
							name: 'race',
							days: 30,
							scopes: API_SCOPES
						})
					).token;
				}),
				commitWithRotatedToken(laptop.user, laptop.cookies, (tx) =>
					revokeSessionsOtherThan(tx, laptop.user)
				)
			]);
			expect(revocation.status).toBe('fulfilled');
			const phoneAlive = await prisma.session.count({
				where: { id: phone.user.sessionId, revokedAt: null }
			});
			// A creation that began after the revocation had committed is refused with its session.
			outcomes.push(`${phoneAlive}${(await verifyAccessToken(minted)).ok}`);
			expect(['fulfilled', 'rejected']).toContain(creation.status);
		}
		expect(new Set(outcomes)).toStrictEqual(new Set(['0false']));
	});
});

describe('the list and the limit', () => {
	it('lists the live and the lately expired, never the revoked, another member, or a hash', async () => {
		const [a, b] = [await member(), await member()];
		const live = await mint(a, 'live');
		const revoked = await mint(a, 'revoked');
		const expired = await mint(a, 'expired');
		await mint(b, 'foreign');
		await revokeAccessToken(a, revoked.id, null);
		await prisma.personalAccessToken.update({
			where: { id: expired.id },
			data: { expiresAt: new Date(Date.now() - DAY) }
		});
		const rows = await listAccessTokens(a);
		expect(rows.map(({ id, name, expired }) => ({ id, name, expired }))).toStrictEqual([
			{ id: live.id, name: 'live', expired: false },
			{ id: expired.id, name: 'expired', expired: true }
		]);
		expect(Object.keys(rows[0]).sort()).toStrictEqual([
			'createdAt',
			'daysLeft',
			'expired',
			'expiresAt',
			'id',
			'lastUsedAt',
			'name',
			'scopes'
		]);
	});

	it('refuses one more than the limit, two at once included, and an ended one frees its place', async () => {
		const a = await member();
		const ids: string[] = [];
		for (let i = 0; i < SETTINGS.BP_API_TOKENS_PER_MEMBER.default - 1; i++)
			ids.push((await mint(a)).id);
		const last = await Promise.allSettled([mint(a), mint(a)]);
		expect(last.map(({ status }) => status).sort()).toStrictEqual(['fulfilled', 'rejected']);
		await expect(mint(a)).rejects.toThrow(AccessTokenLimitReached);
		await revokeAccessToken(a, ids[0], null);
		await expect(mint(a)).resolves.toMatchObject({ token: expect.any(String) });
	});

	it('takes the limit of the instance', async () => {
		const a = await member();
		vi.stubEnv('BP_API_TOKENS_PER_MEMBER', '1');
		try {
			await mint(a);
			await expect(mint(a)).rejects.toMatchObject({ max: 1 });
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('deletes what ended over 30 days ago when a new one is created, for this member only', async () => {
		const [a, b] = [await member(), await member()];
		const [old, recent, foreign] = [await mint(a), await mint(a), await mint(b)];
		const ago = (days: number) => new Date(Date.now() - days * DAY);
		await prisma.personalAccessToken.updateMany({
			where: { id: { in: [old.id, foreign.id] } },
			data: { expiresAt: ago(31) }
		});
		await prisma.personalAccessToken.update({
			where: { id: recent.id },
			data: { expiresAt: ago(29) }
		});
		const next = await mint(a);
		const left = await prisma.personalAccessToken.findMany({
			where: { userId: { in: [a, b] } },
			select: { id: true }
		});
		expect(left.map(({ id }) => id).sort()).toStrictEqual([recent.id, foreign.id, next.id].sort());
	});
});
