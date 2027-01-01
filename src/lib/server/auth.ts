import { endPendingSignIns, revokeAllAccessTokens } from '$lib/server/auth/endAccess';
import { pruneSecurityEvents, recordSecurityEvent } from '$lib/server/auth/securityEvents';
import { CHANGE_SESSION_MS, useTemporaryPassword } from '$lib/server/auth/temporaryPassword';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcrypt';
import { error, redirect, type Cookies } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { prisma } from '$lib/server/db';
import { isTransientWriteConflict, withConcurrentWriteRetry } from '$lib/server/database/upsert';
import type { Role, TransactionClient } from './database/types.ts';
import type { RequestOrigin } from '$lib/server/auth/requestOrigin';
import { personName } from '$lib/domain/personName';
import { SUMMARY_ROWS } from '$lib/domain/paging';
import { readDevice } from '$lib/domain/sessionDevice';
import { sessionDeviceLabel } from '$lib/i18n/sessionDeviceLabel';
import { namedPage } from '$lib/server/database/longList';
import {
	ALERT_DEVICE_COOKIE,
	dropCopiedDevices,
	moveDeviceToSession,
	setDeviceCookie
} from '$lib/server/alerts/devices';
import type { DeadSessionReason } from '$lib/server/logging/events';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { SETTINGS } from '$lib/server/env/settings';
import { BACKFILL_USER_EMAIL, normalizeEmail, validateEmail } from '$lib/server/auth/emailAddress';
import { logRoleRefused } from '$lib/server/logging/authz';
import { errorFields, log, requestErrorId } from '$lib/server/logging';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';

export const SESSION_COOKIE = 'budgetpilot_session';
export const BACKFILL_USER_ID = 'local-backfill-user';
/**
 * Read once, at import, because the timing-safe placeholder hash below is computed at import with
 * the same cost. A refused value is NOT thrown here: a throw at import stops the server before the
 * boot collector can list every problem at once (`assertConfigured.ts`). The collector's
 * `assertPasswordHashCostConfigured` refuses the same value, so no instance ever serves under the
 * default this falls back to. Before #754 a value above 15 was clamped to 15 and one below 12 became
 * 12, both silently.
 */
function passwordCostAtImport(): number {
	try {
		return readIntegerSetting('PASSWORD_HASH_COST');
	} catch {
		return SETTINGS.PASSWORD_HASH_COST.default;
	}
}
const PASSWORD_COST = passwordCostAtImport();
/** Printable ASCII only, no control characters. See validateNewEmail() for why. */
const ASCII_ONLY_PATTERN = /^[\x20-\x7e]+$/;

export interface AuthUser {
	id: string;
	email: string;
	role: Role;
	forcePasswordChange: boolean;
	/** What `twoFactorPolicy.ts` judges, read again at each request. */
	totpEnabled: boolean;
	/** What the member asked to be called (#1905), absent without a name. */
	name?: string;
	/**
	 * The `Session` row this request was authenticated by, set only by `readSessionUser`. It is what
	 * the re-authentication counter is keyed by (#879), so it comes from the row the hook resolved
	 * and never from anything the client posts. Never sent to the page: `+layout.server.ts` picks
	 * its fields.
	 */
	sessionId: string;
}

export { BACKFILL_USER_EMAIL, normalizeEmail, validateEmail };

/**
 * Same as `validateEmail()`, plus an ASCII-only rule. For the paths that CREATE an identity
 * (registration, admin invitation), never for the login lookup.
 *
 * `User.email` is unique-indexed, and on MySQL/MariaDB that index is read through the table's
 * collation, `utf8mb4_unicode_ci`, which is accent-insensitive: "café@example.com" and
 * "cafe@example.com" are one value there and two on SQLite and PostgreSQL. Verified against the
 * generated MySQL schema, where inserting the second raises a duplicate key error on
 * `User_email_key`. So which addresses count as the same account would be decided by the
 * database engine, which is the exact defect this whole multi-provider effort removes
 * everywhere else (see server/naming/nameKey.ts).
 *
 * `normalizeEmail()` already folds ASCII case, and a trim removes the trailing-space
 * difference, so restricting the rest to ASCII leaves no pair of distinct valid addresses that
 * any of the three collations can fold together. Addresses outside ASCII need SMTPUTF8
 * (RFC 6531), which this app does not implement.
 *
 * Deliberately NOT applied to login: an account registered with a non-ASCII address before this
 * rule existed must keep signing in, and locking the only user out of a self-hosted finance app
 * is worse than the narrow divergence that remains for such an install.
 */
export function validateNewEmail(value: string): string | null {
	const email = validateEmail(value);
	if (email === null || !ASCII_ONLY_PATTERN.test(email)) return null;
	return email;
}

/**
 * True when an address is a perfectly well-formed email that only the ASCII rule above rejects.
 *
 * Lets the two identity-creating routes say which rule was broken. "Email invalide" is accurate
 * but useless in front of an address that looks entirely normal to whoever typed it, and it is
 * the exact message an invitee sees when their invitation predates the ASCII rule and names a
 * non-ASCII address: unusable, with nothing pointing at the fix (the admin reissuing it).
 *
 * Safe to surface, and that is worth stating: the answer depends only on the string submitted,
 * never on what the database holds, so it cannot tell a caller whether an account exists.
 */
export function isNonAsciiEmail(value: string): boolean {
	return validateEmail(value) !== null && validateNewEmail(value) === null;
}

export async function hashPassword(password: string): Promise<string> {
	return bcrypt.hash(password, PASSWORD_COST);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
	return bcrypt.compare(password, passwordHash);
}

// Dummy hash used when the account doesn't exist, so the login flow takes
// a comparable response time whether an email exists or not (anti account enumeration).
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('timing-safe-placeholder-password', PASSWORD_COST);

export async function verifyPasswordTimingSafe(
	password: string,
	passwordHash: string | undefined
): Promise<boolean> {
	return bcrypt.compare(password, passwordHash ?? DUMMY_PASSWORD_HASH);
}

export function hashSessionToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}

export function createSessionToken(): string {
	return randomBytes(32).toString('base64url');
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * The end of the absolute lifetime of a session created at `createdAt` (`SESSION_TTL_DAYS`,
 * `v5.0.0-7.3.2`). Derived from `createdAt`, never stored: the ceiling is the setting in force, so
 * lowering it reaches existing sessions through `applySessionSettings`, and raising it only lets a
 * session still live last longer. Read per call; an unreadable or out-of-range value throws rather
 * than falling back (#754), and `assertSessionLifetimeConfigured` refuses it at boot first.
 */
export function lifetimeEndsAt(createdAt: Date): Date {
	return new Date(createdAt.getTime() + readIntegerSetting('SESSION_TTL_DAYS') * DAY_MS);
}

/** The inactivity timeout (#221, ruled on #919), read per call as the lifetime is. */
function readIdleTimeoutMs(): number {
	return readIntegerSetting('BP_SESSION_IDLE_TIMEOUT_HOURS') * HOUR_MS;
}

/**
 * How stale `lastSeenAt` may be before a request records a use: an hour, or a twelfth of the
 * timeout when that is shorter (ruled on #221). Recording every request would make every page load
 * a database write; recording hourly under a 1-hour timeout would sign out someone active at
 * minutes 59 and 61. A session therefore ends up to one interval EARLY after its last use, never late.
 */
export function lastSeenRefreshMs(idleTimeoutMs: number): number {
	return Math.min(HOUR_MS, idleTimeoutMs / 12);
}

/**
 * WHEN A SESSION STOPS WORKING, which is what `expiresAt` holds (#221): the inactivity timeout after
 * its last recorded use, never past its lifetime. Written at sign-in and at each recorded use, the
 * industry's sliding expiration.
 *
 * WHY THE MOMENT IS STORED rather than recomputed from `lastSeenAt` and the setting: a verdict
 * recomputed from a setting that can change comes back when the setting is raised, and 1.2.0, which
 * reads only `revokedAt` and `expiresAt`, would accept the session after a rollback. Stored, a
 * session that has stopped working stays stopped: the only writer that moves `expiresAt` forward is a
 * use, and a use requires the session live in the same statement.
 */
export function slidingExpiresAt(createdAt: Date, lastUse: Date): Date {
	return new Date(
		Math.min(lastUse.getTime() + readIdleTimeoutMs(), lifetimeEndsAt(createdAt).getTime())
	);
}

/**
 * When the window a proof opens now ends (`Session.accessConfirmedUntil`): inside it, this session
 * takes the `one-factor` actions of `REAUTH_FACTORS` without proving a secret again: ending other
 * sessions, and the instance settings that open nothing. A fixed length: a use never moves it,
 * so a copied cookie cannot keep it open.
 */
export function accessConfirmationEndsAt(now: Date): Date {
	return new Date(now.getTime() + readIntegerSetting('BP_ACCESS_CONFIRMATION_MINUTES') * MINUTE_MS);
}

/** Until when this session's access is confirmed, or null when it must be proved again. */
export async function readAccessConfirmedUntil(
	user: Pick<AuthUser, 'id' | 'sessionId'>,
	now: Date
): Promise<Date | null> {
	const session = await prisma.session.findFirst({
		where: {
			id: user.sessionId,
			userId: user.id,
			...liveSessionWhere(now),
			accessConfirmedUntil: { gt: now }
		},
		select: { accessConfirmedUntil: true }
	});
	return session?.accessConfirmedUntil ?? null;
}

/**
 * THE ONE DEFINITION OF A LIVE SESSION, as a `where` clause the engine evaluates: not revoked, and
 * not past `expiresAt`, which carries both the inactivity timeout (`v5.0.0-7.3.1`) and the absolute
 * lifetime (`v5.0.0-7.3.2`). The same two columns 1.2.0 reads, so a rollback cannot disagree. Every
 * reader that judges a session live spreads this: the sign-in check, the recorded use, the
 * rotation's compare-and-set, the access-confirmation window and the sessions list in Settings. Never restate it in JavaScript
 * over a fetched row.
 */
export function liveSessionWhere(now: Date) {
	return { revokedAt: null, expiresAt: { gt: now } };
}

/**
 * The startup step (#221): brings every live session within the timeout and lifetime in force, so
 * lowering either takes effect at once rather than at each session's next use. Never extends one:
 * the new value is the smaller of the stored one and what the settings now allow. Runs before the
 * server listens (`auth/sessionBoot.ts`), and again when an administrator changes one of these
 * settings (`instance/settings.ts`), so every stored `expiresAt` obeys the settings in force.
 *
 * An access-confirmation window is brought within its own setting by the same rule.
 *
 * Each row is written with a compare-and-set on the `expiresAt` it was read with, so a use recorded
 * meanwhile by another instance on the same database is not undone. Returns how many it shortened.
 */
export async function applySessionSettings(now: Date): Promise<number> {
	const live = await prisma.session.findMany({
		where: liveSessionWhere(now),
		select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true }
	});
	let shortened = 0;
	for (const session of live) {
		const allowed = slidingExpiresAt(session.createdAt, session.lastSeenAt);
		if (allowed >= session.expiresAt) continue;
		const { count } = await prisma.session.updateMany({
			where: { id: session.id, expiresAt: session.expiresAt },
			data: { expiresAt: allowed }
		});
		shortened += count;
	}
	const confirmedUntil = accessConfirmationEndsAt(now);
	await prisma.session.updateMany({
		where: { accessConfirmedUntil: { gt: confirmedUntil } },
		data: { accessConfirmedUntil: confirmedUntil }
	});
	return shortened;
}

// PUBLIC_INSTANCE is the ONE switch governing the Secure cookie flag, and it is
// fail-secure: anything other than an explicit "false" (unset, empty, "true", a typo)
// yields Secure cookies. Only a deliberate PUBLIC_INSTANCE=false drops the flag, which
// is what a LAN-only instance served over plain http:// needs — browsers reject a Secure
// cookie on http://192.168.x.x, so forcing it there makes login structurally impossible.
//
// NODE_ENV is deliberately NOT consulted: every Docker install runs with
// NODE_ENV=production, so keying off it forced Secure cookies on LAN deployments that
// cannot use them, with no way to opt out. The security posture describes PUBLIC_INSTANCE
// as the mechanism — this is that, and nothing else.
//
// process.env is read directly on purpose (rather than $env/dynamic/private, which would
// force every caller and every test off process.env). `vite dev` doesn't populate
// process.env from .env by itself, so vite.config.ts copies the loaded values across in
// development — see the comment there. Without that, a .env-only PUBLIC_INSTANCE=false
// was invisible in local dev while working under Docker.
export function areSecureCookiesEnabled(): boolean {
	return process.env.PUBLIC_INSTANCE !== 'false';
}

export function getSessionCookieOptions(expires: Date) {
	return {
		httpOnly: true,
		sameSite: 'lax' as const,
		secure: areSecureCookiesEnabled(),
		path: '/',
		expires
	};
}

/**
 * Writes a new session. `stillProven` runs first in the same transaction and throws
 * `SignInSuperseded` when what the sign-in proved no longer holds (#923): `signInFactorsStillCurrent`
 * at the password step, `claimMfaChallenge` at the code step. Retried whole when the engine aborts it,
 * so a deadlock against a concurrent password change ends as that change's answer, not as a 500.
 * Every session starts here, so a temporary password is judged and used up here whatever the factor
 * (#1429): throws `TemporaryPasswordEnded`. The session it opens lasts an hour at most.
 * The session keeps the device of `origin` and not its network (#1640); the member's row keeps both.
 */
export async function createSession(
	userId: string,
	cookies: Cookies,
	origin: RequestOrigin | null,
	stillProven?: (tx: TransactionClient) => Promise<void>
): Promise<void> {
	// `v5.0.0-7.2.4`, « terminates the current session token », at sign-in (#249). `/login`'s load
	// sends a signed-in visitor away, but its action never looks, so a POST from a browser that
	// still holds a live cookie would otherwise leave that session live for every copy of it.
	// Revoked BEFORE the new session is created, so a failure in between fails closed: the browser
	// is signed out and signs in again, rather than the old token surviving the sign-in.
	await revokeSessionToken(cookies.get(SESSION_COOKIE));

	const token = createSessionToken();
	const now = new Date();
	const device = cookies.get(ALERT_DEVICE_COOKIE);

	const followed = await withConcurrentWriteRetry(
		() =>
			prisma.$transaction(async (tx) => {
				await stillProven?.(tx);
				const temporary = await useTemporaryPassword(tx, userId, now);
				// The reset ended every session, so what is left was opened by this same password.
				if (temporary) {
					await tx.session.updateMany({
						where: { userId, revokedAt: null },
						data: { revokedAt: now }
					});
				}
				const ends = slidingExpiresAt(now, now);
				const changeEnds = new Date(now.getTime() + CHANGE_SESSION_MS);
				const session = await tx.session.create({
					data: {
						userId,
						tokenHash: hashSessionToken(token),
						createdAt: now,
						lastSeenAt: now,
						expiresAt: temporary && changeEnds < ends ? changeEnds : ends,
						browser: origin?.browser ?? null,
						os: origin?.os ?? null
					},
					select: { id: true }
				});
				const followed = await moveDeviceToSession(tx, device, userId, session.id);
				// #1192: the member's own row, committed with the session it records.
				await recordSecurityEvent(tx, userId, 'sign_in', origin);
				return followed;
			}),
		isTransientWriteConflict
	);

	// The cookie lives to the end of the lifetime, not to `expiresAt`: after inactivity the browser
	// still presents it, so the sign-in page can say why (`sessionEndedByInactivity`). It grants
	// nothing once the session has stopped working.
	cookies.set(SESSION_COOKIE, token, getSessionCookieOptions(lifetimeEndsAt(now)));
	if (device && followed) setDeviceCookie(cookies, device, areSecureCookiesEnabled());
	// After the cookie, and never fatal (security review, #1192): a prune lost to a lock is retried
	// by the next sign-in, and the read filters by the same cutoff meanwhile.
	await pruneSecurityEvents(now).catch((caught: unknown) =>
		log({
			event: E.requestFailed,
			attributes: {
				...errorFields(caught),
				[A.httpStatus]: 500,
				[A.errorId]: requestErrorId() ?? crypto.randomUUID()
			}
		})
	);
}

/**
 * The query parameter carrying where a visitor goes once signed in. `requestedPath`, `signInUrl`
 * and `secondFactorUrl` below are its only reader and writers, so a route cannot redirect to it
 * without the check; `src/lib/server/security/redirect-param.spec.ts` fails when any other
 * production line names it, one comment quoting a measured response excepted.
 */
const REDIRECT_PARAM = 'redirectTo';

/** Where a sign-in with no usable target lands. */
const SAFE_DEFAULT = '/';

/** Clause 1. One leading slash and never two, then visible ASCII only: refuses absolute URLs,
 * `//host`, schemes with or without slashes, whitespace, control characters and non-ASCII. */
const SINGLE_SLASH_VISIBLE_ASCII = /^\/(?!\/)[\x21-\x7e]*$/;

/** Clause 2. A browser's URL parser reads a backslash as a slash, so `/\host` is `//host`. Read
 * over the whole value, query included: a value whose query carries a raw backslash, which the
 * parser leaves unencoded there, is refused. The sign-in callers below never reach that case,
 * since `requestedPath` cuts the query off first (#838); the clause stays one test for any other
 * caller. */
const BACKSLASH = /\\/;

/** Clause 3. A dot segment, `%2e` included: resolved, `/.//host` collapses to `//host`. No producer
 * here emits one, since the paths it carries were already resolved by the parser. */
const DOT_SEGMENT = /\/(?:\.|%2e){1,2}(?=\/|$)/i;

/** Clause 4. An encoded slash or backslash. No route here has one in its path, and a decoder
 * downstream could turn either back into a separator. */
const ENCODED_SEPARATOR = /%(?:2f|5c)/i;

/** Clause 5. The path decodes. SvelteKit decodes every request path with `decodeURI` and answers
 * 400 to one that fails (`/%`, `/%zz`, an escape that is not UTF-8), so a target that does not
 * decode lands on an error page rather than on the default. */
function decoded(path: string): string | null {
	try {
		// The decoded value is RETURNED to the caller, never discarded. The production bundler treats
		// `decodeURI` as free of side effects and deleted a bare `decodeURI(path);` from this block,
		// so the build kept every undecodable path while vitest, which runs the source, refused it.
		// Measured 2026-10-01 (#842); `e2e/redirect-target.spec.ts` reads the build and sees it. No
		// predicate on the result either: a second "starts with /" here hid clause 1 from its break.
		return decodeURI(path);
	} catch {
		return null;
	}
}

/**
 * Anti open-redirect (CWE-601): returns `value` unchanged when it is an internal path, and `/`
 * otherwise. Never rewrites: a value is either sent as given or refused.
 *
 * Plain string clauses rather than a URL parser, so that `safeRedirect.spec.ts` can use the WHATWG
 * parser as an oracle that shares nothing with the rule it judges. Clauses 3, 4 and 5 read the
 * path only: the query of a legitimate target can carry `%2F` or `/../` as data.
 */
export function getSafeRedirect(value: string | null): string {
	if (!value || !SINGLE_SLASH_VISIBLE_ASCII.test(value)) return SAFE_DEFAULT;
	if (BACKSLASH.test(value)) return SAFE_DEFAULT;
	const path = value.split(/[?#]/, 1)[0];
	if (DOT_SEGMENT.test(path)) return SAFE_DEFAULT;
	if (ENCODED_SEPARATOR.test(path)) return SAFE_DEFAULT;
	if (decoded(path) === null) return SAFE_DEFAULT;
	return value;
}

/** The target as a path: cut at the first `?` or `#` BEFORE `getSafeRedirect`, which never
 * rewrites. A target saved before #838 still carries the search the user typed, and sending it
 * back would put that search in `Location` again. */
function requestedPath(url: URL): string | null {
	return url.searchParams.get(REDIRECT_PARAM)?.split(/[?#]/, 1)[0] ?? null;
}

/** Sends a visitor who has just signed in, or already was, to the path they asked for if safe. */
export function redirectAfterSignIn(url: URL): never {
	throw redirect(303, getSafeRedirect(requestedPath(url)));
}

/** `/login`, remembering the page a signed-out visitor asked for: its pathname only. The search
 * carries what the user typed (`q`, a category name, a date range, a tag), and this URL reaches
 * the address bar and any proxy access log, so the user retypes it instead (#838). The app-side
 * control for operators without the query string filters in `Caddyfile.example`. */
export function signInUrl(requested: URL): string {
	return `/login?${REDIRECT_PARAM}=${encodeURIComponent(requested.pathname)}`;
}

/** The second-factor step, carrying the target forward as a path, already checked. */
export function secondFactorUrl(url: URL): string {
	const target = getSafeRedirect(requestedPath(url));
	return `/login/verify-totp?${new URLSearchParams({ [REDIRECT_PARAM]: target })}`;
}

export function requireUser(user: AuthUser | null): AuthUser {
	if (!user) throw redirect(303, '/login');
	return user;
}

export function requireAdmin(user: AuthUser | null): AuthUser {
	const authUser = requireUser(user);
	if (authUser.role !== 'ADMIN') {
		// After the role check and after requireUser's redirect: a visitor with no session is not
		// named, and an admin is not refused (L4a).
		logRoleRefused(authUser.id);
		throw error(403, m.admin_error_forbidden());
	}
	return authUser;
}

export async function readSessionUser(token: string | undefined): Promise<AuthUser | null> {
	if (!token) return null;

	const tokenHash = hashSessionToken(token);
	const now = new Date();
	const session = await prisma.session.findUnique({
		where: { tokenHash, ...liveSessionWhere(now) },
		select: {
			id: true,
			tokenHash: true,
			createdAt: true,
			lastSeenAt: true,
			user: {
				select: {
					id: true,
					email: true,
					role: true,
					forcePasswordChange: true,
					totpEnabled: true,
					firstName: true,
					lastName: true
				}
			}
		}
	});
	if (!session) return null;
	if (!safeEqual(tokenHash, session.tokenHash)) return null;

	// Opened by a temporary password, it ends on time however much it is used (#1429).
	if (!session.user.forcePasswordChange) await recordUse(session, now);
	const { firstName, lastName, ...account } = session.user;
	const name = personName({ firstName, lastName });
	return { ...account, ...(name && { name }), sessionId: session.id };
}

/**
 * Why a cookie that resolved to no live session stopped working (L3's `budgetpilot.session.invalid`):
 * `unknown` when no row holds its hash (never issued, rotated away, or its account deleted),
 * `revoked`, `idle` when the inactivity timeout ended it before its lifetime's end, `expired` when
 * the lifetime did. Null for no token and for a session that is live. Dead is the complement of
 * `liveSessionWhere`, evaluated by the engine; idle against expired is read from the row and the
 * lifetime in force, so after a RAISED lifetime a session that reached the old one reads as idle
 * (#940). A cookie copied before a rotation reads as unknown, because rotation overwrites the hash
 * (#939).
 */
export async function deadSessionReason(
	token: string | undefined
): Promise<{ reason: DeadSessionReason; userId?: string } | null> {
	if (!token) return null;
	const tokenHash = hashSessionToken(token);
	const now = new Date();
	const [dead, exists] = await Promise.all([
		prisma.session.findFirst({
			where: { tokenHash, NOT: liveSessionWhere(now) },
			select: {
				userId: true,
				revokedAt: true,
				createdAt: true,
				expiresAt: true,
				user: { select: { forcePasswordChange: true } }
			}
		}),
		prisma.session.count({ where: { tokenHash } })
	]);
	if (!dead) return exists === 0 ? { reason: 'unknown' } : null;
	if (dead.revokedAt !== null) return { reason: 'revoked', userId: dead.userId };
	// One opened by a temporary password ends at its hour, used or not (#1429).
	const idle = !dead.user.forcePasswordChange && dead.expiresAt < lifetimeEndsAt(dead.createdAt);
	const reason = idle ? 'idle' : 'expired';
	return { reason, userId: dead.userId };
}

/**
 * Whether the browser's session ended BECAUSE it went unused, so the sign-in page can say so (#221).
 * One rule with the log's reason: `deadSessionReason` decides, this reads its answer.
 *
 * WHAT IT DISCLOSES, beyond a refusal, to whoever holds the cookie: that no person revoked the
 * session and that its account still exists. `/login` runs no limiter, so a holder of a copied cookie
 * can poll it; the answer turns false when the owner signs in again from that browser or changes
 * the password, which tells them the owner acted. The session itself stays ended, and the reason is
 * what the page exists to give.
 */
export async function sessionEndedByInactivity(token: string | undefined): Promise<boolean> {
	return (await deadSessionReason(token))?.reason === 'idle';
}

/**
 * Records a use of a live session, once its `lastSeenAt` is older than `lastSeenRefreshMs`: the use,
 * and the moment it now stops working (`slidingExpiresAt`). Written only while the session is live,
 * in the same statement (`liveSessionWhere`), so a session that stopped working, or was revoked,
 * since the read above is never moved forward. `updateMany`, so a row deleted in between (an account
 * deleted from another tab) is no error. Two requests landing together both write, milliseconds
 * apart, and both only move `expiresAt` forward.
 */
async function recordUse(session: { id: string; createdAt: Date; lastSeenAt: Date }, now: Date) {
	const elapsed = now.getTime() - session.lastSeenAt.getTime();
	if (elapsed < lastSeenRefreshMs(readIdleTimeoutMs())) return;
	await prisma.session.updateMany({
		where: { id: session.id, ...liveSessionWhere(now) },
		data: { lastSeenAt: now, expiresAt: slidingExpiresAt(session.createdAt, now) }
	});
}

export async function revokeSessionToken(token: string | undefined): Promise<void> {
	if (!token) return;
	await prisma.session.updateMany({
		where: {
			tokenHash: hashSessionToken(token),
			revokedAt: null
		},
		data: {
			revokedAt: new Date()
		}
	});
}

export type { TransactionClient };

/** Prisma's interactive-transaction budget, for a change that runs long (a restore). */
type TransactionOptions = { maxWait?: number; timeout?: number };

/** `accessConfirmedUntil` is what the new token holds: left out, the rotation closes the window. */
type RotationOptions = TransactionOptions & { accessConfirmedUntil?: Date };

/** The session this request arrived on, as the hook resolved it and as the browser presented it. */
function liveSession(sessionId: string, presented: string, now: Date) {
	return { id: sessionId, tokenHash: hashSessionToken(presented), ...liveSessionWhere(now) };
}

/** A session that ended before its change could commit: the request is sent to sign in. */
const sessionEnded = () => redirect(303, '/login');

/** Sends to sign in whoever's session ended since the request arrived: its body may come much later. */
export async function judgeSession(
	tx: TransactionClient,
	{ sessionId }: Pick<AuthUser, 'sessionId'>
): Promise<void> {
	const live = await tx.session.count({
		where: { id: sessionId, ...liveSessionWhere(new Date()) }
	});
	if (live === 0) throw sessionEnded();
}

/**
 * Commits a re-authenticated change TOGETHER with a new token for the session that made it
 * (`v5.0.0-7.2.4`, #249, R3 on #841). Every action in `REAUTH_FACTORS` that keeps its session writes
 * through this, and so does the forced password change: a copy of the cookie taken before the change
 * stops working when it commits, and the browser that made the request is handed the new token.
 *
 * THE ROW IS KEPT, ONLY ITS TOKEN CHANGES. Same id, so the per-session re-authentication counter
 * (#879), the session list and `/logout` keep their subject; same `createdAt`, so rotating never
 * extends the absolute lifetime (`v5.0.0-7.3.2`). A re-authenticated change is a use, so it slides
 * `expiresAt` as any recorded use does (#221).
 *
 * THE ROTATION COMES AFTER THE CHANGE, IN ITS OWN TRANSACTION, a compare-and-set on the token
 * presented that refuses a row revoked or expired since the hook resolved it. So the change and the
 * new token commit together or not at all: a session revoked from another device, or logged out
 * from another tab, before the commit rolls the change back and is sent to sign in; one revoked
 * after it is revoked with its new token, since a revocation names the row; and two requests on one
 * cookie cannot both commit. Rotating any earlier, at the re-authentication, left the whole
 * of the action's work as a window in which a logout could not find the session (the contradiction
 * pass on #249). A re-authentication whose action is then refused changes nothing, the token included.
 *
 * THE ACCESS-CONFIRMATION WINDOW IS WRITTEN BY THE ROTATION ITSELF, so only the new token ever holds
 * the one its proof opened, and every other change closes it: the password it was opened with may be
 * the one that change replaced.
 *
 * A request the same browser sends with the old token while this response is in flight (another
 * tab, a hover preload) is served as signed out, and `handleAuth` leaves the cookie alone, so the
 * new one arrives intact whatever the order. What stays, both inside that one round trip and both
 * the owner racing themselves: a response that never reaches the browser (a native form submitted
 * twice, a proxy timing out a long restore) leaves it holding a token that no longer resolves, and
 * its owner signs in again; and a logout sent from another tab with the replaced token finds no
 * session, so it ends nothing. Closing either needs the previous token kept on the row. The busy
 * state that would prevent the double submit is #883's.
 */
export async function commitWithRotatedToken<T>(
	user: Pick<AuthUser, 'sessionId'>,
	cookies: Cookies,
	change: (tx: TransactionClient) => Promise<T>,
	options?: RotationOptions
): Promise<T> {
	const presented = cookies.get(SESSION_COOKIE);
	if (!presented) throw sessionEnded();
	const token = createSessionToken();

	// Retried WHOLE when the engine aborts it: two sessions of one account revoking each other at
	// once lock the two rows in opposite orders, and PostgreSQL or MariaDB answers one side with a
	// deadlock. Run again, that side's compare-and-set sees the other's revocation and is sent to
	// sign in, which is the answer it should have had; without the retry it was a 500.
	const { result, cookieExpires } = await withConcurrentWriteRetry(
		() =>
			rotateWithin(
				user.sessionId,
				presented,
				token,
				change,
				cookies.get(ALERT_DEVICE_COOKIE),
				options
			),
		isTransientWriteConflict
	);

	cookies.set(SESSION_COOKIE, token, getSessionCookieOptions(cookieExpires));
	return result;
}

/** One attempt of `commitWithRotatedToken`: the change, then the compare-and-set, one transaction. */
function rotateWithin<T>(
	sessionId: string,
	presented: string,
	token: string,
	change: (tx: TransactionClient) => Promise<T>,
	deviceId: string | undefined,
	{ accessConfirmedUntil, ...options }: RotationOptions = {}
): Promise<{ result: T; cookieExpires: Date }> {
	return prisma.$transaction(async (tx) => {
		const result = await change(tx);
		// `createdAt` never changes, so reading it first judges nothing: the update below stays the
		// ONLY place the session is judged live. A read ahead of it with the same predicate would
		// answer first in every test and leave this one unexercised (break B11).
		const row = await tx.session.findUnique({
			where: { id: sessionId },
			select: { createdAt: true }
		});
		if (!row) throw sessionEnded();
		const now = new Date();
		const { count } = await tx.session.updateMany({
			where: liveSession(sessionId, presented, now),
			data: {
				tokenHash: hashSessionToken(token),
				lastSeenAt: now,
				expiresAt: slidingExpiresAt(row.createdAt, now),
				accessConfirmedUntil: accessConfirmedUntil ?? null
			}
		});
		// Thrown inside the transaction, so the change above is rolled back with it.
		if (count !== 1) throw sessionEnded();
		// After the update, which waits for a `commitWithLiveSession` still writing on this session: any
		// earlier, the browser it adds would not be seen.
		await dropCopiedDevices(tx, sessionId, deviceId);
		return { result, cookieExpires: lifetimeEndsAt(row.createdAt) };
	}, options);
}

/**
 * For a change that asks for no proof but waits on something outside before it writes: commits it only
 * if the token presented is still the session's own. The session is claimed as the transaction's FIRST
 * statement, so a revocation or a rotation either came before and is seen here, or waits for this
 * change and then sees what it wrote.
 */
export async function commitWithLiveSession<T>(
	user: Pick<AuthUser, 'sessionId'>,
	cookies: Cookies,
	change: (tx: TransactionClient) => Promise<T>
): Promise<T> {
	const presented = cookies.get(SESSION_COOKIE);
	if (!presented) throw sessionEnded();
	return withConcurrentWriteRetry(
		() =>
			prisma.$transaction(async (tx) => {
				// The value written is the one matched: it only takes the row's lock.
				const { count } = await tx.session.updateMany({
					where: liveSession(user.sessionId, presented, new Date()),
					data: { revokedAt: null }
				});
				if (count !== 1) throw sessionEnded();
				return change(tx);
			}),
		isTransientWriteConflict
	);
}

/**
 * The same guarantee for the one re-authenticated change that ends its own session, deleting the
 * account: the session is claimed (revoked by the same compare-and-set) as the transaction's FIRST
 * statement, since the change itself deletes the row a later check would read. A session that ended
 * before the claim deletes nothing. The caller clears the cookie.
 */
export async function commitEndingSession<T>(
	user: Pick<AuthUser, 'sessionId'>,
	cookies: Cookies,
	change: (tx: TransactionClient) => Promise<T>
): Promise<T> {
	const presented = cookies.get(SESSION_COOKIE);
	if (!presented) throw sessionEnded();

	// Retried whole on an engine abort, for the reason `commitWithRotatedToken` gives.
	return withConcurrentWriteRetry(
		() =>
			prisma.$transaction(async (tx) => {
				const now = new Date();
				const { count } = await tx.session.updateMany({
					where: liveSession(user.sessionId, presented, now),
					data: { revokedAt: now }
				});
				if (count !== 1) throw sessionEnded();
				return change(tx);
			}),
		isTransientWriteConflict
	);
}

/**
 * Ends the session this request arrived on, by its ROW, which is what `/logout` means. By the row and
 * not by the token presented: a logout that started before a concurrent re-authentication committed
 * carries a token that no longer matches once it has, and a match on the token would then end
 * nothing while the other tab's response signed the browser back in (the contradiction pass on #249).
 */
export async function revokeSession(sessionId: string): Promise<void> {
	await prisma.session.updateMany({
		where: { id: sessionId, revokedAt: null },
		data: { revokedAt: new Date() }
	});
}

/**
 * A sign-in step whose proof no longer holds: the password it verified was changed, two-factor was
 * turned on or off (#949), or the challenge it opened was ended, before it could write (#923).
 * Answered as the step's ordinary refusal, never as an error page.
 */
export class SignInSuperseded extends Error {
	constructor() {
		super('The sign-in was superseded before it could complete');
	}
}

/** What a password step read about how the account signs in, and then proved or acted on. */
export interface SignInFactors {
	/** The hash the password was compared against. */
	passwordHash: string;
	/** Whether the step went on to ask for a code (true) or to write a session (false). */
	totpEnabled: boolean;
}

/**
 * Asserts, inside the transaction that writes what a password step proved, that the account still
 * signs in the way the step read it would: the same password (#923) and the same answer to whether
 * a code is asked (#949). A compare-and-set on the User row rather than a read: it locks the row
 * against a concurrent change to either, so whichever commits second sees the first. A change to
 * either that leaves a different value, committed while the comparison ran, makes it throw
 * `SignInSuperseded` (two-factor turned off and on again inside one comparison compares equal, and
 * the code step then asks for the new secret's code); one committing after it waits, then ends
 * what this step wrote (`endPendingSignIns`,
 * `revokeSessionsOtherThan`). Without the second column, two-factor turned on during the comparison
 * left a session proven by the password alone, written after the enrolment had ended every other
 * one. The write stores the value already there.
 */
export async function signInFactorsStillCurrent(
	tx: TransactionClient,
	userId: string,
	read: SignInFactors
): Promise<void> {
	const { count } = await tx.user.updateMany({
		where: { id: userId, passwordHash: read.passwordHash, totpEnabled: read.totpEnabled },
		data: { passwordHash: read.passwordHash }
	});
	if (count !== 1) throw new SignInSuperseded();
}

/**
 * Revokes every unrevoked session of the account except the one this request arrived on, idle or
 * past its lifetime included (none can come back afterwards, whatever the timeout): « log out
 * other sessions », every password change, and turning two-factor on or off (#949). Sign-ins
 * waiting at their code step end first (`endPendingSignIns`, #923). Identified by the session's ID,
 * never by comparing token hashes: the request's own token is replaced in the same transaction,
 * and a predicate written against a token hash revokes the caller's own session the moment the two
 * orders meet (measured on #249, CONTEXT.md « Session, and its token »).
 *
 * The account's access tokens end with them (#1523): whoever could sign in could have made one.
 */
export async function revokeSessionsOtherThan(
	client: TransactionClient,
	user: Pick<AuthUser, 'id' | 'sessionId'>
) {
	await endPendingSignIns(client, user.id);
	const { count } = await client.session.updateMany({
		where: { userId: user.id, revokedAt: null, id: { not: user.sessionId } },
		data: { revokedAt: new Date() }
	});
	return { count, tokens: await revokeAllAccessTokens(client, user.id) };
}

const liveSessionsOf = ({ id }: Pick<AuthUser, 'id'>) => ({
	userId: id,
	...liveSessionWhere(new Date())
});

export const countLiveSessions = (user: Pick<AuthUser, 'id'>, most: number) =>
	prisma.session.count({ where: liveSessionsOf(user), take: most });

const LAST_USED_FIRST = [{ lastSeenAt: 'desc' as const }, { id: 'desc' as const }];

/**
 * The account's live sessions, for the member to view and end (`ASVS v5.0.0-7.5.2`): this one
 * first, then the last recorded use. Ended ones are left out: nothing can be done about them. No token
 * hash leaves here. `lastSeenAt` is late by up to `lastSeenRefreshMs`: true as « active on that day »,
 * not as « last used that day » when the last use fell just after midnight.
 */
export async function listLiveSessions(
	user: Pick<AuthUser, 'id' | 'sessionId'>,
	{ skip, take }: { skip: number; take: number } = { skip: 0, take: SUMMARY_ROWS },
	among: { id?: { in: string[] } } = {}
) {
	const live = liveSessionsOf(user);
	const read = (id: { equals: string } | { not: string }, skip: number, take: number) =>
		prisma.session.findMany({
			where: { ...live, AND: [among, { id }] },
			select: { id: true, createdAt: true, lastSeenAt: true, browser: true, os: true },
			orderBy: LAST_USED_FIRST,
			skip,
			take
		});
	// By the row the hook resolved, never by the cookie: a re-authentication earlier in this same
	// request has rotated the token, and the hash the browser presented matches no row any more.
	const first = skip === 0 ? await read({ equals: user.sessionId }, 0, 1) : [];
	// A later page is read past this session, which the first one shows.
	const others = await read({ not: user.sessionId }, Math.max(0, skip - 1), take - first.length);
	return [...first, ...others].map(({ id, createdAt, lastSeenAt, ...stored }) => ({
		id,
		createdAt,
		lastSeenAt,
		...readDevice(stored),
		isCurrent: id === user.sessionId
	}));
}

/** Every live session, a page at a time (#1911), found by the device as the list names it. */
export function liveSessionsPage(
	user: Pick<AuthUser, 'id' | 'sessionId'>,
	asked: { search: string; page: string | null }
) {
	return namedPage(asked, {
		count: (most) => countLiveSessions(user, most),
		names: async () => {
			const found = await prisma.session.findMany({
				where: liveSessionsOf(user),
				select: { id: true, browser: true, os: true },
				orderBy: LAST_USED_FIRST
			});
			const mine = found.filter(({ id }) => id === user.sessionId);
			return [...mine, ...found.filter(({ id }) => id !== user.sessionId)];
		},
		textsOf: (session) => [sessionDeviceLabel(readDevice(session))],
		read: (among, window) => listLiveSessions(user, window, among)
	});
}

export function clearSessionCookie(cookies: Cookies): void {
	cookies.delete(SESSION_COOKIE, { path: '/' });
}

/**
 * Asks the browser to forget this origin when a session ends (#1191, ASVS v5.0.0-14.3.1). It is the
 * second line: the page the member signs out FROM enters the back/forward cache after this answer
 * has been handled, so only the hook's `no-store` covers that one (measured in Chromium).
 * `"storage"` holds nothing of ours today and covers what a later change adds. Never `"cookies"`: it
 * would clear the whole registered domain, so every other service self-hosted beside this one, and
 * this browser's language and theme.
 *
 * Browsers honour it on HTTPS and localhost only.
 */
export function clearSiteData(setHeaders: (headers: Record<string, string>) => void): void {
	setHeaders({ 'Clear-Site-Data': '"cache", "storage"' });
}

function safeEqual(left: string, right: string): boolean {
	const leftBuffer = Buffer.from(left);
	const rightBuffer = Buffer.from(right);
	return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}
