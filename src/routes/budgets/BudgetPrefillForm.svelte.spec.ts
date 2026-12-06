import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import BudgetPrefillForm from './BudgetPrefillForm.svelte';
import type { BudgetProposal } from '$lib/domain/budgetPrefill';
import * as m from '$lib/paraglide/messages';

const rows: BudgetProposal[] = [
	{
		categoryName: 'Maison',
		currentCents: null,
		carries: false,
		proposedCents: 9_000,
		source: 'average'
	},
	{
		categoryName: 'Loisirs',
		currentCents: 4_000,
		carries: true,
		proposedCents: 6_000,
		source: 'recurring'
	}
];

const props = (overrides = {}) => ({
	proposals: rows,
	months: 3,
	window: 3 as const,
	onSaved: () => {},
	...overrides
});

describe('BudgetPrefillForm (#1522)', () => {
	it('posts each row as the amount shown and its name', async () => {
		const screen = await render(BudgetPrefillForm, props());
		const boxes = screen.container.querySelectorAll<HTMLInputElement>('input[name="pick"]');
		expect([...boxes].map((box) => box.value)).toEqual(['9000:Maison', '6000:Loisirs']);
	});

	it('leaves a budget that carries unticked, and says why', async () => {
		// A new limit restarts the carry (#1456): ticking it by default would drop a balance unasked.
		const screen = await render(BudgetPrefillForm, props());
		const boxes = screen.container.querySelectorAll<HTMLInputElement>('input[name="pick"]');
		expect([...boxes].map((box) => box.checked)).toEqual([true, false]);
		await expect.element(screen.getByText(m.budgets_prefill_carry_hint())).toBeVisible();
	});

	it('cannot save with nothing ticked', async () => {
		const screen = await render(BudgetPrefillForm, props({ proposals: [{ ...rows[1] }] }));
		await expect
			.element(screen.getByRole('button', { name: m.budgets_prefill_submit() }))
			.toBeDisabled();
	});

	it('says no history yet, or nothing to change, from the months it read', async () => {
		const none = await render(BudgetPrefillForm, props({ proposals: [], months: 0 }));
		await expect.element(none.getByText(m.budgets_prefill_none())).toBeVisible();
		none.unmount();
		const done = await render(BudgetPrefillForm, props({ proposals: [], months: 3 }));
		await expect.element(done.getByText(m.budgets_prefill_up_to_date())).toBeVisible();
	});
});
