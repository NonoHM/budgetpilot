import { logSignInFailed, type SignInFailure } from '$lib/server/logging/authn';
import type { RequestOrigin } from '$lib/server/auth/requestOrigin';
import { noteFailedSignIn, type FailedSignInKind } from '$lib/server/auth/securityEvents';

/**
 * The response header a proxy ban tool reads to tell a refused sign-in from any other answer
 * (#876). The application log names a client only by pseudonym (R1), so blocking happens where the
 * raw address already is: the proxy's access log, which records this header beside it. A status
 * code cannot carry the signal, because the client selects it (`x-sveltekit-action: true` turns
 * every action answer into a 200). No `X-` prefix: RFC 6648.
 *
 * The name and value are a contract with operators' filters (`docs/ban-failed-sign-ins.md`).
 * Changing either breaks every installed filter silently.
 */
export const SIGN_IN_REFUSED_HEADER = 'BudgetPilot-Sign-In';
export const SIGN_IN_REFUSED = 'refused';

type Reason<Step extends SignInFailure['step']> = Extract<SignInFailure, { step: Step }>['reason'];

/**
 * Which refusals carry the header: a refusal answered to a credential THIS REQUEST sent, so a mark
 * lands only on the address that sent it and nobody can mark someone else's response. The owner
 * can earn marks with a CORRECT credential, which is why a ban threshold of one is wrong: a sign-in
 * that loses a race with a change to the account's factors (`superseded`, or `wrong_code` when the
 * factor is turned off or re-enrolled meanwhile); a TOTP code already spent, by a double-submitted
 * form, by another device or by a re-authentication in the same 30-second step (`reused_code`); a
 * recovery code spent the same way (`wrong_recovery_code`); and a recovery code typed in a shape
 * the parser does not read, without its hyphen (`unrecognised_code`). Exhaustive by type, so a new
 * reason does not compile until it is classified here.
 *
 * - `superseded` at the password step answers with the invalid-credentials body, so it is marked
 *   like the wrong password it reads as: an absent header would tell the client its password was
 *   right and changed meanwhile (class 2, #854).
 * - `suspended` (#2032) is marked for the same reason: the answer never says that the password was right.
 * - `superseded` at the second factor is reached only after a code was ACCEPTED.
 * - `unreadable_secret` (#904) is the server's key, not the client's guess, and a ban outreaches the
 *   limiter: the whole site, the recovery-code path included.
 * - `temporary_password_ended` (#1429) is no guess: its owner typed the right one, too late, and the
 *   answer says so.
 *
 * A limiter refusal is never marked, and is not in this table: it judges no credential, and the
 * limiter counts a subscriber bucket (an IPv6 /56, or the proxy itself when `TRUSTED_PROXIES` is
 * unset) where the proxy bans one raw address, so a mark there would ban whoever shares the bucket.
 */
const MARKED: { [Step in SignInFailure['step']]: Record<Reason<Step>, boolean> } = {
	password: {
		unknown_account: true,
		wrong_password: true,
		superseded: true,
		suspended: true,
		temporary_password_ended: false
	},
	second_factor: {
		wrong_code: true,
		reused_code: true,
		wrong_recovery_code: true,
		unrecognised_code: true,
		unreadable_secret: false,
		superseded: false,
		temporary_password_ended: false
	}
};

function isMarked(failure: SignInFailure): boolean {
	switch (failure.step) {
		case 'password':
			return MARKED.password[failure.reason];
		case 'second_factor':
			return MARKED.second_factor[failure.reason];
		default:
			return unclassified(failure);
	}
}

/** Compiles only while every step is handled above, so a new step cannot fall into another's table. */
function unclassified(failure: never): never {
	throw new Error(`sign-in refusal of an unclassified step: ${JSON.stringify(failure)}`);
}

/**
 * A sign-in step refused a credential: the header when the table above says so, then the security
 * event. One call per refusal, so a logged refusal cannot go unclassified. The header comes first so
 * that it does not depend on the line being written: the pseudonym throws on a value that is not an
 * address, and the proxy holds the raw one.
 */
export function refuseSignIn(
	setHeaders: (headers: Record<string, string>) => void,
	ip: string,
	origin: RequestOrigin,
	failure: SignInFailure
): void {
	if (isMarked(failure)) setHeaders({ [SIGN_IN_REFUSED_HEADER]: SIGN_IN_REFUSED });
	logSignInFailed(ip, failure);
	const kind = memberRowKind(failure);
	if (kind && 'userId' in failure) noteFailedSignIn(failure.userId, kind, origin);
	// The same delayed database work with no member, so a known account cannot be told apart later.
	else if (failure.reason === 'unknown_account') noteFailedSignIn(null, 'sign_in_failed', origin);
}

/**
 * Which refusals the member sees in their security activity (#1192): a credential of THEIRS judged
 * wrong, or answered as if it were (`suspended`), or a temporary password somebody still tries once it has ended. Not `unknown_account` (no
 * member), not `superseded` (a right credential that lost a race with the member's own change), not
 * `unreadable_secret` (the server's key, not a guess). Exhaustive by type, like `MARKED`.
 */
const MEMBER_ROW: {
	[Step in SignInFailure['step']]: Record<Reason<Step>, FailedSignInKind | null>;
} = {
	password: {
		unknown_account: null,
		wrong_password: 'sign_in_failed',
		superseded: null,
		suspended: 'sign_in_failed',
		temporary_password_ended: 'sign_in_failed'
	},
	second_factor: {
		wrong_code: 'second_factor_failed',
		reused_code: 'second_factor_failed',
		wrong_recovery_code: 'second_factor_failed',
		unrecognised_code: 'second_factor_failed',
		unreadable_secret: null,
		superseded: null,
		temporary_password_ended: 'sign_in_failed'
	}
};

function memberRowKind(failure: SignInFailure): FailedSignInKind | null {
	return failure.step === 'password'
		? MEMBER_ROW.password[failure.reason]
		: MEMBER_ROW.second_factor[failure.reason];
}
