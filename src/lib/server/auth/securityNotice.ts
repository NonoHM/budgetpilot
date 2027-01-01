import * as m from '$lib/paraglide/messages';
import { baseLocale, isLocale, type Locale } from '$lib/paraglide/runtime';
import { sessionDeviceLabel } from '$lib/i18n/sessionDeviceLabel';
import { prisma } from '$lib/server/db';
import { readChoiceSetting } from '$lib/server/env/readSetting';
import { errorFields, log, requestErrorId } from '$lib/server/logging';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { sendMail } from '$lib/server/mail/send';
import { readMailServer, type MailServer } from '$lib/server/mail/server';
import { ADMINISTRATOR } from './administrators';
import { resetMail } from './passwordReset';
import { claimSecurityMail } from './rateLimit';
import type { RequestOrigin } from './requestOrigin';
import type { SecurityEventKind } from './securityEvents';

/**
 * THE MAIL THAT SAYS A WAY TO SIGN IN CHANGED (#2031, ASVS v5.0.0-6.3.7), to the account's address.
 * What changed, when, from which kind of browser, and what to do if it was somebody else. No link:
 * a mail that never holds one is harder to imitate. No network, no figure, no name.
 *
 * Sent after the change is committed, never awaited, and never thrown from: the change stands, and is
 * answered, whatever the mail server does. A mail lost to it or to a stop is not sent again, and the
 * account's security activity still has the line.
 */

type MessageOptions = { locale: Locale };
interface Notice {
	what: (inputs: object, options: MessageOptions) => string;
	/** What it means, where the title does not say it. */
	meaning?: (options: MessageOptions) => string;
	/** What to do about it, by what whoever did it can no longer be stopped with. */
	ifUnexpected: (options: MessageOptions) => string;
}

/** The password is not the owner's any more: they get back in without it, or not at all. */
const askForAnother = (options: MessageOptions) =>
	resetMail() ? m.security_notice_forgotten({}, options) : m.security_notice_ask_reset({}, options);
const changePassword = (options: MessageOptions) => m.security_notice_change_password({}, options);
/**
 * Whoever set up their own two-factor knows the password. That goes first: it ends their session,
 * and with two-factor off it alone would open the account to them again.
 */
const lockOut = (options: MessageOptions) =>
	resetMail()
		? m.security_notice_two_factor({}, options)
		: m.security_notice_two_factor_ask({}, options);
const askAdministrator = (options: MessageOptions) => m.security_notice_ask_admin({}, options);
const askOperator = (options: MessageOptions) => m.security_notice_ask_operator({}, options);

const NOTICES = {
	password_changed: { what: m.settings_activity_password_changed, ifUnexpected: askForAnother },
	password_reset_by_mail: {
		what: m.settings_activity_password_reset_by_mail,
		ifUnexpected: (options) => m.security_notice_mailbox({}, options)
	},
	password_reset_by_admin: {
		what: m.settings_activity_password_reset_by_admin,
		ifUnexpected: askAdministrator
	},
	password_reset_on_server: {
		what: m.settings_activity_password_reset_on_server,
		ifUnexpected: askOperator
	},
	// #2030: to the address the account had. A link for a forgotten password goes to the new one.
	email_changed: {
		what: m.settings_activity_email_changed,
		ifUnexpected: (options) => m.security_notice_ask_reset({}, options)
	},
	two_factor_enabled: {
		what: m.settings_activity_two_factor_enabled,
		ifUnexpected: lockOut
	},
	two_factor_replaced: {
		what: m.settings_activity_two_factor_replaced,
		ifUnexpected: lockOut
	},
	two_factor_disabled: {
		what: m.settings_activity_two_factor_disabled,
		ifUnexpected: changePassword
	},
	two_factor_reset_on_server: {
		what: m.settings_activity_two_factor_reset_on_server,
		ifUnexpected: askOperator
	},
	sign_in: { what: m.security_notice_sign_in, ifUnexpected: changePassword },
	mails_off: {
		what: m.security_notice_mails_off,
		meaning: (options) => m.security_notice_nobody_told({}, options),
		ifUnexpected: (options) => m.security_notice_turn_back_on({}, options)
	}
} satisfies Partial<Record<SecurityEventKind | 'mails_off', Notice>>;

export type SecurityNoticeKind = keyof typeof NOTICES;

export interface SecurityNotice {
	/** The account's address, or the one it had before the change. */
	to: string;
	kind: SecurityNoticeKind;
	locale: Locale;
	/** Null when somebody else made the change: their device is not the member's to read. */
	origin: RequestOrigin | null;
	at?: Date;
}

/** Boot check: a value that is neither `on` nor `off` stops the start. */
export function assertSecurityMailConfigured(): void {
	readChoiceSetting('BP_SECURITY_MAIL');
}

/** The server these mails leave through, null when there is none or they are turned off. */
export const securityMailServer = (): MailServer | null =>
	readChoiceSetting('BP_SECURITY_MAIL') === 'on' ? readMailServer() : null;

/** Call it once the change is committed. Returns at once. */
export function sendSecurityNotice(notice: SecurityNotice): void {
	void deliver(notice).catch(reportFailure);
}

/**
 * For a change somebody else made, in no browser of the member's: in the language their alerts are
 * in, when they have some, else in `locale`.
 */
export function sendSecurityNoticeTo(
	userId: string,
	kind: SecurityNoticeKind,
	{ locale = baseLocale, at = new Date() }: { locale?: Locale; at?: Date } = {}
): void {
	void (async () => {
		if (!securityMailServer()) return;
		const member = await prisma.user.findUnique({
			where: { id: userId },
			select: { email: true, alertPush: { select: { locale: true } } }
		});
		if (member) await deliver({ ...addressed(member, locale), kind, origin: null, at });
	})().catch(reportFailure);
}

/**
 * The last of these mails, to every administrator once one of them turned them off (#2061): whoever
 * holds an administrator's password would otherwise start with that, and the rest would be silent.
 */
export function sendSecurityMailsOff(locale: Locale): void {
	const at = new Date();
	void (async () => {
		if (!readMailServer()) return;
		const all = await prisma.user.findMany({
			where: ADMINISTRATOR,
			select: { email: true, alertPush: { select: { locale: true } } }
		});
		for (const administrator of all)
			await deliver({ ...addressed(administrator, locale), kind: 'mails_off', origin: null, at });
	})().catch(reportFailure);
}

/** Where a member's mail goes, and the language they read their alerts in. */
const addressed = (
	{ email, alertPush }: { email: string; alertPush: { locale: string } | null },
	locale: Locale
) => ({ to: email, locale: isLocale(alertPush?.locale) ? alertPush.locale : locale });

async function deliver({ to, kind, locale, origin, at = new Date() }: SecurityNotice) {
	// The setting is off by then, and this one says so.
	const server = kind === 'mails_off' ? readMailServer() : securityMailServer();
	if (!server) return;
	// What somebody else did is not the member's to repeat, so it is always told.
	if (origin && !(await claimSecurityMail(to, kind === 'sign_in' ? 'sign_in' : 'change'))) {
		log({
			event: E.mailSend,
			attributes: { [A.mailPurpose]: 'security_notice', [A.mailOutcome]: 'limited' }
		});
		return;
	}
	const options = { locale };
	const notice: Notice = NOTICES[kind];
	await sendMail(
		server,
		{
			to,
			locale,
			subject: notice.what({}, options),
			picture: 'shield',
			lines: notice.meaning && [notice.meaning(options)],
			facts: [
				{ label: m.security_notice_when({}, options), value: formatUtc(at, locale) },
				...(origin
					? [
							{
								label: m.security_notice_device({}, options),
								value: sessionDeviceLabel(origin, options)
							}
						]
					: [])
			],
			aside: notice.ifUnexpected(options)
		},
		'security_notice'
	);
}

/** In UTC, and saying so: the server does not know the member's time zone (#2025). */
const formatUtc = (at: Date, locale: Locale): string =>
	new Intl.DateTimeFormat(locale, {
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
		timeZone: 'UTC',
		timeZoneName: 'short'
	}).format(at);

const reportFailure = (caught: unknown) =>
	log({
		event: E.requestFailed,
		attributes: {
			...errorFields(caught),
			[A.httpStatus]: 500,
			[A.errorId]: requestErrorId() ?? crypto.randomUUID()
		}
	});
