import { fail, type Actions, type RequestEvent } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import {
	commitWithLiveSession,
	commitWithRotatedToken,
	isNonAsciiEmail,
	requireUser,
	type AuthUser
} from '$lib/server/auth';
import { isUniqueConstraintViolation } from '$lib/server/database/upsert';
import { prisma } from '$lib/server/db';
import { logEmailChanged, logWorkRateLimited } from '$lib/server/logging/authn';
import type { MailOutcome } from '$lib/server/logging/events';
import { readMailServer } from '$lib/server/mail/server';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import { getFormValue } from '$lib/server/net-worth/accountForm';
import {
	clearPendingEmail,
	judgeEmailCode,
	keepPendingEmail,
	lastEmailChange,
	parseNewAddress,
	readPendingEmail,
	sendEmailCode,
	writeNewEmail,
	type EmailChange
} from './emailChange';
import { claimMailCode } from './rateLimit';
import { reauthenticate, reauthRefusalMessage } from './reauth';
import { requestOrigin } from './requestOrigin';
import { sendSecurityNotice } from './securityNotice';

const refuse = (emailError: string, status = 400) => fail(status, { emailError });

/** Null when one more may leave now; it then counts, whatever comes of it. */
async function tooMany(user: AuthUser, address: string, event: RequestEvent) {
	const trip = await claimMailCode(user.id, { foreign: address }, resolveClientAddress(event));
	if (trip) {
		logWorkRateLimited('MAIL_TEST', trip, user.id);
		return refuse(trip.daily ? m.alert_mail_error_daily() : m.alert_device_error_rate(), 429);
	}
	return null;
}

const sendingError = (outcome: Exclude<MailOutcome, 'sent'>, address: string): string =>
	outcome === 'recipient' ? m.alert_mail_error_recipient({ address }) : m.alert_mail_error_failed();

/** The change as `commit` writes it, or what to tell the member. */
async function change(
	event: RequestEvent,
	user: AuthUser,
	asked: EmailChange,
	commit: typeof commitWithLiveSession
) {
	const origin = requestOrigin(event);
	let result: Awaited<ReturnType<typeof writeNewEmail>>;
	try {
		result = await commit(user, event.cookies, (tx) => writeNewEmail(tx, user.id, asked, origin));
	} catch (caught) {
		// Not an answer: what waits for its code stays, for the same form sent again.
		if (!isUniqueConstraintViolation(caught)) throw caught;
		clearPendingEmail(event.cookies);
		return refuse(m.email_change_error_unavailable());
	}
	clearPendingEmail(event.cookies);
	if (result === 'superseded') return refuse(m.alert_mail_error_expired());
	if (result === 'changed') {
		logEmailChanged(user.id, asked.confirmed ? 'confirmed' : 'unconfirmed');
		// The address left behind is the one its owner still reads if somebody else did this.
		sendSecurityNotice({ to: asked.from, kind: 'email_changed', locale: getLocale(), origin });
	}
	return { emailChanged: true };
}

/** A member's own address (#2030), see `emailChange.ts`. */
export const emailActions = {
	/** With a mail server, sends the code; without one, the change is made here. */
	changeEmail: async (event) => {
		const user = requireUser(event.locals.user);
		const form = await event.request.formData();
		const server = readMailServer();
		// The address is the member's own input, refused before any secret is judged.
		const typed = getFormValue(form, 'newEmail');
		const to = parseNewAddress(typed, server);
		if (!to) {
			return refuse(
				isNonAsciiEmail(typed) ? m.register_error_email_non_ascii() : m.alert_mail_error_address()
			);
		}
		if (to === user.email) return refuse(m.email_change_error_same());

		const ip = resolveClientAddress(event);
		const reauth = await reauthenticate('changeEmail', { user, ip, form });
		if (!reauth.ok) return refuse(reauthRefusalMessage(reauth));
		const limited = await tooMany(user, to, event);
		if (limited) return limited;
		if (!server) {
			const asked = { from: user.email, to, last: null, confirmed: false };
			return change(event, user, asked, commitWithRotatedToken);
		}
		const last = await lastEmailChange(prisma, user.id);
		const sent = await sendEmailCode(server, user, { to, last }, getLocale());
		if ('refused' in sent) return refuse(sendingError(sent.refused, to));
		// The new token, and a last look at the session: it may have ended while the mail left.
		await commitWithRotatedToken(user, event.cookies, async () => {});
		keepPendingEmail(event.cookies, sent);
		return { emailCodeSent: true };
	},

	resendEmailCode: async (event) => {
		const user = requireUser(event.locals.user);
		const server = readMailServer();
		const pending = readPendingEmail(event.cookies, user);
		if (!server || !pending || pending.to === user.email) {
			return refuse(m.alert_mail_error_expired());
		}
		const { to } = pending;
		const limited = await tooMany(user, to, event);
		if (limited) return limited;
		const sent = await sendEmailCode(server, user, pending, getLocale());
		if ('refused' in sent) return refuse(sendingError(sent.refused, to));
		keepPendingEmail(event.cookies, sent);
		return { emailCodeSent: true };
	},

	confirmEmail: async (event) => {
		const user = requireUser(event.locals.user);
		const typed = getFormValue(await event.request.formData(), 'emailCode');
		const pending = readPendingEmail(event.cookies, user);
		if (!pending) return refuse(m.alert_mail_error_expired());
		// The answer to this very form was lost: the change is made.
		if (pending.to === user.email) return { emailChanged: true };
		const verdict = await judgeEmailCode(pending, typed, resolveClientAddress(event));
		if (verdict !== 'right') {
			return refuse(verdict === 'code' ? m.alert_mail_error_code() : m.alert_mail_error_expired());
		}
		return change(event, user, { ...pending, confirmed: true }, commitWithLiveSession);
	},

	cancelEmail: async ({ cookies, locals }) => {
		requireUser(locals.user);
		clearPendingEmail(cookies);
	}
} satisfies Actions;
