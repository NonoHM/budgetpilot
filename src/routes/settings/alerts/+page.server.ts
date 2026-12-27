import { fail, type Actions } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { formatCents } from '$lib/domain/budget';
import {
	MAX_MANUAL_AMOUNT_MAJOR,
	maxMinorUnits,
	money,
	toInputValue,
	type Denomination
} from '$lib/domain/money';
import { MAX_NET_WORTH_BALANCE_MAJOR } from '$lib/domain/netWorth';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { suggestThresholds } from '$lib/server/alerts/inbox';
import {
	readAlertSettings,
	saveAlertSettings,
	type AlertThreshold
} from '$lib/server/alerts/settings';
import { requireUser } from '$lib/server/auth';
import { isBankSyncEnabled } from '$lib/server/banking/config';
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
		bankSync: isBankSyncEnabled(env)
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

export const actions: Actions = {
	save: async ({ locals, request }) => {
		const user = requireUser(locals.user);
		const form = await request.formData();
		// A switch turned off posts no field, and an amount is posted only while its alert is on.
		const amount = (name: string) => {
			const value = form.get(name);
			return typeof value === 'string' ? value : null;
		};
		const { refused } = await saveAlertSettings(user.id, {
			consentExpiry: form.has('consentExpiry'),
			weeklyDigest: form.has('weeklyDigest'),
			budgetLimit: form.has('budgetLimit'),
			largeCharge: amount('largeCharge'),
			lowBalance: amount('lowBalance'),
			currency: amount('currency') ?? ''
		});
		if (refused.length === 0) return { saved: true };
		const { denomination } = await readAlertSettings(user.id);
		const errors: Partial<Record<AlertThreshold, string>> = {};
		for (const name of refused) errors[name] = refusal[name](denomination);
		return fail(400, { errors });
	}
};
