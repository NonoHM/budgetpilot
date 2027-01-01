import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import Page from './+page.svelte';
import * as m from '$lib/paraglide/messages';
import type { PageData } from './$types';
import type { SettingsView } from '$lib/domain/settingsView';

// #1295 Settings P2: fourteen headed sections on one page, 4.2 screens at 390. Three tabs, one
// question each: how the app looks and counts, who can get into the account, what it holds.
function data(view: SettingsView): PageData {
	return {
		view,
		account: { email: 'demo@example.com', role: 'USER' },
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
		exportAccounts: [
			{ id: 'account-1', name: 'Livret A' },
			{ id: 'account-2', name: 'Compte joint' }
		],
		todayIso: '2026-12-28',
		lists:
			view === 'data' ? { tags: 0, accounts: 0, columnMappings: 0, rememberedAccounts: 0 } : null,
		missingReceipts: { sizes: [], transactionIds: [] }
	} as unknown as PageData;
}

const heading = (name: string) => page.getByRole('heading', { level: 2, name, exact: true });

describe('/settings — one tab at a time (#1295)', () => {
	it('links the three tabs and marks the current one', async () => {
		await render(Page, { params: {}, data: data('account'), form: null });

		const current = page.getByRole('link', { name: m.settings_view_account() });
		await expect.element(current).toHaveAttribute('aria-current', 'page');
		await expect
			.element(page.getByRole('link', { name: m.settings_view_preferences() }))
			.toHaveAttribute('href', '/settings');
		await expect
			.element(page.getByRole('link', { name: m.settings_view_data() }))
			.toHaveAttribute('href', '/settings?view=data');
	});

	it('keeps in this browser whether the photos of receipts are made lighter (#1848)', async () => {
		const preferences = { ...data('preferences'), lighterPhotos: true } as PageData;
		await render(Page, { params: {}, data: preferences, form: null });
		const lighter = page.getByRole('switch', { name: m.receipts_lighter() });
		await expect.element(lighter).toBeChecked();
		try {
			await lighter.click();
			await expect.element(lighter).not.toBeChecked();
			expect(document.cookie).toContain('bp-receipt-photos=as-taken');
			await lighter.click();
			expect(document.cookie).toContain('bp-receipt-photos=lighter');
		} finally {
			document.cookie = 'bp-receipt-photos=; path=/; max-age=0';
		}
	});

	it('shows language and appearance on preferences, and nothing from the other tabs', async () => {
		await render(Page, { params: {}, data: data('preferences'), form: null });

		await expect.element(heading(m.settings_language_heading())).toBeVisible();
		await expect.element(heading(m.settings_appearance_heading())).toBeVisible();
		expect(heading(m.settings_security_heading()).elements()).toHaveLength(0);
		expect(heading(m.settings_backup_heading()).elements()).toHaveLength(0);
	});

	it('shows the password, two-factor, sessions and the danger zone on account', async () => {
		await render(Page, { params: {}, data: data('account'), form: null });

		await expect.element(heading(m.settings_security_heading())).toBeVisible();
		await expect.element(heading(m.settings_mfa_heading())).toBeVisible();
		await expect.element(heading(m.settings_danger_heading())).toBeVisible();
		expect(heading(m.settings_language_heading()).elements()).toHaveLength(0);
		expect(heading(m.settings_backup_heading()).elements()).toHaveLength(0);
	});

	// A form posted without JavaScript lands on the URL it posted to, so an action that does not
	// name its tab answers on « preferences » and the member loses the section they were in.
	// #438: the server refuses it whatever the page shows (`auth/administrators.db-smoke.ts`).
	it('sends the only administrator to the members before the account can go', async () => {
		const only = { ...data('account'), lastAdministrator: true } as PageData;
		await render(Page, { params: {}, data: only, form: null });

		await expect.element(page.getByText(m.settings_error_last_admin())).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: m.settings_last_admin_action() }))
			.toHaveAttribute('href', '/admin');
		expect(document.querySelector('form[action*="deleteAccount"]')).toBeNull();
		expect(page.getByRole('button', { name: m.settings_toggle_show() }).query()).toBeNull();
	});

	it('posts every form outside preferences to an action that names its tab', async () => {
		let seen = 0;
		for (const view of ['account', 'data'] as const) {
			const { unmount } = await render(Page, { params: {}, data: data(view), form: null });
			const actions = [...document.querySelectorAll('form[method="POST"]')]
				.map((form) => form.getAttribute('action') ?? '')
				.filter((action) => !/^\?\/(setTheme|setPrimaryLook|setBaseCurrency)$/.test(action));
			seen += actions.length;
			for (const action of actions) expect(action).toMatch(/^\?view=(account|data)&\//);
			unmount();
		}
		expect(seen).toBeGreaterThan(0);
	});

	it('shows the backup and the lists on data', async () => {
		await render(Page, { params: {}, data: data('data'), form: null });

		await expect.element(heading(m.settings_backup_heading())).toBeVisible();
		await expect.element(heading(m.settings_lists_heading())).toBeVisible();
		expect(heading(m.settings_security_heading()).elements()).toHaveLength(0);
		expect(heading(m.settings_language_heading()).elements()).toHaveLength(0);
	});

	it('exports from data: the dialog, or the address without JavaScript', async () => {
		vi.stubGlobal('fetch', async () => Response.json({ count: 3 }));
		await render(Page, { params: {}, data: data('data'), form: null });

		const open = page.getByRole('link', { name: 'Exporter' });
		await expect.element(open).toHaveAttribute('href', '/transactions/export');
		await open.click();
		await page.getByRole('combobox', { name: 'Compte' }).click();
		await expect.element(page.getByRole('option', { name: 'Livret A' })).toBeVisible();
		vi.unstubAllGlobals();
	});

	it('keeps the backup a plain download, apart from the export', async () => {
		await render(Page, { params: {}, data: data('data'), form: null });

		const backup = page.getByRole('button', { name: 'Télécharger Sauvegarde' });
		await expect.element(backup).toBeVisible();
		const form = (backup.element() as HTMLButtonElement).form;
		expect([form?.method, form?.getAttribute('action')]).toEqual(['get', '/settings/export']);
	});

	it('says beside the backup why it was refused, until it is asked for again', async () => {
		const refused = { ...data('data'), backupRefused: true } as PageData;
		await render(Page, { params: {}, data: refused, form: null });

		const reason = page.getByText(m.export_error_rate());
		await expect.element(reason).toBeVisible();
		const button = page.getByRole('button', { name: 'Télécharger Sauvegarde' });
		const form = (button.element() as HTMLButtonElement).form!;
		form.addEventListener('submit', (event) => event.preventDefault());
		await button.click();
		await expect.element(reason).not.toBeInTheDocument();
	});

	// Audit #1295 at 390: the theme tiles read « Sys… » and « So… », a label cut to a guess.
	it('shows each theme name whole at 390', async () => {
		await page.viewport(390, 844);
		await render(Page, { params: {}, data: data('preferences'), form: null });

		const labels = [...document.querySelectorAll('[data-testid="theme"] label span.truncate')];
		expect(labels).toHaveLength(3);
		for (const label of labels) expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
	});
});

it('names after a restore each bank whose consent was not withdrawn (#832)', async () => {
	const line = m.bank_consent_kept({ bank: 'Banque A' });
	const form = {
		restoreSuccess: m.settings_success_restored(),
		consentsKept: { lines: [line], help: m.bank_consent_kept_help() }
	};
	await render(Page, { params: {}, data: data('data'), form: form as never });
	await expect.element(page.getByText(m.settings_success_restored())).toBeVisible();
	await expect.element(page.getByRole('alert').getByText(line, { exact: true })).toBeVisible();
});
