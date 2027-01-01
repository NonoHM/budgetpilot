import { fail, redirect, type Actions, type RequestEvent } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { createSession } from '$lib/server/auth';
import { judgeEmailCode } from '$lib/server/auth/emailChange';
import { createUser, fillNewAccount, type NewMember } from '$lib/server/auth/newAccount';
import {
	claimSignUpMail,
	isRegisterRateLimited,
	recordRegisterAttempt
} from '$lib/server/auth/rateLimit';
import { openSignUpCount } from '$lib/server/auth/registration';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import {
	clearPendingSignUp,
	readPendingSignUp,
	sendSignUpCode,
	signUpMailError
} from '$lib/server/auth/signUpConfirmation';
import {
	isTransientWriteConflict,
	isUniqueConstraintViolation,
	withConcurrentWriteRetry
} from '$lib/server/database/upsert';
import {
	logAccountCreated,
	logRateLimited,
	logRegistrationFailed
} from '$lib/server/logging/authn';
import { readMailServer } from '$lib/server/mail/server';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { PageServerLoad } from './$types';

/** The code of an open sign-up (#2030), see `signUpConfirmation.ts`. */
export const load: PageServerLoad = ({ cookies }) => ({
	address: readPendingSignUp(cookies)?.email ?? null
});

const expired = () => fail(400, { error: m.alert_mail_error_expired() });

/** Sign-ups were closed, or the accounts changed, since the form was sent. */
function unavailable(event: RequestEvent, status: 403 | 409) {
	logRegistrationFailed(resolveClientAddress(event), 'unavailable');
	return fail(status, { error: m.register_error_unavailable() });
}

/** Once more when the accounts changed meanwhile: another sign-up, or this very form sent twice. */
async function createMember(
	{ email, passwordHash, profile }: NewMember,
	userCount: number
): Promise<{ id: string } | 'taken' | 'race'> {
	for (let count: number | null = userCount, tries = 0; count !== null && tries < 2; tries += 1) {
		const member = { email, passwordHash, profile, userCount: count };
		try {
			return await withConcurrentWriteRetry(
				() => createUser({ ...member, admin: null, canClaimBackfillUser: false }),
				isTransientWriteConflict
			);
		} catch (caught) {
			if (isUniqueConstraintViolation(caught)) return 'taken';
			if (!(caught instanceof Error && caught.message === 'REGISTRATION_RACE')) throw caught;
		}
		count = await openSignUpCount();
	}
	return 'race';
}

export const actions: Actions = {
	confirm: async (event) => {
		const { cookies, locals, request } = event;
		const typed = (await request.formData()).get('code');
		const pending = readPendingSignUp(cookies);
		if (!pending) return expired();
		const userCount = await openSignUpCount();
		if (userCount === null) return unavailable(event, 403);

		const ip = resolveClientAddress(event);
		const verdict = await judgeEmailCode(pending, typeof typed === 'string' ? typed : '', ip);
		if (verdict === 'expired') return expired();
		if (verdict === 'code') {
			logRegistrationFailed(ip, 'code_wrong');
			return fail(400, { error: m.alert_mail_error_code() });
		}

		const user = await createMember(pending, userCount);
		if (user === 'race') return unavailable(event, 409);
		if (user === 'taken') {
			// Said to whoever reads that mailbox: most often this very form, its answer lost.
			logRegistrationFailed(ip, 'email_taken');
			clearPendingSignUp(cookies);
			throw redirect(303, '/login?notice=account_exists');
		}
		clearPendingSignUp(cookies);
		await fillNewAccount(user.id);
		logAccountCreated(ip, user.id, 'open');
		if (locals.user) return { success: m.register_success_user_created() };
		await createSession(user.id, cookies, requestOrigin(event));
		throw redirect(303, '/');
	},

	resend: async (event) => {
		const pending = readPendingSignUp(event.cookies);
		const server = readMailServer();
		if (!pending || !server) return expired();
		if ((await openSignUpCount()) === null) return unavailable(event, 403);

		const ip = resolveClientAddress(event);
		const full = await isRegisterRateLimited(ip);
		if (!full) await recordRegisterAttempt(ip);
		const trip = full ?? (await claimSignUpMail(pending.email, ip));
		if (trip) {
			logRateLimited('REGISTER', trip, ip);
			return fail(429, { error: m.register_error_too_many_attempts() });
		}
		const sent = await sendSignUpCode(server, event.cookies, pending, getLocale());
		if ('refused' in sent)
			return fail(503, { error: signUpMailError(sent.refused, pending.email) });
		return { resent: true };
	}
};
