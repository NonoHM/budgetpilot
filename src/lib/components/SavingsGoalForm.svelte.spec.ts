import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import SavingsGoalForm from './SavingsGoalForm.svelte';

// #1750: the parent builds `values` again at each refresh of the page, while the form is open.
it('keeps what is typed when the page behind is refreshed', async () => {
	const props = () => ({
		action: '?/createSavingsGoal',
		values: {
			name: '',
			targetAmountEuros: '',
			trackingMode: 'manual' as const,
			netWorthAccountId: '',
			currentAmountEuros: '',
			targetDate: '',
			currency: 'EUR'
		},
		linkableAccounts: [],
		onCancel: () => {},
		onSuccess: () => {}
	});
	const { rerender } = await render(SavingsGoalForm, props());
	const target = page.getByLabelText(m.savings_goal_form_target_label());
	await target.fill('1000');
	await rerender(props());
	await expect.element(target).toHaveValue('1000');
});
