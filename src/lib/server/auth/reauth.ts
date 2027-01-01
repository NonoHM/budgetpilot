import type { RequestOrigin } from '$lib/server/auth/requestOrigin';
import * as m from '$lib/paraglide/messages';
import { REAUTH_FIELDS, type AccessMethod } from '$lib/domain/reauthFields';
import {
	accessConfirmationEndsAt,
	readAccessConfirmedUntil,
	verifyPassword,
	type AuthUser
} from '$lib/server/auth';
import {
	claimReauthAttempt,
	isReauthRateLimited,
	recordReauthAttempt,
	settleAttempt
} from '$lib/server/auth/rateLimit';
import { consumeRecoveryCode, RECOVERY_CODE_PATTERN } from '$lib/server/auth/recoveryCodes';
import {
	acceptTotpCode,
	judgeEnrolmentCode,
	storedFactorState,
	type StoredFactorState,
	type TotpAcceptance
} from '$lib/server/auth/totpAcceptance';
import { prisma } from '$lib/server/db';
import {
	logRateLimited,
	logReauthFailed,
	logReauthSucceeded,
	logSecretUnreadable
} from '$lib/server/logging/authn';
import type { ReauthFactor, ReauthFailure } from '$lib/server/logging/events';

/**
 * Re-authentication: the ONE place an action that changes security state proves the caller still
 * holds the account's secrets, and the one place the outcome of that proof is decided.
 *
 * Before this module there were four inline copies in `routes/settings/+page.server.ts`, each with
 * its own order of checks, its own choice of whether an empty field consumed an attempt, and its own
 * sentence; and four actions with no check at all (#253, #228, #229). R3 on #841 rules which factors
 * each action requires, and `REAUTH_FACTORS` below is that ruling as data.
 *
 * WHAT THE CALLER GETS BACK IS A REASON, NEVER A SENTENCE. The reason is what L3 logs; the screen
 * gets `reauthRefusalMessage`, which collapses every credential reason into one sentence per thing
 * asked (#854 class 2: whoever holds a stolen session must not learn which factor failed).
 *
 * ORDER, and each step is load-bearing:
 *   1. The limiter, before any read: a throttled caller learns nothing about the account. It counts
 *      the caller's SESSION, never the account (#879: `isReauthRateLimited` says why).
 *   2. The account row, by the caller's own id (from `locals`, never posted).
 *   3. Shape: an absent password or a code that is not six digits refuses here, BEFORE any secret
 *      is JUDGED, and records no attempt. A shape refusal guesses nothing, so counting it would
 *      only let a fumbled form lock its owner out; and because no secret was judged, it cannot be an
 *      oracle for one. Whether the stored secret decrypts is known by then (#904: it decides which
 *      shape `disableTotp` accepts), but that is the state Settings already shows the session, not
 *      an answer about anything typed.
 *   4. Both factors, ALWAYS both: the password through bcrypt and the code through the TOTP window,
 *      whatever the first answered. The work then depends on whether the CODE is valid (a valid
 *      code against a stored secret also commits the update that spends it), never on whether the
 *      password was right, so the response time does not say whether the password failed. The
 *      password is reported first, except against a code already used (below).
 *   5. A wrong factor records one attempt against the session's REAUTH counter.
 *
 * A VALID CODE AGAINST THE STORED SECRET IS SPENT AT STEP 4, even when the password was wrong or
 * the action is then refused (#818, `acceptTotpCode`). That is the safe direction: a code spent,
 * never a code reusable. Its cost is the owner who mistyped the password waiting for the next code,
 * and the sentence they get on retrying the same one, `reused-totp`, tells them so. That reason is
 * reported WHATEVER the password answered, and it has to be: reported only beside a right
 * password, a replayed code would answer « was this password right » to whoever holds the session.
 *
 * A STORED SECRET THAT DOES NOT DECRYPT (#904, owner ruling of 2026-10-08) is still a factor, so it
 * is never read as « none ». No code can pass it: a six-digit code is refused `unreadable-totp`,
 * whatever the password answered, as `reused-totp` is and for the same reason. The way out is
 * `disableTotp`, below. Every other action stays refused until the owner sets two-factor up again,
 * and enrolment over it is `totp-already-enabled`.
 *
 * `disableTotp` TAKES A RECOVERY CODE IN THE CODE FIELD, READABLE SECRET OR NOT (#886, owner ruling
 * of 2026-10-29, widening #904's), and `replaceTotp` with it, the same way out where the instance
 * requires two-factor (#1740). It is the way out for an owner whose authenticator is lost or
 * unreadable: sign in with one recovery code, turn the factor off with the password and another,
 * enrol again. The code is checked and spent by `consumeRecoveryCode` whatever the password answered
 * (the #818 direction: a code seen is a code spent; spending it only beside a right password would
 * make the write a timing signal for the password). Two factors still, as R3 asks. The accepted
 * cost: a password and two recovery codes now reach every action, since the disable leaves the
 * password alone in the 7.5.1 rows, so the success line names the factor. No other action takes one.
 *
 * ONE FACTOR ACTIONS (`decideOneFactor`) take the password OR the authenticator's code, the member's
 * choice, and their proof opens a window on this session (`accessConfirmedUntil`) inside which they
 * ask for nothing. No other action reads that window. With nothing posted the window decides; a
 * secret that IS posted is always judged, window or not. The attempt is claimed before the secret is
 * judged, unlike below: a code alone passes here, so no bcrypt slows a burst of guesses.
 *
 * AN ENROLMENT CODE IS ONLY JUDGED HERE (`judgeEnrolmentCode`): the success carries its step, and
 * `confirmTotpSetup` writes that step with the secret. See `totpAcceptance.ts` for why.
 *
 * WHAT A SUCCESS IS FOR: the action then writes its change through `commitWithRotatedToken` (or
 * `commitEndingSession` for deleting the account), which commits it together with a new session
 * token (#249, `v5.0.0-7.2.4`). Not here: rotating at the proof rather than at the commit left the
 * action's whole work as a window in which a logout could not find the session.
 * `sessionRotation.db-smoke.ts` drives every key of `REAUTH_FACTORS` and fails on one that does not.
 */

/** What an action asks for. R3 on #841, « Factors per action ». */
export type ReauthFactors =
	/** `ASVS v5.0.0-7.5.2`: « having authenticated again with at least one factor ». */
	| 'one-factor'
	/** `ASVS v5.0.0-7.5.1`: « full re-authentication ». */
	| 'password+totp-when-enabled'
	/** Disabling or replacing the second factor needs it: refused when the account has none. */
	| 'password+totp'
	/**
	 * Enrolling: the code comes from the NEW secret the client posts back, not a stored one. Refused
	 * when the account already has a factor: enrolling over it would replace the second factor with
	 * the password alone, and every 7.5.1 action would then fall to the password.
	 */
	| 'password+new-secret-code';

/**
 * Every action that re-authenticates, keyed by its route action name, with the factors it requires.
 *
 * Keyed by the ACTION NAME on purpose: the route specs enumerate these keys and drive each one
 * through the real action, so an action added here without being wired, or wired under another
 * name, fails there rather than shipping unchecked.
 *
 * `restoreData` (#228) and the admin actions (#229) are not in R3's table. They are placed in
 * the 7.5.1 row because each is at least as destructive as `deleteAccount`, which R3 puts there:
 * a restore replaces every record the account owns, and an admin reset or delete acts on another
 * account. The admin proves THEIR OWN secrets: the target's are never asked for.
 */
export const REAUTH_FACTORS = {
	revokeSession: 'one-factor',
	revokeOtherSessions: 'one-factor',
	changePassword: 'password+totp-when-enabled',
	// #2030: the address is where a forgotten password is chosen again. Asked for with the address,
	// not with the code that confirms it, which only that session can use.
	changeEmail: 'password+totp-when-enabled',
	deleteAccount: 'password+totp-when-enabled',
	disableTotp: 'password+totp',
	confirmTotpSetup: 'password+new-secret-code',
	// #1740: a new authenticator in place of the one in force, proven as turning that one off is.
	replaceTotp: 'password+totp',
	restoreData: 'password+totp-when-enabled',
	deleteUser: 'password+totp-when-enabled',
	resetPassword: 'password+totp-when-enabled',
	// #438: a stolen cookie must neither name an administrator nor unseat one.
	setRole: 'password+totp-when-enabled',
	// #2032, #252: a stolen cookie must neither lock a member out nor let one back in.
	suspendUser: 'password+totp-when-enabled',
	reactivateUser: 'password+totp-when-enabled',
	endSessions: 'password+totp-when-enabled',
	// #986, owner ruling 2026-10-12: resuming AI turns a capability back on for every member, so a
	// session alone is not enough. Halting asks for nothing: it only takes a capability away.
	liftInferenceHalt: 'password+totp-when-enabled',
	// #1523: a token outlives the session that makes it, so a stolen cookie must not make one.
	createAccessToken: 'password+totp-when-enabled',
	// #1458: the address alerts are sent to outlives the session that gives it, for the same reason.
	// Not the test of the one in use, nor what a message says: neither changes who receives it.
	pushOn: 'password+totp-when-enabled',
	// #1735: the same, for an address that is not the account's own. The code that comes back proves
	// who reads the mailbox, not whose alerts these are.
	mailCode: 'password+totp-when-enabled',
	// #1737: who can sign up and how long a stolen session lasts, for every member. Never the window:
	// a copied cookie inside it could open sign-up and lengthen its own session.
	saveSecuritySetting: 'password+totp-when-enabled',
	saveInstanceSetting: 'one-factor'
} as const satisfies Record<string, ReauthFactors>;

export type ReauthAction = keyof typeof REAUTH_FACTORS;

type OneFactorAction = {
	[A in ReauthAction]: (typeof REAUTH_FACTORS)[A] extends 'one-factor' ? A : never;
}[ReauthAction];

/** Whether the form had to carry a code. Decides the sentence, never reveals which factor failed. */
export type ReauthAsked = 'password' | 'code' | 'password-and-code';

export type ReauthCredentialRefusal =
	| 'missing-password'
	| 'wrong-password'
	| 'missing-totp'
	| 'wrong-totp'
	/** A valid code for a step already accepted for this account (#818). */
	| 'reused-totp'
	/** A six-digit code against a stored secret that does not decrypt (#904). */
	| 'unreadable-totp'
	/** At `disableTotp` and `replaceTotp`: a recovery code that matches none unused (#904, #886). */
	| 'wrong-recovery-code'
	| 'totp-not-enabled'
	| 'no-account';

export type ReauthRefused =
	| { ok: false; reason: 'rate-limited' }
	/**
	 * Enrolment over an existing factor. Not a credential refusal: the session already sees the
	 * factor on /settings, so it has its own sentence, which tells the owner who pressed « Enable »
	 * twice that it worked and how to get new recovery codes.
	 */
	| { ok: false; reason: 'totp-already-enabled' }
	/** One factor, nothing posted, and no window open: the page is older than the window it saw. */
	| { ok: false; reason: 'confirmation-needed' }
	| { ok: false; reason: ReauthCredentialRefusal; asked: ReauthAsked };

export type ReauthOutcome = { ok: true } | ReauthRefused;

/** Enrolment's success carries the step of the code it judged, for the enabling write to record. */
export type EnrolmentOutcome = { ok: true; totpStep: number } | ReauthRefused;

/** One factor's success carries the window its commit writes: a new one, or the one still open. */
export type OneFactorOutcome = { ok: true; accessConfirmedUntil: Date } | ReauthRefused;

interface ReauthInput {
	/**
	 * `locals.user`, whole: its `id` finds the account and its `sessionId` keys the counter (#879).
	 * Taking the object rather than two strings leaves no field for a posted value to reach.
	 */
	user: Pick<AuthUser, 'id' | 'sessionId'>;
	/** Written to the attempt row, never counted: see `recordReauthAttempt`. */
	ip: string;
	/**
	 * Where the request came from, for the row a spent recovery code leaves in the member's activity
	 * (#1642). Only `disableTotp` and `replaceTotp` take a recovery code, so only they pass one.
	 */
	origin?: RequestOrigin;
	/** The posted form, read for `REAUTH_FIELDS` and nothing else. */
	form: FormData;
}

const TOTP_CODE_PATTERN = /^[0-9]{6}$/;

export function reauthenticate(
	action: 'confirmTotpSetup',
	input: ReauthInput & { newTotpSecret: string }
): Promise<EnrolmentOutcome>;
export function reauthenticate(
	action: OneFactorAction,
	input: ReauthInput
): Promise<OneFactorOutcome>;
export function reauthenticate(
	action: Exclude<ReauthAction, 'confirmTotpSetup'>,
	input: ReauthInput
): Promise<ReauthOutcome>;
export async function reauthenticate(
	action: ReauthAction,
	input: ReauthInput & { newTotpSecret?: string }
): Promise<ReauthOutcome | EnrolmentOutcome | OneFactorOutcome> {
	// THE single exit, and the one place a re-authentication is logged (L3): every path below
	// returns into this line. Logged before the caller acts, so a throw here stops the action.
	const decided = await decide(REAUTH_FACTORS[action], input);
	if (!decided.ok) {
		const reason = LOGGED_REFUSAL[decided.reason];
		if (reason !== null) logReauthFailed(input.ip, input.user.id, action, reason);
		return decided;
	}
	// The factor goes to the log and nowhere else: a disable done with a recovery code is how a
	// password and two recovery codes take an account over (#886), so the operator must see it.
	const { factor, ...outcome } = decided;
	logReauthSucceeded(input.ip, input.user.id, action, factor);
	return outcome;
}

/** A success as `decide` returns it: the factor that passed, for the log line alone. */
type Decided =
	| ReauthRefused
	| { ok: true; factor: ReauthFactor }
	| { ok: true; factor: ReauthFactor; totpStep: number }
	| { ok: true; factor: ReauthFactor; accessConfirmedUntil: Date };

/** What each refusal is in the log. Null: no secret was checked, so nothing is written. */
const LOGGED_REFUSAL: Record<ReauthRefused['reason'], ReauthFailure | null> = {
	'wrong-password': 'wrong_password',
	'wrong-totp': 'wrong_code',
	'reused-totp': 'reused_code',
	'unreadable-totp': 'unreadable_secret',
	'wrong-recovery-code': 'wrong_recovery_code',
	'missing-password': null,
	'missing-totp': null,
	'totp-not-enabled': null,
	'totp-already-enabled': null,
	'confirmation-needed': null,
	'no-account': null,
	// The limiter's refusal is its own event, written in `decide` with the counter that tripped.
	'rate-limited': null
};

async function decide(
	factors: ReauthFactors,
	{ user, ip, form, newTotpSecret, origin }: ReauthInput & { newTotpSecret?: string }
): Promise<Decided> {
	const trip = await isReauthRateLimited(user.sessionId);
	if (trip) {
		logRateLimited('REAUTH', trip, ip, user.id);
		return { ok: false, reason: 'rate-limited' };
	}

	const account = await prisma.user.findUnique({
		where: { id: user.id },
		select: { passwordHash: true, totpEnabled: true, totpSecretEncrypted: true }
	});

	const state = account ? storedFactorState(account) : 'disabled';
	if (factors === 'one-factor') return decideOneFactor({ user, ip, form }, account, state);
	const storedSecret = state === 'disabled' ? null : (account?.totpSecretEncrypted ?? null);
	const asksCode =
		factors === 'password+totp' ||
		factors === 'password+new-secret-code' ||
		(factors === 'password+totp-when-enabled' && storedSecret !== null);
	// The one way out for an owner without their authenticator: only turning the factor off or
	// replacing it, readable or not (#904, widened by the #886 ruling). Every other action still asks for the device's code.
	const takesRecoveryCode = factors === 'password+totp';
	const asked: ReauthAsked = asksCode ? 'password-and-code' : 'password';
	const refuse = (reason: ReauthCredentialRefusal): ReauthRefused => ({ ok: false, reason, asked });

	if (!account) return refuse('no-account');

	const password = readField(form, REAUTH_FIELDS.password);
	const code = readField(form, REAUTH_FIELDS.code).trim();

	if (password.length === 0) return refuse('missing-password');
	if (factors === 'password+totp' && storedSecret === null) return refuse('totp-not-enabled');
	// The same predicate as `totp-not-enabled` above: one answer to « has a factor » in this helper.
	if (factors === 'password+new-secret-code' && storedSecret !== null) {
		return { ok: false, reason: 'totp-already-enabled' };
	}
	const recoveryCode = takesRecoveryCode && RECOVERY_CODE_PATTERN.test(code);
	if (asksCode && !recoveryCode && !TOTP_CODE_PATTERN.test(code)) return refuse('missing-totp');

	// Past the shape step a six-digit code is judged against the stored secret, so a secret that
	// cannot be is reported here, once. A recovery code is checked against its own rows, never the
	// secret, so it writes nothing here, as at sign-in (the contradiction pass on the code).
	if (asksCode && state === 'unreadable' && !recoveryCode) logSecretUnreadable(user.id);

	// Both evaluated before either is acted on: see step 4 in the header.
	const passwordOk = await verifyPassword(password, account.passwordHash);
	const enrolledStep =
		factors === 'password+new-secret-code' ? judgeEnrolmentCode(newTotpSecret ?? '', code) : null;
	let codeVerdict: TotpAcceptance | 'wrong-recovery-code' = 'accepted';
	if (factors === 'password+new-secret-code') {
		codeVerdict = enrolledStep === null ? 'wrong' : 'accepted';
	} else if (recoveryCode) {
		codeVerdict = (await consumeRecoveryCode(user.id, code, origin ?? null))
			? 'accepted'
			: 'wrong-recovery-code';
	} else if (asksCode) {
		codeVerdict = await acceptTotpCode(user.id, storedSecret ?? '', code);
	}

	if (!passwordOk || codeVerdict !== 'accepted') {
		await recordReauthAttempt(user.sessionId, ip);
		// Decided by the stored state or the code, never by the password: see the header.
		if (codeVerdict === 'reused') return refuse('reused-totp');
		if (codeVerdict === 'unreadable') return refuse('unreadable-totp');
		if (!passwordOk) return refuse('wrong-password');
		return refuse(codeVerdict === 'wrong-recovery-code' ? 'wrong-recovery-code' : 'wrong-totp');
	}
	const factor: ReauthFactor = recoveryCode ? 'recovery_code' : asksCode ? 'totp' : 'password';
	return enrolledStep === null
		? { ok: true, factor }
		: { ok: true, factor, totpStep: enrolledStep };
}

/** One factor: the password or the authenticator's code, or the window an earlier one opened. */
async function decideOneFactor(
	{ user, ip, form }: ReauthInput,
	account: { passwordHash: string; totpSecretEncrypted: string | null } | null,
	state: StoredFactorState
): Promise<Decided> {
	const password = readField(form, REAUTH_FIELDS.password);
	const code = readField(form, REAUTH_FIELDS.code).trim();
	const now = new Date();

	if (password.length === 0 && code.length === 0) {
		const accessConfirmedUntil = await readAccessConfirmedUntil(user, now);
		return accessConfirmedUntil
			? { ok: true, factor: 'recent_confirmation', accessConfirmedUntil }
			: { ok: false, reason: 'confirmation-needed' };
	}

	// Both posted: the password is the one judged, and the code is not spent.
	const byCode = password.length === 0;
	const refuse = (reason: ReauthCredentialRefusal): ReauthRefused => ({
		ok: false,
		reason,
		asked: byCode ? 'code' : 'password'
	});
	if (!account) return refuse('no-account');
	if (byCode && state === 'disabled') return refuse('totp-not-enabled');
	if (byCode && !TOTP_CODE_PATTERN.test(code)) return refuse('missing-totp');

	const admitted = await claimReauthAttempt(user.sessionId, ip);
	if ('trip' in admitted) {
		logRateLimited('REAUTH', admitted.trip, ip, user.id);
		return { ok: false, reason: 'rate-limited' };
	}
	let wrong = false;
	try {
		const verdict = byCode
			? await acceptTotpCode(user.id, account.totpSecretEncrypted ?? '', code)
			: (await verifyPassword(password, account.passwordHash))
				? 'accepted'
				: 'wrong';
		wrong = verdict !== 'accepted';
		if (verdict === 'unreadable') logSecretUnreadable(user.id);
		if (verdict === 'reused') return refuse('reused-totp');
		if (verdict === 'unreadable') return refuse('unreadable-totp');
		if (verdict === 'wrong') return refuse(byCode ? 'wrong-totp' : 'wrong-password');
	} finally {
		await settleAttempt(admitted.claim, wrong);
	}
	return {
		ok: true,
		factor: byCode ? 'totp' : 'password',
		accessConfirmedUntil: accessConfirmationEndsAt(now)
	};
}

function readField(form: FormData, name: string): string {
	const value = form.get(name);
	return typeof value === 'string' ? value : '';
}

/** What a screen asks before a `one-factor` action. An unreadable factor can pass no code, so none is offered. */
export const accessToDraw = (state: StoredFactorState, confirmedUntil: Date | null) => ({
	confirmed: confirmedUntil !== null,
	methods: (state === 'enabled' ? ['password', 'code'] : ['password']) as AccessMethod[]
});

/**
 * The one sentence a refusal shows. Every credential reason under one `asked` reads the same, which
 * is the class 2 property (#854): one generic message whatever the cause. The limiter keeps its own
 * sentence, because it says nothing about the secrets and does tell the owner what to do: wait, or
 * log out if the attempts were not theirs (#885: only the reader can tell, see `isReauthRateLimited`).
 */
export function reauthRefusalMessage(
	refused: ReauthRefused,
	passwordOrCode = m.reauth_error_password_or_code
): ReturnType<typeof m.reauth_error_password> {
	if (refused.reason === 'rate-limited') return m.settings_error_reauth_too_many();
	if (refused.reason === 'totp-already-enabled') return m.settings_mfa_error_already_enabled();
	if (refused.reason === 'confirmation-needed') return m.reauth_error_confirmation_needed();
	// Its own sentence, because waiting for the next code is the one thing that helps. Safe under
	// class 2 only because the reason does not depend on the password: see the header.
	if (refused.reason === 'reused-totp') return m.totp_error_code_reused();
	// Its own sentence for the same reason: it says what to do, and depends on the stored state alone.
	if (refused.reason === 'unreadable-totp') return m.reauth_error_totp_unreadable();
	if (refused.asked === 'code') return m.mfa_verify_error_invalid_code();
	return refused.asked === 'password' ? m.reauth_error_password() : passwordOrCode();
}
