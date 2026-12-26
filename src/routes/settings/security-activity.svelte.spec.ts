import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';

/**
 * #1192: the « Recent security activity » card on the account tab, as the load shapes it. Each row
 * is ONE sentence compared whole (a doubled count would pass a `toContain`), and a run of failures
 * says how many it stands for. The rows' content against a real engine is
 * `securityEvents.db-smoke.ts`'s.
 */
function baseData(overrides: Partial<PageData> = {}): PageData {
	return {
		// The section lives on the « account » tab (#1295).
		view: 'account',
		account: { email: 'demo@example.com', role: 'ADMIN' },
		mfa: { status: 'disabled' },
		access: { confirmed: false, methods: ['password'] },
		security: {
			authMode: 'locale',
			runtime: 'local',
			version: '1.2.3',
			latestSessionCreatedAt: null
		},
		sessions: [],
		securityActivity: [],
		securityActivityRetentionDays: 180,
		tags: [],
		columnMappings: [],
		// The Comptes section reads these four. Present and empty rather than absent: the page reads
		// `data.accounts.length`, so an omitted key is a render crash rather than an empty section,
		// and this file is about a different section arriving intact beside it.
		accounts: [],
		accountsInvitation: false,
		accountNameMaxLength: 120,
		linkableNetWorthAccounts: [],
		columnMappingCap: 50,
		rememberedAccounts: [],
		...overrides
	} as PageData;
}

describe('Settings, recent security activity', () => {
	it('shows each row as one sentence, a failure run with its count, and the advice', async () => {
		expect.assertions(4);
		const at = new Date('2026-12-01T09:30:00Z');
		await render(Page, {
			params: {},
			data: baseData({
				securityActivity: [
					{ kind: 'second_factor_failed', occurredAt: at, count: 3 },
					{ kind: 'sign_in_failed', occurredAt: at, count: 1 },
					{ kind: 'sign_in', occurredAt: at, count: 1 }
				]
			}),
			form: null
		});
		const rows = page
			.getByRole('region', { name: m.settings_activity_heading() })
			.getByRole('listitem');
		await expect
			.element(
				rows
					.nth(0)
					.getByText(m.settings_activity_second_factor_failed_many({ count: 3 }), { exact: true })
			)
			.toBeInTheDocument();
		await expect
			.element(rows.nth(1).getByText(m.settings_activity_sign_in_failed_one(), { exact: true }))
			.toBeInTheDocument();
		await expect
			.element(rows.nth(2).getByText(m.settings_activity_sign_in(), { exact: true }))
			.toBeInTheDocument();
		await expect.element(page.getByText(m.settings_activity_advice())).toBeInTheDocument();
	});

	it('says nothing is recorded yet, and for how long rows are kept', async () => {
		expect.assertions(3);
		await render(Page, {
			params: {},
			data: baseData({ securityActivityRetentionDays: 90 }),
			form: null
		});
		await expect.element(page.getByText(m.settings_activity_empty())).toBeInTheDocument();
		await expect
			.element(page.getByText(m.settings_activity_kept({ days: 90 })))
			.toBeInTheDocument();
		await expect.element(page.getByText(m.settings_activity_advice())).not.toBeInTheDocument();
	});
});
