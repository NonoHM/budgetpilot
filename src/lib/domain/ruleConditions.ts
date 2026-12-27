import { sameDenomination } from './money';
import { getTransactionKind } from './transaction';

/** A rule's optional conditions beside its label (#1457). NULL means « no condition ». */
export const RULE_DIRECTIONS = ['debit', 'credit'] as const;

/** What the form posts for « any account » and « both », read as no condition. */
export const RULE_CONDITION_ANY = 'any';
export type RuleDirection = (typeof RULE_DIRECTIONS)[number];

export function isRuleDirection(value: string): value is RuleDirection {
	return (RULE_DIRECTIONS as readonly string[]).includes(value);
}

/** The stored column read through the closed list: null is « both », any other word is unknown. */
export function isStoredRuleDirection(value: string | null): value is RuleDirection | null {
	return value === null || isRuleDirection(value);
}

export interface RuleConditions {
	accountId: string | null;
	direction: RuleDirection | null;
	/** Magnitudes in minor units of `amountCurrency` at `amountExponent`, both bounds inclusive. */
	amountMinMinor: number | null;
	amountMaxMinor: number | null;
	amountCurrency: string | null;
	amountExponent: number | null;
}

export interface RuleConditionRow {
	accountId: string;
	amountCents: number;
	currency: string;
	exponent: number;
	/** The stored direction; an imported row stores the magnitude, so its sign says nothing. */
	type: string | null;
}

/**
 * Whether a row meets every condition the rule sets. The direction is the row's kind, as every
 * money read resolves it (`getTransactionKind`), and zero is neither. An amount bound holds only in the rule's own denomination: there is
 * no conversion, so a row in another currency never meets it.
 */
export function ruleConditionsHold(row: RuleConditionRow, rule: RuleConditions): boolean {
	if (rule.accountId !== null && row.accountId !== rule.accountId) return false;
	if (rule.direction !== null) {
		if (row.amountCents === 0) return false;
		const kind = getTransactionKind(row);
		if (kind !== (rule.direction === 'debit' ? 'expense' : 'income')) return false;
	}
	if (rule.amountMinMinor === null && rule.amountMaxMinor === null) return true;
	if (
		rule.amountCurrency === null ||
		rule.amountExponent === null ||
		!sameDenomination(row, { currency: rule.amountCurrency, exponent: rule.amountExponent })
	) {
		return false;
	}
	const magnitude = Math.abs(row.amountCents);
	if (rule.amountMinMinor !== null && magnitude < rule.amountMinMinor) return false;
	if (rule.amountMaxMinor !== null && magnitude > rule.amountMaxMinor) return false;
	return true;
}

/** A rule's name, text and target are refused past this length (`parseCategoryRuleInput`). */
export const MAX_RULE_FIELD_LENGTH = 80;
