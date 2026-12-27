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
		missingReceipts: { sizes: [], transactionIds: [] },
		columnMappingCap: 50,
		rememberedAccounts: [],
		...overrides
	} as PageData;
}

const unknown = { origin: null, originVaries: false };

describe('Settings, recent security activity', () => {
	it('shows each row as one sentence, a failure run with its count, and the advice', async () => {
		expect.assertions(4);
		const at = new Date('2026-12-01T09:30:00Z');
		await render(Page, {
			params: {},
			data: baseData({
				securityActivity: [
					{ id: 'event-1', kind: 'second_factor_failed', occurredAt: at, count: 3, ...unknown },
					{ id: 'event-2', kind: 'sign_in_failed', occurredAt: at, count: 1, ...unknown },
					{ id: 'event-3', kind: 'sign_in', occurredAt: at, count: 1, ...unknown }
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

/** #1642: the details of a row, opened in place. A row with nothing to say has nothing to open. */
describe('Settings, one line of the security activity opened', () => {
	const at = new Date('2026-12-01T09:30:00Z');
	const origin = { browser: 'firefox', os: 'linux', network: '203.0.113.0/24' } as const;
	const list = () => page.getByRole('region', { name: m.settings_activity_heading() });

	async function show(securityActivity: PageData['securityActivity']) {
		await render(Page, { params: {}, data: baseData({ securityActivity }), form: null });
	}

	it('hides the device and the address until the line is opened, then shows both', async () => {
		expect.assertions(4);
		await show([
			{ id: 'event-4', kind: 'sign_in', occurredAt: at, count: 1, origin, originVaries: false }
		]);
		const details = list().getByRole('definition');
		await expect.element(details.first()).not.toBeInTheDocument();
		await list().getByText(m.settings_activity_sign_in(), { exact: true }).click();
		await expect
			.element(details.nth(0))
			.toHaveTextContent(m.session_device({ browser: 'Firefox', os: 'Linux' }));
		await expect.element(details.nth(1)).toHaveTextContent('203.0.113.x');
		await expect
			.element(list().getByText(m.settings_activity_origin_varies()))
			.not.toBeInTheDocument();
	});

	it('says when the other attempts of a run came from elsewhere', async () => {
		expect.assertions(1);
		await show([
			{
				id: 'event-5',
				kind: 'sign_in_failed',
				occurredAt: at,
				count: 4,
				origin,
				originVaries: true
			}
		]);
		await list()
			.getByText(m.settings_activity_sign_in_failed_many({ count: 4 }), { exact: true })
			.click();
		await expect.element(list().getByText(m.settings_activity_origin_varies())).toBeVisible();
	});

	it('names an unknown device, and leaves the address out when there is none', async () => {
		expect.assertions(2);
		await show([
			{
				id: 'event-6',
				kind: 'sign_in',
				occurredAt: at,
				count: 1,
				origin: { browser: null, os: 'linux', network: null },
				originVaries: false
			}
		]);
		await list().getByText(m.settings_activity_sign_in(), { exact: true }).click();
		await expect.element(list().getByRole('definition')).toHaveTextContent('Linux');
		await expect
			.element(list().getByText(m.settings_activity_address(), { exact: true }))
			.not.toBeInTheDocument();
	});

	it('gives a line with nothing known no way to open', async () => {
		expect.assertions(2);
		await show([
			{ id: 'event-7', kind: 'sign_in', occurredAt: at, count: 1, origin, originVaries: false },
			{ id: 'event-8', kind: 'password_reset_by_admin', occurredAt: at, count: 1, ...unknown }
		]);
		const rows = list().getByRole('listitem').elements();
		// The first row is the positive: the same query finds a disclosure where there is one.
		expect(rows[0].querySelectorAll('summary')).toHaveLength(1);
		expect(rows[1].querySelectorAll('summary')).toHaveLength(0);
	});
});
