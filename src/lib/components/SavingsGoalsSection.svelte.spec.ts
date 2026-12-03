import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import SavingsGoalsSection from './SavingsGoalsSection.svelte';

/**
 * #1451, found by both contradiction passes: the edit form was filled at exponent 2 while the
 * server reads the posted text at the goal's own exponent, so saving a dinar goal unchanged stored
 * ten times its target. The prefill must be written in the unit the server reads.
 */
function goal(currency: string, exponent: number, targetAmountCents: number) {
	return {
		id: 'g1',
		name: 'Voyage',
		targetAmountCents,
		currentAmountCents: 0,
		currency,
		exponent,
		targetDate: null,
		progressPercent: 0,
		status: 'in_progress' as const,
		linkedAccount: null,
		linkStale: false,
		reachedAt: null,
		reachedBannerDismissedAt: null,
		createdAt: '2026-11-01T00:00:00.000Z',
		history: []
	};
}

async function editFormTarget(currency: string, exponent: number, targetAmountCents: number) {
	const screen = await render(SavingsGoalsSection, {
		goals: [goal(currency, exponent, targetAmountCents)],
		linkableAccounts: []
	});
	await screen.getByText('Voyage').first().click();
	await screen.getByText(m.savings_goal_edit()).click();
	const input = document.querySelector<HTMLInputElement>('input[name="targetAmount"]');
	return input?.value;
}

describe('SavingsGoalsSection edit prefill (#1451)', () => {
	it('fills a dinar goal at three decimals', async () => {
		expect(await editFormTarget('KWD', 3, 1234)).toMatch(/^1[.,]234$/);
	});

	it('fills a yen goal with no decimals', async () => {
		expect(await editFormTarget('JPY', 0, 20_000)).toMatch(/^20[\s\u202f.,]?000$/);
	});
});
