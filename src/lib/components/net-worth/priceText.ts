import type { PriceIssue } from '$lib/domain/priceSources';
import * as m from '$lib/paraglide/messages';

/** Why the last price read was not taken: a word on its row, then what to do in its window. */
export const PRICE_ISSUE_TEXT: Record<
	PriceIssue,
	{ short: () => string; long: (names: { source: string }) => string }
> = {
	not_found: { short: m.price_issue_not_found, long: m.price_issue_not_found_long },
	currency: { short: m.price_issue_currency, long: m.price_issue_currency_long },
	jump: { short: m.price_issue_jump, long: () => m.price_issue_jump_long() },
	rate: { short: m.price_issue_rate, long: () => m.price_issue_rate_long() }
};

export const priceIssueText = (issue: string | null | undefined) =>
	issue && Object.hasOwn(PRICE_ISSUE_TEXT, issue) ? PRICE_ISSUE_TEXT[issue as PriceIssue] : null;
