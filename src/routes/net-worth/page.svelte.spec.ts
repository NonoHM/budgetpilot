import { DEFAULT_DENOMINATION } from '$lib/domain/money';
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { ActionData, PageData } from './$types';

// Verifies the AlertBanner gating on /net-worth (src/routes/net-worth/+page.svelte). This page
// ALREADY had a page-level form.error banner before this change — the highest-risk case, since
// a regression here means an existing, previously-correct banner starts double-rendering
// alongside the newly-converted modal banners. Same generic `form.error` key is reused by the
// page-level banner and by each modal's own contextual banner; gating
// (`!showCreateModal && !editingAccount && !deletingAccount`) must keep exactly one
// role="alert" visible at a time.

function baseData(overrides: Partial<PageData> = {}): PageData {
	return {
		accounts: [],
		totalsAccounts: [],
		series: [],
		totalsCurrency: 'EUR',
		converted: { count: 0, currencies: [] },
		leftOut: { count: 0, currencies: [] },
		manualAccountNetWorthAccountId: null,
		savingsGoals: [],
		linkableAccounts: [],
		...overrides
	} as PageData;
}

describe('/net-worth AlertBanner gating', () => {
	it('shows the page-level error banner when no modal is open', async () => {
		const screen = await render(Page, {
			data: baseData(),
			form: { error: 'Boom' } as unknown as ActionData
		});

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
		await expect.element(screen.getByText('Boom')).toBeInTheDocument();
	});

	it('renders exactly one role="alert" while the create modal is open with a form error', async () => {
		const screen = await render(Page, {
			data: baseData({ accounts: [] }),
			form: { error: 'Name is required' } as unknown as ActionData
		});

		// Open the create modal via the empty-state CTA (data.accounts is empty).
		await screen.getByText('Ajouter mon premier compte').click();

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
	});

	it('renders exactly one role="alert" while the edit modal is open with a form error', async () => {
		const screen = await render(Page, {
			data: baseData({
				accounts: [
					{
						id: 'a1',
						name: 'Livret A',
						type: 'savings',
						balanceCents: 500000,
						...DEFAULT_DENOMINATION,
						balanceEuros: '5000,00',
						connected: false,
						createdAt: '2026-07-01T00:00:00.000Z',
						updatedAt: '2026-07-01T00:00:00.000Z'
					}
				]
			}),
			form: { error: 'Update failed' } as unknown as ActionData
		});

		const editButtons = screen.container.querySelectorAll('button[aria-label*="Modifier"]');
		expect(editButtons.length).toBeGreaterThan(0);
		(editButtons[0] as HTMLButtonElement).click();
		await new Promise((resolve) => setTimeout(resolve, 0));

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
	});

	it('renders exactly one role="alert" while the delete ConfirmDialog is open with a form error', async () => {
		const screen = await render(Page, {
			data: baseData({
				accounts: [
					{
						id: 'a1',
						name: 'Livret A',
						type: 'savings',
						balanceCents: 500000,
						...DEFAULT_DENOMINATION,
						balanceEuros: '5000,00',
						connected: false,
						createdAt: '2026-07-01T00:00:00.000Z',
						updatedAt: '2026-07-01T00:00:00.000Z'
					}
				]
			}),
			form: { error: 'Delete failed' } as unknown as ActionData
		});

		const deleteButtons = screen.container.querySelectorAll('button[aria-label*="Supprimer"]');
		expect(deleteButtons.length).toBeGreaterThan(0);
		(deleteButtons[0] as HTMLButtonElement).click();
		await new Promise((resolve) => setTimeout(resolve, 0));

		const alerts = document.querySelectorAll('[role="alert"]');
		expect(alerts.length).toBe(1);
	});

	it('shows the success banner with the server-provided text after a successful action', async () => {
		const screen = await render(Page, {
			data: baseData(),
			form: { success: 'Compte créé' } as unknown as ActionData
		});

		const statuses = document.querySelectorAll('[role="status"]');
		expect(statuses.length).toBe(1);
		await expect.element(screen.getByText('Compte créé')).toBeInTheDocument();
	});

	it('renders no alert/status banner when form is null', async () => {
		await render(Page, { data: baseData(), form: null });

		expect(document.querySelectorAll('[role="alert"]').length).toBe(0);
		expect(document.querySelectorAll('[role="status"]').length).toBe(0);
	});
});

describe('#1451: the create form picks the account currency', () => {
	it('offers a currency picker preset to the base, posted as currency', async () => {
		const screen = await render(Page, {
			data: baseData({ totalsCurrency: { currency: 'JPY', exponent: 0 } } as never),
			form: null as unknown as ActionData
		});
		await screen.getByText('Ajouter mon premier compte').click();

		await expect
			.element(screen.getByRole('combobox', { name: 'Devise' }))
			.toHaveValue(expect.stringMatching(/^JPY/));
		const posted = document.querySelector<HTMLInputElement>(
			'form[action="?/create"] input[name="currency"]'
		);
		expect(posted?.value).toBe('JPY');
	});
});

describe('/net-worth account card at 390 (#1295)', () => {
	const account = {
		id: 'a1',
		name: 'Livret A',
		type: 'savings' as const,
		balanceCents: 500000,
		...DEFAULT_DENOMINATION,
		balanceEuros: '5000,00',
		connected: false,
		createdAt: '2026-07-01T00:00:00.000Z',
		updatedAt: '2026-07-01T00:00:00.000Z'
	};

	it('puts edit and delete beside the name, with no « ··· » row under the card', async () => {
		const { page } = await import('vitest/browser');
		await page.viewport(390, 844);
		await render(Page, { data: baseData({ accounts: [account] }), form: null });

		const visible = (label: string) =>
			[...document.querySelectorAll(`button[aria-label="${label}"]`)].filter((b) =>
				b.checkVisibility()
			);
		// Labels from the catalogue in `fr` (pinned): « Modifier Livret A », « Supprimer Livret A ».
		const edit = visible('Modifier Livret A');
		const remove = visible('Supprimer Livret A');
		expect(edit).toHaveLength(1);
		expect(remove).toHaveLength(1);
		// Same line as the name: the two controls sit in the card's first row.
		const name = [...document.querySelectorAll('div')].find(
			(d) => d.textContent?.trim() === 'Livret A' && d.checkVisibility()
		)!;
		expect(
			Math.abs(remove[0].getBoundingClientRect().top - name.getBoundingClientRect().top)
		).toBeLessThan(24);
		expect(
			[...document.querySelectorAll('button')].filter(
				(b) => b.textContent?.trim() === '···' && b.checkVisibility()
			)
		).toHaveLength(0);
	});
});
