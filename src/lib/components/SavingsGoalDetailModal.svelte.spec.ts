import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import SavingsGoalDetailModal from './SavingsGoalDetailModal.svelte';

describe('SavingsGoalDetailModal', () => {
	// #1744: the target ran out of the dialog on a phone. It takes its own line when it has to.
	it.each([
		['ordinary amounts on one line', 120000, 350000, 1],
		['very large amounts inside the dialog', 725125000000, 950000000000, 2]
	])('holds %s at 390', async (_, currentAmountCents, targetAmountCents, lines) => {
		await page.viewport(390, 844);
		const noop = () => {};
		await render(SavingsGoalDetailModal, {
			goal: {
				name: 'Voyage',
				currentAmountCents,
				targetAmountCents,
				currency: 'HUF',
				exponent: 2,
				targetDate: null,
				progressPercent: 34,
				status: 'in_progress',
				linkedAccount: null,
				linkStale: false,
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
});
