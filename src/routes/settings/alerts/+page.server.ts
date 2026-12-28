import { fail, type Actions, type RequestEvent } from '@sveltejs/kit';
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
import { MAX_NET_WORTH_BALANCE_MAJOR } from '$lib/domain/netWorth';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { suggestThresholds } from '$lib/server/alerts/inbox';
import {
	readSending,
	setPushDetails,
	skipAlertsRaisedBy,
	testPush,
	turnDeviceOff,
	turnDeviceOn,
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
import { parsePushAddress, pushServices } from '$lib/server/alerts/pushTarget';
import {
	readAlertSettings,
	saveAlertSettings,
	type AlertThreshold
} from '$lib/server/alerts/settings';
import { browserAlertsOn, parseSubscription } from '$lib/server/alerts/webPush';
import {
	areSecureCookiesEnabled,
	commitWithLiveSession,
	commitWithRotatedToken,
	hashSessionToken,
	requireUser,
	SESSION_COOKIE
} from '$lib/server/auth';
import { claimAlertPushTest } from '$lib/server/auth/rateLimit';
import { reauthenticate, reauthRefusalMessage } from '$lib/server/auth/reauth';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { readFactorState } from '$lib/server/auth/totpAcceptance';
import { isBankSyncEnabled } from '$lib/server/banking/config';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { logReferenceRefused } from '$lib/server/logging/authz';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies, locals }) => {
	const user = requireUser(locals.user);
	const { denomination, largeChargeCents, lowBalanceCents, ...choice } = await readAlertSettings(
		user.id
	);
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
		currency: denomination.currency,
		bankSync: isBankSyncEnabled(env),
		sending,
		asksCode: factor !== 'disabled'
	};
};

const refusal = {
	largeCharge: (unit: Denomination) =>
		m.alert_settings_error_charge({ max: upTo(MAX_MANUAL_AMOUNT_MAJOR, unit) }),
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

export const actions: Actions = {
	save: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const form = await request.formData();
		// A switch turned off posts no field, and an amount is posted only while its alert is on.
		const amount = (name: string) => {
			const value = form.get(name);
			return typeof value === 'string' ? value : null;
		};
		const chosen = {
			consentExpiry: form.has('consentExpiry'),
			weeklyDigest: form.has('weeklyDigest'),
			budgetLimit: form.has('budgetLimit'),
			largeCharge: amount('largeCharge'),
			lowBalance: amount('lowBalance'),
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
		setDeviceCookie(event.cookies, done.id, areSecureCookiesEnabled());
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

	pushDetails: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		await setPushDetails(user.id, (await request.formData()).has('details'), getLocale());
	},

	pushOff: async ({ locals }) => {
		await turnPushOff(requireUser(locals.user).id);
	}
};
