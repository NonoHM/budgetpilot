import { denominationOf, type CurrencyCode } from '$lib/domain/currencies';
import { inForce } from '$lib/server/env/instanceSettings';
import { SETTINGS } from '$lib/server/env/settings';
import { OperatorFacingError } from '$lib/server/operatorFacingError';

/** The currency an account starts in (#1738). Its member changes it in /settings. */
export function newMemberCurrency(): CurrencyCode {
	const name = 'BP_DEFAULT_CURRENCY';
	const written = inForce(name, process.env.BP_DEFAULT_CURRENCY)?.trim() || SETTINGS[name].default;
	const known = denominationOf(written);
	if (known) return known.currency;
	throw new OperatorFacingError(
		`${name} must be a three-letter ISO 4217 currency code in capitals, such as USD (got ${JSON.stringify(written)}). ` +
			`The default is ${SETTINGS[name].default}: remove the line to use it.`
	);
}

export function assertNewMemberCurrencyConfigured(): void {
	newMemberCurrency();
}
