import { page, userEvent } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { tick } from 'svelte';
import '../../../routes/layout.css';
import * as m from '$lib/paraglide/messages';
import ColumnDesignationScreen from './ColumnDesignationScreen.svelte';
import type { RoleAssignment } from '$lib/domain/columnDesignation';

/**
 * #1207 C2c-3 (#1290), ADR #1206: the statement's account asked as a STEP OF ITS OWN, at both
 * widths, like the sign step: the question as the page heading, the reason under it, the accounts,
 * an exit. No option marked and nothing focused but the heading on arrival, unless the member came
 * back to change an answer already given.
 *
 * Every case names the two states it separates.
 */

const HEADERS = ['Date operation', 'Libelle', 'Montant'];
const FILE = {
	name: 'releve.csv',
	headers: HEADERS,
	samples: HEADERS.map((_, index) => [`v${index}a`, `v${index}b`]),
	rowCount: 12,
	detectedHeaderRow: true
};
const COMPLETE: RoleAssignment = { date: 0, label: 1, amount: 2, category: null, currency: null };
const ACCOUNTS = [
	{ id: 'account-a', name: 'Compte courant', discriminant: '4417', transactionCount: 4 },
	{ id: 'account-b', name: 'Livret A', discriminant: null, transactionCount: 2 }
];

async function mount(props: Record<string, unknown> = {}) {
	return await render(ColumnDesignationScreen, {
		file: FILE,
		initialAssignment: COMPLETE,
		accounts: ACCOUNTS,
		initialAccountId: null,
		accountHint: m.import_account_hint_no_identifier(),
		announceDelayMs: 0,
		...props
	});
}

const row = () =>
	page.getByRole('button', { name: new RegExp(`^${m.import_account_row_label()}`) });
const heading = () => page.getByRole('heading', { level: 1, name: m.import_account_step_title() });
const step = () => document.querySelector('[data-testid="account-step"]');

for (const [width, height] of [
	[390, 844],
	[1280, 800]
] as const) {
	describe(`the account question at ${width}`, () => {
		beforeEach(async () => {
			await page.viewport(width, height);
		});

		it('replaces the screen, the question as its heading, focused, nothing marked', async () => {
			// SEPARATES: « a full-screen step whose heading is the question » FROM « a panel anchored
			// under the row over the screen ». The designation card must be gone, not covered.
			await mount();
			await row().click();
			await expect.element(heading()).toHaveFocus();
			expect(step()).not.toBeNull();
			expect(document.querySelector('[data-testid="designation-account"]')).toBeNull();
			// The reason the question is asked, once, under the heading.
			expect(step()?.textContent).toContain(m.import_account_hint_no_identifier());
			// No default (ADR #1206): no option carries the selection.
			const selected = [...document.querySelectorAll('[role="option"]')].filter(
				(option) => option.getAttribute('aria-selected') === 'true'
			);
			expect(selected).toHaveLength(0);
		});

		it('answers on one press and returns to the screen, focus on the row', async () => {
			// SEPARATES: « choosing answers and closes the step » FROM « choosing marks an option and
			// waits for another press ». The member's taps stay at two (row, account).
			await mount();
			await row().click();
			await page.getByRole('option', { name: /Livret A/ }).click();
			await tick();
			expect(step()).toBeNull();
			await expect
				.element(
					page.getByRole('button', {
						name: new RegExp(`^${m.import_account_row_label()}, Livret A`)
					})
				)
				.toHaveFocus();
		});

		it('Back leaves the question unanswered and returns focus to the row', async () => {
			// SEPARATES: « Back is an exit that answers nothing » FROM « Back takes the first account ».
			await mount();
			await row().click();
			await page.getByRole('button', { name: m.import_designate_amount_sign_back() }).click();
			await tick();
			expect(step()).toBeNull();
			await expect.element(row()).toHaveFocus();
			expect(row().element().getAttribute('aria-label') ?? row().element().textContent).not.toMatch(
				/Livret A|Compte courant/
			);
		});

		it('marks the answer in force when the member comes back to change it', async () => {
			// SEPARATES: « a returning member sees their answer marked » FROM « every arrival is blank ».
			// GOV.UK question pages: the previous answer is shown in the state they last saw it.
			await mount({ initialAccountId: 'account-a' });
			await row().click();
			await expect
				.element(page.getByRole('option', { name: /Compte courant/ }))
				.toHaveAttribute('aria-selected', 'true');
		});

		it('returns to « New account » after a cancelled creation, not to the heading or the list', async () => {
			// SEPARATES: « the member is put back where they stood » FROM « the step re-arrives on its
			// heading or its list ». Break K6 (the list focused by script) is green without this case:
			// on an ordinary arrival the heading takes the focus after the list does.
			await mount();
			await row().click();
			await page.getByRole('button', { name: m.import_account_new() }).click();
			await page.getByRole('dialog').getByRole('button', { name: m.common_cancel() }).click();
			await expect.element(heading()).toBeVisible();
			await expect
				.element(page.getByRole('button', { name: m.import_account_new() }))
				.toHaveFocus();
		});

		it('opens on Import pressed with no account, then imports with the account chosen', async () => {
			// SEPARATES: « the press asks the one missing answer, then carries on » FROM « the press
			// paints the row in error and waits for two more taps (row, account) and a second press ».
			// Taps from a screen with no account: 3 (Import, account, Import) before, 2 after.
			const onSubmit = vi.fn();
			await mount({ onSubmit });
			// The primary is a live control that refuses (aria-disabled), so clicked on the element.
			(page.getByTestId('designation-primary').element() as HTMLElement).click();
			await expect.element(heading()).toHaveFocus();
			await page.getByRole('option', { name: /Livret A/ }).click();
			await expect.poll(() => onSubmit.mock.calls.length).toBe(1);
			expect(onSubmit.mock.calls[0][0]).toMatchObject({ accountId: 'account-b' });
			// Contradiction pass F5: the step unmounted under the focus; it goes to the row, never the body.
			await expect
				.element(
					page.getByRole('button', {
						name: new RegExp(`^${m.import_account_row_label()}, Livret A`)
					})
				)
				.toHaveFocus();
		});

		it('Escape on the heading leaves the step unanswered (F6)', async () => {
			// SEPARATES: « Escape leaves the step from wherever the focus is » FROM « only from the list ».
			await mount();
			await row().click();
			await expect.element(heading()).toHaveFocus();
			await userEvent.keyboard('{Escape}');
			await tick();
			expect(step()).toBeNull();
			await expect.element(row()).toHaveFocus();
		});

		it('imports nothing when the member leaves that question with Back', async () => {
			// SEPARATES: « Back is an exit » FROM « Back still carries the press through ».
			const onSubmit = vi.fn();
			await mount({ onSubmit });
			(page.getByTestId('designation-primary').element() as HTMLElement).click();
			await expect.element(heading()).toHaveFocus();
			await page.getByRole('button', { name: m.import_designate_amount_sign_back() }).click();
			await expect.element(row()).toHaveFocus();
			await row().click();
			await page.getByRole('option', { name: /Livret A/ }).click();
			await tick();
			expect(onSubmit).not.toHaveBeenCalled();
		});

		it('is reachable by the keyboard alone: Tab to the list, arrows, Enter', async () => {
			// SEPARATES: « the list takes the focus by Tab from the heading » FROM « a list only the
			// mouse can reach » (the anchored panel's listbox was tabindex -1 and focused by script).
			await mount();
			await row().click();
			await expect.element(heading()).toHaveFocus();
			await userEvent.tab();
			expect(document.activeElement?.getAttribute('role')).toBe('listbox');
			await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
			await tick();
			expect(step()).toBeNull();
			await expect
				.element(
					page.getByRole('button', {
						name: new RegExp(`^${m.import_account_row_label()}, Livret A`)
					})
				)
				.toBeInTheDocument();
		});
	});
}
