import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';

/**
 * #1451: a member picks the currency every total is in. One control, beside the language, posted
 * on change; the server checks the code against the ISO 4217 table.
 */
function baseData(overrides: Partial<PageData> = {}): PageData {
	return {
		// The section lives on the « preferences » tab (#1295).
		view: 'preferences',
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
		accounts: [],
		accountsInvitation: false,
		accountNameMaxLength: 120,
		linkableNetWorthAccounts: [],
		missingReceipts: { sizes: [], transactionIds: [] },
		columnMappingCap: 50,
		rememberedAccounts: [],
		baseCurrency: 'JPY',
		...overrides
	} as PageData;
}

describe('Settings — the base currency (#1451)', () => {
	it('shows the stored base in a labelled picker that posts the code', async () => {
		await render(Page, { params: {}, data: baseData(), form: null });

		const picker = page.getByRole('combobox', { name: m.settings_base_currency_label() });
		await expect.element(picker).toBeInTheDocument();
		await expect.element(picker).toHaveValue(expect.stringMatching(/^JPY/));
		const posted = document.querySelector<HTMLInputElement>(
			'form[action="?/setBaseCurrency"] input[name="currency"]'
		);
		expect(posted?.value).toBe('JPY');
	});

	it('says what the base is for, in one line', async () => {
		await render(Page, { params: {}, data: baseData(), form: null });
		await expect.element(page.getByText(m.settings_base_currency_hint())).toBeInTheDocument();
	});

	it('shows a refused code as an alert', async () => {
		await render(Page, {
			params: {},
			data: baseData(),
			form: { baseCurrencyError: m.money_error_currency_not_listed() } as never
		});
		await expect
			.element(page.getByRole('alert').filter({ hasText: m.money_error_currency_not_listed() }))
			.toBeInTheDocument();
	});
});

describe('Settings — the way to the exchange rates (#1295)', () => {
	// A settings list row (iOS Settings, Material list item): the name, a drawn chevron, a full
	// 44 px row, never a text arrow after a link.
	it('is a full-width row with a chevron, at least 44 px tall', async () => {
		await page.viewport(390, 844);
		await render(Page, { params: {}, data: baseData(), form: null });
		const row = page.getByRole('link', { name: m.rates_link(), exact: true }).element();
		expect(row.textContent?.trim()).toBe(m.rates_link());
		expect(row.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		const box = row.getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
		const card = row.parentElement!;
		const style = getComputedStyle(card);
		const content =
			card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
		expect(box.width).toBeGreaterThanOrEqual(content - 1);
	});
});
