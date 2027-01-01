import { createHash } from 'node:crypto';
import { redirect } from '@sveltejs/kit';
import { API_SCOPES, isWriteScope, type ApiScope } from '$lib/domain/accessTokens';
import { tokenLife } from '$lib/server/auth/accessTokenPolicy';
import type { TransactionClient } from '$lib/server/auth';
import { BACKFILL_USER_EMAIL } from '$lib/server/auth/emailAddress';
import type { RequestOrigin } from '$lib/server/auth/requestOrigin';
import { recordSecurityEvent } from '$lib/server/auth/securityEvents';
import { ACTIVE } from '$lib/server/auth/suspension';
import { prisma } from '$lib/server/db';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import type { ApiClient, TokenRefusal } from '$lib/server/logging/events';
import {
	heldBackWhere,
	needsTwoFactorSetup,
	notHeldBackWhere,
	type TwoFactorRequirement
} from '$lib/server/auth/twoFactorPolicy';
import { lockMember } from '$lib/server/database/lockMember';
import { isWellFormedAccessToken, mintAccessToken } from './accessTokenFormat';

/**
 * Personal access tokens (#1523), and the only code that writes or reads the table. A token stands in
 * for its member on the API and nowhere else: no page, action or setting accepts one.
 *
 * - CREATED behind the password, and the code when two-factor is on (`createAccessToken` in
 *   `REAUTH_FACTORS`), inside `commitWithRotatedToken`: a token outlives the session that made it, so
 *   a stolen cookie alone must not be enough to leave one behind.
 * - REVOKED one by one with nothing asked. Ending another session asks for a factor because a stolen
 *   cookie could otherwise log the owner out; revoking a token evicts nobody and only takes access
 *   away, so the owner who saw one leak is not slowed down.
 * - REVOKED ALL TOGETHER with every end of the account's other sessions: `revokeSessionsOtherThan`,
 *   and the administrator's reset. Ending ONE session leaves them: no token belongs to a session.
 *
 * Only the SHA-256 is stored, as for `Session.tokenHash`: 256 random bits leave nothing to guess, so
 * a slow hash would only slow every request.
 */

/** What a token stands for. Built here, from the stored row, never from the request. */
interface VerifiedToken {
	userId: string;
	tokenId: string;
	tokenName: string;
	scopes: ApiScope[];
}

/** Who an API request acts for. `client` is what the request says of itself: for the log alone. */
export interface ApiCaller extends VerifiedToken {
	client: ApiClient;
}

const DAY_MS = 86_400_000;
/**
 * How long an ended row stays at least: the list says « expired » meanwhile, and a replay is logged as
 * one. Older ones go when the member next creates a token.
 */
const KEPT_AFTER_END_MS = 30 * DAY_MS;
const USE_RECORDED_EVERY_MS = 3_600_000;

export class AccessTokenLimitReached extends Error {
	constructor(readonly max: number) {
		super(`An account holds at most ${max} live access tokens`);
	}
}

const hashAccessToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * A token ends on the day its member chose, or once older than the instance allows, whichever comes
 * first. Judged from its creation at each use, as a session is, so lowering the longest life ends the
 * tokens already past it at once.
 */
const oldestCreation = (now: Date) => new Date(now.getTime() - tokenLife().max * DAY_MS);
const liveWhere = (now: Date) => ({
	revokedAt: null,
	expiresAt: { gt: now },
	createdAt: { gt: oldestCreation(now) }
});
function endOf({ createdAt, expiresAt }: { createdAt: Date; expiresAt: Date }): Date {
	const longest = new Date(createdAt.getTime() + tokenLife().max * DAY_MS);
	return longest < expiresAt ? longest : expiresAt;
}

/** Every member's tokens that work now, and how many of them each longest life in days would end. */
export async function countTokensEndedBy(
	longest: readonly string[],
	now: Date
): Promise<{ live: number; changing: number; endedBy: Record<string, number> }> {
	const live = await prisma.personalAccessToken.findMany({
		where: liveWhere(now),
		select: { createdAt: true, scopes: true }
	});
	const endedBy = longest.map((days) => {
		const oldest = now.getTime() - Number(days) * DAY_MS;
		return [days, live.filter(({ createdAt }) => createdAt.getTime() <= oldest).length];
	});
	const changing = live.filter(({ scopes }) => grantedScopes(scopes).some(isWriteScope)).length;
	return { live: live.length, changing, endedBy: Object.fromEntries(endedBy) };
}

/** Members the requirement would hold back until two-factor is on, and their tokens it would stop. */
export async function countHeldBackBy(
	required: Exclude<TwoFactorRequirement, 'off'>,
	now: Date
): Promise<{ members: number; tokens: number }> {
	// Not the placeholder of a new instance, which nobody signs in to.
	const user = { ...heldBackWhere(required), email: { not: BACKFILL_USER_EMAIL } };
	const [members, tokens] = await Promise.all([
		prisma.user.count({ where: user }),
		prisma.personalAccessToken.count({ where: { ...liveWhere(now), user } })
	]);
	return { members, tokens };
}

/** The token in clear is returned once, here. */
export async function createAccessToken(
	tx: TransactionClient,
	userId: string,
	{ name, days, scopes }: { name: string; days: number; scopes: readonly ApiScope[] }
): Promise<{ id: string; token: string; expiresAt: Date }> {
	// Locks the member's row, so two creations at once are counted one after the other. The value
	// written is the one matched: an administrator's reset committed meanwhile matches nothing here.
	const { count: member } = await tx.user.updateMany({
		where: { id: userId, forcePasswordChange: false },
		data: { forcePasswordChange: false }
	});
	if (member !== 1) throw redirect(303, '/login');

	const now = new Date();
	const keptSince = new Date(now.getTime() - KEPT_AFTER_END_MS);
	const ended = { lt: keptSince };
	await tx.personalAccessToken.deleteMany({
		where: {
			userId,
			OR: [
				{ expiresAt: ended },
				{ revokedAt: ended },
				{ createdAt: { lt: oldestCreation(keptSince) } }
			]
		}
	});
	const live = await tx.personalAccessToken.count({ where: { userId, ...liveWhere(now) } });
	const max = readIntegerSetting('BP_API_TOKENS_PER_MEMBER');
	if (live >= max) throw new AccessTokenLimitReached(max);

	const token = mintAccessToken();
	const expiresAt = new Date(now.getTime() + days * DAY_MS);
	const { id } = await tx.personalAccessToken.create({
		data: {
			userId,
			name,
			tokenHash: hashAccessToken(token),
			scopes: scopes.join(' '),
			createdAt: now,
			expiresAt
		},
		select: { id: true }
	});
	return { id, token, expiresAt };
}

/** False when this member holds no such unrevoked token, another member's included. */
export async function revokeAccessToken(
	userId: string,
	tokenId: string,
	origin: RequestOrigin | null
): Promise<boolean> {
	return prisma.$transaction(async (tx) => {
		// The row a write through the API holds until it commits (#1731): it ends before this answers.
		await lockMember(tx, userId);
		const { count } = await tx.personalAccessToken.updateMany({
			where: { id: tokenId, userId, revokedAt: null },
			data: { revokedAt: new Date() }
		});
		// What it asked to delete is kept (#1804).
		if (count > 0) await tx.apiDeletion.deleteMany({ where: { userId, tokenId } });
		if (count > 0) await recordSecurityEvent(tx, userId, 'access_token_revoked', origin);
		return count > 0;
	});
}

export const countLiveAccessTokens = (userId: string) =>
	prisma.personalAccessToken.count({ where: { userId, ...liveWhere(new Date()) } });

/** The member's own list: live first, then the lately expired, each group newest first. */
export async function listAccessTokens(userId: string) {
	const now = new Date();
	const rows = await prisma.personalAccessToken.findMany({
		where: { userId, ...liveWhere(new Date(now.getTime() - KEPT_AFTER_END_MS)) },
		select: {
			id: true,
			name: true,
			scopes: true,
			createdAt: true,
			expiresAt: true,
			lastUsedAt: true
		},
		orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
	});
	return rows
		.map((row) => {
			const expiresAt = endOf(row);
			return {
				...row,
				scopes: grantedScopes(row.scopes),
				expiresAt,
				expired: expiresAt <= now,
				daysLeft: Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS)
			};
		})
		.sort((a, b) => Number(a.expired) - Number(b.expired));
}

/** A word this version does not know grants nothing: a token made by a later one keeps the rest. */
function grantedScopes(stored: string): ApiScope[] {
	const words = stored.split(' ');
	return API_SCOPES.filter((scope) => words.includes(scope));
}

export type AccessTokenVerdict =
	| { ok: true; token: VerifiedToken; useRecorded: boolean }
	| { ok: false; reason: TokenRefusal; userId?: string; tokenId?: string }
	| { ok: false; reason: 'revoked'; userId: string; tokenId: string };

/** Judges a presented token. The caller answers every refusal alike: the reason is for the log. */
export async function verifyAccessToken(
	token: string,
	now: Date = new Date()
): Promise<AccessTokenVerdict> {
	if (!isWellFormedAccessToken(token)) return { ok: false, reason: 'malformed' };
	const row = await prisma.personalAccessToken.findUnique({
		where: { tokenHash: hashAccessToken(token) },
		select: {
			id: true,
			userId: true,
			name: true,
			scopes: true,
			createdAt: true,
			expiresAt: true,
			revokedAt: true,
			lastUsedAt: true,
			user: {
				select: { forcePasswordChange: true, role: true, totpEnabled: true, suspendedAt: true }
			}
		}
	});
	if (!row) return { ok: false, reason: 'unknown' };
	const known = { userId: row.userId, tokenId: row.id };
	if (row.revokedAt || row.user.suspendedAt) return { ok: false, reason: 'revoked', ...known };
	if (endOf(row) <= now) return { ok: false, reason: 'expired', ...known };
	if (row.user.forcePasswordChange) {
		return { ok: false, reason: 'password_change_required', ...known };
	}
	if (needsTwoFactorSetup(row.user)) return { ok: false, reason: 'two_factor_required', ...known };

	return {
		ok: true,
		token: { ...known, tokenName: row.name, scopes: grantedScopes(row.scopes) },
		useRecorded: await recordUse(row, now)
	};
}

/**
 * Asked again by a write, inside its transaction (#1731): the gate judged the token before the body
 * was read, and one revoked meanwhile must write nothing.
 */
export async function isAccessTokenLive(
	tx: TransactionClient,
	{ userId, tokenId }: Pick<ApiCaller, 'userId' | 'tokenId'>
): Promise<boolean> {
	const live = await tx.personalAccessToken.findFirst({
		where: {
			id: tokenId,
			userId,
			...liveWhere(new Date()),
			user: { forcePasswordChange: false, ...ACTIVE, ...notHeldBackWhere() }
		},
		select: { id: true }
	});
	return live !== null;
}

/** Once an hour at most: read from the row first, so the other requests of the hour write nothing. */
async function recordUse(
	{ id, lastUsedAt }: { id: string; lastUsedAt: Date | null },
	now: Date
): Promise<boolean> {
	const due = new Date(now.getTime() - USE_RECORDED_EVERY_MS);
	if (lastUsedAt && lastUsedAt > due) return false;
	// Asked again in the write: of two requests at once, one records the use.
	const { count } = await prisma.personalAccessToken.updateMany({
		where: { id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lte: due } }] },
		data: { lastUsedAt: now }
	});
	return count > 0;
}
