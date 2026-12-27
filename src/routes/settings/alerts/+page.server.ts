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
	readPushStatus,
	setPushDetails,
	skipAlertsRaisedBy,
	testPush,
	turnPushOff,
	turnPushOn,
	type PushRefusal
} from '$lib/server/alerts/push';
import { parsePushAddress, pushServices } from '$lib/server/alerts/pushTarget';
import {
	readAlertSettings,
	saveAlertSettings,
	type AlertThreshold
} from '$lib/server/alerts/settings';
import { requireUser } from '$lib/server/auth';
import { claimAlertPushTest } from '$lib/server/auth/rateLimit';
import { requestOrigin } from '$lib/server/auth/requestOrigin';
import { isBankSyncEnabled } from '$lib/server/banking/config';
import { logWorkRateLimited } from '$lib/server/logging/authn';
import { resolveClientAddress } from '$lib/server/net/clientAddress';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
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
		push: await readPushStatus(user.id)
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

function pushError(refusal: PushRefusal): string {
	switch (refusal.refused) {
		case 'address':
			return m.alert_push_error_address({ services: serviceNames(pushServices(env)) });
		case 'origin':
			return m.alert_push_error_origin({ origin: refusal.origin });
		case 'channel':
			return m.alert_push_closed({ service: serviceNames([refusal.service]) });
		case 'network':
			return m.alert_push_error_network();
		default:
			return m.alert_push_error_refused();
	}
}

/** Null when a test may be sent now; it then counts, whatever comes of it. */
async function pushTestRefused(
	userId: string,
	event: Pick<RequestEvent, 'getClientAddress' | 'request'>
) {
	const ip = resolveClientAddress(event);
	const trip = await claimAlertPushTest(userId, ip);
	if (trip) {
		logWorkRateLimited('ALERT_PUSH', trip, userId);
		return fail(429, { pushError: m.alert_push_error_rate() });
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

	/** Kept only if the test it sends goes through. */
	pushOn: async (event) => {
		const user = requireUser(event.locals.user);
		const typed = (await event.request.formData()).get('address');
		const address = typeof typed === 'string' ? typed : '';
		// A mistyped address calls nobody, so it does not count as a test.
		const read = parsePushAddress(address, env);
		if ('refused' in read) return fail(400, { pushError: pushError(read) });
		const tooMany = await pushTestRefused(user.id, event);
		if (tooMany) return tooMany;
		const refusal = await turnPushOn(user.id, address, getLocale(), requestOrigin(event));
		return refusal ? fail(400, { pushError: pushError(refusal) }) : { tested: true };
	},

	pushTest: async (event) => {
		const user = requireUser(event.locals.user);
		const tooMany = await pushTestRefused(user.id, event);
		if (tooMany) return tooMany;
		const refusal = await testPush(user.id, getLocale());
		return refusal ? fail(400, { pushError: pushError(refusal) }) : { tested: true };
	},

	pushDetails: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		await setPushDetails(user.id, (await request.formData()).has('details'), getLocale());
	},

	pushOff: async ({ locals }) => {
		await turnPushOff(requireUser(locals.user).id);
	}
};
