import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import type { PageData } from './$types';

const data = (role: 'ADMIN' | 'USER') =>
	({
		view: 'account',
		account: { email: 'paul.mercier@example.com', role },
		mfa: { status: 'disabled' },
		access: { confirmed: false, methods: ['password'] },
		security: { authMode: 'locale', runtime: 'local', version: '1', latestSessionCreatedAt: null },
		sessions: [],
		securityActivity: [],
		securityActivityRetentionDays: 180,
		tags: [],
		columnMappings: [],
		accounts: [],
		accountsInvitation: false,
		accountNameMaxLength: 120,
		linkableNetWorthAccounts: [],
		missingReceipts: { sizes: [], transactionIds: [] },
		columnMappingCap: 50,
		rememberedAccounts: []
	}) as unknown as PageData;

describe('Settings names the role in the reader’s language, not as it is stored', () => {
	// Tests run in `fr`, where neither word is the stored one.
	it.each([
		['USER', 'Membre'],
		['ADMIN', 'Admin']
	] as const)('%s reads %s', async (role, label) => {
		const { container } = await render(Page, { params: {}, data: data(role), form: null });
		await expect.element(page.getByText(label, { exact: true }).first()).toBeInTheDocument();
		expect(container.querySelector('dl')!.textContent).not.toMatch(new RegExp(`\\b${role}\\b`));
	});
});
