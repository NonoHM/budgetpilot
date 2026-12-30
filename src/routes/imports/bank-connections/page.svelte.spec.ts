import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';

const DAY_MS = 86_400_000;

const show = (status: string, days: number) =>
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
					accountCount: 0,
					accounts: [],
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
		form: null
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
