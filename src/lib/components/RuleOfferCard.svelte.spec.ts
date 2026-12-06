import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import RuleOfferCard from './RuleOfferCard.svelte';
import * as m from '$lib/paraglide/messages';

/**
 * #1521: the offer names the text the rule will match and the category, and posts only the row.
 * The sentence is compared whole, so a malformed join of correct parts fails.
 */
const props = {
	offer: { transactionId: 'tx-1', matchText: 'cb carrefour', category: 'Courses' },
	categoryLabel: 'Courses',
	actionFor: (action: string) => `?/${action}`
};

describe('RuleOfferCard', () => {
	it('asks with the match text and the category, and posts only the row', async () => {
		render(RuleOfferCard, props);
		await expect
			.element(page.getByTestId('rule-offer').getByText(/cb carrefour/))
			.toHaveTextContent(
				m.transactions_rule_offer_question({ text: 'cb carrefour', category: 'Courses' })
			);
		const form = document.querySelector('[data-testid="rule-offer"] form');
		expect(form?.getAttribute('action')).toBe('?/createRuleFromCorrection');
		const posted = [...(form?.querySelectorAll('input') ?? [])].map((input) => [
			input.name,
			input.value
		]);
		expect(posted).toEqual([['transactionId', 'tx-1']]);
	});

	it('goes away on « Not now » without posting', async () => {
		render(RuleOfferCard, props);
		await userEvent.click(page.getByRole('button', { name: m.transactions_rule_offer_dismiss() }));
		await expect.element(page.getByTestId('rule-offer')).not.toBeInTheDocument();
	});
});
