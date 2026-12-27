import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import BudgetPrefillForm from './BudgetPrefillForm.svelte';
import type { BudgetProposal } from '$lib/domain/budgetPrefill';
import * as m from '$lib/paraglide/messages';
import { formatCents } from '$lib/domain/budget';
import { baseDenomination } from '$lib/money/baseDenomination';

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
		expect([...boxes].map((box) => box.value)).toEqual(['6000:4000:Loisirs', '9000:new:Maison']);
	});

	it('leaves a budget that carries unticked, and says why', async () => {
		// A new limit restarts the carry (#1456): ticking it by default would drop a balance unasked.
		const screen = await render(BudgetPrefillForm, props());
		const boxes = screen.container.querySelectorAll<HTMLInputElement>('input[name="pick"]');
		expect([...boxes].map((box) => box.checked)).toEqual([false, true]);
		await expect.element(screen.getByText(m.budgets_prefill_carry_hint())).toBeVisible();
	});

	it('keeps choices by category and only counts rows in the selected period', async () => {
		const screen = await render(BudgetPrefillForm, props());
		const boxes = () => [
			...screen.container.querySelectorAll<HTMLInputElement>('input[name="pick"]')
		];
		boxes()[1].click();
		await screen.rerender(
			props({
				window: 6,
				proposals: [
					{ ...rows[0], proposedCents: 8000 },
					{ ...rows[0], categoryName: 'Repas' },
					{ ...rows[1], categoryName: 'Voyage' }
				]
			})
		);
		expect(boxes().map((box) => [box.value, box.checked])).toEqual([
			['6000:4000:Voyage', false],
			['8000:new:Maison', false],
			['9000:new:Repas', true]
		]);
		await screen.rerender(props());
		await expect
			.element(screen.getByRole('button', { name: m.budgets_prefill_submit({ count: 0 }) }))
			.toBeDisabled();
	});

	it('cannot save with nothing ticked', async () => {
		const screen = await render(BudgetPrefillForm, props({ proposals: [{ ...rows[1] }] }));
		await expect
			.element(screen.getByRole('button', { name: m.budgets_prefill_submit({ count: 0 }) }))
			.toBeDisabled();
	});

	// Redesign (#1522 follow-up): one heading says « new », so six rows no longer each repeat
	// « No budget yet »; a budget that already exists sits under « Changes » with its amount now.
	it('splits the proposal into new budgets and changes, under their own headings', async () => {
		const screen = await render(BudgetPrefillForm, props());
		const fresh = screen.getByRole('group', { name: m.budgets_prefill_group_new() });
		const changed = screen.getByRole('group', { name: m.budgets_prefill_group_changed() });
		await expect.element(fresh.getByText('Maison')).toBeVisible();
		expect(fresh.element().textContent).not.toContain('Loisirs');
		await expect.element(changed.getByText('Loisirs')).toBeVisible();
		expect(changed.element().textContent).not.toContain('Maison');
		expect(screen.container.textContent).toContain(
			m.budgets_prefill_current({ amount: formatCents(4_000, undefined, baseDenomination()) })
		);
	});

	it('puts the changes to budgets already set before the new ones', async () => {
		// Lowering a limit the member chose is the riskier decision; it must not sit below the fold.
		const screen = await render(BudgetPrefillForm, props());
		const headings = [...screen.container.querySelectorAll('form [role="group"] h3')];
		expect(headings.map((h) => h.textContent?.trim())).toEqual([
			m.budgets_prefill_group_changed(),
			m.budgets_prefill_group_new()
		]);
	});

	it('leaves out a group with no row', async () => {
		const screen = await render(BudgetPrefillForm, props({ proposals: [rows[0]] }));
		expect(screen.container.querySelectorAll('form [role="group"]')).toHaveLength(1);
		expect(screen.container.textContent).not.toContain(m.budgets_prefill_group_changed());
	});

	it('toggles a row from anywhere on it, and the save names how many it keeps', async () => {
		// The whole row is the target (44 px floor, thumb-friendly), not a 16 px box.
		const screen = await render(BudgetPrefillForm, props());
		const save = screen.getByRole('button', { name: m.budgets_prefill_submit({ count: 1 }) });
		await expect.element(save).toBeEnabled();
		await screen.getByText('Maison').click();
		await expect
			.element(screen.getByRole('button', { name: m.budgets_prefill_submit({ count: 0 }) }))
			.toBeDisabled();
		const row = screen.getByText('Maison').element().closest('label')!;
		expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(56);
	});

	it('keeps each box reachable from the keyboard though it is drawn as a round check', async () => {
		// Visually hidden, never display:none: a hidden input cannot take focus, so Tab skips it.
		const screen = await render(BudgetPrefillForm, props());
		const box = screen.container.querySelector<HTMLInputElement>('input[name="pick"]')!;
		box.focus();
		expect(document.activeElement).toBe(box);
	});

	it('keeps the save in view while the list scrolls inside the dialog, and only there', async () => {
		// A long proposal pushed the one action below a scrolling dialog. On the page itself the
		// bottom tab bar would cover a sticky row at 390, so it stays in the flow there.
		const dialog = document.body.appendChild(document.createElement('div'));
		dialog.setAttribute('role', 'dialog');
		const inDialog = await render(BudgetPrefillForm, props(), { baseElement: dialog });
		const footer = (screen: typeof inDialog) =>
			screen.getByRole('button', { name: m.budgets_prefill_submit({ count: 1 }) }).element()
				.parentElement!;
		expect(getComputedStyle(footer(inDialog)).position).toBe('sticky');
		inDialog.unmount();
		dialog.remove();
		const onPage = await render(BudgetPrefillForm, props());
		expect(getComputedStyle(footer(onPage)).position).toBe('static');
	});

	it('says no history yet, or nothing to change, from the months it read', async () => {
		const none = await render(BudgetPrefillForm, props({ proposals: [], months: 0 }));
		await expect.element(none.getByText(m.budgets_prefill_none())).toBeVisible();
		none.unmount();
		const done = await render(BudgetPrefillForm, props({ proposals: [], months: 3 }));
		await expect.element(done.getByText(m.budgets_prefill_up_to_date())).toBeVisible();
	});
});
