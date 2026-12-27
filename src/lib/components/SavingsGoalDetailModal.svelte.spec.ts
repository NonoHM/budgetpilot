import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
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
