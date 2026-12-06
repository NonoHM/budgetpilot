import type { RuleConditionRow } from '$lib/domain/ruleConditions';
import type { StoredRuleConditions } from './rules';

/**
 * Test-only: the condition fields `findMatchingCategoryRule` requires (#1457), for specs that
 * exercise the LABEL match. A rule with no condition and a row any such rule accepts, so a spec
 * written before conditions keeps testing what it tested.
 */
export const NO_CONDITIONS: StoredRuleConditions = {
	accountId: null,
	direction: null,
	amountMinMinor: null,
	amountMaxMinor: null,
	amountCurrency: null,
	amountExponent: null
};

export const ANY_ROW: RuleConditionRow = {
	accountId: 'account-fixture',
	amountCents: -1000,
	currency: 'EUR',
	exponent: 2,
	type: null
};
