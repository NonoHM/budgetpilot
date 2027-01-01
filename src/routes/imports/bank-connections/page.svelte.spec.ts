import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';

const DAY_MS = 86_400_000;

const show = (status: string, days: number, names: string[] = [], form: unknown = null) =>
	render(Page, {
		data: {
			enabled: true,
			country: 'FR',
			connections: [
				{
					id: 'c1',
					provider: 'enablebanking',
					aspspName: 'Nova Bank',
					status,
					consentExpiresAt: new Date(Date.now() + days * DAY_MS).toISOString(),
					lastSyncAt: null,
					lastSyncStatus: null,
					syncAvailableAt: null,
					accountCount: names.length,
					accounts: names.map((name, index) => ({
						id: `a${index}`,
						name,
						netWorthAccountId: null,
						netWorthAccountName: null,
						providerCashAccountType: null
					})),
					createdAt: '2026-01-01T00:00:00.000Z'
				}
			],
			linkableNetWorthAccounts: [],
			banks: [],
			banksFailureCode: null,
			connected: false,
			errorMessage: null
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
		} as any,
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		form: form as any
	});

// #1739: the badge and the alert read one length, so they start on the same day.
describe('a bank access about to end', () => {
	it.each([
		['active', 8, 'Active'],
		['active', 6.9, 'Expire bientôt'],
		['revoked', 6.9, 'Déconnectée']
	])('%s with %d days left says « %s »', async (status, days, badge) => {
		await show(status, days);
		await expect.element(page.getByText(badge, { exact: true }).first()).toBeInTheDocument();
	});
});

const named = (count: number) => Array.from({ length: count }, (_, index) => `Compte ${index + 1}`);

// A bank can hold many accounts: three, then « Tout voir » (owner, 2027-01-01).
describe('a connection with many accounts', () => {
	it('shows three of four, then all of them, then three again', async () => {
		await show('active', 90, named(4));
		await expect.element(page.getByText('Compte 3', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('Compte 4', { exact: true })).not.toBeInTheDocument();
		await page.getByRole('button', { name: 'Tout voir (4)' }).click();
		await expect.element(page.getByText('Compte 4', { exact: true })).toBeInTheDocument();
		await page.getByRole('button', { name: 'Voir moins' }).click();
		await expect.element(page.getByText('Compte 4', { exact: true })).not.toBeInTheDocument();
	});

	it('shows all three with nothing to open', async () => {
		await show('active', 90, named(3));
		await expect.element(page.getByText('Compte 3', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: /Tout voir/ })).not.toBeInTheDocument();
	});
});

describe('what a sync left out', () => {
	const lines = named(5).map((name) => `${name} : non synchronisé`);
	const synced = (notAdded: unknown[]) => ({ success: 'Fini', notAdded });

	it('shows three lines and keeps what to do behind the info icon', async () => {
		await show('active', 90, [], synced([{ lines, help: 'Renouveler la connexion.' }]));
		const warning = page.getByRole('alert');
		await expect.element(warning.getByText(lines[2], { exact: true })).toBeInTheDocument();
		await expect.element(warning.getByText(lines[3], { exact: true })).not.toBeInTheDocument();
		await expect.element(page.getByRole('tooltip')).not.toBeInTheDocument();
		await warning.getByRole('button', { name: 'Renouveler la connexion.' }).click();
		await expect.element(page.getByRole('tooltip')).toHaveTextContent('Renouveler la connexion.');
		await warning.getByRole('button', { name: 'Tout voir (5)' }).click();
		await expect.element(warning.getByText(lines[4], { exact: true })).toBeInTheDocument();
	});

	it('says it again after a second sync, when the first warning was closed', async () => {
		const first = synced([{ lines: [lines[0]], help: 'Aide' }]);
		const screen = await show('active', 90, [], first);
		await page.getByRole('alert').getByRole('button', { name: 'Fermer' }).click();
		await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		await screen.rerender({ form: synced([{ lines: [lines[1]], help: 'Aide' }]) as any });
		await expect.element(page.getByText(lines[1], { exact: true })).toBeInTheDocument();
	});
});
