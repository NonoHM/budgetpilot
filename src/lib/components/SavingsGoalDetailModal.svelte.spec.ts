import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import SavingsGoalDetailModal from './SavingsGoalDetailModal.svelte';

describe('SavingsGoalDetailModal', () => {
	// #1744: the target ran out of the dialog on a phone. It takes its own line when it has to.
	it.each([
		['ordinary amounts on one line', 390, 120000, 350000, 1],
		['ordinary amounts on one line', 320, 120000, 350000, 1],
		['very large amounts inside the dialog', 390, 725125000000, 950000000000, 2],
		['very large amounts inside the dialog', 320, 7251250000000, 9500000000000, 2]
	])('holds %s at %i', async (_, width, currentAmountCents, targetAmountCents, lines) => {
		await page.viewport(width, 844);
		const noop = () => {};
		await render(SavingsGoalDetailModal, {
			goal: {
				name: 'Voyage',
				currentAmountCents,
				targetAmountCents,
				currency: lines === 1 ? 'EUR' : 'HUF',
				exponent: 2,
				targetDate: null,
				progressPercent: 34,
				status: 'in_progress',
				linkedAccount: null,
				linkStale: false,
				retypedAccountName: null,
				history: []
			},
			onClose: noop,
			onEdit: noop,
			onDelete: noop
		});
		await document.fonts.ready;
		const row = document.querySelector('[data-amounts]')!;
		const [current, target] = [...row.children].map((child) => child.getBoundingClientRect());
		const right = row.getBoundingClientRect().right;
		expect(current.right).toBeLessThanOrEqual(right);
		expect(target.right).toBeLessThanOrEqual(right);
		expect(target.top >= current.bottom - 4 ? 2 : 1).toBe(lines);
	});

	// #2025: stored at noon UTC, 31 December read 1 January in Auckland.
	it.each(['00:00:00.000', '12:00:00.000', '23:59:59.999'])(
		'names the day of the deadline wherever it is read (%s)',
		async (time) => {
			const noop = () => {};
			await render(SavingsGoalDetailModal, {
				goal: {
					name: 'Voyage',
					currentAmountCents: 90_000,
					targetAmountCents: 500_000,
					currency: 'EUR',
					exponent: 2,
					targetDate: `2099-12-31T${time}Z`,
					progressPercent: 18,
					status: 'in_progress',
					linkedAccount: null,
					linkStale: false,
					retypedAccountName: null,
					history: []
				},
				onClose: noop,
				onEdit: noop,
				onDelete: noop
			});
			expect(document.body.textContent).toContain('31 décembre 2099');
		}
	);

	// #1836: the account is still there, so the notice names it instead of calling it removed.
	it.each([
		['Livret', 'Livret a changé de type ; montant figé à sa dernière valeur connue.'],
		[null, 'Le compte lié a été supprimé ; montant figé à sa dernière valeur connue.']
	])('says why the amount no longer moves (retyped: %s)', async (retypedAccountName, notice) => {
		const noop = () => {};
		const screen = await render(SavingsGoalDetailModal, {
			goal: {
				name: 'Voyage',
				currentAmountCents: 90_000,
				targetAmountCents: 500_000,
				currency: 'EUR',
				exponent: 2,
				targetDate: null,
				progressPercent: 18,
				status: 'in_progress',
				linkedAccount: null,
				linkStale: true,
				retypedAccountName,
				history: []
			},
			onClose: noop,
			onEdit: noop,
			onDelete: noop
		});
		await expect.element(screen.getByText(notice, { exact: true })).toBeVisible();
	});

	it('closes from the cross on a phone, with no second button for it', async () => {
		await page.viewport(390, 844);
		const onClose = vi.fn();
		const screen = await render(SavingsGoalDetailModal, {
			goal: {
				name: 'Voyage',
				currentAmountCents: 90_000,
				targetAmountCents: 500_000,
				currency: 'EUR',
				exponent: 2,
				targetDate: null,
				progressPercent: 18,
				status: 'in_progress',
				linkedAccount: null,
				linkStale: false,
				retypedAccountName: null,
				history: []
			},
			onClose,
			onEdit: () => {},
			onDelete: () => {}
		});
		await expect.element(screen.getByRole('button', { name: /^Fermer/ })).toBeVisible();
		await screen.getByRole('button', { name: /^Fermer/ }).click();
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(screen.getByText('Voyage').elements()).toHaveLength(1);
	});
});
