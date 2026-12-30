import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { currencySymbol } from '$lib/domain/money';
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
		retypedAccountName: null,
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

/**
 * #1451: once the base can change, a goal kept in the old base is edited in ITS pair: the amount
 * field names its currency, and only accounts in its pair are offered (the server refuses others).
 */
describe('SavingsGoalsSection edit follows the goal pair (#1451)', () => {
	const accounts = [
		{ id: 'eur', name: 'Livret', currency: 'EUR', exponent: 2 },
		{ id: 'jpy', name: 'Yucho', currency: 'JPY', exponent: 0 }
	];

	async function openEdit() {
		const screen = await render(SavingsGoalsSection, {
			goals: [goal('JPY', 0, 20_000)],
			linkableAccounts: accounts
		});
		await screen.getByText('Voyage').first().click();
		await screen.getByText(m.savings_goal_edit()).click();
		return screen;
	}

	it('names the goal currency on the amount field', async () => {
		const screen = await openEdit();
		await expect
			.element(screen.getByText(currencySymbol('JPY', getLocale())).first())
			.toBeInTheDocument();
	});

	it('offers only accounts in the goal pair', async () => {
		const screen = await openEdit();
		await screen.getByText(m.savings_goal_form_tracking_linked()).click();
		await screen.getByRole('button', { name: 'Ouvrir la liste' }).click();
		await expect.element(screen.getByRole('option', { name: 'Yucho' })).toBeInTheDocument();
		expect(screen.getByRole('option').elements()).toHaveLength(1);
	});
});

/** #1912: 25 goals reached stacked 25 banners above the goals. */
describe('SavingsGoalsSection: goals reached', () => {
	const reached = (id: string, over: object = {}) => ({
		...goal('EUR', 2, 1_000),
		id,
		name: `Goal ${id}`,
		reachedAt: '2026-11-02T00:00:00.000Z',
		...over
	});
	const ids = () =>
		[...document.querySelectorAll<HTMLInputElement>('form input[name="id"]')].map((i) => i.value);

	it('names the only one', async () => {
		const screen = await render(SavingsGoalsSection, {
			goals: [reached('a'), { ...goal('EUR', 2, 1_000), id: 'z' }],
			linkableAccounts: []
		});
		await expect
			.element(screen.getByText(m.savings_goal_reached_banner({ name: 'Goal a' })))
			.toBeVisible();
		expect(ids()).toEqual(['a']);
	});

	it('counts several in one banner, which posts those it counted', async () => {
		const screen = await render(SavingsGoalsSection, {
			goals: [
				reached('a'),
				reached('b'),
				reached('seen', { reachedBannerDismissedAt: '2026-11-03T00:00:00.000Z' })
			],
			linkableAccounts: []
		});
		await expect
			.element(screen.getByText(m.savings_goals_reached_banner({ count: 2 })))
			.toBeVisible();
		expect(screen.getByRole('status').elements()).toHaveLength(1);
		expect(ids()).toEqual(['a', 'b']);
	});
});
