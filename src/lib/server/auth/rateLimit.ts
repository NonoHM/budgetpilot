import { SETTINGS } from '$lib/server/env/settings';
import { createHmac } from 'node:crypto';
import { env } from '$env/dynamic/private';
import { prisma } from '$lib/server/db';
import { readIntegerSetting } from '$lib/server/env/readSetting';
import { readOperatorBound, reportBoundDeparture } from '$lib/server/env/operatorBound';
import { OperatorFacingError } from '$lib/server/operatorFacingError';
import { readRateLimitSecret } from '$lib/server/auth/rateLimitSecret';
import { isTrustedProxyAddress, rateLimitAddressKey } from '$lib/server/net/clientAddress';
import { log } from '$lib/server/logging';
import { EVENT } from '$lib/server/logging/names';
// Order kept on purpose: with the secret assertion first and a name after it on the next line,
// gitleaks' generic-api-key rule reads that name as a secret value (as in logging/pseudonym.ts).
import {
	rateLimitIpv6PrefixBits,
	assertRateLimitSecretConfigured
} from '$lib/server/auth/rateLimitConfig';
import type { RateLimitCounter } from '$lib/server/logging/events';

const WINDOW_MS = 15 * 60 * 1000;
// REAUTH is deliberately shorter than the 15-minute LOGIN/etc window. Every REAUTH action sits
// BEHIND a valid session (`REAUTH_FACTORS` in reauth.ts lists them), so the limiter is secondary
// containment, not the front-line gate, and its real job is only to keep a session-holder from
// grinding the password/TOTP unboundedly. Where the password is asked, security is
// dominated by bcrypt (slow), so 5 tries per 5-minute sliding window loses no protection versus 15
// minutes: it only shortens a session's self-inflicted lockout. Where a code alone passes (the
// `one-factor` actions), this rate IS the bound: 3 codes valid at once in 10^6 is about 0.4 % a day
// for a thief already holding the session's cookie, whose gain is logging the owner out. Because only
// FAILED attempts are recorded and the window slides, a counter tripped by its own session clears in
// ~5 minutes with no admin. Two conditions, both on `isReauthRateLimited` below (#879): the budget
// holds for attempts made one after another (a concurrent burst exceeds it, #714,
// except through `claimReauthAttempt`), and a thief
// holding a copy of the session's cookie can keep it tripped, which logging out ends.
const REAUTH_WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
/** A search and its price are two: enough to enter a whole portfolio, too few for one member to get
 * the server's address refused by the source. It does not guard EODHD's free plan, whose day is
 * twenty requests: a fixed cap that low would hold back the paid ones, so the documentation says it. */
const PRICE_LOOKUPS = 40;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Of codes, and of the reset links one visitor sends to one address (#2029). The larger one is for an address too, and for what one visitor sends at sign-up (#2030). */
const MAIL_CODES_PER_DAY = 10;
const RESET_MAILS_PER_DAY = 30;
/** Mails that say what an account did (#2031), to one address: of changes, and of sign-ins apart. */
const SECURITY_MAILS_PER_DAY = 20;
/** Kinds counted over a day, so their rows are kept that long. */
const DAILY_KINDS: AttemptKind[] = ['MAIL_CODE', 'RESET_MAIL', 'SECURITY_MAIL'];
/**
 * Every new password judged counts, refused ones included, so five would stop somebody whose first
 * choices are too common, on a forced change that has no other way in. Twenty is about a second of
 * the thread (40 ms of scrypt each) per session and window.
 */
export const PASSWORD_CHANGE_MAX_ATTEMPTS = 20;

/**
 * The import doors carry their own maximum, and it is deliberately far above the authentication one.
 *
 * Five per fifteen minutes is right for a password and wrong for statements. A household importing a
 * year of monthly statements across three accounts uploads roughly three dozen files in one sitting,
 * and a limiter that refuses that has traded a denial of service for a denial of the product. Sixty
 * per fifteen minutes clears any plausible honest batch with room over, and still caps a grinder at
 * four uploads a minute.
 *
 * This is a judgement against a usage figure, not a derivation, and it is written down here so the
 * next person changing it knows which number it was chosen against.
 *
 * It is the DEFAULT of `IMPORT_RATE_LIMIT_MAX_ATTEMPTS`, read by `resolveImportMaxAttempts` below.
 * An operator who sets nothing gets exactly this, so making it configurable changed no install.
 */
export const IMPORT_DEFAULT_MAX_ATTEMPTS = SETTINGS.IMPORT_RATE_LIMIT_MAX_ATTEMPTS.default;

/**
 * The value above which a configured import limit is REFUSED at boot rather than clamped.
 *
 * WHAT A CEILING ON A RATE LIMITER HAS TO ANSWER is what an attacker gains by retrying. At the
 * import doors the answer is narrow: every door sits behind a session, a refusal says nothing about
 * anyone else's data, and nothing secret is being guessed. The one thing a retry buys is SERVER
 * TIME, so the ceiling is set against time, and the time is already measured next door:
 * `import/zipBounds.ts` records an .xlsx parse holding the only thread for 340 ms at its default
 * bound and 1054 ms at its own ceiling. Nothing serialises imports (#283), so this limiter is the
 * only thing bounding how much of that one account can buy per window.
 *
 *   attempts per 15 min | thread held at 340 ms | thread held at 1054 ms
 *   60 (default)        |  20 s  ( 2 %)         |  63 s  ( 7 %)
 *   240 (ceiling)       |  82 s  ( 9 %)         | 253 s  (28 %)
 *   854                 | 290 s  (32 %)         | 900 s (100 %)
 *
 * 240 keeps the worst case, one account on one address uploading the most expensive file the
 * configuration allows as fast as the limiter permits, to 28 % of the window, so nearly three
 * quarters of the server's time stays with everyone else. Near 854 the same account holds the
 * thread for the whole window, and the limiter stops being an availability control at all. The
 * ceiling is four times the default, which is sixteen uploads a minute, well past any batch a
 * person uploads by hand.
 *
 * Refused rather than clamped for the reason `backup/parseBounds.ts` gives: a security limit an
 * operator can raise is a limit an operator can remove, and a clamp reads as configured while
 * something else is in force.
 */
export const IMPORT_MAX_ATTEMPTS_CEILING = SETTINGS.IMPORT_RATE_LIMIT_MAX_ATTEMPTS.max;

/**
 * The honest batch the default was chosen against, quoted so the boot warning can say what a
 * lowered limit starts refusing: a year of monthly statements across three accounts.
 */
export const HONEST_IMPORT_BATCH_ATTEMPTS = 36;

export const IMPORT_MAX_ATTEMPTS_ENV = 'IMPORT_RATE_LIMIT_MAX_ATTEMPTS';

/**
 * Reads the configured import limit, or throws. Read per call rather than cached at import, matching
 * `resolveCsvMaxColumns` and `resolveBackupMaxJsonNodes`. It THROWS on a bad value rather than
 * falling back, because a fallback would mean the limit in force is not the one configured.
 */
export function resolveImportMaxAttempts(): number {
	const attempts = readOperatorBound({
		name: IMPORT_MAX_ATTEMPTS_ENV,
		fallback: IMPORT_DEFAULT_MAX_ATTEMPTS,
		purpose:
			'It bounds how many uploads the import pages accept per account, and per address, in 15 minutes.'
	});

	if (attempts > IMPORT_MAX_ATTEMPTS_CEILING) {
		throw new OperatorFacingError(
			`${IMPORT_MAX_ATTEMPTS_ENV}=${attempts} is above the hard ceiling of ${IMPORT_MAX_ATTEMPTS_CEILING}. This is a rate limit on expensive work: at the ceiling, one account uploading the most expensive spreadsheet the configuration allows can already hold the server for about a quarter of every 15 minutes. The value is refused rather than clamped so that a limit you set is the limit that runs. The number and the measurements that chose it are in src/lib/server/auth/rateLimit.ts.`
		);
	}

	return attempts;
}

/**
 * Boot check, called from the boot collector beside the other bounds. Refuses to start on an
 * out-of-range value, and reports any departure from the default in both directions.
 */
export function assertImportRateLimitConfigured(): void {
	const attempts = resolveImportMaxAttempts();
	// Below a year of monthly statements across three accounts, a household importing in one sitting
	// is told to wait rather than that a limit was lowered.
	reportBoundDeparture(
		IMPORT_MAX_ATTEMPTS_ENV,
		attempts,
		IMPORT_DEFAULT_MAX_ATTEMPTS,
		attempts < HONEST_IMPORT_BATCH_ATTEMPTS
	);
}

// The secret is read lazily rather than at module load. It used to throw from this module's
// top-level body, which is why hooks.server.ts imported it for its side effect alone — and why
// the order in which an operator meets the three secret failures was a property of the production
// chunk graph rather than of the source (source order there was rateLimit then crypto; the
// published image threw TOTP_ENCRYPTION_KEY first). assertRateLimitSecretConfigured is called from
// the boot collector instead, which reports every problem at once. The lazy read keeps the failure
// loud for a direct import that never ran boot: the first hashed key throws with the same message
// rather than silently keying on undefined.
// Both live in `rateLimitConfig.ts`, which a spec mocking this module does not replace: the log's
// pseudonyms read them too, and a stubbed limiter must not take the log's key with it.
export { rateLimitIpv6PrefixBits, assertRateLimitSecretConfigured };

let cachedHashSecret: string | undefined;

function hashSecret(): string {
	if (cachedHashSecret === undefined) {
		cachedHashSecret = readRateLimitSecret(env);
	}
	return cachedHashSecret;
}

type AttemptKind =
	| 'LOGIN'
	| 'REGISTER'
	| 'INVITE'
	| 'MFA'
	| 'MFA_RECOVERY'
	| 'BANK_SYNC_START'
	| 'REAUTH'
	| 'PASSWORD_CHANGE'
	| 'PASSWORD_RESET'
	| 'RESET_MAIL'
	| 'SECURITY_MAIL'
	| 'IMPORT'
	| 'ALERT_PUSH'
	| 'MAIL_TEST'
	| 'MAIL_CODE'
	| 'EMAIL_CODE'
	| 'PRICE_LOOKUP'
	| 'EXPORT';

function windowMsForKind(kind: AttemptKind): number {
	if (DAILY_KINDS.includes(kind)) return DAY_MS;
	return kind === 'REAUTH' ? REAUTH_WINDOW_MS : WINDOW_MS;
}

function maxAttemptsForKind(kind: AttemptKind): number {
	if (kind === 'IMPORT') return resolveImportMaxAttempts();
	if (kind === 'EXPORT') return readIntegerSetting('BP_EXPORTS_PER_15_MINUTES');
	if (kind === 'MAIL_CODE') return MAIL_CODES_PER_DAY;
	if (kind === 'RESET_MAIL') return RESET_MAILS_PER_DAY;
	if (kind === 'SECURITY_MAIL') return SECURITY_MAILS_PER_DAY;
	if (kind === 'PRICE_LOOKUP') return PRICE_LOOKUPS;
	return kind === 'PASSWORD_CHANGE' ? PASSWORD_CHANGE_MAX_ATTEMPTS : MAX_ATTEMPTS;
}

function hashRateLimitKey(value: string): string {
	return createHmac('sha256', hashSecret()).update(value.trim().toLowerCase()).digest('hex');
}

/**
 * The one hashing of the ADDRESS dimension, for counting and for recording alike: an IPv6 client is
 * keyed by its prefix (`BP_RATE_LIMIT_IPV6_PREFIX`, read per call), because every address inside
 * the prefix it was given is the same subscriber. See `rateLimitAddressKey`.
 */
function hashAddress(ip: string): string {
	return hashRateLimitKey(rateLimitAddressKey(ip, rateLimitIpv6PrefixBits()));
}

/**
 * At least one key, by type: no key would be no counter, and a limiter that never refuses.
 * `subject` is stored in the `emailHash` column whatever it is.
 */
type RateLimitKeys = { ip: string; subject?: string } | { ip?: undefined; subject: string };

/**
 * A refused attempt, and which of its counters was full. `subject` is the email for LOGIN, the
 * account (an authenticator code) or the challenge (a recovery code) for MFA, and the session for
 * REAUTH: a refusal on it alone is not the client's doing, so
 * the authentication event says so (L3; an attacker filling a victim's email counter refuses the
 * victim too). REGISTER and INVITE count only the address, REAUTH only the session.
 */
export interface RateLimitTrip {
	counter: RateLimitCounter;
}

/**
 * Each key passed is one counter, and the attempt is refused when ANY reaches the maximum; the
 * answer names which. Which keys a kind passes is decided by its exported wrapper below, never here.
 */
async function tripOf(
	kind: AttemptKind,
	keys: RateLimitKeys,
	countsOwnRow = false
): Promise<RateLimitTrip | null> {
	// The type above cannot see a cast: a key that is `undefined` at run time would leave no counter,
	// and no counter reads as « under the limit ». Refused, never let through.
	if (keys.subject === undefined && keys.ip === undefined) {
		throw new Error(`rate limiter called with no key for ${kind}`);
	}
	const windowStart = new Date(Date.now() - windowMsForKind(kind));
	// A count that already holds the caller's own row may reach the maximum, never exceed it.
	const max = maxAttemptsForKind(kind) + (countsOwnRow ? 1 : 0);
	const full = async (where: { emailHash: string } | { ipHash: string }) =>
		(await prisma.loginAttempt.count({
			where: { ...where, kind, createdAt: { gte: windowStart } }
		})) >= max;
	const [subjectFull, addressFull] = await Promise.all([
		keys.subject === undefined ? false : full({ emailHash: hashRateLimitKey(keys.subject) }),
		keys.ip === undefined ? false : full({ ipHash: hashAddress(keys.ip) })
	]);
	if (subjectFull && addressFull) return { counter: 'both' };
	if (subjectFull) return { counter: 'subject' };
	if (addressFull) return { counter: 'address' };
	return null;
}

async function recordAttempt(kind: AttemptKind, ip: string, email?: string): Promise<void> {
	const ipHash = hashAddress(ip);
	const emailHash = email !== undefined ? hashRateLimitKey(email) : null;
	await Promise.all([
		prisma.loginAttempt.create({ data: { emailHash, ipHash, kind } }),
		deleteExpiredAttempts()
	]);
}

function deleteExpiredAttempts() {
	const before = (ageMs: number) => ({ lt: new Date(Date.now() - ageMs) });
	return prisma.loginAttempt.deleteMany({
		where: {
			OR: [
				{ kind: { notIn: DAILY_KINDS }, createdAt: before(WINDOW_MS * 4) },
				{ createdAt: before(DAY_MS) }
			]
		}
	});
}

/** An attempt admitted by `claimAttempt`: its row is in the table until `settleAttempt` decides. */
export interface AttemptClaim {
	id: string;
	/** Gives back the place a password check holds (`claimLoginAttempt`). */
	release?: () => void;
}

/**
 * Check and record as ONE decision, for the sign-in steps and the one-factor actions, so a concurrent burst cannot pass it
 * (#714). `tripOf` then `recordAttempt` let every request of a burst read « under the limit » before
 * any of them wrote its row. Here the row is written FIRST, and the decision is a count that holds
 * it: each admitted row is committed before its own count, so the k-th request admitted counts at
 * least k rows and at most the maximum are admitted per window, whatever the concurrency. A refused
 * request deletes only its own row, so a burst can be refused more than it strictly needs, never
 * admitted more. The plain `tripOf` first keeps a flood on a full counter to reads, as before.
 *
 * Django-axes, Laravel and Devise make the RECORD atomic and leave the check an earlier read, which
 * keeps the race (read at pinned commits, cited in the commit that introduced this function); the
 * figure, a burst of 15 with all 15 judged, is `signInAttemptBudget.db-smoke.ts`.
 *
 * Every claim is settled by the caller, in a `finally`: kept when the credential was wrong, released
 * otherwise, so a correct sign-in costs nothing, as it did when only failures were recorded. The one
 * exception fails closed: when the database throws between the insert and the release (the recount
 * here, or the release delete itself), the row stays and counts as a failure for the window.
 */
async function claimAttempt(
	kind: AttemptKind,
	keys: { ip: string; subject: string },
	counted: RateLimitKeys = keys
): Promise<{ trip: RateLimitTrip } | { claim: AttemptClaim }> {
	const full = await tripOf(kind, counted);
	if (full) return { trip: full };
	const row = await prisma.loginAttempt.create({
		data: { kind, ipHash: hashAddress(keys.ip), emailHash: hashRateLimitKey(keys.subject) },
		select: { id: true }
	});
	const trip = await tripOf(kind, counted, true);
	if (!trip) return { claim: row };
	await prisma.loginAttempt.deleteMany({ where: { id: row.id } });
	return { trip };
}

/** Keeps the claim's row when the credential was wrong; deletes it otherwise. */
export async function settleAttempt(claim: AttemptClaim, credentialWrong: boolean): Promise<void> {
	claim.release?.();
	if (credentialWrong) await deleteExpiredAttempts();
	else await prisma.loginAttempt.deleteMany({ where: { id: claim.id } });
}

let hiddenAddressReported = false;

/**
 * How many passwords are checked at once for visitors who arrive under a proxy's address. An
 * invented email has a fresh counter every time, so without the address nothing else bounds the
 * bcrypt work a stranger asks for. Two of the four threads Node checks passwords on, so the visitors
 * whose address does arrive keep the other two. Unlike a count over a window, it holds nobody out
 * once the burst stops. Per process, as the threads are.
 */
const HIDDEN_ADDRESS_MAX_CHECKS = 2;
let hiddenAddressChecks = 0;

/**
 * The counters of a sign-in step: the account's, and the address's when the address is a visitor's.
 *
 * An address that is a trusted proxy is the same for every visitor behind it, so a counter on it is
 * one that any stranger fills for all of them: five wrong passwords every quarter of an hour, and
 * nobody signs in, right password included (#1435; ASVS v5.0.0-6.1.1, « prevent malicious account
 * lockout »). The account's own counter still bounds guessing, and is the only one ASP.NET Identity
 * and Devise have. What is given up: guesses spread over many accounts from behind that proxy are
 * bounded by five per account alone, so the operator is told, once per start.
 *
 * Sign-in only. REGISTER and INVITE have no other counter, and a recovery code's other counter
 * starts again with each sign-in (`claimMfaAttempt`): without the address they would have no bound.
 */
function signInCounters(keys: { ip: string; subject: string }): RateLimitKeys {
	if (!isTrustedProxyAddress(keys.ip)) return keys;
	if (!hiddenAddressReported) {
		hiddenAddressReported = true;
		log({ event: EVENT.configClientAddressHidden, attributes: {} });
	}
	return { subject: keys.subject };
}

/**
 * The password step: counted per posted email and per address (`signInCounters`), or, without an
 * address, per posted email and a few at a time.
 */
export async function claimLoginAttempt(
	email: string,
	ip: string
): Promise<{ trip: RateLimitTrip } | { claim: AttemptClaim }> {
	const keys = { ip, subject: email };
	const counted = signInCounters(keys);
	if (counted === keys) return claimAttempt('LOGIN', keys);

	if (hiddenAddressChecks >= HIDDEN_ADDRESS_MAX_CHECKS) return { trip: { counter: 'address' } };
	hiddenAddressChecks += 1;
	const release = () => void (hiddenAddressChecks -= 1);
	try {
		const attempt = await claimAttempt('LOGIN', keys, counted);
		if ('claim' in attempt) return { claim: { ...attempt.claim, release } };
		release();
		return attempt;
	} catch (error) {
		release();
		throw error;
	}
}

export async function isRegisterRateLimited(ip: string): Promise<RateLimitTrip | null> {
	return tripOf('REGISTER', { ip });
}

export async function recordRegisterAttempt(ip: string): Promise<void> {
	await recordAttempt('REGISTER', ip);
}

export async function isInviteRateLimited(ip: string): Promise<RateLimitTrip | null> {
	return tripOf('INVITE', { ip });
}

export async function recordInviteAttempt(ip: string): Promise<void> {
	await recordAttempt('INVITE', ip);
}

/**
 * The code step, by the kind of code typed. Both kinds also count the address, an authenticator code
 * only when it is a visitor's (`signInCounters`).
 *
 * - An authenticator code is counted per ACCOUNT. It used to be counted per challenge, and every
 *   correct password opens a new challenge, so whoever knew the password could guess codes without
 *   bound by signing in again from another address. Keyed on the user, as Django-otp, Laravel
 *   Fortify, ASP.NET Identity and Devise all key it, and no new sign-in resets it.
 * - A recovery code, or anything matching neither shape, is counted per CHALLENGE and per address
 *   under a kind of its own, `MFA_RECOVERY`, so no wrong authenticator code fills either of its
 *   counters: whoever holds the password can fill the account's budget and keep doing so, and the
 *   recovery code is then the owner's way back in, to change the password (owner's ruling,
 *   2026-10-30). ASP.NET Identity does not limit recovery codes at all and Django-otp throttles
 *   them on their own device; guessing one stays infeasible here, each carrying 40 random bits.
 *   The address counter stays, by choice: without it each correct password opens a free challenge
 *   and recovery guesses from one address are unbounded. Its cost is that a password holder on the
 *   owner's own network can fill it with wrong RECOVERY codes for a window; from any other network
 *   the owner's recovery code is unaffected.
 */
export async function claimMfaAttempt(
	code: { factor: 'totp'; userId: string } | { factor: 'recovery_code'; challengeId: string },
	ip: string
) {
	if (code.factor === 'recovery_code') {
		return claimAttempt('MFA_RECOVERY', { ip, subject: code.challengeId });
	}
	const keys = { ip, subject: code.userId };
	return claimAttempt('MFA', keys, signInCounters(keys));
}

// Consent-start actions (start/renew) each trigger an outbound call to the bank
// provider (createConnection). Limited by IP AND by hashed userId, same rationale
// as MFA: an authenticated account can't be used to hammer the provider from a
// single IP, nor from many IPs on a single account.
export async function isBankSyncStartRateLimited(
	userId: string,
	ip: string
): Promise<RateLimitTrip | null> {
	return tripOf('BANK_SYNC_START', { ip, subject: userId });
}

export async function recordBankSyncStartAttempt(userId: string, ip: string): Promise<void> {
	await recordAttempt('BANK_SYNC_START', ip, userId);
}

// A test message to a push service (#1458) is an outbound call too: same keys, same reason.
// Checked and recorded at once, so a burst cannot pass, and never given back: each one was sent.
export async function claimAlertPushTest(
	userId: string,
	ip: string
): Promise<RateLimitTrip | null> {
	return claimOutboundTest('ALERT_PUSH', userId, ip);
}

/** A test or a code through the operator's mail server (#1735), counted the same way, together. */
export async function claimMailTest(userId: string, ip: string): Promise<RateLimitTrip | null> {
	return claimOutboundTest('MAIL_TEST', userId, ip);
}

/**
 * A code to an address a member typed. On top of the quarter of an hour, a day's worth for the member
 * and for the address: without it one member could fill a stranger's mailbox, or guess at a code
 * (five tries each) for as long as they like. The account's own address counts for its member only,
 * so nobody else can use it up.
 */
export async function claimMailCode(
	userId: string,
	address: { foreign: string } | 'own',
	ip: string
): Promise<(RateLimitTrip & { daily: boolean }) | null> {
	const short = await claimMailTest(userId, ip);
	if (short) return { ...short, daily: false };
	const subjects = address === 'own' ? [userId] : [userId, `to:${address.foreign}`];
	for (const subject of subjects) {
		const claimed = await claimAttempt('MAIL_CODE', { ip, subject }, { subject });
		if ('trip' in claimed) return { ...claimed.trip, daily: true };
	}
	return null;
}

/**
 * A code about to leave for an address typed at sign-up (#2030), by somebody with no account: a day's
 * worth for the visitor to this address, for the visitor to any, and for the address. Nobody fills a
 * mailbox, and one visitor cannot use up what an address gets. Behind a proxy that hides them, all
 * visitors look like one (`signInCounters`): there the address alone counts for the day, or one stranger would
 * close sign-ups to everybody until tomorrow.
 *
 * And five in a quarter of an hour, as REGISTER allows, but claimed: requests sent together all pass
 * that one, which reads before it writes, and each would mail somebody else.
 */
export async function claimSignUpMail(email: string, ip: string): Promise<RateLimitTrip | null> {
	const visitor = `sign-up:${hashAddress(ip)}`;
	const own = [
		['MAIL_CODE', `${visitor}:${email}`],
		['RESET_MAIL', visitor]
	] as const;
	for (const [kind, subject] of [
		['MAIL_TEST', visitor] as const,
		...(isTrustedProxyAddress(ip) ? [] : own),
		['RESET_MAIL', `sign-up:${email}`] as const
	]) {
		const claimed = await claimAttempt(kind, { ip, subject }, { subject });
		if ('trip' in claimed) return claimed.trip;
	}
	return null;
}

/** One try at the code sent to an address (#2030), five for each code. */
export async function claimEmailCodeTry(code: string, ip: string) {
	return claimAttempt('EMAIL_CODE', { ip, subject: code }, { subject: code });
}

/** Asks a second from visitors whose address is hidden: an invented email has a fresh counter each time. */
const HIDDEN_RESETS_PER_SECOND = 10;
let hiddenResets = 0;

/**
 * A reset link asked for (#2029), by somebody not signed in. Counted per visitor, and not per email,
 * which any stranger could then fill to keep its owner out (ASVS v5.0.0-6.1.1). A visitor whose
 * address does not arrive is counted per email, as at sign-in (`signInCounters`). Never looks the
 * account up, so a refusal says nothing about it.
 */
export async function claimPasswordReset(email: string, ip: string): Promise<RateLimitTrip | null> {
	const keys = { ip, subject: email };
	const visible = signInCounters(keys) === keys;
	if (!visible) {
		if (hiddenResets >= HIDDEN_RESETS_PER_SECOND) return { counter: 'address' };
		hiddenResets += 1;
		setTimeout(() => (hiddenResets -= 1), 1000).unref();
	}
	const claimed = await claimAttempt('PASSWORD_RESET', keys, visible ? { ip } : { subject: email });
	if ('trip' in claimed) return claimed.trip;
	await deleteExpiredAttempts();
	return null;
}

/**
 * A reset link about to leave for an account: a day's worth for the visitor who asked, then a larger
 * one for the mailbox, so nobody fills it and one stranger alone cannot use up its owner's share.
 * Claimed after the answer, which would otherwise tell an address with an account.
 */
export async function claimResetMail(email: string, ip: string): Promise<RateLimitTrip | null> {
	const visitor = `reset:${email}:${hashAddress(ip)}`;
	const own = await claimAttempt('MAIL_CODE', { ip, subject: visitor }, { subject: visitor });
	if ('trip' in own) return own.trip;
	const all = await claimAttempt('RESET_MAIL', { ip, subject: email }, { subject: email });
	return 'trip' in all ? all.trip : null;
}

/**
 * A mail about to say what an account did (#2031). An account can be opened at a stranger's address,
 * and then sign in and change its password all day. Counted on the address, which deleting the account
 * does not clear, and never on the request's, which is not kept. Sign-ins apart, so that none of them
 * can use up the mail of a change. One at a time: a burst counted at once is refused whole
 * (`claimAttempt`), and forty sign-ins sent together would then be told by no mail at all.
 */
let securityMails: Promise<unknown> = Promise.resolve();
export async function claimSecurityMail(to: string, about: 'sign_in' | 'change') {
	const subject = `${about}:${to}`;
	const claim = () => claimAttempt('SECURITY_MAIL', { ip: '', subject }, { subject });
	const mine = securityMails.then(claim, claim);
	securityMails = mine;
	return !('trip' in (await mine));
}

/** Once the password was chosen again by mail: the wrong ones typed before must not keep its owner out. */
export async function forgetFailedSignIns(email: string): Promise<void> {
	await prisma.loginAttempt.deleteMany({
		where: { kind: 'LOGIN', emailHash: hashRateLimitKey(email) }
	});
}

/** A code looked for in a price source (#1955): it is asked from the server, for every member. */
export async function claimPriceLookup(userId: string, ip: string): Promise<RateLimitTrip | null> {
	return claimOutboundTest('PRICE_LOOKUP', userId, ip);
}

async function claimOutboundTest(
	kind: 'ALERT_PUSH' | 'MAIL_TEST' | 'PRICE_LOOKUP',
	userId: string,
	ip: string
) {
	const claimed = await claimAttempt(kind, { ip, subject: userId });
	if ('trip' in claimed) return claimed.trip;
	await settleAttempt(claimed.claim, true);
	return null;
}

/**
 * One counter per SESSION for every action that re-verifies a secret (`REAUTH_FACTORS` in
 * reauth.ts), with no address dimension, where every other kind here also counts the address
 * (#879).
 *
 * A dimension is a counter, and a counter that two parties write to is one either can trip for the
 * other. REAUTH used to be counted per account and per address, so whoever held a stolen session
 * could post five wrong passwords and keep the OWNER refused on revoke, password change and
 * deletion: the controls that end a stolen session, held shut by it. The account is shared by every
 * session of the account; the address by everyone behind one NAT, which for a household application
 * is where a session is likeliest to be stolen. The session is the one key the owner and the thief
 * cannot share, unless the thief copied the owner's very cookie, and then logging out revokes both.
 *
 * What the address bought, and why it is not needed: it stopped rotating ACCOUNTS from one address.
 * A REAUTH guess needs a session, and every way to a session asks the password (`/login`,
 * `/login/verify-totp`, and `/register`, which makes a new account), so a new session cannot be had
 * to reset the counter. The budget is five per five minutes per stolen session for attempts made one
 * after another; a concurrent burst exceeds it, because the limiter checks then records (#714), as
 * it did under the old keys. The one-factor actions claim first (`claimReauthAttempt`).
 *
 * One case is left: a thief holding a COPY of the owner's cookie shares this counter and can keep
 * it tripped, because a refused attempt records nothing. Logging out ends it (it revokes the token
 * for both holders), but an owner whose own failure repeats (a forgotten password, a drifted
 * authenticator) sees the same refusal, and for them logging out throws away their only session.
 * The server cannot tell the two apart: the copy IS the session, and the address that differs for
 * a thief also differs for one owner on two interfaces or two IP families (#885, found by reading
 * the address keying). The reader can: they know whether they made the attempts. So the sentence
 * asks them, and advises logging out only on « that was not you ».
 *
 * Shared ACROSS actions, never per action: all of them test the same password, so a per-action
 * counter would multiply the guessing budget by the number of actions. Callers record ONLY on a wrong
 * secret (never on a malformed field), so an owner cannot lock themselves out by legitimate use, and
 * check BEFORE the expensive verify so a tripped counter short-circuits. `recordReauthAttempt` still
 * writes the address, because the column requires one; nothing counts it.
 */
export async function isReauthRateLimited(sessionId: string): Promise<RateLimitTrip | null> {
	return tripOf('REAUTH', { subject: sessionId });
}

export async function recordReauthAttempt(sessionId: string, ip: string): Promise<void> {
	await recordAttempt('REAUTH', ip, sessionId);
}

/**
 * The same counter, claimed before the secret is judged. For the actions one factor allows: there a
 * code alone passes, with no password to slow a guess, so a burst must not exceed the budget (#714).
 */
export async function claimReauthAttempt(sessionId: string, ip: string) {
	return claimAttempt('REAUTH', { ip, subject: sessionId }, { subject: sessionId });
}

/**
 * A signed-in member choosing a new password, in Settings or on the forced change. It bounds the
 * WORK of judging one (ASVS v5.0.0-2.4.1), not guesses: REAUTH bounds those. So the claim is never
 * released, whatever the outcome. Counted per session, like REAUTH and for its reason (#879): on the
 * account or the address, a stolen session could keep the owner from changing the password.
 */
export async function claimPasswordChange(
	sessionId: string,
	ip: string
): Promise<RateLimitTrip | null> {
	const attempt = await claimAttempt(
		'PASSWORD_CHANGE',
		{ ip, subject: sessionId },
		{ subject: sessionId }
	);
	if ('trip' in attempt) return attempt.trip;
	await deleteExpiredAttempts();
	return null;
}

/**
 * One export of the transactions or of the whole backup (ASVS v5.0.0-2.4.1, #822). Every one counts,
 * and each is the same work whoever asks, so it is counted per member only: the members of one
 * household share an address, and one's exports must not refuse another's.
 *
 * Measured on 20,000 transactions with SQLite: the CSV holds the only thread 1.2 s, the backup 1.6 s.
 * A regular-expression search on top costs more, as it does on the list itself, which no limit counts.
 *
 *   exports per 15 min | thread held at 1.6 s
 *   30 (default)       |  48 s ( 5 %)
 *   120 (ceiling)      | 192 s (21 %)
 */
export async function claimExport(userId: string, ip: string): Promise<RateLimitTrip | null> {
	const attempt = await claimAttempt('EXPORT', { ip, subject: userId }, { subject: userId });
	if ('trip' in attempt) return attempt.trip;
	await deleteExpiredAttempts();
	return null;
}

// The import doors: `/import`, `/import/columns` and `/import/accounts`. Keyed by userId AND IP, the
// same shape as BANK_SYNC_START, so neither rotating addresses on one account nor
// spraying accounts from one address buys a higher budget.
//
// Unlike LOGIN, EVERY attempt is recorded rather than only the failures: what is being limited here
// is the RATE of expensive work, and a refused upload costs the same to reach as an accepted one.
export async function isImportRateLimited(
	userId: string,
	ip: string
): Promise<RateLimitTrip | null> {
	return tripOf('IMPORT', { ip, subject: userId });
}

export async function recordImportAttempt(userId: string, ip: string): Promise<void> {
	await recordAttempt('IMPORT', ip, userId);
}
