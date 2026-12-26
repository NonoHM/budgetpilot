import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import RuleSuggestions from './RuleSuggestions.svelte';
import * as m from '$lib/paraglide/messages';

/**
 * #1521 part 2: each suggestion names its text and category, and both of its forms post only the
 * text, which the server matches against the member's own suggestions.
 */
const suggestions = [
	{ matchText: 'cb carrefour', category: 'Courses', categoryKey: 'courses', count: 2 },
	{ matchText: 'odeon cinema', category: 'Loisirs', categoryKey: 'loisirs', count: 1 }
];

describe('RuleSuggestions', () => {
	it('asks once per suggestion, with its count, and posts only the text', async () => {
		render(RuleSuggestions, { suggestions });
		const box = page.getByTestId('rule-suggestions');
		await expect
			.element(box.getByText(/cb carrefour/))
			.toHaveTextContent(
				m.transactions_rule_offer_question({ text: 'cb carrefour', category: 'Courses' })
			);
		await expect.element(box.getByText(m.rules_suggestions_count({ count: 2 }))).toBeVisible();
		const forms = [...document.querySelectorAll('[data-testid="rule-suggestions"] form')];
		expect(forms.map((form) => form.getAttribute('action'))).toEqual([
			'?/acceptSuggestion',
			'?/dismissSuggestion',
			'?/acceptSuggestion',
			'?/dismissSuggestion'
		]);
		for (const form of forms) {
			const posted = [...form.querySelectorAll('input')].map((input) => [input.name, input.value]);
			expect(posted).toHaveLength(1);
			expect(posted[0][0]).toBe('matchText');
		}
	});

	it('renders nothing when there is no suggestion', async () => {
		render(RuleSuggestions, { suggestions: [] });
		expect(document.querySelector('[data-testid="rule-suggestions"]')).toBeNull();
	});
});
