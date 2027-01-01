import { error, fail, redirect, type Actions } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import {
	BACKFILL_USER_EMAIL,
	BACKFILL_USER_ID,
	createSession,
	hashPassword,
	isNonAsciiEmail,
	SignInSuperseded,
	validateNewEmail,
	type AuthUser
} from '$lib/server/auth';
import {
	administratorIds,
	isOneLeft,
	judgeAdministratorSession,
	UNCLAIMED
} from '$lib/server/auth/administrators';
import { isBootstrapTokenValid } from '$lib/server/auth/bootstrapToken';
import {
	parseProfile,
	profileRefusal,
	typedProfile,
	type MemberProfile
} from '$lib/server/auth/profile';
import { findValidInvitationByToken } from '$lib/server/auth/invitations';
import {
	newPasswordMinLength,
	passwordRefusalMessage,
	refuseNewPassword
} from '$lib/server/auth/passwordPolicy';
import { getRegistrationMode, isOnlyBackfillUser, isOpenWith } from '$lib/server/auth/registration';
import {
	isInviteRateLimited,
	isRegisterRateLimited,
	recordInviteAttempt,
	recordRegisterAttempt
} from '$lib/server/auth/rateLimit';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import {
	logAccountCreated,
	logRateLimited,
	logRegistrationFailed
} from '$lib/server/logging/authn';
import type { RegistrationFailure } from '$lib/server/logging/events';
import { ensureDefaultCategoriesSeeded } from '$lib/server/categories/defaults';
import { ensureDefaultRulesSeeded } from '$lib/server/categorization/defaultRules';
import { isTransientWriteConflict, withConcurrentWriteRetry } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { ANCHOR_CURRENCY } from '$lib/domain/exchangeRate';
import { newMemberCurrency } from '$lib/server/money/newMemberCurrency';
import { requestReferenceRefresh } from '$lib/server/money/referenceRates';
import type { PageServerLoad } from './$types';
import { logAdminAction, logRoleRefused } from '$lib/server/logging/authz';

export const load: PageServerLoad = async ({ locals, url }) => {
	const inviteToken = url.searchParams.get('invite') ?? '';
	const invitation = inviteToken ? await findValidInvitationByToken(inviteToken) : null;
	if (inviteToken && !invitation) throw error(410, m.register_error_invitation_invalid());

	const canClaimBackfillUser = await isOnlyBackfillUser();
	const userCount = canClaimBackfillUser ? 0 : await prisma.user.count();
	if (isOpenWith(userCount) || invitation) {
		return {
			canRegister: true,
			passwordMinLength: newPasswordMinLength(),
			inviteEmail: invitation?.email ?? null,
			requiresBootstrapToken: false
		};
	}

	const canRegister = userCount === 0 || locals.user?.role === 'ADMIN';
	// Say why. This used to be a bare 303 to /login, and a bare bounce reads as a broken link
	// rather than as a policy: nothing on either screen named the invitation path, which is the
	// documented way a second person gets an account.
	if (!canRegister) {
		if (!locals.user) throw redirect(303, '/login?notice=registration_closed');
		// A signed-in member: an admin always can register (L4a).
		logRoleRefused(locals.user.id);
		throw error(403, m.register_error_admin_only());
	}

	return {
		canRegister,
		passwordMinLength: newPasswordMinLength(),
		inviteEmail: null,
		// Mirrors the condition on the token check in the action below, which is gated on
		// `!locals.user`. An authenticated admin has never been asked for BOOTSTRAP_TOKEN by the
		// server, and the form asked anyway: a field for the DEPLOYMENT secret, on the screen an
		// admin reaches from /admin's own "create a user" button, that the server was always going
		// to ignore. Accurate about the screen, wrong about the enforcement.
		requiresBootstrapToken: !locals.user
	};
};

export const actions: Actions = {
	default: async ({ cookies, getClientAddress, locals, request, url }) => {
		const registrationMode = getRegistrationMode();
		const isOpenRegistration = registrationMode === 'open';
		const inviteToken = url.searchParams.get('invite') ?? '';
		const ip = resolveClientAddress({ getClientAddress, request });
		// Registration is an authentication event unless an ADMIN is creating the account, which is
		// an admin action, L4's to log (contradiction pass on L3's note). Decided by the role, not by
		// a session: a signed-in member can register another account in open mode or with an
		// invitation, and that is still a registration (second contradiction pass).
		const byAdmin = locals.user?.role === 'ADMIN';
		const refuse = <T>(reason: RegistrationFailure, answer: T): T => {
			if (!byAdmin) logRegistrationFailed(ip, reason);
			return answer;
		};

		if (inviteToken) {
			const trip = await isInviteRateLimited(ip);
			if (trip) {
				logRateLimited('INVITE', trip, ip);
				return fail(429, { error: m.register_error_too_many_attempts() });
			}
			await recordInviteAttempt(ip);
		}

		const invitation = inviteToken ? await findValidInvitationByToken(inviteToken) : null;
		if (inviteToken && !invitation) {
			return refuse(
				'invitation_invalid',
				fail(410, { error: m.register_error_invitation_invalid() })
			);
		}

		// Two different attacks share one counter, which is why the condition is not simply
		// `isOpenRegistration`:
		//   - open mode: repeated SUCCESSFUL creation (mass account creation), so every processed
		//     submission is counted, successes included, not just failures;
		//   - admin_only mode, anonymous: guessing BOOTSTRAP_TOKEN, which is the sole gate on
		//     creating the first account — and that account is ADMIN.
		// The second case was unthrottled until this block stopped being gated on
		// `isOpenRegistration`. Measured against a running instance, not read off the code: with
		// the old condition, 60 wrong tokens from one IP ALL reached the token check and recorded
		// zero attempts, and the 61st with the correct token created the ADMIN account; with this
		// one, 5 of 60 reach it and the 61st is refused even though the token is right. /login,
		// holding a hashed secret, tripped its limiter at attempt 6 throughout — the asymmetry
		// that made this worth fixing was that the plaintext secret had the weaker protection.
		//
		// A logged-in admin is deliberately exempt: the limiter keys on IP alone, they are past
		// the secret gate already, and otherwise adding a sixth user in one sitting would lock an
		// operator out of their own instance for 15 minutes. An invitation is exempt too — it
		// carries its own INVITE limiter above.
		if (!invitation && (isOpenRegistration || !locals.user)) {
			const trip = await isRegisterRateLimited(ip);
			if (trip) {
				logRateLimited('REGISTER', trip, ip);
				return fail(429, { error: m.register_error_too_many_attempts() });
			}
			await recordRegisterAttempt(ip);
		}

		const canClaimBackfillUser = invitation ? false : await isOnlyBackfillUser();
		const userCount = canClaimBackfillUser ? 0 : await prisma.user.count();
		const canRegister =
			isOpenRegistration || Boolean(invitation) || userCount === 0 || locals.user?.role === 'ADMIN';
		if (!canRegister) {
			// No authz_fail for a signed-in member here (L4a design point 6): `refuse` already writes
			// `authn_register_fail unavailable`, and one outcome gets one line.
			return refuse('unavailable', fail(403, { error: m.register_error_unavailable() }));
		}

		const formData = await request.formData();
		const email = validateNewEmail(getFormValue(formData, 'email'));
		const password = getFormValue(formData, 'password');
		const bootstrapToken = getFormValue(formData, 'bootstrapToken');
		const typed = typedProfile(formData);
		// A refusal of anything else gives back the name and the date of birth (#1905).
		const kept = Object.values(typed).some(Boolean) ? { profile: typed } : {};

		if (!email) {
			// Which rule was broken, not just that one was: an invitation issued before the ASCII
			// rule existed names an address this route now refuses, and "Email invalide" in front
			// of a perfectly normal-looking address points at nothing. Depends only on what was
			// submitted, so it says nothing about which accounts exist.
			return fail(400, {
				error: isNonAsciiEmail(getFormValue(formData, 'email'))
					? m.register_error_email_non_ascii()
					: m.register_error_invalid_email(),
				...kept
			});
		}
		if (invitation?.email && invitation.email !== email) {
			return refuse(
				'email_mismatch',
				fail(400, { error: m.register_error_invitation_email_mismatch(), ...kept })
			);
		}
		const refusal = refuseNewPassword(password, { email });
		if (refusal) return fail(400, { error: passwordRefusalMessage(refusal), email, ...kept });
		const profile = parseProfile(typed, new Date());
		if (typeof profile === 'string') {
			return fail(400, { ...profileRefusal(profile), email, ...kept });
		}
		if (
			!isOpenWith(userCount) &&
			!invitation &&
			!locals.user &&
			!isBootstrapTokenValid(bootstrapToken)
		) {
			// Which rule was broken, not just that one was — the same reasoning as the email branch
			// above, applied to the token. "Inscription indisponible" was the message here, and it is
			// FALSE at this point: registration IS available, the token is simply wrong. It sends the
			// one person most likely to see it (a new operator, on the first screen, having pasted a
			// base64 value the docs warn is easy to truncate at the trailing `=`) looking for a
			// closed instance instead of at their own clipboard.
			//
			// It reveals nothing: reaching this line already means registration is open to whoever
			// holds the token, the form advertises a "Jeton bootstrap" field regardless, and neither
			// message says anything about which accounts exist.
			//
			// What bounds guessing here is the REGISTER limiter at the top of this action, which
			// covers anonymous admin_only submissions precisely so this branch is reachable only
			// five times per 15 minutes per IP. That was NOT true until it was fixed: the block
			// used to be gated on `isOpenRegistration && !invitation`, and this branch is by
			// definition neither, so token attempts were entirely unthrottled. The secrecy of the
			// message was never the protection and is not being asked to become it — the limiter
			// is what makes naming the token in the failure a sound trade.
			return refuse(
				'bootstrap_token_invalid',
				fail(403, { error: m.register_error_invalid_token(), ...kept })
			);
		}

		const passwordHash = await hashPassword(password);
		let user: { id: string };
		try {
			// Run again when the engine aborts it: it waits for the administrators' rows, which others write.
			user = await withConcurrentWriteRetry(
				() =>
					createUser({
						admin: byAdmin ? locals.user : null,
						canClaimBackfillUser,
						email,
						passwordHash,
						profile,
						userCount,
						invitationId: invitation?.id
					}),
				isTransientWriteConflict
			);
		} catch (caught) {
			if (isUniqueConstraintError(caught)) {
				return refuse('email_taken', fail(400, { error: m.register_error_failed(), ...kept }));
			}
			if (caught instanceof Error && caught.message === 'INVITATION_CONSUME_FAILED') {
				return refuse(
					'invitation_consumed',
					fail(410, { error: m.register_error_invitation_invalid() })
				);
			}
			// Somebody else signed up, or the only administrator left, since the count. Nothing was
			// created: the same form sent again is judged on what is there now.
			if (caught instanceof Error && caught.message === 'REGISTRATION_RACE') {
				return refuse('unavailable', fail(409, { error: m.register_error_unavailable(), ...kept }));
			}
			throw caught;
		}

		// The admin action L3 left to L4, written once the create has committed (L4a).
		if (byAdmin && locals.user) logAdminAction(locals.user.id, 'create_account', user.id);

		await ensureDefaultCategoriesSeeded(user.id);
		await ensureDefaultRulesSeeded(user.id);
		// So the first screens have their rates, rather than after the next six hours.
		if (newMemberCurrency() !== ANCHOR_CURRENCY) void requestReferenceRefresh();

		if (!byAdmin) {
			logAccountCreated(
				ip,
				user.id,
				invitation
					? 'invitation'
					: canClaimBackfillUser
						? 'backfill'
						: isOpenWith(userCount)
							? 'open'
							: 'bootstrap'
			);
		}

		if (!locals.user) {
			try {
				await createSession(user.id, cookies, requestOrigin({ getClientAddress, request }));
			} catch (caught) {
				// Suspended since it was created (#2032): signing in gives the answer.
				if (caught instanceof SignInSuperseded) throw redirect(303, '/login');
				throw caught;
			}
			throw redirect(303, '/');
		}

		return { success: m.register_success_user_created() };
	}
};

function getFormValue(formData: FormData, key: string): string {
	const value = formData.get(key);
	return typeof value === 'string' ? value : '';
}

interface NewMember {
	email: string;
	passwordHash: string;
	profile: MemberProfile;
}

async function createUser(
	input: NewMember & {
		admin: AuthUser | null;
		canClaimBackfillUser: boolean;
		userCount: number;
		invitationId?: string;
	}
) {
	if (input.invitationId) {
		return await createUserFromInvitation(input.invitationId, input);
	}
	if (input.canClaimBackfillUser) return await claimBackfillUser(input);
	const administrators = await administratorIds();
	return await prisma.$transaction(async (tx) => {
		// Judged when the request arrived, and its body may have taken minutes to follow (#438).
		if (input.admin) await judgeAdministratorSession(tx, input.admin);
		// Waits for an only administrator who is leaving (#438), so that the count sees it.
		const administered = await isOneLeft(tx, administrators);
		const currentCount = await tx.user.count();
		// The first account makes an administrator; any other needs one to be there.
		if (currentCount !== input.userCount || (currentCount > 0 && !administered))
			throw new Error('REGISTRATION_RACE');
		return tx.user.create({
			data: {
				email: input.email,
				passwordHash: input.passwordHash,
				...input.profile,
				role: currentCount === 0 ? 'ADMIN' : 'USER',
				baseCurrency: newMemberCurrency()
			},
			select: {
				id: true
			}
		});
	});
}

// Marking the invitation as used happens in the SAME transaction as account creation,
// via a conditional updateMany (usedAt: null, revokedAt: null, expiresAt still valid) where
// only the affected row count is trusted: count !== 1 rolls back the transaction (undoing
// the created user), guaranteeing single-use under concurrency without a read-then-write window.
async function createUserFromInvitation(
	invitationId: string,
	{ email, passwordHash, profile }: NewMember
): Promise<{ id: string }> {
	const administrators = await administratorIds();
	return prisma.$transaction(async (tx) => {
		// It opens a member's account, and the only administrator may be leaving right now (#438).
		if (!(await isOneLeft(tx, administrators))) throw new Error('INVITATION_CONSUME_FAILED');
		const user = await tx.user.create({
			data: { email, passwordHash, ...profile, role: 'USER', baseCurrency: newMemberCurrency() },
			select: { id: true }
		});
		const consumed = await tx.invitation.updateMany({
			where: {
				id: invitationId,
				usedAt: null,
				revokedAt: null,
				expiresAt: { gt: new Date() }
			},
			data: { usedAt: new Date(), usedByUserId: user.id }
		});
		if (consumed.count !== 1) throw new Error('INVITATION_CONSUME_FAILED');
		return user;
	});
}

/**
 * SQLite creates this account on every new database, so it is the first one of most installs, and
 * takes the currency of a new member (#1738). One holding data from before accounts keeps its euros.
 */
async function claimBackfillUser({
	email,
	passwordHash,
	profile
}: NewMember): Promise<{ id: string }> {
	const nothing = { none: {} };
	const count = await prisma.$transaction(async (tx) => {
		const claimed = await tx.user.updateMany({
			where: {
				id: BACKFILL_USER_ID,
				email: BACKFILL_USER_EMAIL,
				passwordHash: UNCLAIMED
			},
			data: {
				email,
				passwordHash,
				...profile,
				role: 'ADMIN'
			}
		});
		if (claimed.count === 1) {
			await tx.user.updateMany({
				where: {
					id: BACKFILL_USER_ID,
					accounts: nothing,
					transactions: nothing,
					monthlyBudgets: nothing,
					netWorthAccounts: nothing,
					savingsGoals: nothing
				},
				data: { baseCurrency: newMemberCurrency() }
			});
		}
		return claimed.count;
	});
	if (count !== 1) throw new Error('BACKFILL_CLAIM_FAILED');
	return { id: BACKFILL_USER_ID };
}

function isUniqueConstraintError(caught: unknown): boolean {
	return (
		typeof caught === 'object' &&
		caught !== null &&
		'code' in caught &&
		(caught as { code?: string }).code === 'P2002'
	);
}
