import { fail, redirect, type Actions, type RequestEvent } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { formatCents } from '$lib/domain/budget';
import {
	MAX_MANUAL_AMOUNT_MAJOR,
	maxMinorUnits,
	money,
	toInputValue,
	type Denomination
} from '$lib/domain/money';
import { serviceNames } from '$lib/domain/alertText';
import {
	DEFAULT_UNUSUAL_FROM_CENTS,
	DEFAULT_UNUSUAL_PERCENT,
	UNUSUAL_PERCENTS
} from '$lib/domain/alerts';
import { MAX_NET_WORTH_BALANCE_MAJOR } from '$lib/domain/netWorth';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { suggestThresholds } from '$lib/server/alerts/inbox';
import {
	readSending,
	setPushDetails,
	skipAlertsRaisedBy,
	testMail,
	testPush,
	turnDeviceOff,
	turnDeviceOn,
	turnMailOff,
	turnMailOn,
	turnPushOff,
	turnPushOn,
	type DeviceRefusal
} from '$lib/server/alerts/push';
import {
	ALERT_DEVICE_COOKIE,
	clearDeviceCookie,
	MAX_ALERT_DEVICES,
	setDeviceCookie
} from '$lib/server/alerts/devices';
import {
	alertMailServer,
	cancelMailCode,
	isAccountAddress,
	parseMailAddress,
	sendMailCode
} from '$lib/server/alerts/mail';
import { parsePushAddress, pushServices } from '$lib/server/alerts/pushTarget';
import {
	readAlertSettings,
	saveAlertSettings,
	type AlertThreshold
} from '$lib/server/alerts/settings';
import { browserAlertsOn, parseSubscription } from '$lib/server/alerts/webPush';
import {
	commitWithLiveSession,
	commitWithRotatedToken,
	hashSessionToken,
	requireUser,
	SESSION_COOKIE
} from '$lib/server/auth';
import { claimAlertPushTest, claimMailCode, claimMailTest } from '$lib/server/auth/rateLimit';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { readFactorState } from '$lib/server/auth/totpAcceptance';
import { isBankSyncEnabled } from '$lib/server/banking/config';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import type { MailOutcome } from '$lib/server/logging/events';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies, locals }) => {
	const user = requireUser(locals.user);
	const {
		denomination,
		largeChargeCents,
		lowBalanceCents,
		unusualPercent,
		unusualFromCents,
		...choice
	} = await readAlertSettings(user.id);
	// Read only for an amount still to be proposed: it goes through three months of transactions.
	const suggested =
		largeChargeCents === null || lowBalanceCents === null
			? await suggestThresholds(user.id, denomination)
			: null;
	const typed = (cents: number | null | undefined) =>
		cents === null || cents === undefined
			? ''
			: toInputValue(money(cents, denomination.currency, denomination.exponent), getLocale());
	const [sending, factor] = await Promise.all([
		readSending(
			user.id,
			cookies.get(ALERT_DEVICE_COOKIE),
			hashSessionToken(cookies.get(SESSION_COOKIE) ?? '')
		),
		readFactorState(user.id)
	]);
	return {
		...choice,
		largeCharge: {
			on: largeChargeCents !== null,
			amount: typed(largeChargeCents ?? suggested?.largeChargeCents)
		},
		lowBalance: {
			on: lowBalanceCents !== null,
			amount: typed(lowBalanceCents ?? suggested?.lowBalanceCents)
		},
		unusual: {
			on: unusualPercent !== null,
			percent: String(unusualPercent ?? DEFAULT_UNUSUAL_PERCENT),
			amount: typed(unusualFromCents ?? DEFAULT_UNUSUAL_FROM_CENTS)
		},
		currency: denomination.currency,
		bankSync: isBankSyncEnabled(env),
		sending,
		asksCode: factor !== 'disabled'
	};
};

const aboveZero = (unit: Denomination) =>
	m.alert_settings_error_charge({ max: upTo(MAX_MANUAL_AMOUNT_MAJOR, unit) });
const refusal = {
	largeCharge: aboveZero,
	unusualFrom: aboveZero,
	lowBalance: (unit: Denomination) =>
		m.alert_settings_error_balance({ max: upTo(MAX_NET_WORTH_BALANCE_MAJOR, unit) })
};
const upTo = (major: number, unit: Denomination) =>
	formatCents(maxMinorUnits(major, unit), getLocale(), unit);

function pushError(refusal: DeviceRefusal): string {
	switch (refusal.refused) {
		case 'address':
			return m.alert_push_error_address({ services: serviceNames(pushServices(env)) });
		case 'origin':
			return m.alert_push_error_origin({ origin: refusal.origin });
		case 'channel':
			return m.alert_push_closed({ service: serviceNames([refusal.service]) });
		case 'network':
			return m.alert_push_error_network();
		case 'too_many':
			return m.alert_device_error_many({ max: MAX_ALERT_DEVICES });
		default:
			return m.alert_push_error_refused();
	}
}

/** The same reasons, where the address is the browser's and not one the member typed. */
const deviceError = (refusal: DeviceRefusal): string =>
	['address', 'status', 'redirect', 'gone'].includes(refusal.refused)
		? m.alert_device_error_refused()
		: pushError(refusal);

/** Null when a test may be sent now; it then counts, whatever comes of it. */
async function pushTestRefused(
	userId: string,
	event: Pick<RequestEvent, 'getClientAddress' | 'request'>
) {
	const ip = resolveClientAddress(event);
	const trip = await claimAlertPushTest(userId, ip);
	if (trip) {
		logWorkRateLimited('ALERT_PUSH', trip, userId);
		return fail(429, { pushError: m.alert_push_error_rate(), field: null });
	}
	return null;
}

/** As above, for a mail a member asks for. */
async function mailRefused(
	userId: string,
	event: Pick<RequestEvent, 'getClientAddress' | 'request'>
) {
	const trip = await claimMailTest(userId, resolveClientAddress(event));
	if (trip) {
		logWorkRateLimited('MAIL_TEST', trip, userId);
		return fail(429, { mailError: m.alert_device_error_rate(), field: null });
	}
	return null;
}

/** The address is the member's to correct, everything else the operator's to mend. */
const mailError = (outcome: Exclude<MailOutcome, 'sent'> | 'closed', address: string): string =>
	outcome === 'closed'
		? m.alert_mail_closed()
		: outcome === 'recipient'
			? m.alert_mail_error_recipient({ address })
			: m.alert_mail_error_failed();

export const actions: Actions = {
	save: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const form = await request.formData();
		// A switch turned off posts no field, and an amount is posted only while its alert is on.
		const amount = (name: string) => {
			const value = form.get(name);
			return typeof value === 'string' ? value : null;
		};
		// The one switch whose field is posted either way: it is on by default, so a page opened before
		// the update, which has no such field, must not turn it off.
		const asked = form.get('unusual');
		const from = amount('unusualFrom');
		const percent = UNUSUAL_PERCENTS.find(
			(offered) => String(offered) === amount('unusualPercent')
		);
		if (asked === 'on' && (from === null || percent === undefined)) return fail(400);
		const chosen = {
			consentExpiry: form.has('consentExpiry'),
			weeklyDigest: form.has('weeklyDigest'),
			budgetLimit: form.has('budgetLimit'),
			largeCharge: amount('largeCharge'),
			lowBalance: amount('lowBalance'),
			unusual:
				asked === null
					? undefined
					: from !== null && percent !== undefined
						? { percent, from }
						: null,
			currency: amount('currency') ?? ''
		};
		const { refused } = await skipAlertsRaisedBy(user.id, () => saveAlertSettings(user.id, chosen));
		if (refused.length === 0) return { saved: true };
		const { denomination } = await readAlertSettings(user.id);
		const errors: Partial<Record<AlertThreshold, string>> = {};
		for (const name of refused) errors[name] = refusal[name](denomination);
		return fail(400, { errors });
	},

	/**
	 * Kept only if the test it sends goes through. Posted first with the address alone, so that a
	 * mistyped one is said before any password is asked for, then again with the proof. `field: null`:
	 * the answer is not about the proof, so the dialog does not offer to type it again.
	 */
	pushOn: async (event) => {
		const user = requireUser(event.locals.user);
		const form = await event.request.formData();
		const typed = form.get('address');
		const address = typeof typed === 'string' ? typed : '';
		// A mistyped address calls nobody, so it does not count as a test.
		const read = parsePushAddress(address, env);
		if ('refused' in read) return fail(400, { pushError: pushError(read), field: null });
		const reauth = await reauthenticate('pushOn', {
			user,
			ip: resolveClientAddress(event),
			form
		});
		if (!reauth.ok) {
			return reauth.reason === 'missing-password'
				? fail(400, { needsProofFor: new URL(read.target.origin).host })
				: fail(400, { pushError: reauthRefusalMessage(reauth) });
		}
		const tooMany = await pushTestRefused(user.id, event);
		if (tooMany) return tooMany;
		const refusal = await turnPushOn(
			user.id,
			address,
			getLocale(),
			requestOrigin(event),
			(change) => commitWithRotatedToken(user, event.cookies, change)
		);
		return refusal ? fail(400, { pushError: pushError(refusal), field: null }) : { tested: true };
	},

	pushTest: async (event) => {
		const user = requireUser(event.locals.user);
		const tooMany = await pushTestRefused(user.id, event);
		if (tooMany) return tooMany;
		const refusal = await testPush(user.id, getLocale());
		return refusal ? fail(400, { pushError: pushError(refusal) }) : { tested: true };
	},

	/** Kept only if the push service of this browser takes the test. */
	deviceOn: async (event) => {
		const user = requireUser(event.locals.user);
		if (!browserAlertsOn(env)) return fail(403, { deviceError: m.alert_device_error_off() });
		const typed = (await event.request.formData()).get('subscription');
		const subscription = typeof typed === 'string' ? typed : '';
		const read = parseSubscription(subscription);
		if ('refused' in read) return fail(400, { deviceError: deviceError(read) });
		const tooMany = await pushTestRefused(user.id, event);
		if (tooMany) return fail(429, { deviceError: m.alert_device_error_rate() });
		const done = await turnDeviceOn(
			user,
			subscription,
			event.cookies.get(ALERT_DEVICE_COOKIE),
			getLocale(),
			requestOrigin(event),
			(change) => commitWithLiveSession(user, event.cookies, change)
		);
		if ('refused' in done) return fail(400, { deviceError: deviceError(done) });
		setDeviceCookie(event.cookies, done.id);
		return { deviceOn: true };
	},

	deviceOff: async ({ cookies, locals, request }) => {
		const user = requireUser(locals.user);
		const typed = (await request.formData()).get('device');
		const id = typeof typed === 'string' ? typed : '';
		if (cookies.get(ALERT_DEVICE_COOKIE) === id) clearDeviceCookie(cookies);
		if (await turnDeviceOff(user.id, id)) return;
		logReferenceRefused(user.id, 'alert_device');
		return fail(404);
	},

	/**
	 * Sends a code to the address of the account, or to the one typed. That one asks for the password,
	 * the way `pushOn` does: the alerts would go on reaching it after the session that gave it ended.
	 */
	mailCode: async (event) => {
		const user = requireUser(event.locals.user);
		const server = alertMailServer();
		if (!server) return fail(403, { mailError: m.alert_mail_closed(), field: null });
		const form = await event.request.formData();
		const typed = form.get('address');
		const address = parseMailAddress(typeof typed === 'string' ? typed : user.email);
		if (!address) return fail(400, { mailError: m.alert_mail_error_address(), field: null });
		const isOwn = isAccountAddress(address, user.email);
		if (!isOwn) {
			const reauth = await reauthenticate('mailCode', {
				user,
				ip: resolveClientAddress(event),
				form
			});
			if (!reauth.ok) {
				return reauth.reason === 'missing-password'
					? fail(400, { needsProofFor: address })
					: fail(400, { mailError: reauthRefusalMessage(reauth) });
			}
		}
		const trip = await claimMailCode(
			user.id,
			isOwn ? 'own' : { foreign: address },
			resolveClientAddress(event)
		);
		if (trip) {
			logWorkRateLimited('MAIL_TEST', trip, user.id);
			const mailError = trip.daily ? m.alert_mail_error_daily() : m.alert_device_error_rate();
			return fail(429, { mailError, field: null });
		}
		const outcome = await sendMailCode(server, user.id, address, getLocale(), (change) =>
			isOwn
				? commitWithLiveSession(user, event.cookies, async (tx) => {
						// The account may have another address since the mail left (#2030): this one would then
						// have been given without a password. The write takes the row's lock, and the page then
						// shows the address in force.
						const { count } = await tx.user.updateMany({
							where: { id: user.id, email: user.email },
							data: { email: user.email }
						});
						if (count === 0) redirect(303, '/settings/alerts');
						return change(tx);
					})
				: commitWithRotatedToken(user, event.cookies, change)
		);
		if (outcome === 'sent') return { codeSent: true };
		return fail(400, { mailError: mailError(outcome, address), field: null });
	},

	mailOn: async (event) => {
		const user = requireUser(event.locals.user);
		if (!alertMailServer()) return fail(403, { mailError: m.alert_mail_closed() });
		const typed = (await event.request.formData()).get('code');
		const refused = await turnMailOn(
			user.id,
			typeof typed === 'string' ? typed : '',
			getLocale(),
			requestOrigin(event),
			(change) => commitWithLiveSession(user, event.cookies, change)
		);
		if (!refused) return { mailOn: true };
		return fail(400, {
			mailError: refused === 'code' ? m.alert_mail_error_code() : m.alert_mail_error_expired()
		});
	},

	mailCancel: async ({ locals }) => {
		await cancelMailCode(requireUser(locals.user).id);
	},

	mailTest: async (event) => {
		const user = requireUser(event.locals.user);
		const tooMany = await mailRefused(user.id, event);
		if (tooMany) return tooMany;
		const { outcome, address } = await testMail(user.id, getLocale());
		if (outcome === 'sent') return { tested: true };
		return fail(400, { mailError: mailError(outcome, address) });
	},

	mailOff: async ({ locals }) => {
		await turnMailOff(requireUser(locals.user).id);
	},

	pushDetails: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		await setPushDetails(user.id, (await request.formData()).has('details'), getLocale());
	},

	pushOff: async ({ locals }) => {
		await turnPushOff(requireUser(locals.user).id);
	}
};
