import * as m from '$lib/paraglide/messages';
import { getLocale, type Locale } from '$lib/paraglide/runtime';
import type { Alert } from './alerts';
import { isUsedUp } from './budget';
import { categoryDisplayName } from './categoryLabels';
import { formatShortDate, formatShortRange } from './dateFormat';

const SERVICE = { ntfy: 'ntfy', gotify: 'Gotify', apprise: 'Apprise' };

/** « ntfy, Gotify or Apprise ». */
export const serviceNames = (services: readonly (keyof typeof SERVICE)[]): string =>
	new Intl.ListFormat(getLocale(), { type: 'disjunction' }).format(
		services.map((service) => SERVICE[service])
	);

/** An alert's title in the app (#1458). A charge's holds its bank label, which can quote an amount. */
export function alertTitle(alert: Alert, locale: Locale): string {
	const options = { locale };
	switch (alert.kind) {
		case 'deletions':
			return m.alerts_deletions({ token: alert.token }, options);
		case 'consent': {
			const bank = alert.bank ?? m.alerts_bank_unnamed({}, options);
			return alert.expiresOn
				? m.alerts_consent_soon({ bank, date: formatShortDate(alert.expiresOn, locale) }, options)
				: m.alerts_consent_ended({ bank }, options);
		}
		case 'balance':
			return m.alerts_balance({ account: alert.account }, options);
		case 'budget': {
			const category = categoryDisplayName(alert.category, locale);
			if (alert.status === 'over_budget') return m.alerts_budget_over({ category }, options);
			return isUsedUp(alert.spentCents, alert.limitCents)
				? m.alerts_budget_used_up({ category }, options)
				: m.alerts_budget_near({ category }, options);
		}
		case 'charge':
			return m.alerts_charge({ label: alert.label }, options);
		case 'digest':
			return m.alerts_digest({ range: formatShortRange(alert.from, alert.to, locale) }, options);
	}
}

const MAX_LINES = 8;
const MAX_LINE = 120;

const cut = (text: string): string => {
	const line = [...text.replace(/\s+/g, ' ')];
	return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1).join('')}…` : line.join('');
};

/**
 * What a push service is told, in one message for every new alert. By default how many there are and
 * nothing else; with `details`, which ones. No amount either way: a charge is named by its kind
 * alone, because its bank label can carry one. Bounded, so it stays under ntfy's 4,096 bytes.
 */
export function pushBody(alerts: readonly Alert[], details: boolean, locale: Locale): string {
	const options = { locale };
	const count = (n: number) =>
		n === 1 ? m.alert_push_count_one({}, options) : m.alert_push_count({ count: n }, options);
	if (!details) return count(alerts.length);
	const lines = alerts.map((alert) =>
		cut(alert.kind === 'charge' ? m.alert_settings_charge({}, options) : alertTitle(alert, locale))
	);
	return lines.length > MAX_LINES
		? [count(alerts.length), ...lines.slice(0, MAX_LINES - 1), '…'].join('\n')
		: lines.join('\n');
}

/** The same alerts for a mail, which sets what each is about apart from what happened to it. */
export function alertFacts(
	alerts: readonly Alert[],
	locale: Locale
): { label?: string; value: string }[] {
	const facts = alerts.map((alert) => {
		const { label, value } = alertFact(alert, locale);
		return { ...(label && { label: cut(label) }), value: cut(value) };
	});
	return facts.length > MAX_LINES ? [...facts.slice(0, MAX_LINES - 1), { value: '…' }] : facts;
}

function alertFact(alert: Alert, locale: Locale): { label?: string; value: string } {
	const options = { locale };
	switch (alert.kind) {
		case 'deletions':
			return { label: m.alert_mail_deletions({}, options), value: alert.token };
		case 'consent':
			return {
				label: alert.expiresOn
					? m.alert_mail_consent_soon({ date: formatShortDate(alert.expiresOn, locale) }, options)
					: m.alert_mail_consent_ended({}, options),
				value: alert.bank ?? m.alerts_bank_unnamed({}, options)
			};
		case 'balance':
			return { label: m.alert_settings_balance({}, options), value: alert.account };
		case 'budget': {
			const over = alert.status === 'over_budget';
			const usedUp = isUsedUp(alert.spentCents, alert.limitCents);
			const label = over
				? m.alert_mail_budget_over
				: usedUp
					? m.alert_mail_budget_used_up
					: m.alert_mail_budget_near;
			return { label: label({}, options), value: categoryDisplayName(alert.category, locale) };
		}
		case 'charge':
			return { value: m.alert_settings_charge({}, options) };
		case 'digest':
			return {
				label: m.alert_settings_digest({}, options),
				value: formatShortRange(alert.from, alert.to, locale)
			};
	}
}
